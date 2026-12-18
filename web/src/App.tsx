import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Flame,
  GitBranch,
  Key,
  Layers,
  Lock,
  Play,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Terminal,
  TrendingDown,
  Zap,
} from 'lucide-react';
import { PROFILE_CONFIG } from './config/profile.config';
import { EMPIRICAL_BENCHMARK_DATA, MODEL_SPECS, WORKFLOW_PRESETS } from './data/presets';
import {
  computeTopologicalWaves,
  createInitialCircuits,
  executeInteractiveDag,
  scoreSemanticRoute,
} from './engine/liveRunner';
import { TRANSLATIONS } from './i18n/translations';
import {
  AgentNodeDef,
  ChaosConfig,
  CheckpointData,
  CircuitSnapshot,
  Locale,
  ModelTier,
  NodeStatus,
  SpanRecord,
  WorkflowPresetDef,
  WorkflowRunSummary,
} from './types/aegis';

type InspectorTab = 'routing' | 'output' | 'otel';

const TIER_DISPLAY_ORDER: ModelTier[] = [
  'claude-3.7-sonnet',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'local-qwen-vllm',
];

const SHORT_TIER_LABEL: Record<ModelTier, string> = {
  'claude-3.7-sonnet': 'Claude 3.7 Sonnet',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'local-qwen-vllm': 'Qwen-vLLM (Local)',
};

const NODE_W = 168;
const NODE_H = 84;

function statusAccentColor(status: NodeStatus): string {
  switch (status) {
    case 'SUCCEEDED':
      return '#10b981';
    case 'FALLBACK_REROUTED':
      return '#f59e0b';
    case 'RUNNING':
      return '#38bdf8';
    case 'FAILED':
    case 'CIRCUIT_OPEN':
      return '#f43f5e';
    case 'BUDGET_HALTED':
      return '#eab308';
    case 'IDLE':
    default:
      return '#475569';
  }
}

