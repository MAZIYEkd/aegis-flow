"""Preset multi-agent DAG topologies for research, PR security review, and incident RCA."""

from __future__ import annotations

from typing import Dict, List

from pydantic import BaseModel, ConfigDict

from aegis_flow.models import AgentNode, DAGEdge, ModelTier


class WorkflowPreset(BaseModel):
    """Bundled multi-agent DAG preset definition."""

    model_config = ConfigDict(extra="forbid")

    preset_id: str
    title: str
    description: str
    default_budget_usd: float
    nodes: List[AgentNode]
    edges: List[DAGEdge]


def get_workflow_presets() -> Dict[str, WorkflowPreset]:
    """Return all built-in multi-agent DAG topologies."""
    deep_research = WorkflowPreset(
        preset_id="deep-research-verify",
        title="Autonomous Deep Research & Fact Verification DAG",
        description=(
            "7-node fan-out/fan-in research topology decomposing complex technical queries into "
            "parallel literature, primary web, and quantitative retrieval before cross-source "
            "contradiction checking, citation verification, and executive synthesis."
        ),
        default_budget_usd=0.045,
        nodes=[
            AgentNode(
                node_id="query_planner",
                name="Query Decomposer",
                role="planner",
                prompt_template=(
                    "Analyze user research objective and extract 3 orthogonal sub-hypotheses "
                    "with structured search schemas."
                ),
                requires_tool_schema=True,
                strict_latency_sla_ms=90.0,
                estimated_input_tokens=420,
                estimated_output_tokens=260,
            ),
            AgentNode(
                node_id="arxiv_retriever",
                name="ArXiv Literature Agent",
                role="retriever",
                prompt_template=(
                    "Extract peer-reviewed methodology claims and empirical ablation tables "
                    "from academic preprints."
                ),
                strict_latency_sla_ms=85.0,
                estimated_input_tokens=950,
                estimated_output_tokens=420,
            ),
            AgentNode(
                node_id="primary_web_retriever",
                name="Primary Source Web Agent",
                role="retriever",
                prompt_template=(
                    "Summarize official engineering RFCs, release benchmarks, and documentation."
                ),
                strict_latency_sla_ms=55.0,
                estimated_input_tokens=780,
                estimated_output_tokens=340,
            ),
            AgentNode(
                node_id="quant_metrics_agent",
                name="Quantitative Data Extractor",
                role="analyst",
                prompt_template=(
                    "Compare throughput, p99 latency, and cost-per-1M-token tables with JSON schema."
                ),
                requires_tool_schema=True,
                estimated_input_tokens=880,
                estimated_output_tokens=390,
            ),
            AgentNode(
                node_id="contradiction_auditor",
                name="Contradiction & Hallucination Auditor",
                role="verifier",
                prompt_template=(
                    "Perform multi-step causal contradiction audit across retrieved claims; "
                    "prove consistency or flag unsupported counterfactual assertions."
                ),
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                requires_tool_schema=True,
                estimated_input_tokens=1450,
                estimated_output_tokens=520,
            ),
            AgentNode(
                node_id="citation_verifier",
                name="Citation Provenance Verifier",
                role="verifier",
                prompt_template=(
                    "Verify exact inline citation anchors and filter low-confidence sources."
                ),
                strict_latency_sla_ms=80.0,
                estimated_input_tokens=820,
                estimated_output_tokens=280,
            ),
            AgentNode(
                node_id="executive_synthesizer",
                name="Executive Brief Synthesizer",
                role="synthesizer",
                prompt_template=(
                    "Synthesize verified findings, formal trade-off matrix, and architecture "
                    "verdict into an executive technical report."
                ),
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                estimated_input_tokens=1800,
                estimated_output_tokens=760,
            ),
        ],
        edges=[
            DAGEdge(source="query_planner", target="arxiv_retriever"),
            DAGEdge(source="query_planner", target="primary_web_retriever"),
            DAGEdge(source="query_planner", target="quant_metrics_agent"),
            DAGEdge(source="arxiv_retriever", target="contradiction_auditor"),
            DAGEdge(source="primary_web_retriever", target="contradiction_auditor"),
            DAGEdge(source="quant_metrics_agent", target="contradiction_auditor"),
            DAGEdge(source="arxiv_retriever", target="citation_verifier"),
            DAGEdge(source="primary_web_retriever", target="citation_verifier"),
            DAGEdge(source="contradiction_auditor", target="executive_synthesizer"),
            DAGEdge(source="citation_verifier", target="executive_synthesizer"),
        ],
    )

    pr_security = WorkflowPreset(
        preset_id="pr-security-review",
        title="Multi-Agent PR Security & Architecture Reviewer",
        description=(
            "6-node code review DAG parsing AST diffs and running SAST vulnerability scanning, "
            "secret/dependency auditing, and architectural boundary checks concurrently before "
            "exploitability triage and final PR merge verdict."
        ),
        default_budget_usd=0.040,
        nodes=[
            AgentNode(
                node_id="diff_ast_parser",
                name="Diff AST & Call-Graph Parser",
                role="parser",
                prompt_template="Extract modified symbols, taint sinks, and dependency deltas.",
                strict_latency_sla_ms=50.0,
                estimated_input_tokens=620,
                estimated_output_tokens=280,
            ),
            AgentNode(
                node_id="sast_scanner",
                name="SAST Vulnerability Auditor",
                role="security",
                prompt_template=(
                    "Audit AST diff for SQLi, SSRF, auth bypass, deserialization vulnerability, "
                    "and race-condition exploit vectors."
                ),
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                requires_tool_schema=True,
                estimated_input_tokens=1350,
                estimated_output_tokens=480,
            ),
            AgentNode(
                node_id="secret_dep_scanner",
                name="Secret & Supply-Chain Scanner",
                role="security",
                prompt_template="Classify entropy tokens, IAM keys, and CVE lockfile diffs.",
                strict_latency_sla_ms=75.0,
                estimated_input_tokens=700,
                estimated_output_tokens=260,
            ),
            AgentNode(
                node_id="arch_boundary_reviewer",
                name="Architecture Boundary Reviewer",
                role="architect",
                prompt_template=(
                    "Analyze clean-architecture layer violations, cyclic imports, and API "
                    "backward-compatibility trade-off invariants."
                ),
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                estimated_input_tokens=1150,
                estimated_output_tokens=430,
            ),
            AgentNode(
                node_id="exploit_triage",
                name="Exploitability Proof Triage",
                role="triage",
                prompt_template=(
                    "Prove reachability of flagged security sinks from untrusted ingress "
                    "and eliminate false-positive alerts."
                ),
                requires_tool_schema=True,
                estimated_input_tokens=1100,
                estimated_output_tokens=390,
            ),
            AgentNode(
                node_id="pr_verdict_synthesizer",
                name="PR Merge Verdict & Patch Generator",
                role="synthesizer",
                prompt_template=(
                    "Synthesize final critical security verdict, inline patch suggestions, "
                    "and merge blocking score."
                ),
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                requires_tool_schema=True,
                estimated_input_tokens=1500,
                estimated_output_tokens=610,
            ),
        ],
        edges=[
            DAGEdge(source="diff_ast_parser", target="sast_scanner"),
            DAGEdge(source="diff_ast_parser", target="secret_dep_scanner"),
            DAGEdge(source="diff_ast_parser", target="arch_boundary_reviewer"),
            DAGEdge(source="sast_scanner", target="exploit_triage"),
            DAGEdge(source="secret_dep_scanner", target="exploit_triage"),
            DAGEdge(source="exploit_triage", target="pr_verdict_synthesizer"),
            DAGEdge(source="arch_boundary_reviewer", target="pr_verdict_synthesizer"),
        ],
    )

    incident_rca = WorkflowPreset(
        preset_id="incident-rca-triage",
        title="Production Incident Root-Cause Triage DAG",
        description=(
            "6-node SRE incident response DAG correlating paging alerts across parallel "
            "metrics anomaly detection, distributed trace bottleneck analysis, and deployment "
            "diff inspection to rank root-cause hypotheses and generate a rollback runbook."
        ),
        default_budget_usd=0.038,
        nodes=[
            AgentNode(
                node_id="alert_correlator",
                name="Alert Storm Correlator",
                role="correlator",
                prompt_template="Cluster PagerDuty symptom alerts into blast-radius service graph.",
                strict_latency_sla_ms=52.0,
                estimated_input_tokens=560,
                estimated_output_tokens=240,
            ),
            AgentNode(
                node_id="metrics_anomaly_agent",
                name="RED Metrics Anomaly Detector",
                role="telemetry",
                prompt_template="Analyze p99 latency saturation, DB pool exhaustion, and error burn rate.",
                strict_latency_sla_ms=80.0,
                estimated_input_tokens=920,
                estimated_output_tokens=350,
            ),
            AgentNode(
                node_id="trace_bottleneck_agent",
                name="Distributed Trace Span Analyzer",
                role="telemetry",
                prompt_template=(
                    "Investigate OpenTelemetry critical path spans for retry storms and lock contention."
                ),
                requires_tool_schema=True,
                estimated_input_tokens=1050,
                estimated_output_tokens=380,
            ),
            AgentNode(
                node_id="deploy_diff_agent",
                name="Canary Deployment Diff Inspector",
                role="release",
                prompt_template="Compare recent Kubernetes rollout manifests, env flags, and schema migrations.",
                strict_latency_sla_ms=82.0,
                estimated_input_tokens=840,
                estimated_output_tokens=320,
            ),
            AgentNode(
                node_id="hypothesis_ranker",
                name="Causal Hypothesis Ranker",
                role="diagnoser",
                prompt_template=(
                    "Synthesize multi-step causal root-cause hypothesis ranking with Bayesian "
                    "evidence weights and counterfactual validation."
                ),
                preferred_model=ModelTier.GEMINI_2_5_PRO,
                requires_tool_schema=True,
                estimated_input_tokens=1420,
                estimated_output_tokens=510,
            ),
            AgentNode(
                node_id="runbook_planner",
                name="Safe Mitigation Runbook Planner",
                role="remediation",
                prompt_template=(
                    "Generate formal zero-downtime mitigation commands, feature-flag rollback "
                    "steps, and post-mortem timeline."
                ),
                preferred_model=ModelTier.CLAUDE_3_7_SONNET,
                estimated_input_tokens=1300,
                estimated_output_tokens=580,
            ),
        ],
        edges=[
            DAGEdge(source="alert_correlator", target="metrics_anomaly_agent"),
            DAGEdge(source="alert_correlator", target="trace_bottleneck_agent"),
            DAGEdge(source="alert_correlator", target="deploy_diff_agent"),
            DAGEdge(source="metrics_anomaly_agent", target="hypothesis_ranker"),
            DAGEdge(source="trace_bottleneck_agent", target="hypothesis_ranker"),
            DAGEdge(source="deploy_diff_agent", target="hypothesis_ranker"),
            DAGEdge(source="hypothesis_ranker", target="runbook_planner"),
        ],
    )

    return {
        deep_research.preset_id: deep_research,
        pr_security.preset_id: pr_security,
        incident_rca.preset_id: incident_rca,
    }
