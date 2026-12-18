"""Async topological DAG scheduler with timeouts, retries, budget guardrails, and checkpoint replay."""

from __future__ import annotations

import asyncio
import hashlib
import random
import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple

from aegis_flow.circuit_breaker import (
    CircuitBreakerRegistry,
    CircuitOpenError,
)
from aegis_flow.models import (
    MODEL_CATALOG,
    AgentNode,
    CheckpointSnapshot,
    DAGEdge,
    ExecutionContext,
    ModelTier,
    NodeStatus,
    SpanRecord,
    WorkflowResult,
)
from aegis_flow.router import SemanticModelRouter
from aegis_flow.telemetry import TelemetryBuilder


class WorkflowExecutionError(RuntimeError):
    """Base error for DAG validation or unrecoverable node failures."""


class CycleDetectedError(WorkflowExecutionError):
    """Raised when a workflow graph contains a directed cycle."""


class RateLimitError(RuntimeError):
    """Simulated or upstream HTTP 429 rate-limit error triggering backoff and circuit tracking."""


class BudgetExceededError(WorkflowExecutionError):
    """Raised when workflow execution halts due to USD token budget exhaustion."""

    def __init__(self, message: str, result: WorkflowResult) -> None:
        super().__init__(message)
        self.result = result
        self.checkpoint = result.checkpoint


@dataclass
class ExecutorOutput:
    """Normalized payload returned by an agent node execution backend."""

    content: Dict[str, Any]
    input_tokens: int
    output_tokens: int
    state_updates: Dict[str, Any] = field(default_factory=dict)


NodeExecutorFn = Callable[[AgentNode, ModelTier, ExecutionContext, int], Awaitable[ExecutorOutput]]
BranchPredicateFn = Callable[[ExecutionContext], bool]


@dataclass
class FaultInjectionConfig:
    """Configurable chaos fault profile for testing and benchmarking resilience."""

    rate_limit_prob: float = 0.0
    timeout_spike_prob: float = 0.0
    targeted_tiers: Optional[Set[ModelTier]] = None
    latency_scale: float = 0.15  # Scales model typical_latency_ms for fast local simulation


class DeterministicAgentExecutor:
    """Deterministic async agent simulator with realistic token scaling and optional chaos faults."""

    def __init__(self, fault_config: Optional[FaultInjectionConfig] = None) -> None:
        self.fault_config = fault_config or FaultInjectionConfig()

    async def __call__(
        self,
        node: AgentNode,
        model_tier: ModelTier,
        ctx: ExecutionContext,
        attempt: int,
    ) -> ExecutorOutput:
        cfg = self.fault_config
        spec = MODEL_CATALOG[model_tier]

        # Seeded RNG per (seed, run_id, node_id, attempt, model) for reproducible chaos benchmarks
        digest = hashlib.sha256(
            f"{ctx.seed}:{ctx.run_id}:{node.node_id}:{attempt}:{model_tier.value}".encode("utf-8")
        ).digest()
        rng = random.Random(int.from_bytes(digest[:8], "big"))

        tier_targeted = cfg.targeted_tiers is None or model_tier in cfg.targeted_tiers

        if tier_targeted and cfg.timeout_spike_prob > 0 and rng.random() < cfg.timeout_spike_prob:
            # Sleep past node timeout to trigger asyncio.wait_for TimeoutError
            await asyncio.sleep((node.timeout_ms / 1000.0) * 1.35 + 0.02)

        simulated_ms = spec.typical_latency_ms * cfg.latency_scale * rng.uniform(0.88, 1.14)
        if simulated_ms > 0:
            await asyncio.sleep(simulated_ms / 1000.0)

        if tier_targeted and cfg.rate_limit_prob > 0 and rng.random() < cfg.rate_limit_prob:
            raise RateLimitError(f"HTTP 429 Too Many Requests from {model_tier.value}")

        jitter_in = int(node.estimated_input_tokens * rng.uniform(0.95, 1.05))
        jitter_out = int(node.estimated_output_tokens * rng.uniform(0.94, 1.06))

        state_updates: Dict[str, Any] = {}
        if "emits_state" in node.metadata and isinstance(node.metadata["emits_state"], dict):
            state_updates.update(node.metadata["emits_state"])

        output_payload = {
            "node_id": node.node_id,
            "role": node.role,
            "model": model_tier.value,
            "summary": f"[{model_tier.value}] Completed {node.name} ({jitter_out} tokens)",
            "confidence": round(spec.reasoning_capability, 2),
            "attempt": attempt,
        }
        return ExecutorOutput(
            content=output_payload,
            input_tokens=max(1, jitter_in),
            output_tokens=max(1, jitter_out),
            state_updates=state_updates,
        )


