"""Three-state Circuit Breaker with automatic model tier promotion and demotion."""

from __future__ import annotations

import time
from enum import Enum
from typing import Callable, Dict, List, Optional, Tuple

from aegis_flow.models import MODEL_CATALOG, ModelTier


class CircuitState(str, Enum):
    """Finite state machine states for provider/model health isolation."""

    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


class CircuitOpenError(RuntimeError):
    """Raised when all candidate model tiers have open circuits."""


class CircuitBreaker:
    """Three-state (`CLOSED` -> `OPEN` -> `HALF_OPEN` -> `CLOSED`) circuit breaker.

    Protects multi-agent workflows against cascading rate limits (HTTP 429),
    provider outages, and latency spikes while allowing controlled recovery probes.
    """

    def __init__(
        self,
        name: str,
        failure_threshold: int = 3,
        recovery_cooldown_s: float = 5.0,
        half_open_max_probes: int = 1,
        success_threshold: int = 1,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if failure_threshold < 1:
            raise ValueError("failure_threshold must be >= 1")
        if recovery_cooldown_s < 0:
            raise ValueError("recovery_cooldown_s must be >= 0")
        if half_open_max_probes < 1:
            raise ValueError("half_open_max_probes must be >= 1")
        if success_threshold < 1:
            raise ValueError("success_threshold must be >= 1")

        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_cooldown_s = recovery_cooldown_s
        self.half_open_max_probes = half_open_max_probes
        self.success_threshold = success_threshold
        self._clock = clock

        self._state: CircuitState = CircuitState.CLOSED
        self._failure_count: int = 0
        self._half_open_successes: int = 0
        self._half_open_in_flight: int = 0
        self._last_failure_time: Optional[float] = None
        self._total_trips: int = 0
        self._last_error: Optional[str] = None

    @property
    def state(self) -> CircuitState:
        """Return live state, automatically advancing OPEN -> HALF_OPEN after cooldown."""
        if (
            self._state == CircuitState.OPEN
            and self._last_failure_time is not None
            and (self._clock() - self._last_failure_time) >= self.recovery_cooldown_s
        ):
            self._state = CircuitState.HALF_OPEN
            self._half_open_successes = 0
            self._half_open_in_flight = 0
        return self._state

    @property
    def failure_count(self) -> int:
        return self._failure_count

    @property
    def total_trips(self) -> int:
        return self._total_trips

    @property
    def last_error(self) -> Optional[str]:
        return self._last_error

    def allow_request(self) -> bool:
        """Check whether an execution attempt may proceed through this circuit."""
        current = self.state
        if current == CircuitState.CLOSED:
            return True
        if current == CircuitState.OPEN:
            return False
        # HALF_OPEN: permit bounded probe concurrency
        if self._half_open_in_flight < self.half_open_max_probes:
            self._half_open_in_flight += 1
            return True
        return False

    def record_success(self) -> None:
        """Record a healthy model invocation and close circuit if probe succeeded."""
        current = self.state
        if current == CircuitState.HALF_OPEN:
            self._half_open_in_flight = max(0, self._half_open_in_flight - 1)
            self._half_open_successes += 1
            if self._half_open_successes >= self.success_threshold:
                self._state = CircuitState.CLOSED
                self._failure_count = 0
                self._half_open_successes = 0
                self._half_open_in_flight = 0
                self._last_error = None
        else:
            self._state = CircuitState.CLOSED
            self._failure_count = 0
            self._last_error = None

    def record_failure(self, reason: str = "provider_error") -> None:
        """Record a timeout or rate-limit failure, tripping OPEN if threshold is met."""
        now = self._clock()
        current = self.state
        self._last_failure_time = now
        self._last_error = reason

        if current == CircuitState.HALF_OPEN:
            self._half_open_in_flight = 0
            self._half_open_successes = 0
            self._state = CircuitState.OPEN
            self._total_trips += 1
            return

        self._failure_count += 1
        if current == CircuitState.CLOSED and self._failure_count >= self.failure_threshold:
            self._state = CircuitState.OPEN
            self._total_trips += 1

    def reset(self) -> None:
        """Reset breaker back to pristine CLOSED state."""
        self._state = CircuitState.CLOSED
        self._failure_count = 0
        self._half_open_successes = 0
        self._half_open_in_flight = 0
        self._last_failure_time = None
        self._last_error = None

    def snapshot(self) -> Dict[str, object]:
        """Return diagnostic dictionary for telemetry and API health inspection."""
        return {
            "name": self.name,
            "state": self.state.value,
            "failure_count": self._failure_count,
            "failure_threshold": self.failure_threshold,
            "recovery_cooldown_s": self.recovery_cooldown_s,
            "total_trips": self._total_trips,
            "last_error": self._last_error,
        }


# Ordered failover chains encoding cross-provider promotion and graceful cost demotion
DEFAULT_FALLBACK_CHAINS: Dict[ModelTier, List[ModelTier]] = {
    ModelTier.CLAUDE_3_7_SONNET: [
        ModelTier.GEMINI_2_5_PRO,
        ModelTier.GEMINI_2_5_FLASH,
        ModelTier.LOCAL_QWEN_VLLM,
    ],
    ModelTier.GEMINI_2_5_PRO: [
        ModelTier.GEMINI_2_5_FLASH,
        ModelTier.CLAUDE_3_7_SONNET,
        ModelTier.LOCAL_QWEN_VLLM,
    ],
    ModelTier.GEMINI_2_5_FLASH: [
        ModelTier.LOCAL_QWEN_VLLM,
        ModelTier.GEMINI_2_5_PRO,
        ModelTier.CLAUDE_3_7_SONNET,
    ],
    ModelTier.LOCAL_QWEN_VLLM: [
        ModelTier.GEMINI_2_5_FLASH,
        ModelTier.GEMINI_2_5_PRO,
        ModelTier.CLAUDE_3_7_SONNET,
    ],
}


class CircuitBreakerRegistry:
    """Coordinates per-model circuit breakers and automatic tier promotion/demotion."""

    def __init__(
        self,
        failure_threshold: int = 3,
        recovery_cooldown_s: float = 5.0,
        half_open_max_probes: int = 1,
        success_threshold: int = 1,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._breakers: Dict[ModelTier, CircuitBreaker] = {
            tier: CircuitBreaker(
                name=tier.value,
                failure_threshold=failure_threshold,
                recovery_cooldown_s=recovery_cooldown_s,
                half_open_max_probes=half_open_max_probes,
                success_threshold=success_threshold,
                clock=clock,
            )
            for tier in ModelTier
        }

    def get(self, tier: ModelTier) -> CircuitBreaker:
        return self._breakers[tier]

    def total_trips(self) -> int:
        return sum(b.total_trips for b in self._breakers.values())

    def snapshot_all(self) -> Dict[str, Dict[str, object]]:
        return {tier.value: breaker.snapshot() for tier, breaker in self._breakers.items()}

    def reset_all(self) -> None:
        for breaker in self._breakers.values():
            breaker.reset()

    def build_fallback_order(
        self,
        preferred: ModelTier,
        allow_promotion: bool = True,
        prefer_promotion: bool = False,
    ) -> List[ModelTier]:
        """Construct ordered failover candidates supporting tier promotion or demotion."""
        preferred_rank = MODEL_CATALOG[preferred].rank
        chain = list(DEFAULT_FALLBACK_CHAINS[preferred])

        if not allow_promotion:
            chain = [t for t in chain if MODEL_CATALOG[t].rank <= preferred_rank]
        elif prefer_promotion:
            promoted = sorted(
                [t for t in chain if MODEL_CATALOG[t].rank > preferred_rank],
                key=lambda t: MODEL_CATALOG[t].rank,
            )
            demoted = sorted(
                [t for t in chain if MODEL_CATALOG[t].rank <= preferred_rank],
                key=lambda t: MODEL_CATALOG[t].rank,
                reverse=True,
            )
            chain = promoted + demoted

        return [preferred] + chain

    def resolve_available_tier(
        self,
        preferred: ModelTier,
        allow_promotion: bool = True,
        prefer_promotion: bool = False,
        max_cost_usd: Optional[float] = None,
        estimated_input_tokens: int = 600,
        estimated_output_tokens: int = 350,
        exclude_tiers: Optional[set[ModelTier]] = None,
    ) -> Tuple[ModelTier, bool, str]:
        """Select the highest-priority model tier with an available circuit within budget.

        Returns:
            Tuple of `(selected_tier, fallback_used, preferred_circuit_state)`.
        """
        preferred_breaker = self._breakers[preferred]
        preferred_state_before = preferred_breaker.state.value
        excluded = exclude_tiers or set()

        candidates = self.build_fallback_order(
            preferred=preferred,
            allow_promotion=allow_promotion,
            prefer_promotion=prefer_promotion,
        )

        budget_filtered: List[ModelTier] = []
        for candidate in candidates:
            if candidate in excluded:
                continue
            if max_cost_usd is not None:
                est_cost = MODEL_CATALOG[candidate].estimate_cost_usd(
                    estimated_input_tokens, estimated_output_tokens
                )
                # Always preserve LOCAL_QWEN_VLLM as floor candidate if it fits total budget
                if est_cost > max_cost_usd and candidate != ModelTier.LOCAL_QWEN_VLLM:
                    continue
            budget_filtered.append(candidate)

        non_excluded_candidates = [c for c in candidates if c not in excluded]
        search_order = (
            budget_filtered
            if budget_filtered
            else (non_excluded_candidates if non_excluded_candidates else candidates)
        )
        for idx, candidate in enumerate(search_order):
            breaker = self._breakers[candidate]
            if breaker.allow_request():
                was_rerouted = candidate != preferred or idx > 0
                return candidate, was_rerouted, preferred_state_before

        raise CircuitOpenError(
            f"All candidate model circuits are OPEN (preferred={preferred.value})."
        )
