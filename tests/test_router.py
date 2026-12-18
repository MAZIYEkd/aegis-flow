"""Unit tests for SemanticModelRouter complexity, SLA, budget, and circuit-aware routing."""

from __future__ import annotations

import unittest

from aegis_flow.circuit_breaker import CircuitBreakerRegistry
from aegis_flow.models import ModelTier
from aegis_flow.router import SemanticModelRouter


class TestSemanticModelRouter(unittest.TestCase):
    """Verifies multi-dimensional routing across 4 cloud & local model tiers."""

    def test_high_reasoning_synthesis_routes_to_frontier_under_healthy_budget(self) -> None:
        router = SemanticModelRouter()
        decision = router.decide(
            prompt=(
                "Perform a formal multi-step security vulnerability audit and prove causal "
                "exploitability across authentication architecture boundaries; synthesize verdict."
            ),
            role="security-architect",
            estimated_input_tokens=2200,
            estimated_output_tokens=900,
            requires_tool_schema=True,
            remaining_budget_usd=0.25,
            remaining_nodes_count=2,
        )
        self.assertIn(
            decision.selected_model,
            {ModelTier.GEMINI_2_5_PRO, ModelTier.CLAUDE_3_7_SONNET},
        )
        self.assertGreaterEqual(decision.complexity_score, 0.65)
        self.assertGreaterEqual(decision.reasoning_depth_score, 0.70)

    def test_strict_sub_45ms_latency_sla_forces_local_qwen_vllm(self) -> None:
        router = SemanticModelRouter()
        decision = router.decide(
            prompt="Extract modified filenames and classify alert tags.",
            role="fast-classifier",
            estimated_input_tokens=400,
            estimated_output_tokens=150,
            strict_latency_sla_ms=42.0,
            remaining_budget_usd=0.10,
        )
        self.assertEqual(decision.selected_model, ModelTier.LOCAL_QWEN_VLLM)
        self.assertLessEqual(decision.estimated_latency_ms, 42.0)

    def test_moderate_latency_sla_and_tool_schema_selects_gemini_flash(self) -> None:
        router = SemanticModelRouter()
        decision = router.decide(
            prompt="Analyze metrics and extract structured anomaly summary JSON.",
            role="telemetry",
            estimated_input_tokens=800,
            estimated_output_tokens=320,
            requires_tool_schema=True,
            strict_latency_sla_ms=85.0,
            remaining_budget_usd=0.05,
            remaining_nodes_count=3,
        )
        self.assertEqual(decision.selected_model, ModelTier.GEMINI_2_5_FLASH)

    def test_tight_remaining_budget_steers_away_from_expensive_frontier_models(self) -> None:
        router = SemanticModelRouter()
        decision = router.decide(
            prompt=(
                "Synthesize root-cause hypothesis and prove formal architecture trade-off verdict."
            ),
            role="synthesizer",
            estimated_input_tokens=1500,
            estimated_output_tokens=700,
            remaining_budget_usd=0.0012,
            remaining_nodes_count=3,
            preferred_model=ModelTier.CLAUDE_3_7_SONNET,
        )
        # Claude Sonnet (~$0.015) & Gemini Pro (~$0.0054) exceed total $0.0012 budget
        self.assertIn(
            decision.selected_model,
            {ModelTier.GEMINI_2_5_FLASH, ModelTier.LOCAL_QWEN_VLLM},
        )
        self.assertLessEqual(decision.estimated_cost_usd, 0.0012)

    def test_router_bypasses_open_circuit_tier_automatically(self) -> None:
        registry = CircuitBreakerRegistry(failure_threshold=1, recovery_cooldown_s=60.0)
        registry.get(ModelTier.GEMINI_2_5_FLASH).record_failure("HTTP_429")

        router = SemanticModelRouter(circuit_registry=registry)
        decision = router.decide(
            prompt="Analyze and verify citation anchors with structured tool schema.",
            role="verifier",
            estimated_input_tokens=750,
            estimated_output_tokens=300,
            requires_tool_schema=True,
            strict_latency_sla_ms=90.0,
            remaining_budget_usd=0.08,
        )
        self.assertNotEqual(decision.selected_model, ModelTier.GEMINI_2_5_FLASH)
        self.assertIn("bypassed OPEN circuits", decision.rationale)

    def test_token_scale_and_reasoning_monotonicity(self) -> None:
        simple_score = SemanticModelRouter.score_reasoning_depth("hello world", "helper")
        deep_score = SemanticModelRouter.score_reasoning_depth(
            "Step 1: Prove causal root-cause vulnerability. Step 2: Synthesize architecture audit.",
            "auditor",
        )
        self.assertGreater(deep_score, simple_score)
        self.assertGreater(
            SemanticModelRouter.score_token_scale(3200, 800),
            SemanticModelRouter.score_token_scale(200, 100),
        )


if __name__ == "__main__":
    unittest.main()