class DAGRuntime:
    """Production-grade deterministic multi-agent async DAG execution engine.

    Features:
      - Upfront cycle & topology validation (Kahn + DFS cycle path diagnostics)
      - Concurrent execution of independent wave nodes via `asyncio.gather`
      - Per-node `asyncio.wait_for` timeout enforcement + exponential backoff with seeded jitter
      - Semantic complexity + budget routing (`SemanticModelRouter`)
      - Three-state `CircuitBreakerRegistry` automatic model tier failover
      - Conditional branch predicates (declarative `condition_key` & callable predicates)
      - Token/USD budget guardrails with deterministic checkpoint snapshot & replay
    """

    def __init__(
        self,
        executor: Optional[NodeExecutorFn] = None,
        circuit_registry: Optional[CircuitBreakerRegistry] = None,
        router: Optional[SemanticModelRouter] = None,
        enable_circuit_breaker: bool = True,
        enable_semantic_router: bool = True,
        force_sequential: bool = False,
    ) -> None:
        self.enable_circuit_breaker = enable_circuit_breaker
        self.enable_semantic_router = enable_semantic_router
        self.force_sequential = force_sequential

        self.circuit_registry = circuit_registry or CircuitBreakerRegistry()
        self.router = router or SemanticModelRouter(
            circuit_registry=self.circuit_registry if enable_circuit_breaker else None
        )
        self.executor: NodeExecutorFn = executor or DeterministicAgentExecutor()

    @staticmethod
    def validate_and_layer_dag(
        nodes: List[AgentNode],
        edges: List[DAGEdge],
    ) -> Tuple[List[List[AgentNode]], Dict[str, List[DAGEdge]]]:
        """Validate graph acyclicity and partition nodes into topological concurrency waves."""
        if not nodes:
            raise WorkflowExecutionError("Workflow must contain at least one AgentNode.")

        node_map: Dict[str, AgentNode] = {}
        for node in nodes:
            if node.node_id in node_map:
                raise WorkflowExecutionError(f"Duplicate node_id '{node.node_id}' in DAG.")
            node_map[node.node_id] = node

        adj: Dict[str, List[str]] = defaultdict(list)
        incoming_edges: Dict[str, List[DAGEdge]] = defaultdict(list)
        in_degree: Dict[str, int] = {nid: 0 for nid in node_map}

        for edge in edges:
            if edge.source not in node_map:
                raise WorkflowExecutionError(f"Edge references unknown source '{edge.source}'.")
            if edge.target not in node_map:
                raise WorkflowExecutionError(f"Edge references unknown target '{edge.target}'.")
            if edge.source == edge.target:
                raise CycleDetectedError(f"Self-loop cycle detected on node '{edge.source}'.")
            adj[edge.source].append(edge.target)
            incoming_edges[edge.target].append(edge)
            in_degree[edge.target] += 1

        # Kahn's layered topological sort (BSP deterministic supersteps)
        current_layer_ids = sorted(nid for nid, deg in in_degree.items() if deg == 0)
        if not current_layer_ids:
            raise CycleDetectedError("Cycle detected in DAG: no root node with in-degree 0.")

        waves: List[List[AgentNode]] = []
        visited_count = 0

        while current_layer_ids:
            waves.append([node_map[nid] for nid in current_layer_ids])
            visited_count += len(current_layer_ids)
            next_layer: List[str] = []
            for nid in current_layer_ids:
                for nxt in adj[nid]:
                    in_degree[nxt] -= 1
                    if in_degree[nxt] == 0:
                        next_layer.append(nxt)
            current_layer_ids = sorted(next_layer)

        if visited_count != len(node_map):
            remaining = sorted(nid for nid, deg in in_degree.items() if deg > 0)
            raise CycleDetectedError(
                f"Directed cycle detected involving nodes: {', '.join(remaining)}"
            )

        return waves, incoming_edges

    @staticmethod
    def _should_execute_node(
        node: AgentNode,
        incoming: List[DAGEdge],
        ctx: ExecutionContext,
        predicates: Optional[Dict[Tuple[str, str], BranchPredicateFn]],
    ) -> bool:
        """Evaluate incoming edges and branch predicates to determine if node runs or skips."""
        if not incoming:
            return True

        completed_set = set(ctx.completed_nodes)
        skipped_set = set(ctx.skipped_nodes)
        active_edges = 0

        for edge in incoming:
            if edge.source in skipped_set or edge.source not in completed_set:
                continue

            edge_key = (edge.source, edge.target)
            if predicates and edge_key in predicates:
                if not predicates[edge_key](ctx):
                    continue

            if edge.condition_key is not None:
                if edge.condition_key in ctx.state:
                    actual = ctx.state[edge.condition_key]
                else:
                    parent_out = ctx.node_outputs.get(edge.source, {})
                    actual = (
                        parent_out.get(edge.condition_key)
                        if isinstance(parent_out, dict)
                        else None
                    )
                if actual != edge.expected_value:
                    continue

            active_edges += 1

        return active_edges > 0

    @staticmethod
    def _make_span_id(seed_str: str) -> str:
        return hashlib.sha256(seed_str.encode("utf-8")).hexdigest()[:16]

    async def execute(
        self,
        workflow_id: str,
        nodes: List[AgentNode],
        edges: List[DAGEdge],
        initial_state: Optional[Dict[str, Any]] = None,
        budget_limit_usd: float = 0.10,
        seed: int = 42,
        predicates: Optional[Dict[Tuple[str, str], BranchPredicateFn]] = None,
        resume_from: Optional[CheckpointSnapshot] = None,
        raise_on_budget_exceeded: bool = False,
        raise_on_failure: bool = False,
        allow_budget_downgrade: bool = True,
    ) -> WorkflowResult:
        """Execute a multi-agent DAG workflow asynchronously with full telemetry and checkpointing."""
        waves, incoming_edges = self.validate_and_layer_dag(nodes, edges)

        run_id = resume_from.run_id if resume_from else f"run-{uuid.uuid4().hex[:10]}"
        trace_id = (
            resume_from.trace_id
            if resume_from
            else hashlib.sha256(f"{workflow_id}:{run_id}:{seed}".encode("utf-8")).hexdigest()[:32]
        )
        root_span_id = self._make_span_id(f"root:{trace_id}")

        ctx = ExecutionContext(
            workflow_id=workflow_id,
            run_id=run_id,
            trace_id=trace_id,
            budget_limit_usd=budget_limit_usd,
            spent_usd=resume_from.spent_usd if resume_from else 0.0,
            total_input_tokens=resume_from.total_input_tokens if resume_from else 0,
            total_output_tokens=resume_from.total_output_tokens if resume_from else 0,
            state=dict(resume_from.state) if resume_from else dict(initial_state or {}),
            node_outputs=dict(resume_from.node_outputs) if resume_from else {},
            completed_nodes=list(resume_from.completed_nodes) if resume_from else [],
            skipped_nodes=list(resume_from.skipped_nodes) if resume_from else [],
            seed=seed,
        )

        spans: List[SpanRecord] = list(resume_from.spans) if resume_from else []
        replayed_count = len(ctx.completed_nodes)
        fallback_reroutes = sum(1 for s in spans if s.fallback_used)
        trips_before = self.circuit_registry.total_trips()

        budget_lock = asyncio.Lock()
        reserved_usd = 0.0
        workflow_status = "SUCCEEDED"
        failure_exception: Optional[Exception] = None

        total_nodes_count = len(nodes)
        t0 = time.perf_counter()

        async def _run_single_node(
            node: AgentNode,
            remaining_nodes_est: int,
        ) -> Tuple[AgentNode, SpanRecord, Optional[ExecutorOutput], Optional[Exception]]:
            nonlocal reserved_usd, fallback_reroutes

            node_start_offset = (time.perf_counter() - t0) * 1000.0
            span_id = self._make_span_id(f"{trace_id}:{node.node_id}:{len(spans)}")

            # 1. Decide requested tier via SemanticModelRouter or explicit preference
            if self.enable_semantic_router:
                decision = self.router.route_node(
                    node=node,
                    remaining_budget_usd=max(0.0, ctx.remaining_budget_usd - reserved_usd),
                    remaining_nodes_count=remaining_nodes_est,
                )
                requested_tier = decision.selected_model
                routing_rationale = decision.rationale
                complexity_score = decision.complexity_score
            else:
                requested_tier = node.preferred_model or ModelTier.GEMINI_2_5_PRO
                routing_rationale = f"static_pin={requested_tier.value}"
                complexity_score = 0.5

            # 2. Pre-flight budget guardrail check under atomic reservation lock
            async with budget_lock:
                available_usd = round(ctx.budget_limit_usd - ctx.spent_usd - reserved_usd, 8)
                req_cost = MODEL_CATALOG[requested_tier].estimate_cost_usd(
                    node.estimated_input_tokens, node.estimated_output_tokens
                )
                min_floor_tier = (
                    ModelTier.LOCAL_QWEN_VLLM if allow_budget_downgrade else requested_tier
                )
                floor_cost = MODEL_CATALOG[min_floor_tier].estimate_cost_usd(
                    node.estimated_input_tokens, node.estimated_output_tokens
                )

                if available_usd <= 0 or floor_cost > available_usd:
                    end_off = (time.perf_counter() - t0) * 1000.0
                    halted_span = SpanRecord(
                        trace_id=trace_id,
                        span_id=span_id,
                        parent_span_id=root_span_id,
                        node_id=node.node_id,
                        node_name=node.name,
                        status=NodeStatus.BUDGET_HALTED,
                        model_requested=requested_tier.value,
                        model_executed=requested_tier.value,
                        fallback_used=False,
                        circuit_state="CLOSED",
                        start_offset_ms=round(node_start_offset, 3),
                        end_offset_ms=round(end_off, 3),
                        duration_ms=round(max(0.0, end_off - node_start_offset), 3),
                        attempt_count=0,
                        error=(
                            f"Budget guardrail halted node '{node.node_id}': "
                            f"required=${floor_cost:.6f} > remaining=${max(0.0, available_usd):.6f}"
                        ),
                        attributes={"routing.rationale": routing_rationale},
                    )
                    return node, halted_span, None, None

                # If requested tier exceeds remaining budget but downgrade is permitted, demote cleanly
                budget_cap = available_usd if allow_budget_downgrade else None
                reservation_amount = min(req_cost, available_usd)
                reserved_usd += reservation_amount

            # 3. Retry loop with per-node timeout, circuit breaker tracking, and fallback failover
            attempt = 0
            last_err: Optional[Exception] = None
            executed_tier = requested_tier
            used_fallback = False
            observed_circuit_state = "CLOSED"
            failed_rate_limit_tiers: Set[ModelTier] = set()

            try:
                while attempt <= node.max_retries:
                    attempt += 1

                    if self.enable_circuit_breaker:
                        try:
                            executed_tier, tier_rerouted, observed_circuit_state = (
                                self.circuit_registry.resolve_available_tier(
                                    preferred=requested_tier,
                                    allow_promotion=True,
                                    max_cost_usd=budget_cap,
                                    estimated_input_tokens=node.estimated_input_tokens,
                                    estimated_output_tokens=node.estimated_output_tokens,
                                    exclude_tiers=failed_rate_limit_tiers or None,
                                )
                            )
                            if tier_rerouted or executed_tier != requested_tier:
                                used_fallback = True
                        except CircuitOpenError as open_err:
                            end_off = (time.perf_counter() - t0) * 1000.0
                            open_span = SpanRecord(
                                trace_id=trace_id,
                                span_id=span_id,
                                parent_span_id=root_span_id,
                                node_id=node.node_id,
                                node_name=node.name,
                                status=NodeStatus.CIRCUIT_OPEN,
                                model_requested=requested_tier.value,
                                model_executed=requested_tier.value,
                                fallback_used=False,
                                circuit_state="OPEN",
                                start_offset_ms=round(node_start_offset, 3),
                                end_offset_ms=round(end_off, 3),
                                duration_ms=round(max(0.0, end_off - node_start_offset), 3),
                                attempt_count=attempt,
                                error=str(open_err),
                                attributes={"routing.rationale": routing_rationale},
                            )
                            return node, open_span, None, open_err
                    else:
                        executed_tier = requested_tier

                    try:
                        exec_out = await asyncio.wait_for(
                            self.executor(node, executed_tier, ctx, attempt),
                            timeout=node.timeout_ms / 1000.0,
                        )
                        if self.enable_circuit_breaker:
                            self.circuit_registry.get(executed_tier).record_success()

                        end_off = (time.perf_counter() - t0) * 1000.0
                        actual_cost = MODEL_CATALOG[executed_tier].estimate_cost_usd(
                            exec_out.input_tokens, exec_out.output_tokens
                        )
                        if used_fallback:
                            fallback_reroutes += 1

                        span = SpanRecord(
                            trace_id=trace_id,
                            span_id=span_id,
                            parent_span_id=root_span_id,
                            node_id=node.node_id,
                            node_name=node.name,
                            status=(
                                NodeStatus.FALLBACK_REROUTED
                                if used_fallback
                                else NodeStatus.SUCCEEDED
                            ),
                            model_requested=requested_tier.value,
                            model_executed=executed_tier.value,
                            fallback_used=used_fallback,
                            circuit_state=(
                                self.circuit_registry.get(executed_tier).state.value
                                if self.enable_circuit_breaker
                                else "DISABLED"
                            ),
                            start_offset_ms=round(node_start_offset, 3),
                            end_offset_ms=round(end_off, 3),
                            duration_ms=round(max(0.001, end_off - node_start_offset), 3),
                            attempt_count=attempt,
                            input_tokens=exec_out.input_tokens,
                            output_tokens=exec_out.output_tokens,
                            cost_usd=actual_cost,
                            attributes={
                                "routing.rationale": routing_rationale,
                                "routing.complexity_score": complexity_score,
                                "agent.role": node.role,
                            },
                        )
                        return node, span, exec_out, None

                    except asyncio.TimeoutError:
                        last_err = TimeoutError(
                            f"Node '{node.node_id}' timed out after {node.timeout_ms:.0f}ms on {executed_tier.value}"
                        )
                        if self.enable_circuit_breaker:
                            self.circuit_registry.get(executed_tier).record_failure("timeout")
                    except RateLimitError as rle:
                        last_err = rle
                        failed_rate_limit_tiers.add(executed_tier)
                        if self.enable_circuit_breaker:
                            self.circuit_registry.get(executed_tier).record_failure("HTTP_429")
                    except Exception as exc:  # noqa: BLE001
                        last_err = exc
                        if self.enable_circuit_breaker:
                            self.circuit_registry.get(executed_tier).record_failure(
                                type(exc).__name__
                            )

                    if attempt <= node.max_retries:
                        # Exponential backoff with deterministic seeded jitter
                        j_hash = hashlib.sha256(
                            f"jitter:{ctx.seed}:{node.node_id}:{attempt}".encode("utf-8")
                        ).digest()
                        jitter_factor = 0.75 + (j_hash[0] / 255.0) * 0.5
                        backoff_s = (
                            (node.base_backoff_ms * (2 ** (attempt - 1)) * jitter_factor) / 1000.0
                        )
                        if backoff_s > 0:
                            await asyncio.sleep(backoff_s)

                # Retries exhausted
                end_off = (time.perf_counter() - t0) * 1000.0
                failed_span = SpanRecord(
                    trace_id=trace_id,
                    span_id=span_id,
                    parent_span_id=root_span_id,
                    node_id=node.node_id,
                    node_name=node.name,
                    status=NodeStatus.FAILED,
                    model_requested=requested_tier.value,
                    model_executed=executed_tier.value,
                    fallback_used=used_fallback,
                    circuit_state=(
                        self.circuit_registry.get(executed_tier).state.value
                        if self.enable_circuit_breaker
                        else "DISABLED"
                    ),
                    start_offset_ms=round(node_start_offset, 3),
                    end_offset_ms=round(end_off, 3),
                    duration_ms=round(max(0.001, end_off - node_start_offset), 3),
                    attempt_count=attempt,
                    error=str(last_err) if last_err else "Execution failed",
                    attributes={"routing.rationale": routing_rationale},
                )
                return node, failed_span, None, last_err
            finally:
                async with budget_lock:
                    reserved_usd = max(0.0, round(reserved_usd - reservation_amount, 8))

        # Execute topological waves deterministically
        processed_so_far = 0
        for wave in waves:
            ready_to_run: List[AgentNode] = []
            for node in wave:
                # 1. Skip already checkpointed nodes during replay
                if node.node_id in ctx.completed_nodes or node.node_id in ctx.skipped_nodes:
                    processed_so_far += 1
                    continue

                # 2. Evaluate conditional branch predicates
                if not self._should_execute_node(
                    node=node,
                    incoming=incoming_edges.get(node.node_id, []),
                    ctx=ctx,
                    predicates=predicates,
                ):
                    now_off = round((time.perf_counter() - t0) * 1000.0, 3)
                    ctx.skipped_nodes.append(node.node_id)
                    spans.append(
                        SpanRecord(
                            trace_id=trace_id,
                            span_id=self._make_span_id(f"{trace_id}:{node.node_id}:skip"),
                            parent_span_id=root_span_id,
                            node_id=node.node_id,
                            node_name=node.name,
                            status=NodeStatus.SKIPPED,
                            model_requested="none",
                            model_executed="none",
                            start_offset_ms=now_off,
                            end_offset_ms=now_off,
                            duration_ms=0.0,
                            attempt_count=0,
                            attributes={"skip.reason": "branch_predicate_false"},
                        )
                    )
                    processed_so_far += 1
                    continue

                ready_to_run.append(node)

            if not ready_to_run:
                continue

            remaining_est = max(1, total_nodes_count - processed_so_far)

            if self.force_sequential or len(ready_to_run) == 1:
                wave_results = []
                for node in ready_to_run:
                    wave_results.append(await _run_single_node(node, remaining_est))
            else:
                # Concurrent execution of independent wave nodes via asyncio.gather
                wave_results = list(
                    await asyncio.gather(
                        *(_run_single_node(node, remaining_est) for node in ready_to_run)
                    )
                )

            # Deterministic BSP state commit sorted by node_id
            wave_results.sort(key=lambda item: item[0].node_id)
            wave_budget_halted = False
            wave_failed = False

            for node, span, exec_out, err in wave_results:
                spans.append(span)
                processed_so_far += 1
                if span.status in (NodeStatus.SUCCEEDED, NodeStatus.FALLBACK_REROUTED) and exec_out:
                    ctx.spent_usd = round(ctx.spent_usd + span.cost_usd, 8)
                    ctx.total_input_tokens += exec_out.input_tokens
                    ctx.total_output_tokens += exec_out.output_tokens
                    ctx.node_outputs[node.node_id] = exec_out.content
                    if exec_out.state_updates:
                        ctx.state.update(exec_out.state_updates)
                    ctx.completed_nodes.append(node.node_id)
                elif span.status == NodeStatus.BUDGET_HALTED:
                    wave_budget_halted = True
                else:
                    wave_failed = True
                    if failure_exception is None:
                        failure_exception = err or WorkflowExecutionError(
                            span.error or f"Node '{node.node_id}' failed"
                        )

            if wave_budget_halted:
                workflow_status = "BUDGET_EXCEEDED"
                break
            if wave_failed:
                workflow_status = "FAILED"
                break

        wall_clock_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        critical_path = TelemetryBuilder.calculate_critical_path(
            nodes=nodes,
            edges=edges,
            spans=spans,
            wall_clock_ms=wall_clock_ms,
        )
        actual_cost, baseline_cost, savings_pct, cost_by_model = (
            TelemetryBuilder.compute_cost_breakdown(spans)
        )
        otel_trace = TelemetryBuilder.export_otel_json(
            workflow_id=workflow_id,
            run_id=run_id,
            trace_id=trace_id,
            root_span_id=root_span_id,
            wall_clock_ms=wall_clock_ms,
            critical_path=critical_path,
            spans=spans,
            cost_by_model=cost_by_model,
        )

        checkpoint = CheckpointSnapshot(
            workflow_id=workflow_id,
            run_id=run_id,
            trace_id=trace_id,
            completed_nodes=list(ctx.completed_nodes),
            skipped_nodes=list(ctx.skipped_nodes),
            state=dict(ctx.state),
            node_outputs=dict(ctx.node_outputs),
            spent_usd=ctx.spent_usd,
            total_input_tokens=ctx.total_input_tokens,
            total_output_tokens=ctx.total_output_tokens,
            spans=list(spans),
            state_hash=ctx.compute_state_hash(),
        )

        circuit_trips_delta = max(0, self.circuit_registry.total_trips() - trips_before)

        result = WorkflowResult(
            workflow_id=workflow_id,
            run_id=run_id,
            trace_id=trace_id,
            status=workflow_status,
            wall_clock_ms=wall_clock_ms,
            sequential_sum_ms=critical_path.sequential_sum_ms,
            parallel_speedup=critical_path.parallel_speedup,
            critical_path_ms=critical_path.critical_path_ms,
            critical_path_nodes=critical_path.critical_path_nodes,
            total_cost_usd=actual_cost,
            frontier_baseline_cost_usd=baseline_cost,
            cost_savings_pct=savings_pct,
            budget_limit_usd=budget_limit_usd,
            total_input_tokens=ctx.total_input_tokens,
            total_output_tokens=ctx.total_output_tokens,
            total_tokens=ctx.total_input_tokens + ctx.total_output_tokens,
            fallback_reroutes=fallback_reroutes,
            circuit_trips=circuit_trips_delta,
            replayed_from_checkpoint_nodes=replayed_count,
            node_outputs=dict(ctx.node_outputs),
            spans=spans,
            checkpoint=checkpoint,
            otel_trace=otel_trace,
        )

        if workflow_status == "BUDGET_EXCEEDED" and raise_on_budget_exceeded:
            raise BudgetExceededError(
                f"Workflow '{workflow_id}' halted by USD budget guardrail (limit=${budget_limit_usd:.6f})",
                result=result,
            )
        if workflow_status == "FAILED" and raise_on_failure and failure_exception is not None:
            raise WorkflowExecutionError(str(failure_exception)) from failure_exception

        return result
