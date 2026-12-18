"""Unit tests for three-state CircuitBreaker and automatic fallback tier promotion/demotion."""

from __future__ import annotations

import unittest

from aegis_flow.circuit_breaker import (
    CircuitBreaker,
    CircuitBreakerRegistry,
    CircuitOpenError,
    CircuitState,
)
from aegis_flow.models import ModelTier


class FakeClock:
    """Deterministic controllable monotonic clock for circuit breaker transition testing."""

    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class TestCircuitBreaker(unittest.TestCase):
    """Tests for CLOSED -> OPEN -> HALF_OPEN -> CLOSED state machine and tier failover."""

    def test_full_state_lifecycle_closed_open_half_open_closed(self) -> None:
        clock = FakeClock()
        cb = CircuitBreaker(
            name="gemini-2.5-pro",
            failure_threshold=2,
            recovery_cooldown_s=10.0,
            half_open_max_probes=1,
            success_threshold=1,
            clock=clock,
        )
        self.assertEqual(cb.state, CircuitState.CLOSED)
        self.assertTrue(cb.allow_request())

        # 1st failure keeps circuit CLOSED
        cb.record_failure("HTTP_429")
        self.assertEqual(cb.state, CircuitState.CLOSED)
        self.assertEqual(cb.failure_count, 1)

        # 2nd failure trips CLOSED -> OPEN
        cb.record_failure("HTTP_429")
        self.assertEqual(cb.state, CircuitState.OPEN)
        self.assertEqual(cb.total_trips, 1)
        self.assertFalse(cb.allow_request())

        # Advance 5s (< 10s cooldown) -> remains OPEN
        clock.advance(5.0)
        self.assertEqual(cb.state, CircuitState.OPEN)
        self.assertFalse(cb.allow_request())

        # Advance past cooldown -> transitions OPEN -> HALF_OPEN
        clock.advance(5.5)
        self.assertEqual(cb.state, CircuitState.HALF_OPEN)
        self.assertTrue(cb.allow_request())
        # Second concurrent probe while max_probes=1 is rejected
        self.assertFalse(cb.allow_request())

        # Probe succeeds -> transitions HALF_OPEN -> CLOSED
        cb.record_success()
        self.assertEqual(cb.state, CircuitState.CLOSED)
        self.assertEqual(cb.failure_count, 0)
        self.assertTrue(cb.allow_request())

    def test_half_open_probe_failure_immediately_reopens_circuit(self) -> None:
        clock = FakeClock()
        cb = CircuitBreaker(
            name="claude-3.7-sonnet",
            failure_threshold=2,
            recovery_cooldown_s=4.0,
            clock=clock,
        )
        cb.record_failure("timeout")
        cb.record_failure("timeout")
        self.assertEqual(cb.state, CircuitState.OPEN)
        self.assertEqual(cb.total_trips, 1)

        clock.advance(4.1)
        self.assertEqual(cb.state, CircuitState.HALF_OPEN)
        self.assertTrue(cb.allow_request())

        # Failed probe immediately trips back to OPEN and increments trip counter
        cb.record_failure("timeout_again")
        self.assertEqual(cb.state, CircuitState.OPEN)
        self.assertEqual(cb.total_trips, 2)
        self.assertFalse(cb.allow_request())

    def test_registry_automatic_tier_demotion_when_frontier_open(self) -> None:
        clock = FakeClock()
        registry = CircuitBreakerRegistry(failure_threshold=2, recovery_cooldown_s=15.0, clock=clock)

        # Trip Claude 3.7 Sonnet OPEN
        sonnet_cb = registry.get(ModelTier.CLAUDE_3_7_SONNET)
        sonnet_cb.record_failure("429")
        sonnet_cb.record_failure("429")
        self.assertEqual(sonnet_cb.state, CircuitState.OPEN)

        selected, was_rerouted, prev_state = registry.resolve_available_tier(
            preferred=ModelTier.CLAUDE_3_7_SONNET
        )
        self.assertEqual(selected, ModelTier.GEMINI_2_5_PRO)
        self.assertTrue(was_rerouted)
        self.assertEqual(prev_state, "OPEN")

    def test_registry_tier_promotion_when_local_tier_open(self) -> None:
        clock = FakeClock()
        registry = CircuitBreakerRegistry(failure_threshold=1, recovery_cooldown_s=10.0, clock=clock)
        registry.get(ModelTier.LOCAL_QWEN_VLLM).record_failure("vllm_oom")

        selected, was_rerouted, _ = registry.resolve_available_tier(
            preferred=ModelTier.LOCAL_QWEN_VLLM,
            allow_promotion=True,
            prefer_promotion=True,
        )
        self.assertEqual(selected, ModelTier.GEMINI_2_5_FLASH)
        self.assertTrue(was_rerouted)

    def test_registry_budget_capped_failover_skips_expensive_tiers(self) -> None:
        clock = FakeClock()
        registry = CircuitBreakerRegistry(failure_threshold=1, recovery_cooldown_s=10.0, clock=clock)
        registry.get(ModelTier.GEMINI_2_5_FLASH).record_failure("429")

        # Tight cap ($0.00025) cannot afford Pro or Sonnet for 1000+500 tokens, must demote to local vLLM
        selected, was_rerouted, _ = registry.resolve_available_tier(
            preferred=ModelTier.GEMINI_2_5_FLASH,
            max_cost_usd=0.00025,
            estimated_input_tokens=1000,
            estimated_output_tokens=500,
        )
        self.assertEqual(selected, ModelTier.LOCAL_QWEN_VLLM)
        self.assertTrue(was_rerouted)

    def test_registry_raises_circuit_open_error_when_all_tiers_open(self) -> None:
        clock = FakeClock()
        registry = CircuitBreakerRegistry(failure_threshold=1, recovery_cooldown_s=30.0, clock=clock)
        for tier in ModelTier:
            registry.get(tier).record_failure("global_network_partition")

        with self.assertRaises(CircuitOpenError):
            registry.resolve_available_tier(preferred=ModelTier.GEMINI_2_5_PRO)


if __name__ == "__main__":
    unittest.main()
