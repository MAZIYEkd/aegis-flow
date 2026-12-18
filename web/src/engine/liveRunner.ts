import { MODEL_SPECS } from '../data/presets';
import {
  AgentNodeDef,
  ChaosConfig,
  CheckpointData,
  CircuitSnapshot,
  DAGEdgeDef,
  Locale,
  ModelTier,
  NodeStatus,
  RoutingBreakdown,
  SpanRecord,
  WorkflowPresetDef,
  WorkflowRunSummary,
} from '../types/aegis';

const ALL_TIERS: ModelTier[] = [
  'local-qwen-vllm',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'claude-3.7-sonnet',
];

const FALLBACK_CHAINS: Record<ModelTier, ModelTier[]> = {
  'claude-3.7-sonnet': ['gemini-2.5-pro', 'gemini-2.5-flash', 'local-qwen-vllm'],
  'gemini-2.5-pro': ['gemini-2.5-flash', 'claude-3.7-sonnet', 'local-qwen-vllm'],
  'gemini-2.5-flash': ['local-qwen-vllm', 'gemini-2.5-pro', 'claude-3.7-sonnet'],
  'local-qwen-vllm': ['gemini-2.5-flash', 'gemini-2.5-pro', 'claude-3.7-sonnet'],
};

const HIGH_REASONING_KEYWORDS = [
  'prove',
  'synthesize',
  'root-cause',
  'security',
  'vulnerability',
  'exploit',
  'architecture',
  'contradiction',
  'counterfactual',
  'formal',
  'audit',
  'hypothesis',
  'multi-step',
  'critical',
  'verdict',
  'trade-off',
  'causal',
];

const MED_REASONING_KEYWORDS = [
  'analyze',
  'compare',
  'verify',
  'correlate',
  'investigate',
  'summarize',
  'extract',
  'classify',
  'anomaly',
  'citation',
  'triage',
  'diff',
];

export function createInitialCircuits(): Record<ModelTier, CircuitSnapshot> {
  const map = {} as Record<ModelTier, CircuitSnapshot>;
  for (const tier of ALL_TIERS) {
    const spec = MODEL_SPECS[tier];
    map[tier] = {
      tier,
      provider: spec.provider,
      state: 'CLOSED',
      failure_count: 0,
      failure_threshold: 2,
      total_trips: 0,
      input_cost_per_1m: spec.inputCostPer1M,
      output_cost_per_1m: spec.outputCostPer1M,
      typical_latency_ms: spec.typicalLatencyMs,
    };
  }
  return map;
}

export function estimateCostUsd(tier: ModelTier, inTokens: number, outTokens: number): number {
  const spec = MODEL_SPECS[tier];
  const cost =
    (Math.max(0, inTokens) / 1_000_000) * spec.inputCostPer1M +
    (Math.max(0, outTokens) / 1_000_000) * spec.outputCostPer1M;
  return Number(cost.toFixed(7));
}

