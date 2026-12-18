"""Async integration & unit tests for DAGRuntime, TelemetryBuilder, checkpoint replay, and API."""

from __future__ import annotations

import asyncio
import unittest
from typing import Dict, List

from fastapi.testclient import TestClient

from aegis_flow.circuit_breaker import CircuitBreakerRegistry, CircuitState
from aegis_flow.engine import (
    BudgetExceededError,
    CycleDetectedError,
    DAGRuntime,
    ExecutorOutput,
    RateLimitError,
    WorkflowExecutionError,
)
from aegis_flow.models import (
    AgentNode,
    DAGEdge,
    ExecutionContext,
    ModelTier,
    NodeStatus,
)
from aegis_flow.server import app


class TestDAGEngineAndTelemetry(unittest.IsolatedAsyncioTestCase):
    """Comprehensive tests for topological scheduling, resilience, budgets, and checkpointing."""

    async def test_cycle_detection_rejects_cyclic_and_self_loop_graphs(self) -> None:
        runtime = DAGRuntime()
        nodes = [
            AgentNode(node_id="a", name="Node A", prompt_template="Start"),
            AgentNode(node_id="b", name="Node B", prompt_template="Middle"),
            AgentNode(node_id="c", name="Node C", prompt_template="End"),
        ]
        cyclic_edges = [
            DAGEdge(source="a", target="b"),
            DAGEdge(source="b", target="c"),
            DAGEdge(source="c", target="a"),
        ]
        with self.assertRaises(CycleDetectedError):
            await runtime.execute("cyclic-wf", nodes=nodes, edges=cyclic_edges)

        self_loop = [DAGEdge(source="a", target="a")]
        with self.assertRaises(CycleDetectedError):
            await runtime.execute("self-loop-wf", nodes=[nodes[0]], edges=self_loop)

    async def test_unknown_edge_node_validation(self) -> None:
        runtime = DAGRuntime()
        nodes = [AgentNode(node_id="a", name="Node A", prompt_template="Start")]
        bad_edges = [DAGEdge(source="a", target="non_existent")]
        with self.assertRaises(WorkflowExecutionError):
            await runtime.execute("invalid-edge-wf", nodes=nodes, edges=bad_edges)

    async def test_parallel_fan_out_achieves_real_concurrency_speedup(self) -> None:
        async def timed_executor(
            node: AgentNode, tier: ModelTier, ctx: ExecutionContext, attempt: int
        ) -> ExecutorOutput:
            # 4 parallel branches sleeping 55ms each; root & sink sleep 15ms
            delay = 0.055 if node.node_id.startswith("worker_") else 0.015
            await asyncio.sleep(delay)
            return ExecutorOutput(
                content={"node": node.node_id, "ok": True},
                input_tokens=300,
                output_tokens=150,
            )

        nodes = [
            AgentNode(node_id="planner", name="Planner", prompt_template="Plan"),
            AgentNode(node_id="worker_1", name="Worker 1", prompt_template="W1"),
            AgentNode(node_id="worker_2", name="Worker 2", prompt_template="W2"),
            AgentNode(node_id="worker_3", name="Worker 3", prompt_template="W3"),
            AgentNode(node_id="worker_4", name="Worker 4", prompt_template="W4"),
            AgentNode(node_id="synthesizer", name="Synthesizer", prompt_template="Merge"),
        ]
        edges = [
            DAGEdge(source="planner", target="worker_1"),
            DAGEdge(source="planner", target="worker_2"),
            DAGEdge(source="planner", target="worker_3"),
            DAGEdge(source="planner", target="worker_4"),
            DAGEdge(source="worker_1", target="synthesizer"),
            DAGEdge(source="worker_2", target="synthesizer"),
            DAGEdge(source="worker_3", target="synthesizer"),
            DAGEdge(source="worker_4", target="synthesizer"),
        ]

        runtime = DAGRuntime(executor=timed_executor)
        result = await runtime.execute("fanout-wf", nodes=nodes, edges=edges, budget_limit_usd=0.50)

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertEqual(len(result.node_outputs), 6)
        # Sequential sum is ~250ms, wall-clock should be ~90-135ms (>1.8x parallel speedup)
        self.assertGreater(result.parallel_speedup, 1.8)
        self.assertEqual(result.critical_path_nodes[0], "planner")
        self.assertEqual(result.critical_path_nodes[-1], "synthesizer")
        self.assertEqual(len(result.critical_path_nodes), 3)

    async def test_timeout_retry_and_exponential_backoff_recovery(self) -> None:
        attempts_by_node: Dict[str, int] = {}

        async def flaky_timeout_executor(
            node: AgentNode, tier: ModelTier, ctx: ExecutionContext, attempt: int
        ) -> ExecutorOutput:
            attempts_by_node[node.node_id] = attempt
            if attempt == 1:
                # Exceed 45ms timeout on first attempt
                await asyncio.sleep(0.090)
            await asyncio.sleep(0.005)
            return ExecutorOutput(
                content={"recovered_on_attempt": attempt},
                input_tokens=400,
                output_tokens=200,
            )

        node = AgentNode(
            node_id="flaky_agent",
            name="Flaky Agent",
            prompt_template="Analyze trace",
            timeout_ms=45.0,
            max_retries=2,
            base_backoff_ms=10.0,
        )
        registry = CircuitBreakerRegistry(failure_threshold=3)
        runtime = DAGRuntime(executor=flaky_timeout_executor, circuit_registry=registry)
        result = await runtime.execute("retry-wf", nodes=[node], edges=[])

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertEqual(attempts_by_node["flaky_agent"], 2)
        self.assertEqual(result.spans[0].attempt_count, 2)

    async def test_rate_limit_trips_circuit_breaker_and_reroutes_to_fallback_tier(self) -> None:
        executed_models: List[ModelTier] = []

        async def sonnet_429_executor(
            node: AgentNode, tier: ModelTier, ctx: ExecutionContext, attempt: int
        ) -> ExecutorOutput:
            executed_models.append(tier)
            if tier == ModelTier.CLAUDE_3_7_SONNET:
                raise RateLimitError("HTTP 429 from Anthropic Claude Sonnet")
            return ExecutorOutput(
                content={"handled_by": tier.value},
                input_tokens=500,
                output_tokens=250,
            )

        registry = CircuitBreakerRegistry(failure_threshold=1, recovery_cooldown_s=60.0)
        runtime = DAGRuntime(
            executor=sonnet_429_executor,
            circuit_registry=registry,
            enable_circuit_breaker=True,
            enable_semantic_router=False,  # Pin initial request to Claude Sonnet
        )
        nodes = [
            AgentNode(
                node_id="n1",
                name="Primary Synthesizer",
                prompt_template="Synthesize",
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                max_retries=2,
                base_backoff_ms=5.0,
            ),
            AgentNode(
                node_id="n2",
                name="Downstream Verifier",
                prompt_template="Verify",
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                max_retries=1,
                base_backoff_ms=5.0,
            ),
        ]
        edges = [DAGEdge(source="n1", target="n2")]
        result = await runtime.execute("failover-wf", nodes=nodes, edges=edges, budget_limit_usd=0.50)

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertEqual(registry.get(ModelTier.CLAUDE_3_7_SONNET).state, CircuitState.OPEN)
        self.assertGreaterEqual(result.circuit_trips, 1)
        self.assertEqual(result.fallback_reroutes, 2)
        for span in result.spans:
            self.assertEqual(span.status, NodeStatus.FALLBACK_REROUTED)
            self.assertEqual(span.model_executed, ModelTier.GEMINI_2_5_PRO.value)

    async def test_budget_exhaustion_guardrail_halts_and_emits_checkpoint(self) -> None:
        nodes = [
            AgentNode(
                node_id="step_1",
                name="Expensive Step 1",
                prompt_template="Audit",
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                estimated_input_tokens=2000,
                estimated_output_tokens=1000,
            ),
            AgentNode(
                node_id="step_2",
                name="Expensive Step 2",
                prompt_template="Synthesize",
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                estimated_input_tokens=2000,
                estimated_output_tokens=1000,
            ),
        ]
        edges = [DAGEdge(source="step_1", target="step_2")]

        # Step 1 on Sonnet costs $0.006 + $0.015 = $0.021; budget $0.025 fits step_1, halts step_2
        runtime = DAGRuntime(enable_semantic_router=False)
        with self.assertRaises(BudgetExceededError) as ctx_err:
            await runtime.execute(
                "tight-budget-wf",
                nodes=nodes,
                edges=edges,
                budget_limit_usd=0.025,
                raise_on_budget_exceeded=True,
                allow_budget_downgrade=False,
            )

        partial = ctx_err.exception.result
        self.assertEqual(partial.status, "BUDGET_EXCEEDED")
        self.assertEqual(partial.checkpoint.completed_nodes, ["step_1"])
        self.assertEqual(partial.spans[-1].status, NodeStatus.BUDGET_HALTED)

    async def test_deterministic_checkpoint_replay_skips_completed_nodes(self) -> None:
        invocation_counts: Dict[str, int] = {"n1": 0, "n2": 0, "n3": 0}

        async def counting_executor(
            node: AgentNode, tier: ModelTier, ctx: ExecutionContext, attempt: int
        ) -> ExecutorOutput:
            invocation_counts[node.node_id] += 1
            return ExecutorOutput(
                content={"val": f"out_{node.node_id}"},
                input_tokens=1000,
                output_tokens=500,
            )

        nodes = [
            AgentNode(
                node_id="n1",
                name="Stage 1",
                prompt_template="P1",
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                estimated_input_tokens=1000,
                estimated_output_tokens=500,
            ),
            AgentNode(
                node_id="n2",
                name="Stage 2",
                prompt_template="P2",
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                estimated_input_tokens=1000,
                estimated_output_tokens=500,
            ),
            AgentNode(
                node_id="n3",
                name="Stage 3",
                prompt_template="P3",
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                estimated_input_tokens=1000,
                estimated_output_tokens=500,
            ),
        ]
        edges = [
            DAGEdge(source="n1", target="n2"),
            DAGEdge(source="n2", target="n3"),
        ]

        # Each node on Gemini 2.5 Pro costs (1000*1.25 + 500*5.0)/1e6 = $0.00375
        # Budget $0.008 allows n1 & n2 ($0.0075), then halts before n3!
        runtime = DAGRuntime(executor=counting_executor, enable_semantic_router=False)
        first_run = await runtime.execute(
            "replayable-wf",
            nodes=nodes,
            edges=edges,
            budget_limit_usd=0.008,
            allow_budget_downgrade=False,
        )
        self.assertEqual(first_run.status, "BUDGET_EXCEEDED")
        self.assertEqual(first_run.checkpoint.completed_nodes, ["n1", "n2"])
        self.assertEqual(invocation_counts, {"n1": 1, "n2": 1, "n3": 0})

        # Clean checkpoint spans to keep only completed spans or pass checkpoint directly
        # Note: resume_from restores completed_nodes=["n1", "n2"] and executes ONLY n3!
        clean_cp = first_run.checkpoint.model_copy(
            update={
                "spans": [
                    s for s in first_run.checkpoint.spans if s.status != NodeStatus.BUDGET_HALTED
                ]
            }
        )
        resumed_run = await runtime.execute(
            "replayable-wf",
            nodes=nodes,
            edges=edges,
            budget_limit_usd=0.020,
            resume_from=clean_cp,
            allow_budget_downgrade=False,
        )
        self.assertEqual(resumed_run.status, "SUCCEEDED")
        self.assertEqual(resumed_run.replayed_from_checkpoint_nodes, 2)
        # n1 and n2 were NOT re-invoked! Only n3 ran.
        self.assertEqual(invocation_counts, {"n1": 1, "n2": 1, "n3": 1})
        self.assertEqual(sorted(resumed_run.checkpoint.completed_nodes), ["n1", "n2", "n3"])

    async def test_conditional_branch_predicates_and_diamond_reconvergence(self) -> None:
        nodes = [
            AgentNode(
                node_id="triage",
                name="Risk Triage",
                prompt_template="Classify severity",
                metadata={"emits_state": {"severity": "critical"}},
            ),
            AgentNode(node_id="deep_exploit_check", name="Deep Check", prompt_template="Deep"),
            AgentNode(node_id="fast_auto_approve", name="Fast Approve", prompt_template="Fast"),
            AgentNode(node_id="final_report", name="Final Report", prompt_template="Report"),
        ]
        edges = [
            DAGEdge(
                source="triage",
                target="deep_exploit_check",
                condition_key="severity",
                expected_value="critical",
            ),
            DAGEdge(
                source="triage",
                target="fast_auto_approve",
                condition_key="severity",
                expected_value="low",
            ),
            DAGEdge(source="deep_exploit_check", target="final_report"),
            DAGEdge(source="fast_auto_approve", target="final_report"),
        ]

        runtime = DAGRuntime()
        result = await runtime.execute("cond-wf", nodes=nodes, edges=edges, budget_limit_usd=0.10)

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertIn("deep_exploit_check", result.checkpoint.completed_nodes)
        self.assertIn("final_report", result.checkpoint.completed_nodes)
        self.assertIn("fast_auto_approve", result.checkpoint.skipped_nodes)

    async def test_otel_trace_export_and_cost_savings_calculation(self) -> None:
        runtime = DAGRuntime()
        nodes = [
            AgentNode(
                node_id="fast_extract",
                name="Fast Extractor",
                prompt_template="Extract tags",
                strict_latency_sla_ms=45.0,
            ),
            AgentNode(
                node_id="final_merge",
                name="Merger",
                prompt_template="Summarize tags",
                strict_latency_sla_ms=80.0,
            ),
        ]
        edges = [DAGEdge(source="fast_extract", target="final_merge")]
        result = await runtime.execute("otel-wf", nodes=nodes, edges=edges, budget_limit_usd=0.05)

        self.assertIn("resourceSpans", result.otel_trace)
        otlp_spans = result.otel_trace["resourceSpans"][0]["scopeSpans"][0]["spans"]
        # 1 root workflow span + 2 agent spans
        self.assertEqual(len(otlp_spans), 3)
        self.assertGreater(result.cost_savings_pct, 80.0)


