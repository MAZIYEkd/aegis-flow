"""FastAPI REST service exposing Aegis-Flow DAG execution, semantic routing, and presets."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field

from aegis_flow.circuit_breaker import CircuitBreakerRegistry
from aegis_flow.engine import (
    CycleDetectedError,
    DAGRuntime,
    DeterministicAgentExecutor,
    FaultInjectionConfig,
    WorkflowExecutionError,
)
from aegis_flow.models import (
    MODEL_CATALOG,
    AgentNode,
    DAGEdge,
    ModelTier,
    RoutingDecision,
    WorkflowResult,
)
from aegis_flow.presets import WorkflowPreset, get_workflow_presets
from aegis_flow.router import SemanticModelRouter

app = FastAPI(
    title="Aegis-Flow Control Plane API",
    version="1.0.0",
    description=(
        "Deterministic Multi-Agent Async DAG Runtime, Semantic Budget Router & "
        "OpenTelemetry Trace Studio API"
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

GLOBAL_CIRCUIT_REGISTRY = CircuitBreakerRegistry(
    failure_threshold=2,
    recovery_cooldown_s=4.0,
)
GLOBAL_ROUTER = SemanticModelRouter(circuit_registry=GLOBAL_CIRCUIT_REGISTRY)


class RouterDecideRequest(BaseModel):
    """Request payload for `POST /api/v1/router/decide`."""

    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(..., min_length=1)
    role: str = "specialist"
    estimated_input_tokens: Optional[int] = Field(default=None, ge=1)
    estimated_output_tokens: int = Field(default=380, ge=1)
    requires_tool_schema: bool = False
    strict_latency_sla_ms: Optional[float] = Field(default=None, gt=0)
    remaining_budget_usd: float = Field(default=0.05, gt=0)
    remaining_nodes_count: int = Field(default=1, ge=1)
    preferred_model: Optional[ModelTier] = None


class WorkflowExecuteRequest(BaseModel):
    """Request payload for `POST /api/v1/workflows/execute`."""

    model_config = ConfigDict(extra="forbid")

    preset_id: Optional[str] = None
    workflow_id: Optional[str] = None
    nodes: Optional[List[AgentNode]] = None
    edges: Optional[List[DAGEdge]] = None
    budget_limit_usd: float = Field(default=0.05, gt=0)
    seed: int = 42
    initial_state: Dict[str, Any] = Field(default_factory=dict)
    enable_circuit_breaker: bool = True
    enable_semantic_router: bool = True
    force_sequential: bool = False
    rate_limit_prob: float = Field(default=0.0, ge=0.0, le=1.0)
    timeout_spike_prob: float = Field(default=0.0, ge=0.0, le=1.0)
    latency_scale: float = Field(default=0.12, ge=0.0, le=5.0)


@app.get("/healthz")
async def healthz() -> Dict[str, Any]:
    """Liveness and circuit breaker diagnostic probe."""
    return {
        "status": "ok",
        "service": "aegis-flow",
        "version": "1.0.0",
        "supported_models": [
            {
                "tier": spec.tier.value,
                "provider": spec.provider,
                "input_cost_per_1m_usd": spec.input_cost_per_1m_usd,
                "output_cost_per_1m_usd": spec.output_cost_per_1m_usd,
                "typical_latency_ms": spec.typical_latency_ms,
                "reasoning_capability": spec.reasoning_capability,
            }
            for spec in MODEL_CATALOG.values()
        ],
        "circuits": GLOBAL_CIRCUIT_REGISTRY.snapshot_all(),
    }


@app.get("/api/v1/presets", response_model=List[WorkflowPreset])
async def list_presets() -> List[WorkflowPreset]:
    """Return built-in multi-agent DAG workflow presets."""
    return list(get_workflow_presets().values())


@app.post("/api/v1/router/decide", response_model=RoutingDecision)
async def decide_route(req: RouterDecideRequest) -> RoutingDecision:
    """Evaluate SemanticModelRouter across complexity, SLA, and budget dimensions."""
    return GLOBAL_ROUTER.decide(
        prompt=req.prompt,
        role=req.role,
        estimated_input_tokens=req.estimated_input_tokens,
        estimated_output_tokens=req.estimated_output_tokens,
        requires_tool_schema=req.requires_tool_schema,
        strict_latency_sla_ms=req.strict_latency_sla_ms,
        remaining_budget_usd=req.remaining_budget_usd,
        remaining_nodes_count=req.remaining_nodes_count,
        preferred_model=req.preferred_model,
    )


@app.post("/api/v1/workflows/execute", response_model=WorkflowResult)
async def execute_workflow(req: WorkflowExecuteRequest) -> WorkflowResult:
    """Execute a preset or custom multi-agent DAG workflow with optional chaos injection."""
    presets = get_workflow_presets()

    if req.preset_id:
        if req.preset_id not in presets:
            raise HTTPException(status_code=404, detail=f"Unknown preset_id '{req.preset_id}'")
        preset = presets[req.preset_id]
        workflow_id = req.workflow_id or preset.preset_id
        nodes = req.nodes if req.nodes is not None else preset.nodes
        edges = req.edges if req.edges is not None else preset.edges
    else:
        if not req.nodes:
            raise HTTPException(
                status_code=422,
                detail="Either 'preset_id' or a non-empty 'nodes' list must be provided.",
            )
        workflow_id = req.workflow_id or "custom-workflow"
        nodes = req.nodes
        edges = req.edges or []

    local_registry = CircuitBreakerRegistry(failure_threshold=2, recovery_cooldown_s=3.0)
    fault_cfg = FaultInjectionConfig(
        rate_limit_prob=req.rate_limit_prob,
        timeout_spike_prob=req.timeout_spike_prob,
        targeted_tiers={ModelTier.CLAUDE_3_7_SONNET, ModelTier.GEMINI_2_5_PRO},
        latency_scale=req.latency_scale,
    )
    runtime = DAGRuntime(
        executor=DeterministicAgentExecutor(fault_config=fault_cfg),
        circuit_registry=local_registry,
        enable_circuit_breaker=req.enable_circuit_breaker,
        enable_semantic_router=req.enable_semantic_router,
        force_sequential=req.force_sequential,
    )

    try:
        return await runtime.execute(
            workflow_id=workflow_id,
            nodes=nodes,
            edges=edges,
            initial_state=req.initial_state,
            budget_limit_usd=req.budget_limit_usd,
            seed=req.seed,
        )
    except CycleDetectedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except WorkflowExecutionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