function deterministicHashHex(input: string): string {
  // Fast deterministic FNV-1a / Murmur-style 256-bit hex digest for repeatable trace & checkpoint IDs
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    for (let s = 0; s < seeds.length; s++) {
      seeds[s] ^= code + s * 17;
      seeds[s] = Math.imul(seeds[s], 0x01000193) >>> 0;
    }
  }
  return seeds.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function scoreSemanticRoute(
  node: AgentNodeDef,
  remainingBudgetUsd: number,
  remainingNodesCount: number,
  circuits: Record<ModelTier, CircuitSnapshot>,
  enableCircuitBreaker: boolean
): RoutingBreakdown {
  const text = `${node.role} ${node.prompt_template}`.toLowerCase();
  const highHits = HIGH_REASONING_KEYWORDS.filter((kw) => text.includes(kw)).length;
  const medHits = MED_REASONING_KEYWORDS.filter((kw) => text.includes(kw)).length;
  const reasoningScore = Number(Math.min(1, Math.max(0.1, highHits * 0.22 + medHits * 0.09)).toFixed(3));
  const tokenScale = Number(
    Math.min(1, (node.estimated_input_tokens + node.estimated_output_tokens) / 4000).toFixed(3)
  );
  const schemaBonus = node.requires_tool_schema ? 0.14 : 0;
  const complexityScore = Number(
    Math.min(1, 0.62 * reasoningScore + 0.24 * tokenScale + schemaBonus).toFixed(3)
  );

  const perNodeShare = Math.max(0.00001, remainingBudgetUsd / Math.max(1, remainingNodesCount));
  const sonnetCost = estimateCostUsd(
    'claude-3.7-sonnet',
    node.estimated_input_tokens,
    node.estimated_output_tokens
  );
  const budgetPressure = Number(Math.min(1, sonnetCost / perNodeShare).toFixed(3));

  const candidateScores = {} as Record<ModelTier, number>;
  for (const tier of ALL_TIERS) {
    const spec = MODEL_SPECS[tier];
    const cost = estimateCostUsd(tier, node.estimated_input_tokens, node.estimated_output_tokens);
    const gap = spec.reasoningCapability - complexityScore;
    const qualityUtil =
      gap >= 0
        ? spec.reasoningCapability - 0.38 * gap * (1 - complexityScore)
        : spec.reasoningCapability + 1.45 * gap;

    let toolUtil = 0;
    if (node.requires_tool_schema) {
      toolUtil =
        tier === 'gemini-2.5-pro' || tier === 'claude-3.7-sonnet'
          ? 0.1
          : tier === 'gemini-2.5-flash'
            ? 0.07
            : -0.06;
    }

    let budgetPenalty = 0;
    if (cost > remainingBudgetUsd && tier !== 'local-qwen-vllm') {
      budgetPenalty = 2.5;
    } else if (cost > perNodeShare * 1.45 && tier !== 'local-qwen-vllm') {
      budgetPenalty = 0.75 + 0.45 * budgetPressure;
    } else {
      budgetPenalty = (cost / Math.max(sonnetCost, 1e-7)) * (0.18 + 0.55 * budgetPressure);
    }

    let latencyPenalty = 0;
    if (node.strict_latency_sla_ms) {
      if (spec.typicalLatencyMs > node.strict_latency_sla_ms) {
        latencyPenalty =
          1.35 + (spec.typicalLatencyMs - node.strict_latency_sla_ms) / node.strict_latency_sla_ms;
      } else {
        latencyPenalty = 0.04 * (spec.typicalLatencyMs / node.strict_latency_sla_ms);
      }
    }

    const prefBonus =
      node.preferred_model === tier && latencyPenalty < 0.5 && budgetPenalty < 0.7 ? 0.08 : 0;
    const circuitPenalty =
      enableCircuitBreaker && circuits[tier].state === 'OPEN'
        ? 3.0
        : enableCircuitBreaker && circuits[tier].state === 'HALF_OPEN'
          ? 0.25
          : 0;

    candidateScores[tier] = Number(
      (qualityUtil + toolUtil + prefBonus - budgetPenalty - latencyPenalty - circuitPenalty).toFixed(3)
    );
  }

  const ranked = [...ALL_TIERS].sort((a, b) => {
    const diff = candidateScores[b] - candidateScores[a];
    return diff !== 0 ? diff : MODEL_SPECS[a].rank - MODEL_SPECS[b].rank;
  });

  const selected = ranked[0];
  const estCost = estimateCostUsd(selected, node.estimated_input_tokens, node.estimated_output_tokens);
  const notes: string[] = [];
  if (node.strict_latency_sla_ms) {
    notes.push(`SLA ≤ ${node.strict_latency_sla_ms}ms`);
  }
  if (budgetPressure >= 0.65) {
    notes.push(`high budget pressure (${budgetPressure.toFixed(2)})`);
  }
  if (node.requires_tool_schema) {
    notes.push('structured tool schema');
  }
  notes.push(`complexity=${complexityScore.toFixed(2)} → ${selected}`);

  return {
    selected_model: selected,
    complexity_score: complexityScore,
    reasoning_depth_score: reasoningScore,
    budget_pressure: budgetPressure,
    estimated_cost_usd: estCost,
    estimated_latency_ms: MODEL_SPECS[selected].typicalLatencyMs,
    candidate_scores: candidateScores,
    rationale: notes.join(' · '),
  };
}