class TestFastAPIServerEndpoints(unittest.TestCase):
    """Integration tests covering all required FastAPI control-plane HTTP endpoints."""

    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_healthz_endpoint(self) -> None:
        resp = self.client.get("/healthz")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(len(body["supported_models"]), 4)
        self.assertIn("circuits", body)

    def test_list_presets_returns_three_flagship_topologies(self) -> None:
        resp = self.client.get("/api/v1/presets")
        self.assertEqual(resp.status_code, 200)
        presets = resp.json()
        self.assertEqual(len(presets), 3)
        by_id = {p["preset_id"]: p for p in presets}
        self.assertEqual(len(by_id["deep-research-verify"]["nodes"]), 7)
        self.assertEqual(len(by_id["pr-security-review"]["nodes"]), 6)
        self.assertEqual(len(by_id["incident-rca-triage"]["nodes"]), 6)

    def test_router_decide_endpoint(self) -> None:
        resp = self.client.post(
            "/api/v1/router/decide",
            json={
                "prompt": "Classify log severity under strict 40ms SLA",
                "strict_latency_sla_ms": 40.0,
                "remaining_budget_usd": 0.05,
            },
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["selected_model"], ModelTier.LOCAL_QWEN_VLLM.value)

    def test_workflows_execute_preset_and_chaos_failover(self) -> None:
        resp = self.client.post(
            "/api/v1/workflows/execute",
            json={
                "preset_id": "deep-research-verify",
                "budget_limit_usd": 0.08,
                "rate_limit_prob": 0.35,
                "latency_scale": 0.02,
                "seed": 7,
            },
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "SUCCEEDED")
        self.assertEqual(len(data["spans"]), 7)
        self.assertGreater(data["parallel_speedup"], 1.0)


if __name__ == "__main__":
    unittest.main()
