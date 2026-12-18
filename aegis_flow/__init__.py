"""Aegis-Flow: Deterministic Multi-Agent Async DAG Runtime, Semantic Router & Telemetry."""

from aegis_flow.circuit_breaker import (
    CircuitBreaker,
    CircuitBreakerRegistry,
    CircuitOpenError,
    CircuitState,
)
from aegis_flow.engine import (
    BudgetExceededError,
    CycleDetectedError,
    DAGRuntime,
    DeterministicAgentExecutor,
    ExecutorOutput,
    FaultInjectionConfig,
    RateLimitError,
    WorkflowExecutionError,
)
from aegis_flow.models import (
    MODEL_CATALOG,
    AgentNode,
    CheckpointSnapshot,
    DAGEdge,
    ExecutionContext,
    ModelSpec,
    ModelTier,
    NodeStatus,
    RoutingDecision,
    SpanRecord,
    WorkflowResult,
)
from aegis_flow.presets import WorkflowPreset, get_workflow_presets
from aegis_flow.router import SemanticModelRouter
from aegis_flow.telemetry import CriticalPathResult, TelemetryBuilder

__version__ = "1.0.0"

__all__ = [
    "MODEL_CATALOG",
    "AgentNode",
    "BudgetExceededError",
    "CheckpointSnapshot",
    "CircuitBreaker",
    "CircuitBreakerRegistry",
    "CircuitOpenError",
    "CircuitState",
    "CriticalPathResult",
    "CycleDetectedError",
    "DAGEdge",
    "DAGRuntime",
    "DeterministicAgentExecutor",
    "ExecutionContext",
    "ExecutorOutput",
    "FaultInjectionConfig",
    "ModelSpec",
    "ModelTier",
    "NodeStatus",
    "RateLimitError",
    "RoutingDecision",
    "SemanticModelRouter",
    "SpanRecord",
    "TelemetryBuilder",
    "WorkflowExecutionError",
    "WorkflowPreset",
    "WorkflowResult",
    "get_workflow_presets",
]
