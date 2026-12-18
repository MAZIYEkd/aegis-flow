# ADR-001: Deterministic BSP Topological DAG Scheduling, 3-State Circuit Breaking & Semantic Budget Routing

- **Status:** Accepted
- **Date:** 2026
- **Author:** MA ZIYE (`@MAZIYEkd`, Kyushu University)
- **System:** `aegis-flow` Multi-Agent Control Plane & Observability Studio

---

## 1. Context & Problem Statement

Production multi-agent LLM systems (deep research, automated PR security auditing, SEV-1 incident triage) routinely fail at scale under four compounding operational pressures:

1. **Sequential Latency Compounding (`O(N)` Wall-Clock):** Naive agent chains serialize independent retrieval, telemetry, and verification specialists, inflating p50/p99 latency linearly with node count.
2. **Cascading HTTP 429 Quota Storms:** Frontier reasoning models (`claude-3.7-sonnet`, `gemini-2.5-pro`) enforce strict RPM/TPM rate-limit buckets. Under burst concurrency, per-node blind retries hammer an already-exhausted provider endpoint, collapsing end-to-end workflow completion rates below 50%.
3. **Unbounded Frontier Token Burn:** Static pinning of frontier models to low-complexity decomposition, AST parsing, or RFC summarization steps wastes 60%–75% of token spend without improving downstream synthesis accuracy.
4. **Non-Deterministic Replay & Partial Failure Waste:** When a workflow halts mid-flight due to a strict USD budget guardrail or downstream provider outage, re-running the entire graph wastes already-paid upstream tokens and produces non-reproducible intermediate states.

---

## 2. Architectural Decisions

### 2.1 Kahn Layered Bulk-Synchronous Parallel (BSP) Wave Scheduler

`DAGRuntime.validate_and_layer_dag` performs upfront acyclicity validation (detecting self-loops and multi-hop cycles with exact cycle node diagnostics) and partitions the graph into deterministic topological concurrency waves:

- All ready nodes within wave $W_k$ execute concurrently via `asyncio.gather` (Python runtime) and `Promise.all` (Web Studio engine), each bounded by `asyncio.wait_for(..., timeout=node.timeout_ms / 1000)`.
- **Deterministic State Commit:** Upon wave completion, results are sorted lexicographically by `node_id` before mutating `ExecutionContext.state`, `completed_nodes`, and `spent_usd`. This eliminates async race conditions on shared state dictionaries regardless of completion jitter.
- **SHA-256 Checkpoint Snapshots:** Every run emits a `CheckpointSnapshot` signed with a canonical SHA-256 digest over `(workflow_id, completed_nodes, skipped_nodes, state, spent_usd)`. Resuming from a checkpoint skips committed upstream nodes in `O(1)` time with zero duplicate token spend.

### 2.2 Three-State Model-Tier Circuit Breaker (`CLOSED → OPEN → HALF_OPEN`)

`CircuitBreakerRegistry` maintains an isolated state machine per `ModelTier`:

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN : failure_count >= failure_threshold (HTTP 429 / Timeout)
    OPEN --> HALF_OPEN : monotonic_clock >= recovery_cooldown_s
    HALF_OPEN --> CLOSED : bounded probe succeeds
    HALF_OPEN --> OPEN : probe fails (immediate re-trip)
```

- When a preferred tier trips `OPEN` (or encounters an active `RateLimitError` on attempt $k$), `resolve_available_tier` traverses an ordered cross-provider fallback chain (`claude-3.7-sonnet → gemini-2.5-pro → gemini-2.5-flash → local-qwen-vllm`) while respecting remaining USD budget caps.
- `HALF_OPEN` enforces `half_open_max_probes = 1`, preventing thundering-herd probe storms when cooldown expires.

### 2.3 Multi-Objective Deterministic Semantic & Budget Router

Instead of adding an extra 80ms–200ms external classifier RPC on every node hop, `SemanticModelRouter` computes an explainable sub-millisecond utility score across all four model tiers:

$$U(m) = U_{\text{quality}}(m, C) + U_{\text{schema}}(m) + U_{\text{pref}}(m) - P_{\text{budget}}(m, B_{\text{rem}}, N_{\text{rem}}) - P_{\text{SLA}}(m) - P_{\text{circuit}}(m)$$

- **Complexity $C \in [0, 1]$:** Weighted combination of lexical/structural reasoning depth markers (`0.62`), normalized token footprint (`0.24`), and structured JSON tool-schema requirement (`+0.14`).
- **Atomic Budget Guardrail:** Concurrent wave tasks acquire an `asyncio.Lock` reservation against `remaining_budget_usd` prior to dispatch. If even the floor tier exceeds remaining budget, the node transitions cleanly to `BUDGET_HALTED` before spending tokens.

### 2.4 Topological Longest-Path Critical-Path Solver (OpenTelemetry OTLP)

`TelemetryBuilder.calculate_critical_path` solves longest-duration dynamic programming over the executed DAG (`dist[v] = dur[v] + max_{u -> v} dist[u]`), tagging bottleneck spans with `aegis.on_critical_path = true` and exporting standard OTLP `resourceSpans` JSON for immediate flamegraph visualization.

---

## 3. Empirical Validation (`benchmarks/results.json`)

Evaluated across **300 paired 6-node fan-out/fan-in multi-agent DAG executions** (75 trials × 4 configurations, 15% HTTP 429 fault injection on frontier tiers):

| Architecture Configuration | p50 Latency | p95 Latency | p99 Latency | Success Rate | Avg USD Cost |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **(a) Sequential Chain** (Static Frontier) | `252.53 ms` | `277.91 ms` | `279.10 ms` | `100.00%` | `$0.02788` |
| **(b) Topological Parallel DAG** (`asyncio.gather`) | `154.14 ms` | `167.29 ms` | `171.16 ms` | `100.00%` | `$0.02788` |
| **(c) 15% HTTP 429 Chaos** — *Without Circuit Breaker* | `131.40 ms` | `207.63 ms` | `229.83 ms` | `46.67%` | `$0.01789` |
| **(d) 15% HTTP 429 Chaos** — *With Aegis Breaker + Router* | **`91.86 ms`** | **`128.30 ms`** | **`147.31 ms`** | **`100.00%`** | **`$0.00887`** |

- **Latency Speedup:** `2.75x` p50 wall-clock speedup vs sequential baseline (`1.64x` from topological concurrency + SLA-aware fast-tier routing).
- **Fault Resilience:** Restored workflow completion under 15% HTTP 429 storms from `46.67%` to **`100.00%`** (`+53.33` percentage points).
- **Unit Economics:** Reduced average workflow spend by **`68.17%`** while preserving frontier synthesis on final verdict nodes.

---

## 4. Trade-offs & Alternatives Considered

| Alternative | Reason Rejected / Deferred |
| :--- | :--- |
| **Unstructured Actor Event Mesh** | Difficult to guarantee cycle-free termination, deterministic state hashes, or exact critical-path DP attribution compared to layered BSP DAG waves. |
| **Neural Embedding Router per Hop** | Adds external embedding/classifier tail latency and failure modes on every hop; deterministic lexical + SLA + budget utility achieves `<0.1ms` overhead and 100% auditability. |
| **Per-Node Retries Without Shared Breaker** | Retrying the same throttled tier inside a 60s TPM window wastes backoff budget and still fails (`46.67%` success in Scenario C); shared `CircuitBreakerRegistry` immediately diverts sibling tasks to healthy providers. |
