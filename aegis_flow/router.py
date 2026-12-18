"""Semantic Complexity & Budget-Aware Model Router across cloud and local LLM tiers."""

from __future__ import annotations

import re
from typing import Dict, List, Optional

from aegis_flow.circuit_breaker import CircuitBreakerRegistry, CircuitState
from aegis_flow.models import MODEL_CATALOG, AgentNode, ModelTier, RoutingDecision

HIGH_REASONING_MARKERS = (
    "prove",
    "synthesize",
    "root-cause",
    "root cause",
    "security",
    "vulnerability",
    "exploit",
    "architecture",
    "contradiction",
    "counterfactual",
    "formal",
    "audit",
    "hypothesis",
    "multi-step",
    "critical",
    "verdict",
    "trade-off",
    "causal",
)

MEDIUM_REASONING_MARKERS = (
    "analyze",
    "compare",
    "verify",
    "correlate",
    "investigate",
    "summarize",
    "extract",
    "classify",
    "anomaly",
    "citation",
    "triage",
    "diff",
)


class SemanticModelRouter:
    """Scores prompt complexity, SLA constraints, and USD budget pressure to select a ModelTier.

    Evaluates across:
      1. Token footprint (`estimated_input_tokens` + `estimated_output_tokens` + prompt length)
      2. Reasoning depth indicators (causal/security/synthesis markers & structural steps)
      3. Tool-use / structured JSON schema requirement (`requires_tool_schema`)
      4. Strict latency SLA (`strict_latency_sla_ms`)
      5. Remaining workflow USD budget & pending node count
    """

    def __init__(
        self,
        circuit_registry: Optional[CircuitBreakerRegistry] = None,
    ) -> None:
        self.circuit_registry = circuit_registry

    @staticmethod
    def score_reasoning_depth(prompt: str, role: str = "") -> float:
        """Compute normalized reasoning depth score in [0.0, 1.0] from lexical and structural signals."""
        combined = f"{role} {prompt}".lower()
        high_hits = sum(1 for kw in HIGH_REASONING_MARKERS if kw in combined)
        med_hits = sum(1 for kw in MEDIUM_REASONING_MARKERS if kw in combined)

        # Structural indicators: numbered steps, code blocks, conditional clauses
        step_markers = len(re.findall(r"(?:\bstep\s+\d+|\d+\)|\n-\s+)", combined))
        code_blocks = combined.count("```") // 2

        raw = (high_hits * 0.22) + (med_hits * 0.09) + (step_markers * 0.06) + (code_blocks * 0.12)
        return round(min(1.0, max(0.08, raw)), 4)

    @staticmethod
    def score_token_scale(input_tokens: int, output_tokens: int) -> float:
        """Normalize total token footprint into [0.0, 1.0]."""
        total = max(1, input_tokens + output_tokens)
        # 400 tokens -> ~0.10, 2000 tokens -> ~0.50, 4000+ tokens -> 1.0
        return round(min(1.0, total / 4000.0), 4)

    def route_node(
        self,
        node: AgentNode,
        remaining_budget_usd: float,
        remaining_nodes_count: int = 1,
    ) -> RoutingDecision:
        """Decide optimal ModelTier for an AgentNode under active budget and SLA constraints."""
        return self.decide(
            prompt=node.prompt_template,
            role=node.role,
            estimated_input_tokens=node.estimated_input_tokens,
            estimated_output_tokens=node.estimated_output_tokens,
            requires_tool_schema=node.requires_tool_schema,
            strict_latency_sla_ms=node.strict_latency_sla_ms,
            remaining_budget_usd=remaining_budget_usd,
            remaining_nodes_count=remaining_nodes_count,
            preferred_model=node.preferred_model,
        )

    def decide(
        self,
        prompt: str,
        role: str = "specialist",
        estimated_input_tokens: Optional[int] = None,
        estimated_output_tokens: int = 380,
        requires_tool_schema: bool = False,
        strict_latency_sla_ms: Optional[float] = None,
        remaining_budget_usd: float = 0.05,
        remaining_nodes_count: int = 1,
        preferred_model: Optional[ModelTier] = None,
    ) -> RoutingDecision:
        """Score all 4 model tiers and return a deterministic, explainable RoutingDecision."""
        approx_prompt_tokens = max(64, int(len(prompt.split()) * 1.45))
        in_tokens = estimated_input_tokens if estimated_input_tokens is not None else approx_prompt_tokens
        out_tokens = max(32, estimated_output_tokens)

        reasoning_score = self.score_reasoning_depth(prompt, role=role)
        token_score = self.score_token_scale(in_tokens, out_tokens)
        schema_bonus = 0.14 if requires_tool_schema else 0.0

        complexity_score = round(
            min(1.0, (0.62 * reasoning_score) + (0.24 * token_score) + schema_bonus),
            4,
        )

        # Fair-share per-node budget allocation with headroom for synthesis nodes
        pending = max(1, remaining_nodes_count)
        per_node_budget_share = max(0.0, remaining_budget_usd) / pending
        # Reference cost of frontier Claude Sonnet on this token load
        sonnet_cost = MODEL_CATALOG[ModelTier.CLAUDE_3_7_SONNET].estimate_cost_usd(in_tokens, out_tokens)
        budget_pressure = round(
            min(1.0, sonnet_cost / max(per_node_budget_share, 1e-7)),
            4,
        )

        candidate_scores: Dict[str, float] = {}
        rationale_notes: List[str] = []

        for tier, spec in MODEL_CATALOG.items():
            cost_usd = spec.estimate_cost_usd(in_tokens, out_tokens)

            # 1. Capability match: reward models meeting complexity demand without wasteful overkill
            capability_gap = spec.reasoning_capability - complexity_score
            if capability_gap >= 0:
                # Slight parsimony penalty for massively over-provisioning trivial tasks
                quality_utility = spec.reasoning_capability - (0.38 * capability_gap * (1.0 - complexity_score))
            else:
                # Steep penalty when model reasoning capability falls below task complexity
                quality_utility = spec.reasoning_capability + (1.45 * capability_gap)

            # 2. Tool schema reliability bonus
            tool_utility = 0.0
            if requires_tool_schema:
                if tier in (ModelTier.GEMINI_2_5_PRO, ModelTier.CLAUDE_3_7_SONNET):
                    tool_utility = 0.10
                elif tier == ModelTier.GEMINI_2_5_FLASH:
                    tool_utility = 0.07
                else:
                    tool_utility = -0.06  # Local small vLLM has lower strict complex schema fidelity

            # 3. Budget guardrail & cost pressure
            if cost_usd > remaining_budget_usd and tier != ModelTier.LOCAL_QWEN_VLLM:
                budget_penalty = 2.50  # Exceeds total remaining budget
            elif cost_usd > per_node_budget_share * 1.45 and tier != ModelTier.LOCAL_QWEN_VLLM:
                budget_penalty = 0.75 + (0.45 * budget_pressure)
            else:
                normalized_cost = cost_usd / max(sonnet_cost, 1e-8)
                budget_penalty = normalized_cost * (0.18 + 0.55 * budget_pressure)

            # 4. Strict latency SLA enforcement
            latency_penalty = 0.0
            if strict_latency_sla_ms is not None:
                if spec.typical_latency_ms > strict_latency_sla_ms:
                    overshoot_ratio = (spec.typical_latency_ms - strict_latency_sla_ms) / strict_latency_sla_ms
                    latency_penalty = 1.35 + overshoot_ratio
                else:
                    latency_penalty = 0.04 * (spec.typical_latency_ms / strict_latency_sla_ms)

            # 5. Optional preferred model affinity (soft bias when budget & SLA permit)
            preference_bonus = 0.08 if (preferred_model == tier and latency_penalty < 0.5 and budget_penalty < 0.7) else 0.0

            # 6. Live circuit breaker health penalty
            circuit_penalty = 0.0
            if self.circuit_registry is not None:
                c_state = self.circuit_registry.get(tier).state
                if c_state == CircuitState.OPEN:
                    circuit_penalty = 3.00
                elif c_state == CircuitState.HALF_OPEN:
                    circuit_penalty = 0.25

            score = round(
                quality_utility + tool_utility + preference_bonus - budget_penalty - latency_penalty - circuit_penalty,
                4,
            )
            candidate_scores[tier.value] = score

        ranked_tiers = sorted(
            MODEL_CATALOG.keys(),
            key=lambda t: (candidate_scores[t.value], -MODEL_CATALOG[t].rank),
            reverse=True,
        )
        selected = ranked_tiers[0]
        selected_spec = MODEL_CATALOG[selected]
        est_cost = selected_spec.estimate_cost_usd(in_tokens, out_tokens)

        if strict_latency_sla_ms is not None:
            rationale_notes.append(
                f"SLA<={strict_latency_sla_ms:.0f}ms matched {selected.value} (~{selected_spec.typical_latency_ms:.0f}ms)"
            )
        if budget_pressure >= 0.65:
            rationale_notes.append(
                f"high budget pressure ({budget_pressure:.2f}) steered away from expensive frontier tiers"
            )
        if requires_tool_schema:
            rationale_notes.append("enforced structured tool-schema capability")
        if self.circuit_registry is not None:
            open_tiers = [
                t.value for t in ModelTier if self.circuit_registry.get(t).state == CircuitState.OPEN
            ]
            if open_tiers:
                rationale_notes.append(f"bypassed OPEN circuits ({', '.join(open_tiers)})")

        rationale_notes.append(
            f"complexity={complexity_score:.2f} (reasoning={reasoning_score:.2f}, tokens={in_tokens + out_tokens}) -> {selected.value} (${est_cost:.6f})"
        )

        return RoutingDecision(
            selected_model=selected,
            complexity_score=complexity_score,
            reasoning_depth_score=reasoning_score,
            token_scale_score=token_score,
            estimated_cost_usd=est_cost,
            estimated_latency_ms=selected_spec.typical_latency_ms,
            budget_pressure=budget_pressure,
            fallback_chain=ranked_tiers[1:],
            candidate_scores=candidate_scores,
            rationale="; ".join(rationale_notes),
        )