function truncateText(str: string, maxChars: number): string {
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars - 1)}…`;
}

export default function App(): React.ReactElement {
  const [locale, setLocale] = useState<Locale>('en');
  const t = TRANSLATIONS[locale];

  const [selectedPresetId, setSelectedPresetId] = useState<string>(WORKFLOW_PRESETS[0].preset_id);
  const activePreset: WorkflowPresetDef = useMemo(
    () => WORKFLOW_PRESETS.find((p) => p.preset_id === selectedPresetId) || WORKFLOW_PRESETS[0],
    [selectedPresetId]
  );

  const [userQuery, setUserQuery] = useState<string>(WORKFLOW_PRESETS[0].default_query.en);
  const [chaos, setChaos] = useState<ChaosConfig>({
    inject429RateLimit: false,
    injectTimeoutSpike: false,
    tightCostBudget: false,
    enableCircuitBreaker: true,
    enableSemanticRouter: true,
    forceSequential: false,
  });

  const [circuits, setCircuits] = useState<Record<ModelTier, CircuitSnapshot>>(() =>
    createInitialCircuits()
  );
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeStatus>>({});
  const [nodeActiveModels, setNodeActiveModels] = useState<Record<string, ModelTier>>({});
  const [liveSpans, setLiveSpans] = useState<SpanRecord[]>([]);
  const [runSummary, setRunSummary] = useState<WorkflowRunSummary | null>(null);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);

  const [selectedNodeId, setSelectedNodeId] = useState<string>(WORKFLOW_PRESETS[0].nodes[0].node_id);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('routing');
  const [copiedJson, setCopiedJson] = useState<boolean>(false);

  // Volatile RAM-only BYOK Gemini API key state (never persisted to localStorage or cookies)
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [draftApiKey, setDraftApiKey] = useState<string>('');
  const [isByokOpen, setIsByokOpen] = useState<boolean>(false);

  const runSeqRef = useRef<number>(0);
  const circuitsRef = useRef<Record<ModelTier, CircuitSnapshot>>(circuits);
  circuitsRef.current = circuits;

  const nodeMap = useMemo(() => {
    const map = new Map<string, AgentNodeDef>();
    for (const n of activePreset.nodes) {
      map.set(n.node_id, n);
    }
    return map;
  }, [activePreset]);

  const topologicalWaves = useMemo(
    () => computeTopologicalWaves(activePreset.nodes, activePreset.edges),
    [activePreset]
  );

  const spanByNodeId = useMemo(() => {
    const map = new Map<string, SpanRecord>();
    for (const s of liveSpans) {
      map.set(s.node_id, s);
    }
    return map;
  }, [liveSpans]);

  const handleLocaleSwitch = (nextLocale: Locale) => {
    const matchesDefault =
      userQuery === activePreset.default_query.en ||
      userQuery === activePreset.default_query.zh ||
      userQuery === activePreset.default_query.ja;
    setLocale(nextLocale);
    if (matchesDefault) {
      setUserQuery(activePreset.default_query[nextLocale]);
    }
  };

  const triggerDagExecution = useCallback(
    async (opts?: {
      presetOverride?: WorkflowPresetDef;
      chaosOverride?: ChaosConfig;
      circuitsOverride?: Record<ModelTier, CircuitSnapshot>;
      queryOverride?: string;
      resumeCheckpoint?: CheckpointData | null;
      budgetOverrideUsd?: number;
    }) => {
      const targetPreset = opts?.presetOverride ?? activePreset;
      const targetChaos = opts?.chaosOverride ?? chaos;
      const startingCircuits = opts?.circuitsOverride ?? circuitsRef.current;
      const targetQuery = opts?.queryOverride ?? userQuery;
      const checkpointToResume = opts?.resumeCheckpoint ?? null;

      runSeqRef.current += 1;
      const mySeq = runSeqRef.current;
      setIsExecuting(true);

      if (!checkpointToResume) {
        const initialStatuses: Record<string, NodeStatus> = {};
        for (const n of targetPreset.nodes) {
          initialStatuses[n.node_id] = 'IDLE';
        }
        setNodeStatuses(initialStatuses);
        setNodeActiveModels({});
        setLiveSpans([]);
        setRunSummary(null);
      } else {
        const restoredStatuses: Record<string, NodeStatus> = {};
        for (const n of targetPreset.nodes) {
          restoredStatuses[n.node_id] = checkpointToResume.completed_nodes.includes(n.node_id)
            ? 'SUCCEEDED'
            : 'IDLE';
        }
        setNodeStatuses(restoredStatuses);
      }

      try {
        const { summary, updatedCircuits } = await executeInteractiveDag({
          preset: targetPreset,
          userQuery: targetQuery,
          locale,
          chaos: targetChaos,
          circuits: startingCircuits,
          geminiApiKey,
          resumeCheckpoint: checkpointToResume,
          budgetOverrideUsd: opts?.budgetOverrideUsd,
          callbacks: {
            onNodeStatus: (nodeId, status, activeModel) => {
              if (runSeqRef.current !== mySeq) return;
              setNodeStatuses((prev) => ({ ...prev, [nodeId]: status }));
              if (activeModel) {
                setNodeActiveModels((prev) => ({ ...prev, [nodeId]: activeModel }));
              }
            },
            onCircuitsChange: (nextCircuits) => {
              if (runSeqRef.current !== mySeq) return;
              setCircuits(nextCircuits);
            },
            onSpanAppended: (nextSpans) => {
              if (runSeqRef.current !== mySeq) return;
              setLiveSpans(nextSpans);
            },
          },
        });

        if (runSeqRef.current !== mySeq) return;
        setCircuits(updatedCircuits);
        setLiveSpans(summary.spans);
        setRunSummary(summary);
      } finally {
        if (runSeqRef.current === mySeq) {
          setIsExecuting(false);
        }
      }
    },
    [activePreset, chaos, geminiApiKey, locale, userQuery]
  );

  // Auto-run initial deterministic wave execution once on studio mount so flamegraph & metrics gleam immediately
  const didAutoMountRun = useRef<boolean>(false);
  useEffect(() => {
    if (!didAutoMountRun.current) {
      didAutoMountRun.current = true;
      void triggerDagExecution();
    }
  }, [triggerDagExecution]);

  const handlePresetChange = (nextPresetId: string) => {
    const nextPreset =
      WORKFLOW_PRESETS.find((p) => p.preset_id === nextPresetId) || WORKFLOW_PRESETS[0];
    const nextQuery = nextPreset.default_query[locale];
    const freshCircuits = createInitialCircuits();
    setSelectedPresetId(nextPreset.preset_id);
    setUserQuery(nextQuery);
    setSelectedNodeId(nextPreset.nodes[0].node_id);
    setCircuits(freshCircuits);
    void triggerDagExecution({
      presetOverride: nextPreset,
      circuitsOverride: freshCircuits,
      queryOverride: nextQuery,
    });
  };

  const handleResetBreakers = () => {
    runSeqRef.current += 1;
    setIsExecuting(false);
    const fresh = createInitialCircuits();
    setCircuits(fresh);
    const idleMap: Record<string, NodeStatus> = {};
    for (const n of activePreset.nodes) {
      idleMap[n.node_id] = 'IDLE';
    }
    setNodeStatuses(idleMap);
    setNodeActiveModels({});
    setLiveSpans([]);
    setRunSummary(null);
  };

  const applyQuickChaosScenario = (scenario: 'optimal' | '429_aegis' | '429_raw' | 'budget_halt') => {
    const freshCircuits = createInitialCircuits();
    let nextChaos: ChaosConfig;
    if (scenario === 'optimal') {
      nextChaos = {
        inject429RateLimit: false,
        injectTimeoutSpike: false,
        tightCostBudget: false,
        enableCircuitBreaker: true,
        enableSemanticRouter: true,
        forceSequential: false,
      };
    } else if (scenario === '429_aegis') {
      nextChaos = {
        inject429RateLimit: true,
        injectTimeoutSpike: false,
        tightCostBudget: false,
        enableCircuitBreaker: true,
        enableSemanticRouter: true,
        forceSequential: false,
      };
    } else if (scenario === '429_raw') {
      nextChaos = {
        inject429RateLimit: true,
        injectTimeoutSpike: false,
        tightCostBudget: false,
        enableCircuitBreaker: false,
        enableSemanticRouter: false,
        forceSequential: false,
      };
    } else {
      nextChaos = {
        inject429RateLimit: false,
        injectTimeoutSpike: false,
        tightCostBudget: true,
        enableCircuitBreaker: true,
        enableSemanticRouter: true,
        forceSequential: false,
      };
    }
    setChaos(nextChaos);
    setCircuits(freshCircuits);
    void triggerDagExecution({
      chaosOverride: nextChaos,
      circuitsOverride: freshCircuits,
    });
  };

  const handleResumeCheckpoint = () => {
    if (!runSummary?.checkpoint) return;
    const relaxedChaos: ChaosConfig = {
      ...chaos,
      tightCostBudget: false,
    };
    setChaos(relaxedChaos);
    void triggerDagExecution({
      chaosOverride: relaxedChaos,
      resumeCheckpoint: runSummary.checkpoint,
      budgetOverrideUsd: Number((activePreset.default_budget_usd + 0.045).toFixed(4)),
    });
  };

  const handleExportOtlpJson = () => {
    if (!runSummary) return;
    const baseUnixNs = 1735000000000000000;
    const otlpPayload = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'aegis-flow-runtime' } },
              { key: 'service.version', value: { stringValue: '1.0.0' } },
              { key: 'aegis.execution_mode', value: { stringValue: runSummary.execution_mode } },
            ],
          },
          scopeSpans: [
            {
              scope: { name: 'aegis_flow.telemetry', version: '1.0.0' },
              spans: runSummary.spans.map((sp) => ({
                traceId: sp.trace_id,
                spanId: sp.span_id,
                parentSpanId: sp.parent_span_id,
                name: `agent.${sp.node_id}`,
                kind: 'SPAN_KIND_CLIENT',
                startTimeUnixNano: String(baseUnixNs + Math.round(sp.start_offset_ms * 1_000_000)),
                endTimeUnixNano: String(baseUnixNs + Math.round(sp.end_offset_ms * 1_000_000)),
                durationMs: sp.duration_ms,
                status: {
                  code:
                    sp.status === 'SUCCEEDED' || sp.status === 'FALLBACK_REROUTED'
                      ? 'STATUS_CODE_OK'
                      : 'STATUS_CODE_ERROR',
                  message: sp.error || '',
                },
                attributes: sp.otel_attributes,
              })),
            },
          ],
        },
      ],
      summary: {
        workflow_id: runSummary.workflow_id,
        run_id: runSummary.run_id,
        trace_id: runSummary.trace_id,
        wall_clock_ms: runSummary.wall_clock_ms,
        sequential_sum_ms: runSummary.sequential_sum_ms,
        parallel_speedup: runSummary.parallel_speedup,
        critical_path_ms: runSummary.critical_path_ms,
        critical_path_nodes: runSummary.critical_path_nodes,
        total_cost_usd: runSummary.total_cost_usd,
        cost_savings_pct: runSummary.cost_savings_pct,
        checkpoint_sha256: runSummary.checkpoint.state_hash,
      },
    };

    const blob = new Blob([JSON.stringify(otlpPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `aegis-flow-${runSummary.run_id}.otlp.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const selectedNode: AgentNodeDef =
    nodeMap.get(selectedNodeId) || activePreset.nodes[0];
  const selectedSpan: SpanRecord | undefined = spanByNodeId.get(selectedNode.node_id);

  const previewRouting = useMemo(() => {
    if (selectedSpan) return selectedSpan.routing;
    const budget = chaos.tightCostBudget ? 0.005 : activePreset.default_budget_usd;
    return scoreSemanticRoute(
      selectedNode,
      budget,
      activePreset.nodes.length,
      circuits,
      chaos.enableCircuitBreaker
    );
  }, [activePreset, chaos.enableCircuitBreaker, chaos.tightCostBudget, circuits, selectedNode, selectedSpan]);

  const criticalEdgePairs = useMemo(() => {
    const pairs = new Set<string>();
    const critList = runSummary?.critical_path_nodes || [];
    for (let i = 0; i < critList.length - 1; i++) {
      pairs.add(`${critList[i]}->${critList[i + 1]}`);
    }
    return pairs;
  }, [runSummary]);

  const criticalNodeSet = useMemo(
    () => new Set<string>(runSummary?.critical_path_nodes || []),
    [runSummary]
  );

  const maxTimelineMs = useMemo(() => {
    if (runSummary && runSummary.wall_clock_ms > 0) return runSummary.wall_clock_ms;
    if (liveSpans.length > 0) {
      return Math.max(1, ...liveSpans.map((s) => s.end_offset_ms));
    }
    return 250;
  }, [liveSpans, runSummary]);

  const selectedSpanOtelJson = useMemo(() => {
    if (selectedSpan) {
      return JSON.stringify(
        {
          traceId: selectedSpan.trace_id,
          spanId: selectedSpan.span_id,
          parentSpanId: selectedSpan.parent_span_id,
          name: `agent.${selectedSpan.node_id}`,
          role: selectedSpan.role,
          status: selectedSpan.status,
          startOffsetMs: selectedSpan.start_offset_ms,
          endOffsetMs: selectedSpan.end_offset_ms,
          durationMs: selectedSpan.duration_ms,
          onCriticalPath: selectedSpan.on_critical_path,
          circuitState: selectedSpan.circuit_state,
          attributes: selectedSpan.otel_attributes,
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        name: `agent.${selectedNode.node_id}`,
        role: selectedNode.role,
        status: 'IDLE_PREVIEW',
        estimatedInputTokens: selectedNode.estimated_input_tokens,
        estimatedOutputTokens: selectedNode.estimated_output_tokens,
        predictedModel: previewRouting.selected_model,
        predictedCostUsd: previewRouting.estimated_cost_usd,
      },
      null,
      2
    );
  }, [previewRouting, selectedNode, selectedSpan]);

  const handleCopySpanJson = () => {
    void navigator.clipboard?.writeText(selectedSpanOtelJson);
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1600);
  };

  const isLiveGemini = geminiApiKey.trim().length > 10;

  return (
    <div>
      {/* ===== Unified Cross-Suite Navigation Bar ===== */}
      <header className="suite-topbar">
        <div className="suite-topbar-inner">
          <div className="suite-left">
            <a
              href={PROFILE_CONFIG.portfolioHubUrl}
              className="hub-back-link"
              title={`${PROFILE_CONFIG.authorDisplayName} — ${t.portfolioHub}`}
            >
              <ArrowLeft size={13} />
              <span>{t.portfolioHub}</span>
            </a>

            <nav className="suite-nav-pills" aria-label={t.suiteLabel}>
              {PROFILE_CONFIG.siblingStudios.map((studio) => {
                const isActive = studio.id === PROFILE_CONFIG.currentRepoId;
                return (
                  <a
                    key={studio.id}
                    href={studio.liveUrl}
                    className={`suite-pill ${isActive ? 'active' : ''}`}
                    title={studio.tagline}
                  >
                    <span>{studio.name}</span>
                  </a>
                );
              })}
            </nav>

            <div className="author-chip">
              <span className="author-dot" />
              <strong>{PROFILE_CONFIG.authorDisplayName}</strong>
              <span className="mono">@{PROFILE_CONFIG.githubHandle}</span>
              <span>· {PROFILE_CONFIG.affiliation}</span>
            </div>
          </div>

          <div className="suite-right">
            <div className="locale-switcher" role="group" aria-label="Language Switcher">
              <button
                type="button"
                className={`locale-btn ${locale === 'en' ? 'active' : ''}`}
                onClick={() => handleLocaleSwitch('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={`locale-btn ${locale === 'zh' ? 'active' : ''}`}
                onClick={() => handleLocaleSwitch('zh')}
              >
                中文
              </button>
              <button
                type="button"
                className={`locale-btn ${locale === 'ja' ? 'active' : ''}`}
                onClick={() => handleLocaleSwitch('ja')}
              >
                日本語
              </button>
            </div>

            <button
              type="button"
              className={`byok-trigger-btn ${isLiveGemini ? 'live' : ''}`}
              onClick={() => {
                setDraftApiKey(geminiApiKey);
                setIsByokOpen(true);
              }}
            >
              <Key size={13} />
              <span>{isLiveGemini ? t.byokButtonLive : t.byokButtonDeterministic}</span>
            </button>

            <a
              href={PROFILE_CONFIG.currentRepoUrl}
              target="_blank"
              rel="noreferrer"
              className="github-link-btn"
            >
              <GitBranch size={13} />
              <span>GitHub</span>
              <ExternalLink size={11} />
            </a>
          </div>
        </div>
      </header>

      {/* ===== Main Studio Workspace ===== */}
      <main className="studio-shell">
        {/* Hero + Embedded Verified Benchmark Summary Banner */}
        <section className="hero-grid">
          <div className="hero-card">
            <div>
              <div className="hero-eyebrow">
                <Sparkles size={12} />
                <span>{t.heroBadge}</span>
              </div>
              <h1 className="hero-title">{t.heroTitle}</h1>
              <p className="hero-subtitle">{t.heroSubtitle}</p>
            </div>
          </div>

          <div className="verified-banner-card">
            <div className="verified-banner-header">
              <span className="verified-tag">
                <CheckCircle2 size={13} />
                <span>VERIFIED EMPIRICAL BENCHMARK · 300 DAG RUNS</span>
              </span>
              <span className="verified-runs-pill mono">benchmarks/results.json</span>
            </div>

            <div className="verified-triad">
              <div className="verified-stat">
                <div className="verified-stat-val cyan mono">
                  {EMPIRICAL_BENCHMARK_DATA.aegisRoutedSpeedupP50}x
                </div>
                <div className="verified-stat-label">p50 Speedup</div>
                <div className="verified-stat-sub mono">252.5ms → 91.9ms</div>
              </div>

              <div className="verified-stat">
                <div className="verified-stat-val emerald mono">
                  {EMPIRICAL_BENCHMARK_DATA.aegisProtected429SuccessPct}% vs{' '}
                  {EMPIRICAL_BENCHMARK_DATA.unprotected429SuccessPct}%
                </div>
                <div className="verified-stat-label">HTTP-429 Recovery</div>
                <div className="verified-stat-sub mono">15% Rate-Limit Storm</div>
              </div>

              <div className="verified-stat">
                <div className="verified-stat-val violet mono">
                  -{EMPIRICAL_BENCHMARK_DATA.avgCostReductionPct}%
                </div>
                <div className="verified-stat-label">Token Cost</div>
                <div className="verified-stat-sub mono">$0.0279 → $0.0089</div>
              </div>
            </div>
          </div>
        </section>

        {/* Preset Selector + Query Input + Execute DAG Button */}
        <section className="command-bar">
          <div className="field-group">
            <label className="field-label" htmlFor="preset-select">
              <Layers size={12} />
              <span>{t.selectPresetLabel}</span>
            </label>
            <select
              id="preset-select"
              className="studio-select"
              value={selectedPresetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              disabled={isExecuting}
            >
              {WORKFLOW_PRESETS.map((p) => (
                <option key={p.preset_id} value={p.preset_id}>
                  {p.title[locale]}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="workflow-query">
              <Terminal size={12} />
              <span>{t.queryPromptLabel}</span>
            </label>
            <input
              id="workflow-query"
              type="text"
              className="studio-input"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
            />
          </div>

          <div className="command-actions">
            <button
              type="button"
              className="btn-execute"
              disabled={isExecuting}
              onClick={() => void triggerDagExecution()}
            >
              <Play size={14} />
              <span>{isExecuting ? t.executingBtn : t.executeDagBtn}</span>
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={handleResetBreakers}
            >
              <RotateCcw size={13} />
              <span>{t.resetStudioBtn}</span>
            </button>
          </div>
        </section>

        {/* Deterministic SHA-256 Checkpoint Replay Banner (when Tight Budget Guardrail halts DAG) */}
        {runSummary?.status === 'BUDGET_EXCEEDED' && (
          <section className="checkpoint-banner">
            <div className="checkpoint-banner-left">
              <AlertTriangle size={20} className="checkpoint-icon" />
              <div>
                <div className="checkpoint-title">
                  <span>{t.checkpointBannerTitle}</span>
                  <span className="checkpoint-hash-pill mono">
                    SHA-256: {runSummary.checkpoint.state_hash.slice(0, 20)}…
                  </span>
                  <span className="checkpoint-hash-pill mono">
                    committed={runSummary.checkpoint.completed_nodes.length}/
                    {activePreset.nodes.length} nodes
                  </span>
                </div>
                <div className="checkpoint-desc">{t.checkpointBannerDesc}</div>
              </div>
            </div>

            <button
              type="button"
              className="btn-replay"
              disabled={isExecuting}
              onClick={handleResumeCheckpoint}
            >
              <Zap size={14} />
              <span>{t.replayCheckpointBtn}</span>
            </button>
          </section>
        )}

        {/* 6-Card Live Telemetry KPI Strip */}
        <section className="kpi-strip">
          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricWallClock}</span>
              <Clock size={13} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? `${runSummary.wall_clock_ms.toFixed(1)}ms` : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary
                ? `seq sum: ${runSummary.sequential_sum_ms.toFixed(1)}ms`
                : activePreset.subtitle[locale].slice(0, 34)}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricSpeedup}</span>
              <Zap size={13} />
            </div>
            <div className="kpi-value mono" style={{ color: '#38bdf8' }}>
              {runSummary ? `${runSummary.parallel_speedup.toFixed(2)}x` : '—'}
            </div>
            <div className="kpi-sub mono">
              {topologicalWaves.length} waves ·{' '}
              {chaos.forceSequential ? 'sequential' : 'asyncio.gather'}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricCost}</span>
              <Cpu size={13} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? `$${runSummary.total_cost_usd.toFixed(5)}` : '—'}
            </div>
            <div className="kpi-sub mono">
              cap: $
              {(runSummary
                ? runSummary.budget_limit_usd
                : chaos.tightCostBudget
                  ? 0.005
                  : activePreset.default_budget_usd
              ).toFixed(4)}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricSavings}</span>
              <TrendingDown size={13} />
            </div>
            <div className="kpi-value mono" style={{ color: '#34d399' }}>
              {runSummary ? `-${runSummary.cost_savings_pct.toFixed(1)}%` : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary
                ? `frontier: $${runSummary.frontier_baseline_cost_usd.toFixed(5)}`
                : 'vs Claude 3.7 Sonnet'}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricTokens}</span>
              <Activity size={13} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? runSummary.total_tokens.toLocaleString() : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary && runSummary.replayed_nodes > 0
                ? `replayed ${runSummary.replayed_nodes} ckpt nodes`
                : `${activePreset.nodes.length} agent nodes`}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{t.metricFailovers}</span>
              <Shield size={13} />
            </div>
            <div
              className="kpi-value mono"
              style={{
                color:
                  runSummary && runSummary.fallback_reroutes > 0 ? '#fbbf24' : 'var(--text-primary)',
              }}
            >
              {runSummary
                ? `${runSummary.fallback_reroutes} / ${runSummary.circuit_trips}`
                : '0 / 0'}
            </div>
            <div className="kpi-sub mono">
              status: {runSummary ? runSummary.status : 'READY'}
            </div>
          </div>
        </section>

        {/* ===== 3-Column Core Observability & Chaos Grid ===== */}
        <section className="workspace-grid">
          {/* LEFT: Chaos Fault-Injection & Guardrails */}
          <div className="panel-card">
            <div className="panel-header">
              <div className="panel-title-wrap">
                <h2 className="panel-title">
                  <Sliders size={14} color="#38bdf8" />
                  <span>{t.chaosPanelTitle}</span>
                </h2>
                <p className="panel-subtitle">{t.chaosPanelSubtitle}</p>
              </div>
            </div>

            <div className="chaos-quick-presets">
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('optimal')}
              >
                ⚡ Healthy Parallel
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('429_aegis')}
              >
                🛡️ 429 + Aegis Failover
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('429_raw')}
              >
                💥 429 Unprotected
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('budget_halt')}
              >
                🔒 $0.005 Budget Halt
              </button>
            </div>

            <div className="chaos-list">
              <div className={`chaos-item ${chaos.inject429RateLimit ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggle429}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.inject429RateLimit}
                    aria-label={t.toggle429}
                    className={`toggle-switch ${chaos.inject429RateLimit ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, inject429RateLimit: !c.inject429RateLimit }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggle429Desc}</div>
              </div>

              <div className={`chaos-item ${chaos.injectTimeoutSpike ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggleTimeout}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.injectTimeoutSpike}
                    aria-label={t.toggleTimeout}
                    className={`toggle-switch ${chaos.injectTimeoutSpike ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, injectTimeoutSpike: !c.injectTimeoutSpike }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggleTimeoutDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.tightCostBudget ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggleTightBudget}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.tightCostBudget}
                    aria-label={t.toggleTightBudget}
                    className={`toggle-switch ${chaos.tightCostBudget ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, tightCostBudget: !c.tightCostBudget }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggleTightBudgetDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.enableCircuitBreaker ? 'guard-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggleCircuitBreaker}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.enableCircuitBreaker}
                    aria-label={t.toggleCircuitBreaker}
                    className={`toggle-switch ${chaos.enableCircuitBreaker ? 'on-guard' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, enableCircuitBreaker: !c.enableCircuitBreaker }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggleCircuitBreakerDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.enableSemanticRouter ? 'guard-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggleSemanticRouter}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.enableSemanticRouter}
                    aria-label={t.toggleSemanticRouter}
                    className={`toggle-switch ${chaos.enableSemanticRouter ? 'on-guard' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, enableSemanticRouter: !c.enableSemanticRouter }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggleSemanticRouterDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.forceSequential ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{t.toggleSequential}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.forceSequential}
                    aria-label={t.toggleSequential}
                    className={`toggle-switch ${chaos.forceSequential ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((c) => ({ ...c, forceSequential: !c.forceSequential }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{t.toggleSequentialDesc}</div>
              </div>
            </div>
          </div>

          {/* CENTER: Interactive SVG DAG Canvas + 4-Tier Circuit Breaker Matrix */}
          <div className="dag-center-stack">
            <div className="panel-card">
              <div className="panel-header">
                <div className="panel-title-wrap">
                  <h2 className="panel-title">
                    <GitBranch size={14} color="#38bdf8" />
                    <span>{t.canvasTitle}</span>
                  </h2>
                  <p className="panel-subtitle">{t.canvasHint}</p>
                </div>
                {runSummary && (
                  <span className="mini-chip mono">
                    trace={runSummary.trace_id.slice(0, 12)}…
                  </span>
                )}
              </div>

              <div className="dag-svg-wrapper">
                <svg
                  className="dag-svg"
                  viewBox="0 0 865 395"
                  role="img"
                  aria-label={activePreset.title[locale]}
                >
                  <defs>
                    <marker
                      id="arrow-default"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#475569" />
                    </marker>
                    <marker
                      id="arrow-active"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#38bdf8" />
                    </marker>
                    <marker
                      id="arrow-critical"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#f59e0b" />
                    </marker>
                  </defs>

                  {/* Topological Wave Column Headers */}
                  {topologicalWaves.map((wave, wIdx) => {
                    const avgX =
                      wave.reduce((acc, n) => acc + n.x, 0) / Math.max(1, wave.length);
                    return (
                      <g key={`wave-hdr-${wIdx}`}>
                        <rect
                          x={avgX - 42}
                          y={8}
                          width={84}
                          height={18}
                          rx={9}
                          fill="rgba(15, 23, 42, 0.88)"
                          stroke="rgba(148, 163, 184, 0.2)"
                        />
                        <text
                          x={avgX}
                          y={20}
                          textAnchor="middle"
                          fill="#94a3b8"
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          WAVE 0{wIdx + 1} ({wave.length})
                        </text>
                      </g>
                    );
                  })}

                  {/* Directed Cubic Bezier DAG Edges */}
                  {activePreset.edges.map((edge) => {
                    const src = nodeMap.get(edge.source);
                    const dst = nodeMap.get(edge.target);
                    if (!src || !dst) return null;

                    const x1 = src.x + NODE_W / 2;
                    const y1 = src.y;
                    const x2 = dst.x - NODE_W / 2 - 2;
                    const y2 = dst.y;
                    const dx = Math.max(40, (x2 - x1) * 0.48);
                    const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                    const isCritEdge = criticalEdgePairs.has(`${edge.source}->${edge.target}`);
                    const dstStatus = nodeStatuses[edge.target] || 'IDLE';
                    const srcStatus = nodeStatuses[edge.source] || 'IDLE';
                    const isFlowing =
                      dstStatus === 'RUNNING' &&
                      (srcStatus === 'SUCCEEDED' || srcStatus === 'FALLBACK_REROUTED');

                    const strokeColor = isCritEdge
                      ? '#f59e0b'
                      : isFlowing
                        ? '#38bdf8'
                        : srcStatus === 'SUCCEEDED' || srcStatus === 'FALLBACK_REROUTED'
                          ? 'rgba(56, 189, 248, 0.42)'
                          : 'rgba(100, 116, 139, 0.42)';

                    const markerId = isCritEdge
                      ? 'url(#arrow-critical)'
                      : isFlowing
                        ? 'url(#arrow-active)'
                        : 'url(#arrow-default)';

                    const midX = (x1 + x2) / 2;
                    const midY = (y1 + y2) / 2 - 6;

                    return (
                      <g key={`${edge.source}->${edge.target}`}>
                        <path
                          d={pathD}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={isCritEdge ? 2.3 : 1.6}
                          markerEnd={markerId}
                          className={isFlowing ? 'edge-running' : undefined}
                        />
                        {edge.conditional_label && (
                          <g>
                            <rect
                              x={midX - 36}
                              y={midY - 9}
                              width={72}
                              height={15}
                              rx={4}
                              fill="#0b111e"
                              stroke="rgba(167, 139, 250, 0.45)"
                            />
                            <text
                              x={midX}
                              y={midY + 2}
                              textAnchor="middle"
                              fill="#c4b5fd"
                              fontSize="8.5"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {edge.conditional_label}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {/* Interactive Agent Nodes */}
                  {activePreset.nodes.map((node) => {
                    const span = spanByNodeId.get(node.node_id);
                    const status: NodeStatus =
                      nodeStatuses[node.node_id] || span?.status || 'IDLE';
                    const isSelected = selectedNodeId === node.node_id;
                    const isCrit = criticalNodeSet.has(node.node_id);

                    const tier: ModelTier =
                      span?.model_executed ||
                      nodeActiveModels[node.node_id] ||
                      scoreSemanticRoute(
                        node,
                        activePreset.default_budget_usd,
                        activePreset.nodes.length,
                        circuits,
                        chaos.enableCircuitBreaker
                      ).selected_model;

                    const tierSpec = MODEL_SPECS[tier];
                    const statusColor = statusAccentColor(status);
                    const left = node.x - NODE_W / 2;
                    const top = node.y - NODE_H / 2;

                    const cbBadgeLabel =
                      status === 'FALLBACK_REROUTED' || span?.fallback_used
                        ? 'FALLBACK'
                        : status === 'CIRCUIT_OPEN' || circuits[tier].state === 'OPEN'
                          ? 'OPEN'
                          : status === 'BUDGET_HALTED'
                            ? 'HALTED'
                            : circuits[tier].state === 'HALF_OPEN'
                              ? 'HALF_OPEN'
                              : 'CLOSED';

                    const cbBadgeFill =
                      cbBadgeLabel === 'FALLBACK' || cbBadgeLabel === 'HALTED' || cbBadgeLabel === 'HALF_OPEN'
                        ? 'rgba(245, 158, 11, 0.22)'
                        : cbBadgeLabel === 'OPEN'
                          ? 'rgba(244, 63, 94, 0.24)'
                          : 'rgba(16, 185, 129, 0.17)';

                    const cbBadgeText =
                      cbBadgeLabel === 'FALLBACK' || cbBadgeLabel === 'HALTED' || cbBadgeLabel === 'HALF_OPEN'
                        ? '#fbbf24'
                        : cbBadgeLabel === 'OPEN'
                          ? '#fb7185'
                          : '#34d399';

                    return (
                      <g
                        key={node.node_id}
                        className="dag-node-group"
                        onClick={() => setSelectedNodeId(node.node_id)}
                      >
                        {/* Selection / Running Halo */}
                        {isSelected && (
                          <rect
                            x={left - 3}
                            y={top - 3}
                            width={NODE_W + 6}
                            height={NODE_H + 6}
                            rx={12}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth={1.7}
                            strokeDasharray={status === 'RUNNING' ? '5 3' : undefined}
                          />
                        )}
                        {status === 'RUNNING' && (
                          <rect
                            x={left - 5}
                            y={top - 5}
                            width={NODE_W + 10}
                            height={NODE_H + 10}
                            rx={14}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth={2}
                            className="node-running-halo"
                          />
                        )}

                        {/* Card Surface */}
                        <rect
                          className="dag-node-rect"
                          x={left}
                          y={top}
                          width={NODE_W}
                          height={NODE_H}
                          rx={9}
                          fill={isSelected ? '#131d31' : '#0d1422'}
                          stroke={isCrit ? '#f59e0b' : statusColor}
                          strokeWidth={isCrit ? 1.6 : 1.2}
                        />

                        {/* Top Accent Strip */}
                        <line
                          x1={left + 10}
                          y1={top + 1}
                          x2={left + NODE_W - 10}
                          y2={top + 1}
                          stroke={tierSpec.accentColor}
                          strokeWidth={2}
                        />

                        {/* Row 1: Role + Status Dot / Critical Star */}
                        <circle cx={left + 13} cy={top + 15} r={3.8} fill={statusColor} />
                        <text
                          x={left + 22}
                          y={top + 18}
                          fill="#94a3b8"
                          fontSize="8.8"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {node.role.toUpperCase()}
                        </text>

                        {isCrit && (
                          <g>
                            <rect
                              x={left + NODE_W - 44}
                              y={top + 7}
                              width={36}
                              height={14}
                              rx={3.5}
                              fill="rgba(245, 158, 11, 0.2)"
                              stroke="rgba(245, 158, 11, 0.55)"
                            />
                            <text
                              x={left + NODE_W - 26}
                              y={top + 16.5}
                              textAnchor="middle"
                              fill="#fbbf24"
                              fontSize="7.8"
                              fontWeight="800"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              ★ CRIT
                            </text>
                          </g>
                        )}

                        {/* Row 2: Localized Node Title */}
                        <text
                          x={left + 11}
                          y={top + 36}
                          fill="#f8fafc"
                          fontSize="11.2"
                          fontWeight="700"
                        >
                          {truncateText(node.name[locale], 20)}
                        </text>

                        {/* Row 3: Model Tier Pill */}
                        <circle
                          cx={left + 14}
                          cy={top + 52}
                          r={3.2}
                          fill={tierSpec.accentColor}
                        />
                        <text
                          x={left + 21}
                          y={top + 55}
                          fill="#cbd5e1"
                          fontSize="9.2"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {SHORT_TIER_LABEL[tier]}
                        </text>

                        {/* Row 4: Circuit Breaker Badge + Latency/Cost */}
                        <rect
                          x={left + 10}
                          y={top + 63}
                          width={54}
                          height={14}
                          rx={3.5}
                          fill={cbBadgeFill}
                        />
                        <text
                          x={left + 37}
                          y={top + 72.5}
                          textAnchor="middle"
                          fill={cbBadgeText}
                          fontSize="7.8"
                          fontWeight="800"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {cbBadgeLabel}
                        </text>

                        <text
                          x={left + NODE_W - 10}
                          y={top + 72.5}
                          textAnchor="end"
                          fill="#94a3b8"
                          fontSize="8.6"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {span
                            ? `${span.duration_ms.toFixed(0)}ms · $${span.cost_usd.toFixed(4)}`
                            : `~${tierSpec.typicalLatencyMs}ms`}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="dag-legend-bar">
                <div className="legend-items">
                  {TIER_DISPLAY_ORDER.map((tier) => (
                    <span key={tier} className="legend-dot-item">
                      <span
                        className="legend-dot"
                        style={{ background: MODEL_SPECS[tier].accentColor }}
                      />
                      <span className="mono">{SHORT_TIER_LABEL[tier]}</span>
                    </span>
                  ))}
                </div>
                <span className="mono" style={{ color: '#fbbf24' }}>
                  ★ {t.criticalPathBadge}
                  {runSummary ? `: ${runSummary.critical_path_ms.toFixed(1)}ms` : ''}
                </span>
              </div>
            </div>

            {/* Live 4-Tier Model Circuit Breakers Matrix */}
            <div className="panel-card">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Shield size={14} color="#34d399" />
                  <span>{t.circuitMatrixTitle}</span>
                </h2>
              </div>

              <div className="circuit-grid">
                {TIER_DISPLAY_ORDER.map((tier) => {
                  const snap = circuits[tier];
                  const spec = MODEL_SPECS[tier];
                  return (
                    <div key={tier} className={`circuit-card state-${snap.state}`}>
                      <div className="circuit-top">
                        <span className="circuit-tier-name">
                          <span
                            className="tier-color-dot"
                            style={{ background: spec.accentColor }}
                          />
                          <span>{SHORT_TIER_LABEL[tier]}</span>
                        </span>
                        <span className={`circuit-badge ${snap.state} mono`}>{snap.state}</span>
                      </div>

                      <div className="circuit-meta-row mono">
                        <span>
                          fails: {snap.failure_count}/{snap.failure_threshold}
                        </span>
                        <span>trips: {snap.total_trips}</span>
                      </div>

                      <div className="circuit-meta-row mono">
                        <span>
                          ${spec.inputCostPer1M}/${spec.outputCostPer1M} /1M
                        </span>
                        <span>~{spec.typicalLatencyMs}ms</span>
                      </div>

                      {snap.last_error && (
                        <div className="circuit-err-line mono" title={snap.last_error}>
                          err: {snap.last_error}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT: Click-to-Inspect Agent Node & Span Detail Card */}
          <div className="panel-card">
            <div className="panel-header">
              <h2 className="panel-title">
                <Cpu size={14} color="#a78bfa" />
                <span>{t.inspectorTitle}</span>
              </h2>
              <span className="mini-chip mono">{selectedNode.node_id}</span>
            </div>

            <div className="inspector-head-meta">
              <div className="inspector-node-title">
                <span className="inspector-node-name">{selectedNode.name[locale]}</span>
                <span
                  className={`status-pill ${
                    nodeStatuses[selectedNode.node_id] || selectedSpan?.status || 'IDLE'
                  } mono`}
                >
                  {nodeStatuses[selectedNode.node_id] || selectedSpan?.status || 'IDLE'}
                </span>
              </div>

              <div className="inspector-sub-chips mono">
                <span className="mini-chip">role={selectedNode.role}</span>
                {selectedNode.strict_latency_sla_ms && (
                  <span className="mini-chip">SLA≤{selectedNode.strict_latency_sla_ms}ms</span>
                )}
                {selectedNode.requires_tool_schema && (
                  <span className="mini-chip">JSON Schema</span>
                )}
                {selectedSpan?.on_critical_path && (
                  <span className="crit-pill">{t.criticalPathBadge}</span>
                )}
              </div>
            </div>

            <div className="inspector-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'routing'}
                className={`inspector-tab ${inspectorTab === 'routing' ? 'active' : ''}`}
                onClick={() => setInspectorTab('routing')}
              >
                {t.inspectorTabRouting}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'output'}
                className={`inspector-tab ${inspectorTab === 'output' ? 'active' : ''}`}
                onClick={() => setInspectorTab('output')}
              >
                {t.inspectorTabOutput}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'otel'}
                className={`inspector-tab ${inspectorTab === 'otel' ? 'active' : ''}`}
                onClick={() => setInspectorTab('otel')}
              >
                {t.inspectorTabOtel}
              </button>
            </div>

            <div className="inspector-body">
              {inspectorTab === 'routing' && (
                <>
                  <div className="score-meters">
                    <div className="meter-row">
                      <div className="meter-label-line mono">
                        <span>Complexity Score</span>
                        <span>{previewRouting.complexity_score.toFixed(3)}</span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{
                            width: `${Math.min(100, previewRouting.complexity_score * 100)}%`,
                            background: '#38bdf8',
                          }}
                        />
                      </div>
                    </div>

                    <div className="meter-row">
                      <div className="meter-label-line mono">
                        <span>Reasoning Depth</span>
                        <span>{previewRouting.reasoning_depth_score.toFixed(3)}</span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{
                            width: `${Math.min(100, previewRouting.reasoning_depth_score * 100)}%`,
                            background: '#a78bfa',
                          }}
                        />
                      </div>
                    </div>

                    <div className="meter-row">
                      <div className="meter-label-line mono">
                        <span>USD Budget Pressure</span>
                        <span>{previewRouting.budget_pressure.toFixed(3)}</span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{
                            width: `${Math.min(100, previewRouting.budget_pressure * 100)}%`,
                            background:
                              previewRouting.budget_pressure >= 0.65 ? '#f59e0b' : '#10b981',
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="candidate-list">
                    {TIER_DISPLAY_ORDER.map((tier) => {
                      const util = previewRouting.candidate_scores[tier];
                      const isWinner =
                        (selectedSpan ? selectedSpan.model_executed : previewRouting.selected_model) ===
                        tier;
                      return (
                        <div
                          key={tier}
                          className={`candidate-row mono ${isWinner ? 'selected' : ''}`}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span
                              className="tier-color-dot"
                              style={{ background: MODEL_SPECS[tier].accentColor }}
                            />
                            <span>{tier}</span>
                          </span>
                          <span>
                            utility={util.toFixed(3)} {isWinner ? '★' : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="rationale-box">
                    <div
                      className="mono"
                      style={{ fontSize: 11, color: '#38bdf8', marginBottom: 4 }}
                    >
                      ROUTER RATIONALE
                    </div>
                    <div>{previewRouting.rationale}</div>
                  </div>
                </>
              )}

              {inspectorTab === 'output' && (
                <>
                  {selectedSpan?.error && (
                    <div className="error-callout mono">{selectedSpan.error}</div>
                  )}

                  {selectedSpan && (
                    <div className="inspector-sub-chips mono">
                      <span className="mini-chip">
                        {selectedSpan.fallback_used
                          ? `${selectedSpan.model_requested} → ${selectedSpan.model_executed}`
                          : selectedSpan.model_executed}
                      </span>
                      <span className="mini-chip">{selectedSpan.duration_ms.toFixed(1)}ms</span>
                      <span className="mini-chip">
                        {selectedSpan.input_tokens} in / {selectedSpan.output_tokens} out
                      </span>
                      <span className="mini-chip">${selectedSpan.cost_usd.toFixed(6)}</span>
                      <span className="mini-chip">tries={selectedSpan.attempt_count}</span>
                    </div>
                  )}

                  <div className="output-box">
                    {selectedSpan
                      ? selectedSpan.output_text
                      : selectedNode.simulated_finding[locale]}
                  </div>

                  <div className="rationale-box">
                    <div
                      className="mono"
                      style={{ fontSize: 10.5, color: '#94a3b8', marginBottom: 4 }}
                    >
                      AGENT SYSTEM DIRECTIVE
                    </div>
                    <div style={{ color: '#cbd5e1', fontSize: 11.5 }}>
                      {selectedNode.prompt_template}
                    </div>
                  </div>
                </>
              )}

              {inspectorTab === 'otel' && (
                <div className="json-viewer-wrap">
                  <button
                    type="button"
                    className="copy-json-btn"
                    onClick={handleCopySpanJson}
                  >
                    {copiedJson ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedJson ? 'Copied' : 'Copy'}</span>
                  </button>
                  <pre className="json-pre">{selectedSpanOtelJson}</pre>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ===== OpenTelemetry Execution Waterfall / Flamegraph Timeline ===== */}
        <section className="panel-card">
          <div className="panel-header">
            <div className="panel-title-wrap">
              <h2 className="panel-title">
                <Flame size={15} color="#f59e0b" />
                <span>{t.waterfallTitle}</span>
              </h2>
              <p className="panel-subtitle">{t.waterfallSubtitle}</p>
            </div>

            <button
              type="button"
              className="btn-secondary"
              disabled={!runSummary}
              onClick={handleExportOtlpJson}
            >
              <Download size={13} />
              <span>{t.exportOtlpBtn}</span>
            </button>
          </div>

          <div className="waterfall-ruler mono">
            <span>SPAN / AGENT NODE</span>
            <div className="ruler-ticks">
              <span>0ms</span>
              <span>{(maxTimelineMs * 0.25).toFixed(0)}ms</span>
              <span>{(maxTimelineMs * 0.5).toFixed(0)}ms</span>
              <span>{(maxTimelineMs * 0.75).toFixed(0)}ms</span>
              <span>{maxTimelineMs.toFixed(1)}ms</span>
            </div>
            <span style={{ textAlign: 'right' }}>MODEL TIER · COST</span>
          </div>

          <div className="waterfall-rows">
            {liveSpans.map((span) => {
              const nodeDef = nodeMap.get(span.node_id);
              const displayName = nodeDef ? nodeDef.name[locale] : span.node_name;
              const leftPct = Math.min(
                96,
                Math.max(0, (span.start_offset_ms / maxTimelineMs) * 100)
              );
              const widthPct = Math.min(
                100 - leftPct,
                Math.max(2.2, (span.duration_ms / maxTimelineMs) * 100)
              );

              const barColor =
                span.status === 'FAILED' || span.status === 'CIRCUIT_OPEN'
                  ? '#f43f5e'
                  : span.status === 'BUDGET_HALTED'
                    ? '#eab308'
                    : MODEL_SPECS[span.model_executed].accentColor;

              return (
                <div
                  key={`${span.span_id}-${span.node_id}`}
                  className={`waterfall-row ${selectedNodeId === span.node_id ? 'selected' : ''}`}
                  onClick={() => setSelectedNodeId(span.node_id)}
                >
                  <div className="wf-node-col">
                    <span className="wf-node-name">{displayName}</span>
                    {span.on_critical_path && (
                      <span className="crit-pill mono">{t.criticalPathBadge}</span>
                    )}
                  </div>

                  <div className="wf-track-col">
                    <div
                      className={`wf-span-bar mono ${span.on_critical_path ? 'critical' : ''}`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: barColor,
                      }}
                      title={`${displayName}: ${span.start_offset_ms}ms → ${span.end_offset_ms}ms (${span.duration_ms}ms)`}
                    >
                      {span.duration_ms.toFixed(1)}ms
                      {span.fallback_used ? ' · FAILOVER' : ''}
                    </div>
                  </div>

                  <div className="wf-meta-col mono">
                    <span
                      className="tier-pill"
                      style={{ borderColor: MODEL_SPECS[span.model_executed].accentColor }}
                    >
                      {span.model_executed}
                    </span>
                    <span>${span.cost_usd.toFixed(5)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ===== Empirical Benchmark Suite Table ===== */}
        <section className="panel-card">
          <div className="panel-header">
            <div className="panel-title-wrap">
              <h2 className="panel-title">
                <Activity size={15} color="#34d399" />
                <span>{t.benchmarkSectionTitle}</span>
              </h2>
              <p className="panel-subtitle">{t.benchmarkSectionSubtitle}</p>
            </div>
          </div>

          <div className="bench-table-wrap">
            <table className="bench-table">
              <thead>
                <tr>
                  <th>{t.benchColScenario}</th>
                  <th>{t.benchColP50}</th>
                  <th>{t.benchColP95}</th>
                  <th>{t.benchColP99}</th>
                  <th>{t.benchColSuccess}</th>
                  <th>{t.benchColCost}</th>
                </tr>
              </thead>
              <tbody>
                {EMPIRICAL_BENCHMARK_DATA.rows.map((row) => {
                  const barPct = Math.round((row.p50Ms / 260) * 100);
                  const barColor =
                    row.badge === 'aegis'
                      ? '#10b981'
                      : row.badge === 'degraded'
                        ? '#f43f5e'
                        : row.badge === 'parallel'
                          ? '#38bdf8'
                          : '#64748b';

                  return (
                    <tr
                      key={row.id}
                      className={
                        row.badge === 'aegis'
                          ? 'row-aegis'
                          : row.badge === 'degraded'
                            ? 'row-degraded'
                            : undefined
                      }
                    >
                      <td>{row.label[locale]}</td>
                      <td className="mono">
                        <div className="p50-bar-cell">
                          <span>{row.p50Ms.toFixed(2)}ms</span>
                          <div className="p50-mini-track">
                            <div
                              className="p50-mini-fill"
                              style={{ width: `${barPct}%`, background: barColor }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="mono">{row.p95Ms.toFixed(2)}ms</td>
                      <td className="mono">{row.p99Ms.toFixed(2)}ms</td>
                      <td className="mono col-success">{row.successPct.toFixed(2)}%</td>
                      <td className="mono">${row.avgCostUsd.toFixed(5)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* ===== Footer ===== */}
        <footer className="studio-footer">
          <div>
            <strong>Aegis-Flow v1.0.0</strong> · Built by{' '}
            <strong>{PROFILE_CONFIG.authorDisplayName}</strong> (@{PROFILE_CONFIG.githubHandle} /{' '}
            {PROFILE_CONFIG.secondaryHandle} · {PROFILE_CONFIG.affiliation})
          </div>
          <div className="footer-links">
            <a href={PROFILE_CONFIG.portfolioHubUrl}>{t.portfolioHub}</a>
            {PROFILE_CONFIG.siblingStudios.map((s) => (
              <a key={s.id} href={s.liveUrl}>
                {s.name}
              </a>
            ))}
            <a href={PROFILE_CONFIG.currentRepoUrl} target="_blank" rel="noreferrer">
              GitHub Repository
            </a>
          </div>
        </footer>
      </main>

      {/* ===== Optional BYOK Live Gemini API Drawer / Modal ===== */}
      {isByokOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="byok-modal-title"
        >
          <div className="modal-card">
            <h3 id="byok-modal-title" className="modal-title">
              <Lock size={16} color="#34d399" />
              <span>{t.byokModalTitle}</span>
            </h3>
            <p className="modal-desc">{t.byokModalDesc}</p>

            <input
              type="password"
              className="studio-input mono"
              placeholder={t.byokInputPlaceholder}
              value={draftApiKey}
              onChange={(e) => setDraftApiKey(e.target.value)}
              autoComplete="off"
            />

            <div className="ram-notice">{t.byokRamNotice}</div>

            <div className="modal-actions">
              {isLiveGemini && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setGeminiApiKey('');
                    setDraftApiKey('');
                    setIsByokOpen(false);
                  }}
                >
                  {t.byokClearBtn}
                </button>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setIsByokOpen(false)}
              >
                {t.byokCancelBtn}
              </button>
              <button
                type="button"
                className="btn-execute"
                onClick={() => {
                  setGeminiApiKey(draftApiKey.trim());
                  setIsByokOpen(false);
                }}
              >
                {t.byokSaveBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
