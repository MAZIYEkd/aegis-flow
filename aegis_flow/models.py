"""Core domain models for Aegis-Flow deterministic multi-agent DAG execution."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ModelTier(str, Enum):
    """Supported model execution tiers across cloud frontier and local vLLM runtimes."""

    LOCAL_QWEN_VLLM = "local-qwen-vllm"
    GEMINI_2_5_FLASH = "gemini-2.5-flash"
    GEMINI_2_5_PRO = "gemini-2.5-pro"
    CLAUDE_3_7_SONNET = "claude-3.7-sonnet"


class NodeStatus(str, Enum):
    """Execution lifecycle status for a DAG agent node."""

    IDLE = "IDLE"
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    FALLBACK_REROUTED = "FALLBACK_REROUTED"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"
    CIRCUIT_OPEN = "CIRCUIT_OPEN"
    BUDGET_HALTED = "BUDGET_HALTED"


@dataclass(frozen=True)
class ModelSpec:
    """Static capability, latency, and pricing profile for a model tier."""

    tier: ModelTier
    provider: str
    input_cost_per_1m_usd: float
    output_cost_per_1m_usd: float
    typical_latency_ms: float
    reasoning_capability: float  # Normalized [0.0, 1.0]
    supports_tool_schema: bool
    rank: int  # 0 = lowest cost/fastest, 3 = highest frontier tier

    def estimate_cost_usd(self, input_tokens: int, output_tokens: int) -> float:
        """Compute exact USD cost for a given token footprint."""
        in_cost = (max(0, input_tokens) / 1_000_000.0) * self.input_cost_per_1m_usd
        out_cost = (max(0, output_tokens) / 1_000_000.0) * self.output_cost_per_1m_usd
        return round(in_cost + out_cost, 8)


MODEL_CATALOG: Dict[ModelTier, ModelSpec] = {
    ModelTier.LOCAL_QWEN_VLLM: ModelSpec(
        tier=ModelTier.LOCAL_QWEN_VLLM,
        provider="local-vllm",
        input_cost_per_1m_usd=0.05,
        output_cost_per_1m_usd=0.12,
        typical_latency_ms=34.0,
        reasoning_capability=0.66,
        supports_tool_schema=True,
        rank=0,
    ),
    ModelTier.GEMINI_2_5_FLASH: ModelSpec(
        tier=ModelTier.GEMINI_2_5_FLASH,
        provider="google",
        input_cost_per_1m_usd=0.15,
        output_cost_per_1m_usd=0.60,
        typical_latency_ms=62.0,
        reasoning_capability=0.84,
        supports_tool_schema=True,
        rank=1,
    ),
    ModelTier.GEMINI_2_5_PRO: ModelSpec(
        tier=ModelTier.GEMINI_2_5_PRO,
        provider="google",
        input_cost_per_1m_usd=1.25,
        output_cost_per_1m_usd=5.00,
        typical_latency_ms=138.0,
        reasoning_capability=0.96,
        supports_tool_schema=True,
        rank=2,
    ),
    ModelTier.CLAUDE_3_7_SONNET: ModelSpec(
        tier=ModelTier.CLAUDE_3_7_SONNET,
        provider="anthropic",
        input_cost_per_1m_usd=3.00,
        output_cost_per_1m_usd=15.00,
        typical_latency_ms=168.0,
        reasoning_capability=0.98,
        supports_tool_schema=True,
        rank=3,
    ),
}


class AgentNode(BaseModel):
    """Declarative specification of an agent node inside an Aegis-Flow DAG."""

    model_config = ConfigDict(extra="forbid")

    node_id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    role: str = Field(default="specialist")
    prompt_template: str = Field(..., min_length=1)
    preferred_model: Optional[ModelTier] = None
    requires_tool_schema: bool = False
    strict_latency_sla_ms: Optional[float] = Field(default=None, gt=0)
    timeout_ms: float = Field(default=2500.0, gt=0)
    max_retries: int = Field(default=2, ge=0, le=8)
    base_backoff_ms: float = Field(default=20.0, ge=0)
    estimated_input_tokens: int = Field(default=650, ge=1)
    estimated_output_tokens: int = Field(default=380, ge=1)
    metadata: Dict[str, Any] = Field(default_factory=dict)


class DAGEdge(BaseModel):
    """Directed dependency edge between two AgentNodes with optional branch predicate."""

    model_config = ConfigDict(extra="forbid")

    source: str = Field(..., min_length=1)
    target: str = Field(..., min_length=1)
    condition_key: Optional[str] = None
    expected_value: Optional[Any] = None
    label: Optional[str] = None


class SpanRecord(BaseModel):
    """OpenTelemetry-compatible execution span captured for every DAG node invocation."""

    model_config = ConfigDict(extra="forbid", protected_namespaces=())

    trace_id: str
    span_id: str
    parent_span_id: Optional[str] = None
    node_id: str
    node_name: str
    status: NodeStatus
    model_requested: str
    model_executed: str
    fallback_used: bool = False
    circuit_state: str = "CLOSED"
    start_offset_ms: float
    end_offset_ms: float
    duration_ms: float
    attempt_count: int = 1
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    on_critical_path: bool = False
    error: Optional[str] = None
    attributes: Dict[str, Any] = Field(default_factory=dict)


class ExecutionContext(BaseModel):
    """Mutable shared blackboard and budget accounting context for a workflow run."""

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    run_id: str
    trace_id: str
    budget_limit_usd: float = Field(default=0.10, gt=0)
    spent_usd: float = 0.0
    total_input_tokens: int = 0
    total_output_tokens: int = 0
    state: Dict[str, Any] = Field(default_factory=dict)
    node_outputs: Dict[str, Any] = Field(default_factory=dict)
    completed_nodes: List[str] = Field(default_factory=list)
    skipped_nodes: List[str] = Field(default_factory=list)
    seed: int = 42

    @property
    def remaining_budget_usd(self) -> float:
        return max(0.0, round(self.budget_limit_usd - self.spent_usd, 8))

    def compute_state_hash(self) -> str:
        """Compute deterministic SHA-256 digest of execution state for replay verification."""
        canonical_payload = {
            "workflow_id": self.workflow_id,
            "completed_nodes": sorted(self.completed_nodes),
            "skipped_nodes": sorted(self.skipped_nodes),
            "state": self.state,
            "node_outputs": self.node_outputs,
            "spent_usd": round(self.spent_usd, 8),
            "total_input_tokens": self.total_input_tokens,
            "total_output_tokens": self.total_output_tokens,
        }
        encoded = json.dumps(canonical_payload, sort_keys=True, default=str).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()


class CheckpointSnapshot(BaseModel):
    """Serializable deterministic checkpoint enabling fault-tolerant workflow replay."""

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    run_id: str
    trace_id: str
    completed_nodes: List[str]
    skipped_nodes: List[str]
    state: Dict[str, Any]
    node_outputs: Dict[str, Any]
    spent_usd: float
    total_input_tokens: int
    total_output_tokens: int
    spans: List[SpanRecord]
    state_hash: str


class RoutingDecision(BaseModel):
    """Structured explanation emitted by SemanticModelRouter for model tier selection."""

    model_config = ConfigDict(extra="forbid")

    selected_model: ModelTier
    complexity_score: float
    reasoning_depth_score: float
    token_scale_score: float
    estimated_cost_usd: float
    estimated_latency_ms: float
    budget_pressure: float
    fallback_chain: List[ModelTier]
    candidate_scores: Dict[str, float]
    rationale: str


class WorkflowResult(BaseModel):
    """Terminal result and full telemetry package produced by DAGRuntime.execute."""

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    run_id: str
    trace_id: str
    status: str  # SUCCEEDED | BUDGET_EXCEEDED | FAILED
    wall_clock_ms: float
    sequential_sum_ms: float
    parallel_speedup: float
    critical_path_ms: float
    critical_path_nodes: List[str]
    total_cost_usd: float
    frontier_baseline_cost_usd: float
    cost_savings_pct: float
    budget_limit_usd: float
    total_input_tokens: int
    total_output_tokens: int
    total_tokens: int
    fallback_reroutes: int
    circuit_trips: int
    replayed_from_checkpoint_nodes: int = 0
    node_outputs: Dict[str, Any]
    spans: List[SpanRecord]
    checkpoint: CheckpointSnapshot
    otel_trace: Dict[str, Any]