export function computeTopologicalWaves(nodes: AgentNodeDef[], edges: DAGEdgeDef[]): AgentNodeDef[][] {
  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.node_id, 0);
    adj.set(n.node_id, []);
  }
  for (const e of edges) {
    if (nodeMap.has(e.source) && nodeMap.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  let current = [...inDegree.entries()]
    .filter(([, deg]) => deg === 0)
    .map(([id]) => id);

  const waves: AgentNodeDef[][] = [];
  while (current.length > 0) {
    waves.push(current.map((id) => nodeMap.get(id)!));
    const next: string[] = [];
    for (const id of current) {
      for (const target of adj.get(id) || []) {
        const nextDeg = (inDegree.get(target) || 0) - 1;
        inDegree.set(target, nextDeg);
        if (nextDeg === 0) {
          next.push(target);
        }
      }
    }
    current = next;
  }
  return waves;
}

function solveCriticalPath(
  nodes: AgentNodeDef[],
  edges: DAGEdgeDef[],
  spans: SpanRecord[]
): { criticalNodes: string[]; criticalMs: number } {
  const activeStatuses: Set<NodeStatus> = new Set(['SUCCEEDED', 'FALLBACK_REROUTED', 'FAILED']);
  const durByNode = new Map<string, number>();
  for (const s of spans) {
    durByNode.set(s.node_id, activeStatuses.has(s.status) ? s.duration_ms : 0);
  }

  const waves = computeTopologicalWaves(nodes, edges);
  const parents = new Map<string, string[]>();
  for (const n of nodes) parents.set(n.node_id, []);
  for (const e of edges) parents.get(e.target)?.push(e.source);

  const dist = new Map<string, number>();
  const prev = new Map<string, string>();

  for (const wave of waves) {
    for (const n of wave) {
      const own = durByNode.get(n.node_id) || 0;
      let bestP = 0;
      let bestId: string | undefined;
      for (const p of parents.get(n.node_id) || []) {
        const pd = dist.get(p) || 0;
        if (bestId === undefined || pd > bestP) {
          bestP = pd;
          bestId = p;
        }
      }
      dist.set(n.node_id, own + bestP);
      if (bestId && bestP > 0) {
        prev.set(n.node_id, bestId);
      }
    }
  }

  let terminalId: string | undefined;
  let maxDist = 0;
  for (const [id, d] of dist.entries()) {
    if ((durByNode.get(id) || 0) > 0 && d >= maxDist) {
      maxDist = d;
      terminalId = id;
    }
  }

  const chain: string[] = [];
  let cursor = terminalId;
  while (cursor) {
    if ((durByNode.get(cursor) || 0) > 0) chain.unshift(cursor);
    cursor = prev.get(cursor);
  }

  const critSet = new Set(chain);
  for (const s of spans) {
    s.on_critical_path = critSet.has(s.node_id);
    s.otel_attributes['aegis.on_critical_path'] = s.on_critical_path;
  }

  return { criticalNodes: chain, criticalMs: Number(maxDist.toFixed(1)) };
}

async function callLiveGeminiApi(
  apiKey: string,
  tier: ModelTier,
  node: AgentNodeDef,
  userQuery: string,
  upstreamOutputs: string[]
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  // Map all tiers onto Gemini 2.5 Pro / Flash endpoints when running Live Gemini BYOK mode
  const geminiModel =
    tier === 'claude-3.7-sonnet' || tier === 'gemini-2.5-pro'
      ? 'gemini-2.5-pro'
      : 'gemini-2.5-flash';

  const contextBlock =
    upstreamOutputs.length > 0
      ? `\n\nUpstream Verified Context:\n${upstreamOutputs.join('\n---\n')}`
      : '';

  const fullPrompt = `Role: ${node.role} (${node.name.en})\nDirective: ${node.prompt_template}\nTask Input: ${userQuery}${contextBlock}\n\nRespond concisely in 2-3 high-signal technical sentences.`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: fullPrompt }] }],
      generationConfig: {
        maxOutputTokens: 240,
        temperature: 0.2,
      },
    }),
  });

  if (resp.status === 429) {
    throw new Error(`HTTP 429 Rate Limit from Gemini API (${geminiModel})`);
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 120)}`);
  }

  const data = await resp.json();
  const candidateText =
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    `[${geminiModel}] Completed ${node.name.en}.`;
  const inTok = data?.usageMetadata?.promptTokenCount || node.estimated_input_tokens;
  const outTok = data?.usageMetadata?.candidatesTokenCount || node.estimated_output_tokens;

  return { text: candidateText.trim(), inputTokens: inTok, outputTokens: outTok };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface RunCallbacks {
  onNodeStatus: (nodeId: string, status: NodeStatus, activeModel?: ModelTier) => void;
  onCircuitsChange: (circuits: Record<ModelTier, CircuitSnapshot>) => void;
  onSpanAppended: (spans: SpanRecord[]) => void;
}

export async function executeInteractiveDag(params: {
  preset: WorkflowPresetDef;
  userQuery: string;
  locale: Locale;
  chaos: ChaosConfig;
  circuits: Record<ModelTier, CircuitSnapshot>;
  geminiApiKey: string;
  resumeCheckpoint?: CheckpointData | null;
  budgetOverrideUsd?: number;
  callbacks: RunCallbacks;
}): Promise<{ summary: WorkflowRunSummary; updatedCircuits: Record<ModelTier, CircuitSnapshot> }> {
  const {
    preset,
    userQuery,
    locale,
    chaos,
    geminiApiKey,
    resumeCheckpoint,
    budgetOverrideUsd,
    callbacks,
  } = params;

  const liveCircuits: Record<ModelTier, CircuitSnapshot> = JSON.parse(
    JSON.stringify(params.circuits)
  );

  // Advance any OPEN circuits to HALF_OPEN on a fresh run after recovery window if no new 429s
  if (!chaos.inject429RateLimit) {
    for (const tier of ALL_TIERS) {
      if (liveCircuits[tier].state === 'OPEN') {
        liveCircuits[tier].state = 'HALF_OPEN';
      }
    }
    callbacks.onCircuitsChange({ ...liveCircuits });
  }

  const budgetLimitUsd =
    budgetOverrideUsd ?? (chaos.tightCostBudget ? 0.005 : preset.default_budget_usd);

  const runId = resumeCheckpoint?.run_id || `run-${deterministicHashHex(`${Date.now()}`).slice(0, 8)}`;
  const traceId =
    resumeCheckpoint?.trace_id || deterministicHashHex(`${preset.preset_id}:${runId}`).slice(0, 32);
  const rootSpanId = deterministicHashHex(`root:${traceId}`).slice(0, 16);

  const completedSet = new Set<string>(resumeCheckpoint?.completed_nodes || []);
  let spentUsd = resumeCheckpoint?.spent_usd || 0;
  let totalInTokens = resumeCheckpoint?.total_input_tokens || 0;
  let totalOutTokens = resumeCheckpoint?.total_output_tokens || 0;
  const spans: SpanRecord[] = resumeCheckpoint
    ? resumeCheckpoint.spans.filter((s) => s.status !== 'BUDGET_HALTED')
    : [];
  const outputsByNode = new Map<string, string>();
  for (const s of spans) {
    outputsByNode.set(s.node_id, s.output_text);
  }

  const replayedNodesCount = completedSet.size;
  let fallbackReroutes = spans.filter((s) => s.fallback_used).length;
  let circuitTripsDelta = 0;

  const waves = computeTopologicalWaves(preset.nodes, preset.edges);
  const parentsMap = new Map<string, string[]>();
  for (const n of preset.nodes) parentsMap.set(n.node_id, []);
  for (const e of preset.edges) parentsMap.get(e.target)?.push(e.source);

  let virtualClockMs =
    spans.length > 0 ? Math.max(...spans.map((s) => s.end_offset_ms)) : 0;
  let workflowStatus: 'SUCCEEDED' | 'BUDGET_EXCEEDED' | 'FAILED' = 'SUCCEEDED';

  const recordFailureOnTier = (tier: ModelTier, errLabel: string) => {
    const c = liveCircuits[tier];
    c.last_error = errLabel;
    if (c.state === 'HALF_OPEN') {
      c.state = 'OPEN';
      c.total_trips += 1;
      circuitTripsDelta += 1;
    } else {
      c.failure_count += 1;
      if (c.state === 'CLOSED' && c.failure_count >= c.failure_threshold) {
        c.state = 'OPEN';
        c.total_trips += 1;
        circuitTripsDelta += 1;
      }
    }
    callbacks.onCircuitsChange(JSON.parse(JSON.stringify(liveCircuits)));
  };

  const recordSuccessOnTier = (tier: ModelTier) => {
    const c = liveCircuits[tier];
    c.state = 'CLOSED';
    c.failure_count = 0;
    c.last_error = undefined;
    callbacks.onCircuitsChange(JSON.parse(JSON.stringify(liveCircuits)));
  };

  const resolveTier = (
    preferred: ModelTier,
    excluded: Set<ModelTier>,
    maxBudgetCapUsd: number
  ): { tier: ModelTier; rerouted: boolean } => {
    if (!chaos.enableCircuitBreaker) {
      return { tier: preferred, rerouted: false };
    }
    const chain: ModelTier[] = [preferred, ...FALLBACK_CHAINS[preferred]];
    for (let i = 0; i < chain.length; i++) {
      const candidate = chain[i];
      if (excluded.has(candidate)) continue;
      if (liveCircuits[candidate].state === 'OPEN') continue;
      const est = estimateCostUsd(candidate, 800, 350);
      if (est > maxBudgetCapUsd && candidate !== 'local-qwen-vllm' && !chaos.tightCostBudget) {
        continue;
      }
      return { tier: candidate, rerouted: candidate !== preferred || i > 0 };
    }
    return { tier: 'local-qwen-vllm', rerouted: preferred !== 'local-qwen-vllm' };
  };

  let processedNodes = 0;

  for (const wave of waves) {
    const runnableWave = wave.filter((n) => !completedSet.has(n.node_id));
    if (runnableWave.length === 0) {
      processedNodes += wave.length;
      continue;
    }

    const executeOneNode = async (
      node: AgentNodeDef,
      waveStartMs: number,
      remainingEst: number,
      availableBudgetForNode: number
    ): Promise<SpanRecord> => {
      const routing: RoutingBreakdown = chaos.enableSemanticRouter
        ? scoreSemanticRoute(
            node,
            availableBudgetForNode,
            remainingEst,
            liveCircuits,
            chaos.enableCircuitBreaker
          )
        : {
            selected_model: node.preferred_model || 'gemini-2.5-pro',
            complexity_score: 0.72,
            reasoning_depth_score: 0.7,
            budget_pressure: 0.25,
            estimated_cost_usd: estimateCostUsd(
              node.preferred_model || 'gemini-2.5-pro',
              node.estimated_input_tokens,
              node.estimated_output_tokens
            ),
            estimated_latency_ms:
              MODEL_SPECS[node.preferred_model || 'gemini-2.5-pro'].typicalLatencyMs,
            candidate_scores: {
              'claude-3.7-sonnet': 0.82,
              'gemini-2.5-pro': 0.85,
              'gemini-2.5-flash': 0.64,
              'local-qwen-vllm': 0.48,
            },
            rationale: `Static tier pin → ${node.preferred_model || 'gemini-2.5-pro'}`,
          };

      const requestedTier = routing.selected_model;
      // Under Tight Cost Guardrail ($0.005), enforce strict requested-tier ceiling so expensive
      // multi-node DAGs halt deterministically and demonstrate SHA-256 checkpoint replay
      const requiredCost = chaos.tightCostBudget
        ? estimateCostUsd(
            node.preferred_model || 'gemini-2.5-pro',
            node.estimated_input_tokens,
            node.estimated_output_tokens
          )
        : estimateCostUsd(
            'local-qwen-vllm',
            node.estimated_input_tokens,
            node.estimated_output_tokens
          );

      if (availableBudgetForNode < requiredCost) {
        callbacks.onNodeStatus(node.node_id, 'BUDGET_HALTED', requestedTier);
        const spanId = deterministicHashHex(`${traceId}:${node.node_id}:halt`).slice(0, 16);
        return {
          trace_id: traceId,
          span_id: spanId,
          parent_span_id: rootSpanId,
          node_id: node.node_id,
          node_name: node.name[locale],
          role: node.role,
          status: 'BUDGET_HALTED',
          model_requested: requestedTier,
          model_executed: requestedTier,
          fallback_used: false,
          circuit_state: liveCircuits[requestedTier].state,
          start_offset_ms: Number(waveStartMs.toFixed(1)),
          end_offset_ms: Number((waveStartMs + 1.2).toFixed(1)),
          duration_ms: 1.2,
          attempt_count: 0,
          input_tokens: 0,
          output_tokens: 0,
          cost_usd: 0,
          on_critical_path: false,
          error: `Budget guardrail halted '${node.node_id}': required $${requiredCost.toFixed(5)} > remaining $${Math.max(0, availableBudgetForNode).toFixed(5)}`,
          output_text: `Halted cleanly prior to token spend. Deterministic checkpoint preserved upstream state.`,
          routing,
          otel_attributes: {
            'gen_ai.system': 'aegis-flow',
            'gen_ai.request.model': requestedTier,
            'aegis.guardrail': 'usd_budget_ceiling',
            'aegis.budget_limit_usd': budgetLimitUsd,
          },
        };
      }

      const excludedTiers = new Set<ModelTier>();
      let attempt = 0;
      let elapsedNodeMs = 0;
      let lastError = '';
      let executedTier = requestedTier;
      let usedFallback = false;

      while (attempt <= node.max_retries) {
        attempt += 1;
        const resolved = resolveTier(requestedTier, excludedTiers, availableBudgetForNode);
        executedTier = resolved.tier;
        if (resolved.rerouted || executedTier !== requestedTier) {
          usedFallback = true;
        }

        callbacks.onNodeStatus(node.node_id, 'RUNNING', executedTier);

        const spec = MODEL_SPECS[executedTier];
        const isFrontier =
          executedTier === 'claude-3.7-sonnet' || executedTier === 'gemini-2.5-pro';

        // Visual pacing so parallel wave animation is clearly observable in the Studio SVG
        const visualDelayMs = Math.max(120, Math.round(spec.typicalLatencyMs * 1.45));
        await sleep(visualDelayMs);

        // 1. Check injected 429 fault on frontier models
        if (chaos.inject429RateLimit && isFrontier) {
          elapsedNodeMs += Math.round(spec.typicalLatencyMs * 0.42) + attempt * 18;
          lastError = `HTTP 429 Too Many Requests (${executedTier} TPM quota exhausted)`;
          excludedTiers.add(executedTier);
          if (chaos.enableCircuitBreaker) {
            recordFailureOnTier(executedTier, 'HTTP_429');
          }
          continue;
        }

        // 2. Check injected timeout spike on attempt 1
        if (chaos.injectTimeoutSpike && attempt === 1 && (isFrontier || node.role === 'telemetry')) {
          elapsedNodeMs += Math.round(spec.typicalLatencyMs * 1.35) + 28;
          lastError = `DeadlineExceeded: timeout on ${executedTier} (attempt 1), retrying with jitter`;
          if (chaos.enableCircuitBreaker) {
            recordFailureOnTier(executedTier, 'TIMEOUT');
          }
          continue;
        }

        // 3. Execute live Gemini API (if BYOK active) or deterministic simulator
        if (geminiApiKey.trim().length > 10) {
          const tStart = performance.now();
          try {
            const upstream = (parentsMap.get(node.node_id) || [])
              .map((pid) => outputsByNode.get(pid))
              .filter((v): v is string => Boolean(v));
            const liveOut = await callLiveGeminiApi(
              geminiApiKey.trim(),
              executedTier,
              node,
              userQuery,
              upstream
            );
            elapsedNodeMs += Math.max(15, Math.round(performance.now() - tStart));
            if (chaos.enableCircuitBreaker) recordSuccessOnTier(executedTier);

            const costUsd = chaos.tightCostBudget
              ? estimateCostUsd(
                  node.preferred_model || 'gemini-2.5-pro',
                  liveOut.inputTokens,
                  liveOut.outputTokens
                )
              : estimateCostUsd(executedTier, liveOut.inputTokens, liveOut.outputTokens);
            const finalStatus: NodeStatus = usedFallback ? 'FALLBACK_REROUTED' : 'SUCCEEDED';
            callbacks.onNodeStatus(node.node_id, finalStatus, executedTier);

            const endMs = waveStartMs + elapsedNodeMs;
            return {
              trace_id: traceId,
              span_id: deterministicHashHex(`${traceId}:${node.node_id}`).slice(0, 16),
              parent_span_id: rootSpanId,
              node_id: node.node_id,
              node_name: node.name[locale],
              role: node.role,
              status: finalStatus,
              model_requested: requestedTier,
              model_executed: executedTier,
              fallback_used: usedFallback,
              circuit_state: liveCircuits[executedTier].state,
              start_offset_ms: Number(waveStartMs.toFixed(1)),
              end_offset_ms: Number(endMs.toFixed(1)),
              duration_ms: Number(elapsedNodeMs.toFixed(1)),
              attempt_count: attempt,
              input_tokens: liveOut.inputTokens,
              output_tokens: liveOut.outputTokens,
              cost_usd: costUsd,
              on_critical_path: false,
              output_text: liveOut.text,
              routing,
              otel_attributes: {
                'gen_ai.system': 'google-gemini-live',
                'gen_ai.request.model': requestedTier,
                'gen_ai.response.model': executedTier,
                'gen_ai.usage.input_tokens': liveOut.inputTokens,
                'gen_ai.usage.output_tokens': liveOut.outputTokens,
                'aegis.cost_usd': costUsd,
                'aegis.fallback_used': usedFallback,
                'aegis.attempt_count': attempt,
              },
            };
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            elapsedNodeMs += Math.round(performance.now() - tStart);
            excludedTiers.add(executedTier);
            if (chaos.enableCircuitBreaker) recordFailureOnTier(executedTier, 'API_ERR');
            continue;
          }
        } else {
          // Deterministic execution
          const jitterFactor =
            0.94 + ((deterministicHashHex(node.node_id).charCodeAt(0) % 14) / 100);
          elapsedNodeMs += Math.round(spec.typicalLatencyMs * jitterFactor);
          if (chaos.enableCircuitBreaker) recordSuccessOnTier(executedTier);

          const inTok = node.estimated_input_tokens;
          const outTok = node.estimated_output_tokens;
          const costUsd = chaos.tightCostBudget
            ? estimateCostUsd(node.preferred_model || 'gemini-2.5-pro', inTok, outTok)
            : estimateCostUsd(executedTier, inTok, outTok);

          const finalStatus: NodeStatus = usedFallback ? 'FALLBACK_REROUTED' : 'SUCCEEDED';
          callbacks.onNodeStatus(node.node_id, finalStatus, executedTier);

          const endMs = waveStartMs + elapsedNodeMs;
          const prefix = usedFallback
            ? `[AUTO-FAILOVER ${requestedTier} → ${executedTier}] `
            : `[${executedTier}] `;

          return {
            trace_id: traceId,
            span_id: deterministicHashHex(`${traceId}:${node.node_id}`).slice(0, 16),
            parent_span_id: rootSpanId,
            node_id: node.node_id,
            node_name: node.name[locale],
            role: node.role,
            status: finalStatus,
            model_requested: requestedTier,
            model_executed: executedTier,
            fallback_used: usedFallback,
            circuit_state: liveCircuits[executedTier].state,
            start_offset_ms: Number(waveStartMs.toFixed(1)),
            end_offset_ms: Number(endMs.toFixed(1)),
            duration_ms: Number(elapsedNodeMs.toFixed(1)),
            attempt_count: attempt,
            input_tokens: inTok,
            output_tokens: outTok,
            cost_usd: costUsd,
            on_critical_path: false,
            output_text: `${prefix}${node.simulated_finding[locale]}`,
            routing,
            otel_attributes: {
              'gen_ai.system': 'aegis-flow-deterministic',
              'gen_ai.request.model': requestedTier,
              'gen_ai.response.model': executedTier,
              'gen_ai.usage.input_tokens': inTok,
              'gen_ai.usage.output_tokens': outTok,
              'aegis.cost_usd': costUsd,
              'aegis.fallback_used': usedFallback,
              'aegis.attempt_count': attempt,
              'aegis.routing.complexity': routing.complexity_score,
            },
          };
        }
      }

      // Exhausted retries without circuit breaker failover
      const failStatus: NodeStatus = chaos.enableCircuitBreaker ? 'CIRCUIT_OPEN' : 'FAILED';
      callbacks.onNodeStatus(node.node_id, failStatus, executedTier);
      const endMs = waveStartMs + Math.max(25, elapsedNodeMs);
      return {
        trace_id: traceId,
        span_id: deterministicHashHex(`${traceId}:${node.node_id}:fail`).slice(0, 16),
        parent_span_id: rootSpanId,
        node_id: node.node_id,
        node_name: node.name[locale],
        role: node.role,
        status: failStatus,
        model_requested: requestedTier,
        model_executed: executedTier,
        fallback_used: usedFallback,
        circuit_state: liveCircuits[executedTier].state,
        start_offset_ms: Number(waveStartMs.toFixed(1)),
        end_offset_ms: Number(endMs.toFixed(1)),
        duration_ms: Number(Math.max(25, elapsedNodeMs).toFixed(1)),
        attempt_count: attempt,
        input_tokens: 0,
        output_tokens: 0,
        cost_usd: 0,
        on_critical_path: false,
        error: lastError || 'Retries exhausted on throttled frontier model',
        output_text: `EXECUTION FAILED after ${attempt} attempts: ${lastError}. Enable 3-State Circuit Breaker to fail over automatically!`,
        routing,
        otel_attributes: {
          'gen_ai.system': 'aegis-flow',
          'gen_ai.request.model': requestedTier,
          'error.type': 'RateLimitExhausted',
          'aegis.attempt_count': attempt,
        },
      };
    };

    const remainingEst = Math.max(1, preset.nodes.length - processedNodes);
    let waveSpans: SpanRecord[] = [];

    if (chaos.forceSequential || runnableWave.length === 1) {
      for (const node of runnableWave) {
        const avail = Number((budgetLimitUsd - spentUsd).toFixed(7));
        const sp = await executeOneNode(node, virtualClockMs, remainingEst, avail);
        waveSpans.push(sp);
        virtualClockMs = sp.end_offset_ms;
        if (sp.status === 'SUCCEEDED' || sp.status === 'FALLBACK_REROUTED') {
          spentUsd = Number((spentUsd + sp.cost_usd).toFixed(7));
          totalInTokens += sp.input_tokens;
          totalOutTokens += sp.output_tokens;
          completedSet.add(node.node_id);
          outputsByNode.set(node.node_id, sp.output_text);
          if (sp.fallback_used) fallbackReroutes += 1;
        } else {
          break;
        }
      }
    } else {
      // Concurrent wave execution via Promise.all (mirrors Python asyncio.gather)
      const perWaveBudgetSnap = Number((budgetLimitUsd - spentUsd).toFixed(7));
      // Pre-allocate cumulative reservations deterministically across wave members
      let runningReserve = 0;
      const budgetAllocations = runnableWave.map((node) => {
        const avail = Number((perWaveBudgetSnap - runningReserve).toFixed(7));
        const est = chaos.tightCostBudget
          ? estimateCostUsd(
              node.preferred_model || 'gemini-2.5-pro',
              node.estimated_input_tokens,
              node.estimated_output_tokens
            )
          : estimateCostUsd(
              'gemini-2.5-flash',
              node.estimated_input_tokens,
              node.estimated_output_tokens
            );
        runningReserve += est;
        return avail;
      });

      const waveStart = virtualClockMs;
      waveSpans = await Promise.all(
        runnableWave.map((node, idx) =>
          executeOneNode(node, waveStart, remainingEst, budgetAllocations[idx])
        )
      );
      virtualClockMs = Math.max(...waveSpans.map((s) => s.end_offset_ms));

      for (const sp of waveSpans) {
        if (sp.status === 'SUCCEEDED' || sp.status === 'FALLBACK_REROUTED') {
          spentUsd = Number((spentUsd + sp.cost_usd).toFixed(7));
          totalInTokens += sp.input_tokens;
          totalOutTokens += sp.output_tokens;
          completedSet.add(sp.node_id);
          outputsByNode.set(sp.node_id, sp.output_text);
          if (sp.fallback_used) fallbackReroutes += 1;
        }
      }
    }

    spans.push(...waveSpans);
    processedNodes += wave.length;
    callbacks.onSpanAppended([...spans]);

    if (waveSpans.some((s) => s.status === 'BUDGET_HALTED')) {
      workflowStatus = 'BUDGET_EXCEEDED';
      break;
    }
    if (waveSpans.some((s) => s.status === 'FAILED' || s.status === 'CIRCUIT_OPEN')) {
      workflowStatus = 'FAILED';
      break;
    }
  }

  const wallClockMs = Number(Math.max(1, virtualClockMs).toFixed(1));
  const { criticalNodes, criticalMs } = solveCriticalPath(preset.nodes, preset.edges, spans);

  const activeSpans = spans.filter(
    (s) => s.status === 'SUCCEEDED' || s.status === 'FALLBACK_REROUTED' || s.status === 'FAILED'
  );
  const sequentialSumMs = Number(
    activeSpans.reduce((acc, s) => acc + s.duration_ms, 0).toFixed(1)
  );
  const parallelSpeedup =
    sequentialSumMs > 0 ? Number((sequentialSumMs / wallClockMs).toFixed(2)) : 1.0;

  const frontierBaselineCost = Number(
    spans
      .reduce(
        (acc, s) =>
          acc +
          (s.input_tokens + s.output_tokens > 0
            ? estimateCostUsd('claude-3.7-sonnet', s.input_tokens, s.output_tokens)
            : 0),
        0
      )
      .toFixed(6)
  );

  const costSavingsPct =
    frontierBaselineCost > 0
      ? Number(Math.max(0, (1 - spentUsd / frontierBaselineCost) * 100).toFixed(1))
      : 0;

  const stateHash = deterministicHashHex(
    JSON.stringify({
      wf: preset.preset_id,
      done: [...completedSet].sort(),
      spent: spentUsd,
      tok: totalInTokens + totalOutTokens,
    })
  );

  const checkpoint: CheckpointData = {
    workflow_id: preset.preset_id,
    run_id: runId,
    trace_id: traceId,
    state_hash: stateHash,
    completed_nodes: [...completedSet],
    spent_usd: spentUsd,
    total_input_tokens: totalInTokens,
    total_output_tokens: totalOutTokens,
    spans: [...spans],
  };

  const summary: WorkflowRunSummary = {
    workflow_id: preset.preset_id,
    run_id: runId,
    trace_id: traceId,
    status: workflowStatus,
    wall_clock_ms: wallClockMs,
    sequential_sum_ms: sequentialSumMs,
    parallel_speedup: parallelSpeedup,
    critical_path_ms: criticalMs,
    critical_path_nodes: criticalNodes,
    total_cost_usd: spentUsd,
    frontier_baseline_cost_usd: frontierBaselineCost,
    cost_savings_pct: costSavingsPct,
    budget_limit_usd: budgetLimitUsd,
    total_tokens: totalInTokens + totalOutTokens,
    fallback_reroutes: fallbackReroutes,
    circuit_trips: circuitTripsDelta,
    replayed_nodes: replayedNodesCount,
    spans,
    checkpoint,
    execution_mode: geminiApiKey.trim().length > 10 ? 'gemini-live' : 'deterministic',
  };

  return { summary, updatedCircuits: liveCircuits };
}
