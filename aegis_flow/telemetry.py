"""OpenTelemetry-compatible trace builder, critical path solver, and cost analyzer."""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Any, Dict, List, Set, Tuple

from aegis_flow.models import (
    MODEL_CATALOG,
    AgentNode,
    DAGEdge,
    ModelTier,
    NodeStatus,
    SpanRecord,
)


@dataclass
class CriticalPathResult:
    """Computed critical path metrics across an executed DAG run."""

    critical_path_ms: float
    critical_path_nodes: List[str]
    sequential_sum_ms: float
    parallel_speedup: float


class TelemetryBuilder:
    """Builds OpenTelemetry trace payloads, critical path highlights, and cost breakdowns."""

    SERVICE_NAME = "aegis-flow-runtime"
    SERVICE_VERSION = "1.0.0"

    @staticmethod
    def calculate_critical_path(
        nodes: List[AgentNode],
        edges: List[DAGEdge],
        spans: List[SpanRecord],
        wall_clock_ms: float,
    ) -> CriticalPathResult:
        """Solve longest-duration path over the executed DAG via topological DP.

        Also mutates `span.on_critical_path = True` for spans belonging to the bottleneck chain.
        """
        active_statuses = {
            NodeStatus.SUCCEEDED,
            NodeStatus.FALLBACK_REROUTED,
            NodeStatus.FAILED,
        }
        duration_by_node: Dict[str, float] = {}
        for span in spans:
            if span.status in active_statuses:
                duration_by_node[span.node_id] = max(0.0, span.duration_ms)
            else:
                duration_by_node.setdefault(span.node_id, 0.0)

        node_ids: Set[str] = {n.node_id for n in nodes}
        adj: Dict[str, List[str]] = defaultdict(list)
        in_degree: Dict[str, int] = {nid: 0 for nid in node_ids}
        parents: Dict[str, List[str]] = defaultdict(list)

        for edge in edges:
            if edge.source in node_ids and edge.target in node_ids:
                adj[edge.source].append(edge.target)
                parents[edge.target].append(edge.source)
                in_degree[edge.target] += 1

        queue: deque[str] = deque(sorted(nid for nid, deg in in_degree.items() if deg == 0))
        topo_order: List[str] = []
        while queue:
            curr = queue.popleft()
            topo_order.append(curr)
            for nxt in sorted(adj[curr]):
                in_degree[nxt] -= 1
                if in_degree[nxt] == 0:
                    queue.append(nxt)

        dist: Dict[str, float] = {}
        predecessor: Dict[str, str] = {}

        for nid in topo_order:
            own_dur = duration_by_node.get(nid, 0.0)
            best_parent_dist = 0.0
            best_parent: str | None = None
            for p in parents[nid]:
                p_dist = dist.get(p, 0.0)
                if best_parent is None or p_dist > best_parent_dist:
                    best_parent_dist = p_dist
                    best_parent = p
            dist[nid] = own_dur + best_parent_dist
            if best_parent is not None and best_parent_dist > 0:
                predecessor[nid] = best_parent

        executed_nodes = [nid for nid in topo_order if duration_by_node.get(nid, 0.0) > 0]
        if not executed_nodes:
            critical_nodes: List[str] = []
            critical_ms = 0.0
        else:
            terminal = max(executed_nodes, key=lambda nid: dist.get(nid, 0.0))
            critical_ms = round(dist[terminal], 3)
            chain: List[str] = []
            cursor: str | None = terminal
            while cursor is not None:
                if duration_by_node.get(cursor, 0.0) > 0:
                    chain.append(cursor)
                cursor = predecessor.get(cursor)
            critical_nodes = list(reversed(chain))

        critical_set = set(critical_nodes)
        for span in spans:
            span.on_critical_path = span.node_id in critical_set

        sequential_sum_ms = round(
            sum(s.duration_ms for s in spans if s.status in active_statuses),
            3,
        )
        effective_wall = max(wall_clock_ms, 0.001)
        if sequential_sum_ms <= 0:
            speedup = 1.0
        else:
            speedup = round(sequential_sum_ms / effective_wall, 3)

        return CriticalPathResult(
            critical_path_ms=critical_ms,
            critical_path_nodes=critical_nodes,
            sequential_sum_ms=sequential_sum_ms,
            parallel_speedup=speedup,
        )

    @staticmethod
    def compute_cost_breakdown(
        spans: List[SpanRecord],
        frontier_baseline_tier: ModelTier = ModelTier.CLAUDE_3_7_SONNET,
    ) -> Tuple[float, float, float, Dict[str, Dict[str, Any]]]:
        """Compute actual spend, static frontier baseline spend, savings %, and per-tier breakdown."""
        baseline_spec = MODEL_CATALOG[frontier_baseline_tier]
        actual_total = 0.0
        baseline_total = 0.0
        by_model: Dict[str, Dict[str, Any]] = {}

        for span in spans:
            actual_total += span.cost_usd
            if span.input_tokens > 0 or span.output_tokens > 0:
                baseline_total += baseline_spec.estimate_cost_usd(
                    span.input_tokens, span.output_tokens
                )
            tier_key = span.model_executed
            bucket = by_model.setdefault(
                tier_key,
                {
                    "span_count": 0,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cost_usd": 0.0,
                    "total_duration_ms": 0.0,
                },
            )
            bucket["span_count"] += 1
            bucket["input_tokens"] += span.input_tokens
            bucket["output_tokens"] += span.output_tokens
            bucket["cost_usd"] = round(bucket["cost_usd"] + span.cost_usd, 8)
            bucket["total_duration_ms"] = round(
                bucket["total_duration_ms"] + span.duration_ms, 3
            )

        actual_total = round(actual_total, 8)
        baseline_total = round(baseline_total, 8)
        if baseline_total > 0:
            savings_pct = round(max(0.0, (1.0 - (actual_total / baseline_total)) * 100.0), 2)
        else:
            savings_pct = 0.0

        return actual_total, baseline_total, savings_pct, by_model

    @classmethod
    def export_otel_json(
        cls,
        workflow_id: str,
        run_id: str,
        trace_id: str,
        root_span_id: str,
        wall_clock_ms: float,
        critical_path: CriticalPathResult,
        spans: List[SpanRecord],
        cost_by_model: Dict[str, Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Export an OpenTelemetry OTLP-compatible JSON trace structure."""
        base_unix_ns = 1_735_000_000_000_000_000  # Deterministic epoch anchor for reproducible diffs

        otlp_spans: List[Dict[str, Any]] = [
            {
                "traceId": trace_id,
                "spanId": root_span_id,
                "parentSpanId": "",
                "name": f"workflow.{workflow_id}",
                "kind": "SPAN_KIND_INTERNAL",
                "startTimeUnixNano": str(base_unix_ns),
                "endTimeUnixNano": str(base_unix_ns + int(wall_clock_ms * 1_000_000)),
                "status": {"code": "STATUS_CODE_OK"},
                "attributes": [
                    {"key": "aegis.workflow_id", "value": {"stringValue": workflow_id}},
                    {"key": "aegis.run_id", "value": {"stringValue": run_id}},
                    {
                        "key": "aegis.parallel_speedup",
                        "value": {"doubleValue": critical_path.parallel_speedup},
                    },
                    {
                        "key": "aegis.critical_path_ms",
                        "value": {"doubleValue": critical_path.critical_path_ms},
                    },
                ],
            }
        ]

        for span in sorted(spans, key=lambda s: (s.start_offset_ms, s.node_id)):
            start_ns = base_unix_ns + int(span.start_offset_ms * 1_000_000)
            end_ns = base_unix_ns + int(span.end_offset_ms * 1_000_000)
            status_ok = span.status in (
                NodeStatus.SUCCEEDED,
                NodeStatus.FALLBACK_REROUTED,
                NodeStatus.SKIPPED,
            )
            otlp_spans.append(
                {
                    "traceId": span.trace_id,
                    "spanId": span.span_id,
                    "parentSpanId": span.parent_span_id or root_span_id,
                    "name": f"agent.{span.node_id}",
                    "kind": "SPAN_KIND_CLIENT",
                    "startTimeUnixNano": str(start_ns),
                    "endTimeUnixNano": str(end_ns),
                    "durationMs": span.duration_ms,
                    "status": {
                        "code": "STATUS_CODE_OK" if status_ok else "STATUS_CODE_ERROR",
                        "message": span.error or "",
                    },
                    "attributes": [
                        {"key": "gen_ai.system", "value": {"stringValue": "aegis-flow"}},
                        {
                            "key": "gen_ai.request.model",
                            "value": {"stringValue": span.model_requested},
                        },
                        {
                            "key": "gen_ai.response.model",
                            "value": {"stringValue": span.model_executed},
                        },
                        {
                            "key": "gen_ai.usage.input_tokens",
                            "value": {"intValue": span.input_tokens},
                        },
                        {
                            "key": "gen_ai.usage.output_tokens",
                            "value": {"intValue": span.output_tokens},
                        },
                        {"key": "aegis.cost_usd", "value": {"doubleValue": span.cost_usd}},
                        {
                            "key": "aegis.fallback_used",
                            "value": {"boolValue": span.fallback_used},
                        },
                        {
                            "key": "aegis.on_critical_path",
                            "value": {"boolValue": span.on_critical_path},
                        },
                        {
                            "key": "aegis.attempt_count",
                            "value": {"intValue": span.attempt_count},
                        },
                        {
                            "key": "aegis.circuit_state",
                            "value": {"stringValue": span.circuit_state},
                        },
                    ],
                }
            )

        return {
            "resourceSpans": [
                {
                    "resource": {
                        "attributes": [
                            {
                                "key": "service.name",
                                "value": {"stringValue": cls.SERVICE_NAME},
                            },
                            {
                                "key": "service.version",
                                "value": {"stringValue": cls.SERVICE_VERSION},
                            },
                        ]
                    },
                    "scopeSpans": [
                        {
                            "scope": {"name": "aegis_flow.telemetry", "version": cls.SERVICE_VERSION},
                            "spans": otlp_spans,
                        }
                    ],
                }
            ],
            "summary": {
                "wall_clock_ms": round(wall_clock_ms, 3),
                "sequential_sum_ms": critical_path.sequential_sum_ms,
                "parallel_speedup": critical_path.parallel_speedup,
                "critical_path_ms": critical_path.critical_path_ms,
                "critical_path_nodes": critical_path.critical_path_nodes,
                "cost_by_model": cost_by_model,
            },
        }
