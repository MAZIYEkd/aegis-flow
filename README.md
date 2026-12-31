# Aegis-Flow — Deterministic Multi-Agent Async DAG Runtime, 3-State Circuit Breaker & OpenTelemetry Chaos Studio

[![Live Studio](https://img.shields.io/badge/Live_Observability_Studio-maziyekd.github.io%2Faegis--flow-38bdf8?style=for-the-badge)](https://maziyekd.github.io/aegis-flow/)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-10b981?style=for-the-badge&logo=python&logoColor=white)](pyproject.toml)
[![TypeScript 5.6](https://img.shields.io/badge/TypeScript-5.6_%7C_React_18-a78bfa?style=for-the-badge&logo=typescript&logoColor=white)](web/package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge)](pyproject.toml)

> **Live Interactive Observability & Chaos Studio:** **[https://maziyekd.github.io/aegis-flow/](https://maziyekd.github.io/aegis-flow/)**  
> Zero-config deterministic multi-agent DAG simulator + optional RAM-only BYOK Live Google Gemini 2.5 execution, trilingual UI (`EN` | `中文` | `日本語`), live HTTP-429 / timeout / budget fault injection, and OpenTelemetry critical-path flamegraphs.

---

## Unified AI Systems Engineering Suite

Authored by **MA ZIYE** (`@MAZIYEkd` · M.S. @ Kyushu University):

| Platform | Engineering Focus | Live Interactive Workbench |
| :--- | :--- | :--- |
| **Portfolio Hub** | Executive Engineering Overview & Cross-System Architecture | [maziyekd.github.io](https://maziyekd.github.io/) |
| **Aegis-Flow Studio** *(Current)* | Async Multi-Agent DAG Runtime, 3-State Circuit Breakers & OTel Flamegraphs | [maziyekd.github.io/aegis-flow](https://maziyekd.github.io/aegis-flow/) |
| **Prism-RAG Workbench** | Hybrid Dense/BM25 Retrieval, RRF Fusion, Cross-Encoder Reranking & Grounding | [maziyekd.github.io/prism-rag](https://maziyekd.github.io/prism-rag/) |
| **Sentinel-Eval Console** | Adversarial Red-Teaming, Pairwise LLM-as-a-Judge & CI Regression Gates | [maziyekd.github.io/sentinel-eval](https://maziyekd.github.io/sentinel-eval/) |

---

## About this project · このリポジトリについて

- **Why:** In my previous job I operated a multi-tenant cloud platform used by 40+ organizations and saw how one throttled or failing component cascades into wider outages. I built this prototype to reproduce that kind of cascade for LLM agent workflows (HTTP 429, timeouts, budget overrun) and to see how parallel DAG scheduling and circuit breakers contain it.
- **How:** Built with an AI coding agent (Google Antigravity).
- **Status:** Learning prototype, not a production system. Model calls, latency and HTTP 429 faults are **simulated** with a seeded RNG (see *Methodology & Limitations* below). State is in-memory.
- **日本語:** 前職でマルチテナントのクラウド基盤を運用し、一部の障害が全体に連鎖する場面を経験しました。そのような連鎖をLLMエージェントのワークフローで再現し、DAGの並列スケジューリングとサーキットブレーカーでどう抑えられるかを確かめるため、コーディングエージェント（Google Antigravity）を活用して作成した学習用プロトタイプです。LLM呼び出し・遅延・HTTP 429はシミュレーションです。

---

## Executive Summary

**Aegis-Flow** is a learning prototype of an asynchronous multi-agent orchestration engine and observability workbench. It explores four common failure modes of agentic systems: **sequential latency compounding**, **cascading HTTP 429 rate-limit outages**, **unbounded frontier token burn**, and **non-deterministic partial failure waste**.

1. **Topological BSP Wave Concurrency (`asyncio.gather`):** Validates graph acyclicity upfront via Kahn's algorithm with exact cycle diagnostics, partitions agents into parallel topological waves, and commits wave outputs in deterministic `node_id` order.
2. **3-State Model-Tier Circuit Breakers (`CLOSED → OPEN → HALF_OPEN`):** Isolates throttled or degraded endpoints (`claude-3.7-sonnet`, `gemini-2.5-pro`) and fails over seamlessly across multi-provider fallback chains down to low-latency `gemini-2.5-flash` and local `local-qwen-vllm`.
3. **Semantic Complexity & Atomic USD Budget Router:** Sub-millisecond multi-objective router scoring prompt reasoning depth, token footprint, structured JSON schema fidelity, strict per-node latency SLAs, and fair-share remaining USD budget under atomic reservation locks.
4. **SHA-256 Deterministic Checkpoint Replay:** Halts cleanly prior to token overspend (`BUDGET_HALTED`), emitting a cryptographically hashed `CheckpointSnapshot` that resumes exclusively unexecuted downstream nodes when additional budget is allocated.
5. **OpenTelemetry Critical-Path Solver & OTLP Exporter:** Computes longest-path dynamic programming across executed spans to highlight bottleneck chains (`aegis.on_critical_path = true`) and exports OTLP-compliant `resourceSpans` JSON.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Ingress["Workflow Spec & Guardrails"]
        Q["Task Input + DAG Spec"]
        B["Atomic USD Budget Lock"]
        K["Kahn Cycle Validator & Wave Layerer"]
    end

    subgraph ControlPlane["Aegis-Flow Async Runtime"]
        R["Semantic Complexity & SLA Router"]
        CB["3-State Circuit Breaker Registry"]
        W["Concurrent Wave Executor (asyncio.gather)"]
        CK["SHA-256 Checkpoint Store"]
    end

    subgraph ModelTiers["4-Tier Multi-Provider Fleet"]
        T3["Claude 3.7 Sonnet (Frontier Synthesis)"]
        T2["Gemini 2.5 Pro (Deep Audit / Schema)"]
        T1["Gemini 2.5 Flash (Low-SLA Specialist)"]
        T0["Local Qwen-vLLM (Floor Cost / Failover)"]
    end

    subgraph Observability["OpenTelemetry & Chaos Studio"]
        CP["Longest-Path Critical Path DP"]
        OT["OTLP resourceSpans JSON"]
        UI["Interactive SVG DAG & Flamegraph"]
    end

    Q --> K --> W
    B --> R
    W --> R --> CB
    CB --> T3 & T2 & T1 & T0
    W --> CK
    W --> CP --> OT --> UI
```

For full design rationale, mathematical utility formulation, and trade-off analysis, see **[ADR-001: Deterministic BSP Topological DAG Scheduling, 3-State Circuit Breaking & Semantic Budget Routing](docs/ADR-001-deterministic-dag-and-circuit-breaking.md)**.

---

## Results (simulated, no real LLM calls)

Re-tested on 2026-12-31. The scripts, the raw results and the commit tested are in [`evidence/aegis_flow`](https://github.com/MAZIYEkd/MAZIYEkd.github.io/tree/main/evidence/aegis_flow).

### Workflows that finish when model calls fail

1,000 simulated runs per cell on the 6-node graph (`1 planner → 4 specialists → 1 synthesizer`). Every model can fail, the fallback models too. Half of the time a retry runs into the same 429, otherwise it is a fresh draw.

| Configuration | 15% of calls return 429 | 30% of calls return 429 | 95% CI at 30% | Failed calls per run at 30% |
| :--- | :---: | :---: | :---: | :---: |
| No retry | 36.2% | 10.7% | 8.9 to 12.8 | 1.19 |
| Retry the same model | 75.7% | 42.9% | 39.9 to 46.0 | 3.23 |
| Retry, then fall back to another model | 98.1% | 84.5% | 82.1 to 86.6 | 2.46 |
| Fallback and circuit breaker | 98.0% | 84.4% | 82.0 to 86.5 | 2.45 |
| Fallback, breaker and semantic router | 97.6% | 82.0% | 79.5 to 84.3 | 2.44 |

The gain comes from the fallback models. If failures are independent of each other, retrying the same model does about as well (84.1% at 30%). The breaker mostly saves wasted calls: during endpoint-wide outages it avoids **82.8%** of failed calls (95% CI 80.0 to 84.9, 2,000 runs per arm).

### Parallel against sequential

Same models, same seeds, no faults, router and breaker off. Four workflow graphs and two latency models, 1,000 pairs each: **1.34× to 1.90×** faster at the median, depending on the shape of the graph and on how uneven the latencies are.

### The bundled benchmark

`python benchmarks/run_benchmarks.py` runs 300 workflows in about 2 seconds and writes [`benchmarks/results.json`](benchmarks/results.json). Use it as a regression check, not as a result. In it only the two frontier models can fail, so any run with a fallback always finishes, and its fastest configuration also switches to cheaper and faster models, so its latency gain is not from scheduling alone.

---

## Methodology & Limitations

- All figures come from `DeterministicAgentExecutor` (`aegis_flow/engine.py`), a **seeded simulator**: node latency is the catalog's typical model latency scaled down, and HTTP 429 faults are injected with a seeded RNG. No real LLM calls are made.
- The 84.4% depends on how failures repeat. The full grid of failure rates and patterns is in the results file.
- USD cost is **estimated** from per-token prices in `MODEL_CATALOG`, not billed usage.
- The semantic router is a **heuristic** (keyword/structure complexity score + budget pressure), not a learned model.
- The numbers show *relative* gains (parallel vs. sequential, with vs. without fallback). Absolute latency and cost will differ with real providers.
- State is in-memory; there is no durable persistence or distributed scheduling.

## Quickstart

### 1. Python Runtime, Unit Tests & Benchmarks

```bash
# Install runtime + test dependencies
pip install -e ".[dev]"

# Run the 25-test verification suite (DAG waves, circuit FSM, semantic router, checkpoint replay)
python -m pytest -v

# Reproduce the 300-run multi-agent benchmark report
python benchmarks/run_benchmarks.py

# Launch the FastAPI Control Plane API on http://127.0.0.1:8000
uvicorn aegis_flow.server:app --reload --port 8000
```

#### Control Plane REST Endpoints
- `GET /healthz` — Service liveness, 4-tier model catalog pricing/SLAs, and live `CircuitBreakerRegistry` states.
- `GET /api/v1/presets` — Built-in multi-agent DAG topologies (Deep Research, PR Security Audit, SEV-1 Incident Triage).
- `POST /api/v1/router/decide` — Inspect deterministic complexity, budget pressure, and 4-tier utility scores for any prompt.
- `POST /api/v1/workflows/execute` — Execute preset or custom DAGs with configurable budget caps and chaos fault probabilities.

### 2. Interactive Web Observability & Chaos Studio

```bash
cd web
npm install
npm run dev
# Production static bundle (GitHub Pages compatible with base: './')
npm run build
```

### 3. Docker Container

```bash
docker build -t aegis-flow:latest .
docker run --rm -p 8000:8000 aegis-flow:latest
```

---

## Repository Structure

```text
aegis-flow/
├── aegis_flow/
│   ├── circuit_breaker.py   # 3-state CLOSED/OPEN/HALF_OPEN FSM & cross-tier failover chains
│   ├── engine.py            # Kahn BSP topological wave scheduler, budget lock & SHA-256 checkpoints
│   ├── models.py            # Pydantic v2 schemas, 4-tier model catalog & ExecutionContext hashing
│   ├── presets.py           # Canonical multi-agent DAG topologies
│   ├── router.py            # Multi-objective SemanticModelRouter (complexity, SLA, USD budget)
│   ├── server.py            # FastAPI REST control plane
│   └── telemetry.py         # Longest-path critical-path DP solver & OTLP JSON trace exporter
├── benchmarks/
│   ├── run_benchmarks.py    # 300-run multi-agent async DAG benchmark harness
│   └── results.json         # Simulated p50/p95/p99 latency, 429 resilience & cost metrics
├── docs/
│   └── ADR-001-deterministic-dag-and-circuit-breaking.md
├── tests/                   # 25 pytest unit & async integration tests
├── web/                     # React 18 + TypeScript + Vite Dark-Obsidian Chaos & Flamegraph Studio
├── .github/workflows/       # Automated CI (pytest + benchmarks + vite build) & GitHub Pages CD
├── Dockerfile               # Multi-stage Node 22 + Python 3.11-slim production image
└── pyproject.toml
```

---

## License

Released under the **MIT License**. Copyright © 2026 **MA ZIYE** (`@MAZIYEkd`).
