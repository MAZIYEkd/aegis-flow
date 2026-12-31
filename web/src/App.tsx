import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Info,
  Key,
  Layers,
  Lock,
  Moon,
  Play,
  RotateCcw,
  Shield,
  Sliders,
  Sun,
  Terminal,
  TrendingDown,
  Zap,
} from 'lucide-react';
import { PROFILE_CONFIG } from './config/profile.config';
import { MODEL_SPECS, RETESTED, WORKFLOW_PRESETS } from './data/presets';
import {
  computeTopologicalWaves,
  createInitialCircuits,
  executeInteractiveDag,
  scoreSemanticRoute,
} from './engine/liveRunner';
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
type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'aegis-flow_theme_v2';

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
  'local-qwen-vllm': 'Qwen-vLLM',
};

const plainRetry = RETESTED.rows[1];
const withBreaker = RETESTED.rows[3];

const COMPACT_TIER_LABEL: Record<ModelTier, string> = {
  'claude-3.7-sonnet': 'sonnet-3.7',
  'gemini-2.5-pro': 'gemini-pro',
  'gemini-2.5-flash': 'gemini-flash',
  'local-qwen-vllm': 'qwen-local',
};

const TIER_SWATCH: Record<ThemeMode, Record<ModelTier, string>> = {
  light: {
    'claude-3.7-sonnet': '#0a0a0a',
    'gemini-2.5-pro': '#52525b',
    'gemini-2.5-flash': '#1d4ed8',
    'local-qwen-vllm': '#15803d',
  },
  dark: {
    'claude-3.7-sonnet': '#f4f4f5',
    'gemini-2.5-pro': '#a1a1aa',
    'gemini-2.5-flash': '#60a5fa',
    'local-qwen-vllm': '#4ade80',
  },
};

const NODE_W = 172;
const NODE_H = 84;

interface EditorialCopy {
  homeLabel: string;
  suiteNavLabel: string;
  modeOffline: string;
  modeLive: string;
  themeToDark: string;
  themeToLight: string;
  heroMeta: string;
  heroTitle: string;
  heroSubtitle: string;
  methodologyNote: string;
  benchHeaderTitle: string;
  benchEvidenceLink: string;
  benchStatSpeedup: string;
  benchStatSpeedupSub: string;
  benchStatRecovery: string;
  benchStatRecoverySub: string;
  benchStatFailed: string;
  benchStatFailedSub: string;
  selectPresetLabel: string;
  queryPromptLabel: string;
  executeBtn: string;
  executingBtn: string;
  resetBtn: string;
  replayBtn: string;
  checkpointTitle: string;
  checkpointDesc: string;
  kpiWallClock: string;
  kpiSpeedup: string;
  kpiCost: string;
  kpiSavings: string;
  kpiTokens: string;
  kpiFailovers: string;
  kpiSeqSum: string;
  kpiWaves: string;
  kpiCap: string;
  kpiFrontier: string;
  kpiReplayed: string;
  kpiNodes: string;
  kpiStatus: string;
  kpiReady: string;
  controlsTitle: string;
  controlsSubtitle: string;
  presetHealthy: string;
  presetFailover: string;
  presetUnprotected: string;
  presetBudgetCap: string;
  toggle429: string;
  toggle429Desc: string;
  toggleTimeout: string;
  toggleTimeoutDesc: string;
  toggleTightBudget: string;
  toggleTightBudgetDesc: string;
  toggleCB: string;
  toggleCBDesc: string;
  toggleRouter: string;
  toggleRouterDesc: string;
  toggleSeq: string;
  toggleSeqDesc: string;
  canvasTitle: string;
  canvasHint: string;
  wavePrefix: string;
  criticalLabel: string;
  circuitTitle: string;
  circuitFails: string;
  circuitTrips: string;
  inspectorTitle: string;
  tabRouting: string;
  tabOutput: string;
  tabOtel: string;
  labelComplexity: string;
  labelReasoning: string;
  labelBudgetPressure: string;
  labelUtility: string;
  labelRationale: string;
  labelDirective: string;
  labelTries: string;
  btnCopy: string;
  btnCopied: string;
  waterfallTitle: string;
  waterfallSubtitle: string;
  exportOtlpBtn: string;
  wfColSpan: string;
  wfColMeta: string;
  wfEmpty: string;
  benchTitle: string;
  benchSubtitle: string;
  benchColScenario: string;
  benchCol15: string;
  benchCol30: string;
  benchColCi: string;
  benchColFailed: string;
  benchFootnote: string;
  byokTitle: string;
  byokDesc: string;
  byokPlaceholder: string;
  byokNotice: string;
  byokSave: string;
  byokClear: string;
  byokCancel: string;
  footerSource: string;
}

const COPY: Record<Locale, EditorialCopy> = {
  en: {
    homeLabel: 'MA ZIYE',
    suiteNavLabel: 'Systems suite navigation',
    modeOffline: 'Offline sim',
    modeLive: 'Live Gemini',
    themeToDark: 'Switch to dark mode',
    themeToLight: 'Switch to light mode',
    heroMeta: 'v1.0.0 · Async multi-agent DAG runtime · Python & TypeScript',
    heroTitle: 'Aegis-Flow',
    heroSubtitle:
      'Topological parallel scheduler for multi-agent graphs with a 3-state circuit breaker, complexity- and budget-aware model routing, SHA-256 checkpoint replay, and critical-path trace waterfall.',
    methodologyNote:
      'Methodology: Default runs execute on an offline deterministic simulator in the browser (optional BYOK key runs live Gemini calls in browser RAM only). Latency and USD cost values are relative model-catalog estimates, not billed provider telemetry.',
    benchHeaderTitle: 'Simulated · 1,000 runs per setting',
    benchEvidenceLink: 'Scripts and results',
    benchStatSpeedup: 'Parallel over sequential, p50',
    benchStatSpeedupSub: '4 graphs, 2 latency models',
    benchStatRecovery: 'Workflows finished',
    benchStatRecoverySub: '30% of calls fail, against plain retry',
    benchStatFailed: 'Failed calls with the breaker',
    benchStatFailedSub: 'during endpoint-wide outages',
    selectPresetLabel: 'DAG topology preset',
    queryPromptLabel: 'Task input',
    executeBtn: 'Run DAG',
    executingBtn: 'Running...',
    resetBtn: 'Reset',
    replayBtn: 'Resume checkpoint (+$0.045)',
    checkpointTitle: 'Budget guardrail halted run — checkpoint saved',
    checkpointDesc:
      'Completed upstream nodes are locked under a SHA-256 digest. Resuming allocates +$0.045 and executes only remaining nodes without repeating prior work.',
    kpiWallClock: 'Wall-clock',
    kpiSpeedup: 'Parallel speedup',
    kpiCost: 'Est. spend',
    kpiSavings: 'vs frontier pin',
    kpiTokens: 'Tokens',
    kpiFailovers: 'Failovers / trips',
    kpiSeqSum: 'seq sum',
    kpiWaves: 'waves',
    kpiCap: 'cap',
    kpiFrontier: 'frontier',
    kpiReplayed: 'replayed',
    kpiNodes: 'nodes',
    kpiStatus: 'status',
    kpiReady: 'READY',
    controlsTitle: 'Fault injection & guardrails',
    controlsSubtitle: 'Toggle upstream failures and runtime controls to compare behavior',
    presetHealthy: 'Healthy parallel',
    presetFailover: '429 + failover',
    presetUnprotected: '429 unprotected',
    presetBudgetCap: '$0.005 cap',
    toggle429: 'HTTP 429 rate-limit storm',
    toggle429Desc: 'Throttles frontier endpoints to trip circuit OPEN and trigger fallback',
    toggleTimeout: 'Latency timeout spike',
    toggleTimeoutDesc: 'Triggers per-node deadline timeout and jittered exponential retry',
    toggleTightBudget: 'Tight cost cap ($0.005)',
    toggleTightBudgetDesc: 'Halts before exceeding $0.005 and emits a replayable checkpoint',
    toggleCB: '3-state circuit breaker',
    toggleCBDesc: 'CLOSED → OPEN → HALF_OPEN state machine with cross-tier failover',
    toggleRouter: 'Complexity & budget router',
    toggleRouterDesc: 'Scores reasoning depth, latency SLA, and remaining budget across 4 tiers',
    toggleSeq: 'Force sequential chain',
    toggleSeqDesc: 'Disables parallel wave gather to measure fan-out speedup directly',
    canvasTitle: 'Topological DAG canvas',
    canvasHint: 'Select any node to inspect routing scores, output, and OTel span JSON',
    wavePrefix: 'WAVE',
    criticalLabel: 'CRITICAL PATH',
    circuitTitle: 'Model circuit breakers',
    circuitFails: 'fails',
    circuitTrips: 'trips',
    inspectorTitle: 'Node inspector',
    tabRouting: 'Routing',
    tabOutput: 'Output',
    tabOtel: 'OTel JSON',
    labelComplexity: 'Complexity score',
    labelReasoning: 'Reasoning depth',
    labelBudgetPressure: 'Budget pressure',
    labelUtility: 'utility',
    labelRationale: 'Routing rationale',
    labelDirective: 'System directive',
    labelTries: 'tries',
    btnCopy: 'Copy',
    btnCopied: 'Copied',
    waterfallTitle: 'Execution waterfall & critical path',
    waterfallSubtitle: 'Timeline overlap across concurrent topological waves',
    exportOtlpBtn: 'Export OTLP JSON',
    wfColSpan: 'SPAN / NODE',
    wfColMeta: 'MODEL · COST',
    wfEmpty: 'No spans recorded yet. Run a DAG to inspect execution timing.',
    benchTitle: 'Workflows that finish when model calls fail (simulated)',
    benchSubtitle:
      'Re-tested on 2026-12-31. 1,000 runs per cell on the 6-node graph. Every model can fail, the fallback models too. Half of the time a retry runs into the same 429.',
    benchColScenario: 'Configuration',
    benchCol15: '15% fail',
    benchCol30: '30% fail',
    benchColCi: '95% CI at 30%',
    benchColFailed: 'Failed calls per run',
    benchFootnote:
      'The gain comes from the fallback models. If failures are independent, plain retry does about as well (84.1%). The breaker mainly saves wasted calls. Nothing here calls a real LLM, so real latency, cost and answer quality will differ.',
    byokTitle: 'Live Gemini API mode (optional)',
    byokDesc:
      'By default Aegis-Flow uses the offline deterministic simulator. You may optionally enter a Gemini API key to send real requests from each DAG node.',
    byokPlaceholder: 'AIzaSy... (browser RAM only)',
    byokNotice:
      'The key stays strictly in React state (never written to localStorage, cookies, or any backend) and calls generativelanguage.googleapis.com directly.',
    byokSave: 'Use live Gemini',
    byokClear: 'Revert to simulator',
    byokCancel: 'Close',
    footerSource: 'Source',
  },
  zh: {
    homeLabel: 'MA ZIYE',
    suiteNavLabel: '系统套件导航',
    modeOffline: '离线仿真',
    modeLive: 'Gemini 实时',
    themeToDark: '切换深色模式',
    themeToLight: '切换浅色模式',
    heroMeta: 'v1.0.0 · 异步多智能体 DAG 运行时 · Python 与 TypeScript',
    heroTitle: 'Aegis-Flow',
    heroSubtitle:
      '面向多智能体图的拓扑并行调度器，内置三态熔断器、复杂度与预算感知路由、SHA-256 检查点重放以及关键路径瀑布流视图。',
    methodologyNote:
      '方法说明：默认在浏览器内通过离线确定性仿真器运行（可选填 BYOK 密钥，仅在浏览器内存中直连 Gemini API）。延迟与美元成本为基于模型目录费率的相对估算值，非真实账单遥测。',
    benchHeaderTitle: '模拟结果 · 每种设置 1,000 次',
    benchEvidenceLink: '脚本与结果',
    benchStatSpeedup: '并行比串行快（p50）',
    benchStatSpeedupSub: '4 种图，2 种延迟模型',
    benchStatRecovery: '跑完的工作流',
    benchStatRecoverySub: '三成调用失败，对比单纯重试',
    benchStatFailed: '熔断器减少的失败调用',
    benchStatFailedSub: '整个接口故障期间',
    selectPresetLabel: 'DAG 拓扑预设',
    queryPromptLabel: '任务输入',
    executeBtn: '运行 DAG',
    executingBtn: '运行中...',
    resetBtn: '重置',
    replayBtn: '恢复检查点 (+$0.045)',
    checkpointTitle: '预算护栏已停止运行 — 检查点已保存',
    checkpointDesc:
      '已完成的上游节点已通过 SHA-256 摘要锁定。恢复执行将追加 $0.045 预算，仅运行剩余未完成节点，避免重复计算。',
    kpiWallClock: '墙钟延迟',
    kpiSpeedup: '并行加速比',
    kpiCost: '估算花费',
    kpiSavings: '较全前沿模型',
    kpiTokens: 'Tokens',
    kpiFailovers: '回退 / 熔断',
    kpiSeqSum: '串行累计',
    kpiWaves: '波次',
    kpiCap: '上限',
    kpiFrontier: '前沿基线',
    kpiReplayed: '重放',
    kpiNodes: '节点',
    kpiStatus: '状态',
    kpiReady: '就绪',
    controlsTitle: '故障注入与护栏',
    controlsSubtitle: '切换上游故障与调度策略以对比行为差异',
    presetHealthy: '正常并行',
    presetFailover: '429 + 自动回退',
    presetUnprotected: '429 无保护',
    presetBudgetCap: '$0.005 上限',
    toggle429: 'HTTP 429 限流风暴',
    toggle429Desc: '对前沿模型端点注入限流，触发 OPEN 熔断与跨层降级',
    toggleTimeout: '延迟超时尖峰',
    toggleTimeoutDesc: '触发单节点截止时间超时与带抖动的指数退避重试',
    toggleTightBudget: '严格成本上限 ($0.005)',
    toggleTightBudgetDesc: '在超出 $0.005 前安全停机并输出可重放检查点',
    toggleCB: '三态熔断器',
    toggleCBDesc: 'CLOSED → OPEN → HALF_OPEN 状态机，支持跨模型层级回退',
    toggleRouter: '复杂度与预算路由',
    toggleRouterDesc: '按推理深度、延迟 SLA 与剩余预算在 4 层模型间评分选择',
    toggleSeq: '强制串行链',
    toggleSeqDesc: '关闭并行波次 gather 以直接对比扇出加速比',
    canvasTitle: '拓扑 DAG 画布',
    canvasHint: '点击任意节点检查路由评分、输出内容与 OTel Span JSON',
    wavePrefix: '波次',
    criticalLabel: '关键路径',
    circuitTitle: '模型熔断器状态',
    circuitFails: '失败',
    circuitTrips: '跳闸',
    inspectorTitle: '节点检查器',
    tabRouting: '路由',
    tabOutput: '输出',
    tabOtel: 'OTel JSON',
    labelComplexity: '复杂度评分',
    labelReasoning: '推理深度',
    labelBudgetPressure: '预算压力',
    labelUtility: '效用',
    labelRationale: '路由依据',
    labelDirective: '系统指令',
    labelTries: '尝试',
    btnCopy: '复制',
    btnCopied: '已复制',
    waterfallTitle: '执行瀑布流与关键路径',
    waterfallSubtitle: '并行拓扑波次的时间轴重叠与瓶颈路径',
    exportOtlpBtn: '导出 OTLP JSON',
    wfColSpan: 'SPAN / 节点',
    wfColMeta: '模型 · 成本',
    wfEmpty: '暂无 Span 记录。运行一次 DAG 以查看执行时序。',
    benchTitle: '模型调用失败时，有多少工作流能跑完（模拟）',
    benchSubtitle:
      '2026-12-31 重新测试。6 节点图，每格 1,000 次。所有模型都可能失败，备用模型也不例外；重试时有一半概率遇到同一个 429。',
    benchColScenario: '配置方案',
    benchCol15: '15% 失败',
    benchCol30: '30% 失败',
    benchColCi: '30% 时的 95% 区间',
    benchColFailed: '每次运行的失败调用',
    benchFootnote:
      '提升来自备用模型。如果每次失败互不相关，单纯重试的效果也差不多（84.1%）。熔断器主要是省下无用的调用。这里没有调用真实的大模型，实际延迟、成本和回答质量会不同。',
    byokTitle: 'Gemini 实时 API 模式（可选）',
    byokDesc:
      'Aegis-Flow 默认使用离线确定性仿真器。您也可以选择输入 Gemini API Key，在各 DAG 节点间发送真实请求。',
    byokPlaceholder: 'AIzaSy...（仅保留在浏览器内存）',
    byokNotice:
      '密钥仅驻留在 React 内存状态中（不会写入 localStorage、Cookie 或任何后端服务器），仅直接请求 generativelanguage.googleapis.com。',
    byokSave: '启用 Gemini',
    byokClear: '切回仿真器',
    byokCancel: '关闭',
    footerSource: '源码',
  },
  ja: {
    homeLabel: 'MA ZIYE',
    suiteNavLabel: 'スイートナビゲーション',
    modeOffline: 'オフライン検証',
    modeLive: 'Gemini 実 API',
    themeToDark: 'ダークモードに切替',
    themeToLight: 'ライトモードに切替',
    heroMeta: 'v1.0.0 · 非同期マルチエージェント DAG ランタイム · Python / TypeScript',
    heroTitle: 'Aegis-Flow',
    heroSubtitle:
      'マルチエージェントグラフ向けのトポロジカル並列スケジューラ。3状態サーキットブレーカー、複雑度・予算ルーター、SHA-256 チェックポイント再開、クリティカルパス・ウォーターフォールを備えます。',
    methodologyNote:
      '検証方針：既定ではブラウザ内のオフライン決定論的シミュレータで実行されます（任意の BYOK キーはブラウザの RAM のみに保持され、Gemini API を直接呼び出します）。遅延とコストはモデルカタログに基づく相対的な推定値であり、実請求データではありません。',
    benchHeaderTitle: 'シミュレーション · 条件ごとに 1,000 回',
    benchEvidenceLink: 'スクリプトと結果',
    benchStatSpeedup: '並列と逐次の比（p50）',
    benchStatSpeedupSub: 'グラフ 4 種、遅延モデル 2 種',
    benchStatRecovery: '完走したワークフロー',
    benchStatRecoverySub: '3 割の呼び出しが失敗、再試行のみと比較',
    benchStatFailed: 'ブレーカーで減った失敗呼び出し',
    benchStatFailedSub: 'エンドポイント全体の障害時',
    selectPresetLabel: 'DAG トポロジープリセット',
    queryPromptLabel: 'タスク入力',
    executeBtn: 'DAG を実行',
    executingBtn: '実行中...',
    resetBtn: 'リセット',
    replayBtn: 'チェックポイント再開 (+$0.045)',
    checkpointTitle: '予算上限により停止 — チェックポイントを保存',
    checkpointDesc:
      '完了済みの上流ノードは SHA-256 ダイジェストで固定されています。再開すると +$0.045 を追加し、未完了ノードのみを実行します。',
    kpiWallClock: '実時間遅延',
    kpiSpeedup: '並列加速比',
    kpiCost: '推定コスト',
    kpiSavings: '上位固定比',
    kpiTokens: 'Tokens',
    kpiFailovers: '迂回 / 遮断',
    kpiSeqSum: '逐次合計',
    kpiWaves: 'ウェーブ',
    kpiCap: '上限',
    kpiFrontier: '上位基準',
    kpiReplayed: '再開',
    kpiNodes: 'ノード',
    kpiStatus: '状態',
    kpiReady: '待機中',
    controlsTitle: '障害注入とガードレール',
    controlsSubtitle: '上流障害や制御方式を切り替えて挙動を比較',
    presetHealthy: '正常並列',
    presetFailover: '429 + 迂回',
    presetUnprotected: '429 保護なし',
    presetBudgetCap: '$0.005 上限',
    toggle429: 'HTTP 429 レート制限',
    toggle429Desc: '上位エンドポイントに制限を注入し、OPEN 遮断と代替層への迂回を検証',
    toggleTimeout: 'タイムアウト遅延スパイク',
    toggleTimeoutDesc: 'ノード単位のタイムアウトとジッター付き指数バックオフ再試行を発動',
    toggleTightBudget: '厳格コスト上限 ($0.005)',
    toggleTightBudgetDesc: '$0.005 超過前に安全停止し、再開可能なチェックポイントを保存',
    toggleCB: '3状態サーキットブレーカー',
    toggleCBDesc: 'CLOSED → OPEN → HALF_OPEN の状態遷移で階層間フェイルオーバー',
    toggleRouter: '複雑度・予算ルーター',
    toggleRouterDesc: '推論深度・遅延 SLA・残余予算から 4 階層モデルをスコア評価',
    toggleSeq: '逐次チェーン強制',
    toggleSeqDesc: '並列ウェーブ gather を無効化して並列化倍率を比較計測',
    canvasTitle: 'トポロジカル DAG キャンバス',
    canvasHint: 'ノードをクリックしてルーティング根拠・出力・OTel Span JSON を確認',
    wavePrefix: 'WAVE',
    criticalLabel: 'クリティカルパス',
    circuitTitle: 'サーキットブレーカー状態',
    circuitFails: '失敗',
    circuitTrips: '遮断',
    inspectorTitle: 'ノードインスペクタ',
    tabRouting: 'ルーティング',
    tabOutput: '出力',
    tabOtel: 'OTel JSON',
    labelComplexity: '複雑度スコア',
    labelReasoning: '推論深度',
    labelBudgetPressure: '予算負荷',
    labelUtility: '効用',
    labelRationale: '選定理由',
    labelDirective: 'システム指示',
    labelTries: '試行',
    btnCopy: 'コピー',
    btnCopied: '済',
    waterfallTitle: '実行ウォーターフォールとクリティカルパス',
    waterfallSubtitle: '並列ウェーブのタイムライン重なりとボトルネック経路',
    exportOtlpBtn: 'OTLP JSON 出力',
    wfColSpan: 'SPAN / ノード',
    wfColMeta: 'モデル · コスト',
    wfEmpty: 'Span がまだありません。DAG を実行してタイムラインを表示してください。',
    benchTitle: 'モデル呼び出しが失敗するときの完走率（シミュレーション）',
    benchSubtitle:
      '2026-12-31 に再測定。6 ノードのグラフで各 1,000 回。切り替え先を含むすべてのモデルが失敗し得る設定で、再試行の半分は同じ 429 に当たります。',
    benchColScenario: '構成',
    benchCol15: '15% が失敗',
    benchCol30: '30% が失敗',
    benchColCi: '30% 時の 95% 区間',
    benchColFailed: '1 回あたりの失敗呼び出し',
    benchFootnote:
      '改善の大半はモデルの切り替えによるものです。失敗が互いに独立なら、再試行だけでもほぼ同じ結果です（84.1%）。ブレーカーの主な効果は無駄な呼び出しの削減です。実際の LLM は呼び出していないため、実環境の遅延、コスト、回答品質は異なります。',
    byokTitle: 'ライブ Gemini API モード（任意）',
    byokDesc:
      '既定ではオフライン決定論的シミュレータを使用します。任意で Gemini API キーを入力すると、各ノードで実リクエストを実行できます。',
    byokPlaceholder: 'AIzaSy...（ブラウザ RAM のみ）',
    byokNotice:
      'キーは React のメモリ状態のみに保持され、localStorage・Cookie・外部サーバーには保存されません。generativelanguage.googleapis.com を直接呼び出します。',
    byokSave: 'Gemini を使用',
    byokClear: 'シミュレータに戻す',
    byokCancel: '閉じる',
    footerSource: 'リポジトリ',
  },
};

function renderTextWithInlineCode(text: string): React.ReactNode {
  if (!text.includes('`')) return text;
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code key={idx} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function truncateText(str: string, maxChars: number): string {
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars - 1)}…`;
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function App(): React.ReactElement {
  const [locale, setLocale] = useState<Locale>('en');
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const c = COPY[locale];

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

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

  const isDark = theme === 'dark';
  const swatch = TIER_SWATCH[theme];

  const semanticColors = useMemo(
    () => ({
      sage: isDark ? '#4ade80' : '#15803d',
      sageBg: isDark ? 'rgba(21, 128, 61, 0.16)' : '#f0fdf4',
      sageBorder: isDark ? 'rgba(74, 222, 128, 0.35)' : '#bbf7d0',
      ochre: isDark ? '#facc15' : '#a16207',
      ochreBg: isDark ? 'rgba(161, 98, 7, 0.18)' : '#fefce8',
      ochreBorder: isDark ? 'rgba(250, 204, 21, 0.36)' : '#fde68a',
      crimson: isDark ? '#f87171' : '#b91c1c',
      crimsonBg: isDark ? 'rgba(185, 28, 28, 0.18)' : '#fef2f2',
      crimsonBorder: isDark ? 'rgba(248, 113, 113, 0.38)' : '#fecaca',
      blue: isDark ? '#60a5fa' : '#1d4ed8',
      ink: isDark ? '#fafafa' : '#0a0a0a',
      inkMuted: isDark ? '#a1a1aa' : '#52525b',
      inkSubtle: isDark ? '#71717a' : '#71717a',
      nodeFill: isDark ? '#111113' : '#ffffff',
      nodeSelectedFill: isDark ? '#18181b' : '#fafafa',
      borderIdle: isDark ? '#3f3f46' : '#d4d4d8',
      borderHairline: isDark ? '#27272a' : '#e4e4e7',
      edgeIdle: isDark ? '#3f3f46' : '#d4d4d8',
      edgeDone: isDark ? '#71717a' : '#71717a',
      badgeIdleBg: isDark ? '#18181b' : '#f4f4f5',
      barText: isDark ? '#09090b' : '#ffffff',
    }),
    [isDark]
  );

  const nodeStatusColor = useCallback(
    (status: NodeStatus): string => {
      switch (status) {
        case 'SUCCEEDED':
          return semanticColors.sage;
        case 'FALLBACK_REROUTED':
        case 'BUDGET_HALTED':
          return semanticColors.ochre;
        case 'RUNNING':
          return semanticColors.blue;
        case 'FAILED':
        case 'CIRCUIT_OPEN':
          return semanticColors.crimson;
        case 'IDLE':
        default:
          return semanticColors.borderIdle;
      }
    },
    [semanticColors]
  );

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

  // Auto-run initial deterministic wave execution once on mount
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

  const selectedNode: AgentNodeDef = nodeMap.get(selectedNodeId) || activePreset.nodes[0];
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
  }, [
    activePreset,
    chaos.enableCircuitBreaker,
    chaos.tightCostBudget,
    circuits,
    selectedNode,
    selectedSpan,
  ]);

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
      {/* ===== Minimal Single-Row Top Bar ===== */}
      <header className="suite-topbar">
        <div className="suite-topbar-inner">
          <div className="suite-left">
            <a
              href={PROFILE_CONFIG.portfolioHubUrl}
              className="hub-back-link"
              title={`${PROFILE_CONFIG.displayName} — ${PROFILE_CONFIG.portfolioHubUrl}`}
            >
              <ArrowLeft size={13} />
              <span>{c.homeLabel}</span>
            </a>

            <span className="topbar-divider" aria-hidden="true" />

            <nav className="suite-nav-links" aria-label={c.suiteNavLabel}>
              {PROFILE_CONFIG.siblingStudios.map((studio) => {
                const isActive = studio.id === PROFILE_CONFIG.currentRepoId;
                return (
                  <a
                    key={studio.id}
                    href={studio.liveUrl}
                    className={`suite-link mono ${isActive ? 'active' : ''}`}
                    title={studio.tagline}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {studio.name}
                  </a>
                );
              })}
            </nav>
          </div>

          <div className="suite-right">
            <div className="locale-switcher" role="group" aria-label="Language switcher">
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
              title={isLiveGemini ? c.modeLive : c.modeOffline}
            >
              <Key size={12} />
              <span className="byok-label-text">
                {isLiveGemini ? c.modeLive : c.modeOffline}
              </span>
            </button>

            <button
              type="button"
              className="topbar-icon-btn"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={isDark ? c.themeToLight : c.themeToDark}
              title={isDark ? c.themeToLight : c.themeToDark}
            >
              {isDark ? <Sun size={13} /> : <Moon size={13} />}
            </button>

            <a
              href={PROFILE_CONFIG.currentRepoUrl}
              target="_blank"
              rel="noreferrer"
              className="github-link-btn"
              title={PROFILE_CONFIG.currentRepoUrl}
            >
              <GitBranch size={12} />
              <span className="github-label-text">GitHub</span>
              <ExternalLink size={10} />
            </a>
          </div>
        </div>
      </header>

      {/* ===== Main Studio Workspace ===== */}
      <main className="studio-shell">
        {/* Editorial Hero + Benchmark Summary */}
        <section className="hero-section">
          <div>
            <div className="hero-meta-line mono">{c.heroMeta}</div>
            <h1 className="hero-title">{c.heroTitle}</h1>
            <p className="hero-subtitle">{c.heroSubtitle}</p>
            <p className="methodology-note">
              <Info size={13} />
              <span>{c.methodologyNote}</span>
            </p>
          </div>

          <div className="bench-summary-card">
            <div className="bench-summary-header">
              <span className="bench-summary-title">{c.benchHeaderTitle}</span>
              <a
                className="bench-summary-file mono"
                href={RETESTED.evidenceUrl}
                target="_blank"
                rel="noreferrer"
              >
                {c.benchEvidenceLink}
              </a>
            </div>

            <div className="bench-triad">
              <div className="bench-stat">
                <div className="bench-stat-val mono">
                  {RETESTED.parallelSpeedup.min.toFixed(2)}–{RETESTED.parallelSpeedup.max.toFixed(2)}×
                </div>
                <div className="bench-stat-label">{c.benchStatSpeedup}</div>
                <div className="bench-stat-sub">{c.benchStatSpeedupSub}</div>
              </div>

              <div className="bench-stat">
                <div className="bench-stat-val sage mono">
                  {withBreaker.at30Pct}% vs {plainRetry.at30Pct}%
                </div>
                <div className="bench-stat-label">{c.benchStatRecovery}</div>
                <div className="bench-stat-sub">{c.benchStatRecoverySub}</div>
              </div>

              <div className="bench-stat">
                <div className="bench-stat-val mono">
                  −{RETESTED.breakerFailedCallsAvoidedPct}%
                </div>
                <div className="bench-stat-label">{c.benchStatFailed}</div>
                <div className="bench-stat-sub">{c.benchStatFailedSub}</div>
              </div>
            </div>
          </div>
        </section>

        {/* Preset Selector + Task Input + Run Controls */}
        <section className="command-bar">
          <div className="field-group">
            <label className="field-label" htmlFor="preset-select">
              <Layers size={12} />
              <span>{c.selectPresetLabel}</span>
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
              <span>{c.queryPromptLabel}</span>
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
              className="btn-primary"
              disabled={isExecuting}
              onClick={() => void triggerDagExecution()}
            >
              <Play size={13} />
              <span>{isExecuting ? c.executingBtn : c.executeBtn}</span>
            </button>

            <button type="button" className="btn-secondary" onClick={handleResetBreakers}>
              <RotateCcw size={12} />
              <span>{c.resetBtn}</span>
            </button>
          </div>
        </section>

        {/* Budget Halt Checkpoint Replay Banner */}
        {runSummary?.status === 'BUDGET_EXCEEDED' && (
          <section className="checkpoint-banner">
            <div className="checkpoint-banner-left">
              <AlertTriangle size={18} className="checkpoint-icon" />
              <div>
                <div className="checkpoint-title">
                  <span>{c.checkpointTitle}</span>
                  <span className="checkpoint-hash-pill mono">
                    SHA-256: {runSummary.checkpoint.state_hash.slice(0, 18)}…
                  </span>
                  <span className="checkpoint-hash-pill mono">
                    {runSummary.checkpoint.completed_nodes.length}/{activePreset.nodes.length}{' '}
                    {c.kpiNodes}
                  </span>
                </div>
                <div className="checkpoint-desc">{c.checkpointDesc}</div>
              </div>
            </div>

            <button
              type="button"
              className="btn-replay"
              disabled={isExecuting}
              onClick={handleResumeCheckpoint}
            >
              <Zap size={13} />
              <span>{c.replayBtn}</span>
            </button>
          </section>
        )}

        {/* Unified 6-Cell Telemetry KPI Strip */}
        <section className="kpi-strip">
          <div className="kpi-card">
            <div className="kpi-label">
              <span>{c.kpiWallClock}</span>
              <Clock size={12} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? `${runSummary.wall_clock_ms.toFixed(1)} ms` : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary
                ? `${c.kpiSeqSum}: ${runSummary.sequential_sum_ms.toFixed(1)} ms`
                : activePreset.subtitle[locale]}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{c.kpiSpeedup}</span>
              <Zap size={12} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? `${runSummary.parallel_speedup.toFixed(2)}×` : '—'}
            </div>
            <div className="kpi-sub mono">
              {topologicalWaves.length} {c.kpiWaves} ·{' '}
              {chaos.forceSequential ? 'sequential' : 'gather'}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{c.kpiCost}</span>
              <Activity size={12} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? `$${runSummary.total_cost_usd.toFixed(5)}` : '—'}
            </div>
            <div className="kpi-sub mono">
              {c.kpiCap}: $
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
              <span>{c.kpiSavings}</span>
              <TrendingDown size={12} />
            </div>
            <div
              className={`kpi-value mono ${runSummary && runSummary.cost_savings_pct > 0 ? 'sage' : ''}`}
            >
              {runSummary ? `−${runSummary.cost_savings_pct.toFixed(1)}%` : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary
                ? `${c.kpiFrontier}: $${runSummary.frontier_baseline_cost_usd.toFixed(5)}`
                : 'Claude 3.7 Sonnet'}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{c.kpiTokens}</span>
              <Layers size={12} />
            </div>
            <div className="kpi-value mono">
              {runSummary ? runSummary.total_tokens.toLocaleString() : '—'}
            </div>
            <div className="kpi-sub mono">
              {runSummary && runSummary.replayed_nodes > 0
                ? `${c.kpiReplayed}: ${runSummary.replayed_nodes}`
                : `${activePreset.nodes.length} ${c.kpiNodes}`}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span>{c.kpiFailovers}</span>
              <Shield size={12} />
            </div>
            <div
              className={`kpi-value mono ${
                runSummary?.status === 'FAILED'
                  ? 'crimson'
                  : runSummary && runSummary.fallback_reroutes > 0
                    ? 'ochre'
                    : ''
              }`}
            >
              {runSummary
                ? `${runSummary.fallback_reroutes} / ${runSummary.circuit_trips}`
                : '0 / 0'}
            </div>
            <div className="kpi-sub mono">
              {c.kpiStatus}: {runSummary ? runSummary.status : c.kpiReady}
            </div>
          </div>
        </section>

        {/* ===== 3-Column Core Workspace ===== */}
        <section className="workspace-grid">
          {/* LEFT: Fault Injection & Guardrails */}
          <div className="panel-card">
            <div className="panel-header">
              <div className="panel-title-wrap">
                <h2 className="panel-title">
                  <Sliders size={13} />
                  <span>{c.controlsTitle}</span>
                </h2>
                <p className="panel-subtitle">{c.controlsSubtitle}</p>
              </div>
            </div>

            <div className="chaos-quick-presets">
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('optimal')}
              >
                {c.presetHealthy}
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('429_aegis')}
              >
                {c.presetFailover}
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('429_raw')}
              >
                {c.presetUnprotected}
              </button>
              <button
                type="button"
                className="chaos-chip"
                disabled={isExecuting}
                onClick={() => applyQuickChaosScenario('budget_halt')}
              >
                {c.presetBudgetCap}
              </button>
            </div>

            <div className="chaos-list">
              <div className={`chaos-item ${chaos.inject429RateLimit ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggle429}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.inject429RateLimit}
                    aria-label={c.toggle429}
                    className={`toggle-switch ${chaos.inject429RateLimit ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({
                        ...prev,
                        inject429RateLimit: !prev.inject429RateLimit,
                      }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggle429Desc}</div>
              </div>

              <div className={`chaos-item ${chaos.injectTimeoutSpike ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggleTimeout}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.injectTimeoutSpike}
                    aria-label={c.toggleTimeout}
                    className={`toggle-switch ${chaos.injectTimeoutSpike ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({
                        ...prev,
                        injectTimeoutSpike: !prev.injectTimeoutSpike,
                      }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggleTimeoutDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.tightCostBudget ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggleTightBudget}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.tightCostBudget}
                    aria-label={c.toggleTightBudget}
                    className={`toggle-switch ${chaos.tightCostBudget ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({ ...prev, tightCostBudget: !prev.tightCostBudget }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggleTightBudgetDesc}</div>
              </div>

              <div className="chaos-item">
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggleCB}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.enableCircuitBreaker}
                    aria-label={c.toggleCB}
                    className={`toggle-switch ${chaos.enableCircuitBreaker ? 'on-guard' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({
                        ...prev,
                        enableCircuitBreaker: !prev.enableCircuitBreaker,
                      }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggleCBDesc}</div>
              </div>

              <div className="chaos-item">
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggleRouter}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.enableSemanticRouter}
                    aria-label={c.toggleRouter}
                    className={`toggle-switch ${chaos.enableSemanticRouter ? 'on-guard' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({
                        ...prev,
                        enableSemanticRouter: !prev.enableSemanticRouter,
                      }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggleRouterDesc}</div>
              </div>

              <div className={`chaos-item ${chaos.forceSequential ? 'fault-active' : ''}`}>
                <div className="chaos-item-top">
                  <span className="chaos-item-title">{c.toggleSeq}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chaos.forceSequential}
                    aria-label={c.toggleSeq}
                    className={`toggle-switch ${chaos.forceSequential ? 'on-fault' : ''}`}
                    onClick={() =>
                      setChaos((prev) => ({ ...prev, forceSequential: !prev.forceSequential }))
                    }
                  />
                </div>
                <div className="chaos-item-desc">{c.toggleSeqDesc}</div>
              </div>
            </div>
          </div>

          {/* CENTER: DAG Canvas + Circuit Breaker Matrix */}
          <div className="dag-center-stack">
            <div className="panel-card">
              <div className="panel-header">
                <div className="panel-title-wrap">
                  <h2 className="panel-title">
                    <GitBranch size={13} />
                    <span>{c.canvasTitle}</span>
                  </h2>
                  <p className="panel-subtitle">{c.canvasHint}</p>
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
                  viewBox="0 0 870 390"
                  role="img"
                  aria-label={activePreset.title[locale]}
                >
                  <defs>
                    <marker
                      id="arrow-default"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={semanticColors.edgeIdle} />
                    </marker>
                    <marker
                      id="arrow-done"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={semanticColors.edgeDone} />
                    </marker>
                    <marker
                      id="arrow-running"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={semanticColors.blue} />
                    </marker>
                    <marker
                      id="arrow-critical"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={semanticColors.ochre} />
                    </marker>
                  </defs>

                  {/* Topological Wave Column Labels */}
                  {topologicalWaves.map((wave, wIdx) => {
                    const avgX =
                      wave.reduce((acc, n) => acc + n.x, 0) / Math.max(1, wave.length);
                    return (
                      <g key={`wave-hdr-${wIdx}`}>
                        <rect
                          x={avgX - 44}
                          y={8}
                          width={88}
                          height={18}
                          rx={4}
                          fill={semanticColors.nodeFill}
                          stroke={semanticColors.borderHairline}
                        />
                        <text
                          x={avgX}
                          y={20}
                          textAnchor="middle"
                          fill={semanticColors.inkSubtle}
                          fontSize="9"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {c.wavePrefix} 0{wIdx + 1} ({wave.length})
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
                    const dx = Math.max(36, (x2 - x1) * 0.48);
                    const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                    const isCritEdge = criticalEdgePairs.has(`${edge.source}->${edge.target}`);
                    const dstStatus = nodeStatuses[edge.target] || 'IDLE';
                    const srcStatus = nodeStatuses[edge.source] || 'IDLE';
                    const isFlowing =
                      dstStatus === 'RUNNING' &&
                      (srcStatus === 'SUCCEEDED' || srcStatus === 'FALLBACK_REROUTED');
                    const isDone =
                      srcStatus === 'SUCCEEDED' || srcStatus === 'FALLBACK_REROUTED';

                    const strokeColor = isCritEdge
                      ? semanticColors.ochre
                      : isFlowing
                        ? semanticColors.blue
                        : isDone
                          ? semanticColors.edgeDone
                          : semanticColors.edgeIdle;

                    const markerId = isCritEdge
                      ? 'url(#arrow-critical)'
                      : isFlowing
                        ? 'url(#arrow-running)'
                        : isDone
                          ? 'url(#arrow-done)'
                          : 'url(#arrow-default)';

                    const midX = (x1 + x2) / 2;
                    const midY = (y1 + y2) / 2 - 6;
                    const labelWidth = edge.conditional_label
                      ? Math.max(66, edge.conditional_label.length * 5.6 + 12)
                      : 0;

                    return (
                      <g key={`${edge.source}->${edge.target}`}>
                        <path
                          d={pathD}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={isCritEdge ? 1.8 : 1.25}
                          markerEnd={markerId}
                          className={isFlowing ? 'edge-running' : undefined}
                        />
                        {edge.conditional_label && (
                          <g>
                            <rect
                              x={midX - labelWidth / 2}
                              y={midY - 9}
                              width={labelWidth}
                              height={15}
                              rx={3}
                              fill={semanticColors.nodeFill}
                              stroke={semanticColors.borderIdle}
                            />
                            <text
                              x={midX}
                              y={midY + 2}
                              textAnchor="middle"
                              fill={semanticColors.inkMuted}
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

                  {/* Agent Nodes */}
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
                    const tierColor = swatch[tier];
                    const sColor = nodeStatusColor(status);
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

                    const badgeWidth = Math.max(44, cbBadgeLabel.length * 5.2 + 10);

                    const cbBadgeFill =
                      cbBadgeLabel === 'FALLBACK' ||
                      cbBadgeLabel === 'HALTED' ||
                      cbBadgeLabel === 'HALF_OPEN'
                        ? semanticColors.ochreBg
                        : cbBadgeLabel === 'OPEN'
                          ? semanticColors.crimsonBg
                          : semanticColors.sageBg;

                    const cbBadgeStroke =
                      cbBadgeLabel === 'FALLBACK' ||
                      cbBadgeLabel === 'HALTED' ||
                      cbBadgeLabel === 'HALF_OPEN'
                        ? semanticColors.ochreBorder
                        : cbBadgeLabel === 'OPEN'
                          ? semanticColors.crimsonBorder
                          : semanticColors.sageBorder;

                    const cbBadgeText =
                      cbBadgeLabel === 'FALLBACK' ||
                      cbBadgeLabel === 'HALTED' ||
                      cbBadgeLabel === 'HALF_OPEN'
                        ? semanticColors.ochre
                        : cbBadgeLabel === 'OPEN'
                          ? semanticColors.crimson
                          : semanticColors.sage;

                    const maxNameChars = locale === 'en' ? 21 : 13;

                    return (
                      <g
                        key={node.node_id}
                        className="dag-node-group"
                        onClick={() => setSelectedNodeId(node.node_id)}
                      >
                        {isSelected && (
                          <rect
                            x={left - 3}
                            y={top - 3}
                            width={NODE_W + 6}
                            height={NODE_H + 6}
                            rx={9}
                            fill="none"
                            stroke={semanticColors.ink}
                            strokeWidth={1.25}
                            strokeDasharray={status === 'RUNNING' ? '4 3' : undefined}
                          />
                        )}

                        <rect
                          className="dag-node-rect"
                          x={left}
                          y={top}
                          width={NODE_W}
                          height={NODE_H}
                          rx={6}
                          fill={isSelected ? semanticColors.nodeSelectedFill : semanticColors.nodeFill}
                          stroke={isCrit ? semanticColors.ochre : semanticColors.borderIdle}
                          strokeWidth={isCrit ? 1.4 : 1}
                        />

                        {/* Left 3px tier marker */}
                        <rect
                          x={left}
                          y={top + 8}
                          width={2.5}
                          height={NODE_H - 16}
                          rx={1}
                          fill={tierColor}
                        />

                        {/* Row 1: Role + Crit badge */}
                        <circle cx={left + 13} cy={top + 16} r={3} fill={sColor} />
                        <text
                          x={left + 21}
                          y={top + 19}
                          fill={semanticColors.inkSubtle}
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {node.role.toUpperCase()}
                        </text>

                        {isCrit && (
                          <g>
                            <rect
                              x={left + NODE_W - 42}
                              y={top + 8}
                              width={34}
                              height={14}
                              rx={3}
                              fill={semanticColors.ochreBg}
                              stroke={semanticColors.ochreBorder}
                            />
                            <text
                              x={left + NODE_W - 25}
                              y={top + 17.5}
                              textAnchor="middle"
                              fill={semanticColors.ochre}
                              fontSize="7.5"
                              fontWeight="600"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              CRIT
                            </text>
                          </g>
                        )}

                        {/* Row 2: Node Title */}
                        <text
                          x={left + 11}
                          y={top + 37}
                          fill={semanticColors.ink}
                          fontSize="11"
                          fontWeight="600"
                        >
                          {truncateText(node.name[locale], maxNameChars)}
                        </text>

                        {/* Row 3: Model Tier */}
                        <circle cx={left + 13} cy={top + 52} r={2.8} fill={tierColor} />
                        <text
                          x={left + 20}
                          y={top + 55}
                          fill={semanticColors.inkMuted}
                          fontSize="9"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {SHORT_TIER_LABEL[tier]}
                        </text>

                        {/* Row 4: Circuit State Badge + Timing/Cost */}
                        <rect
                          x={left + 10}
                          y={top + 63}
                          width={badgeWidth}
                          height={14}
                          rx={3}
                          fill={cbBadgeFill}
                          stroke={cbBadgeStroke}
                          strokeWidth={0.8}
                        />
                        <text
                          x={left + 10 + badgeWidth / 2}
                          y={top + 72.5}
                          textAnchor="middle"
                          fill={cbBadgeText}
                          fontSize="7.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {cbBadgeLabel}
                        </text>

                        <text
                          x={left + NODE_W - 9}
                          y={top + 72.5}
                          textAnchor="end"
                          fill={semanticColors.inkSubtle}
                          fontSize="8.3"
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
                      <span className="legend-dot" style={{ background: swatch[tier] }} />
                      <span className="mono">{SHORT_TIER_LABEL[tier]}</span>
                    </span>
                  ))}
                </div>
                <span className="legend-crit mono">
                  {c.criticalLabel}
                  {runSummary ? `: ${runSummary.critical_path_ms.toFixed(1)} ms` : ''}
                </span>
              </div>
            </div>

            {/* 4-Tier Model Circuit Breakers */}
            <div className="panel-card">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Shield size={13} />
                  <span>{c.circuitTitle}</span>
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
                          <span className="legend-dot" style={{ background: swatch[tier] }} />
                          <span>{SHORT_TIER_LABEL[tier]}</span>
                        </span>
                        <span className={`circuit-badge ${snap.state} mono`}>{snap.state}</span>
                      </div>

                      <div className="circuit-meta-row mono">
                        <span>
                          {c.circuitFails}: {snap.failure_count}/{snap.failure_threshold}
                        </span>
                        <span>
                          {c.circuitTrips}: {snap.total_trips}
                        </span>
                      </div>

                      <div className="circuit-meta-row mono">
                        <span>
                          ${spec.inputCostPer1M}/${spec.outputCostPer1M} /1M
                        </span>
                        <span>~{spec.typicalLatencyMs}ms</span>
                      </div>

                      {snap.last_error && (
                        <div className="circuit-err-line mono" title={snap.last_error}>
                          {snap.last_error}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT: Node & Span Inspector */}
          <div className="panel-card">
            <div className="panel-header">
              <h2 className="panel-title">
                <Activity size={13} />
                <span>{c.inspectorTitle}</span>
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
                  <span className="mini-chip">JSON schema</span>
                )}
                {selectedSpan?.on_critical_path && (
                  <span className="crit-pill">{c.criticalLabel}</span>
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
                {c.tabRouting}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'output'}
                className={`inspector-tab ${inspectorTab === 'output' ? 'active' : ''}`}
                onClick={() => setInspectorTab('output')}
              >
                {c.tabOutput}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'otel'}
                className={`inspector-tab ${inspectorTab === 'otel' ? 'active' : ''}`}
                onClick={() => setInspectorTab('otel')}
              >
                {c.tabOtel}
              </button>
            </div>

            <div className="inspector-body">
              {inspectorTab === 'routing' && (
                <>
                  <div className="score-meters">
                    <div className="meter-row">
                      <div className="meter-label-line">
                        <span>{c.labelComplexity}</span>
                        <span className="meter-label-val mono">
                          {previewRouting.complexity_score.toFixed(3)}
                        </span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{
                            width: `${Math.min(100, previewRouting.complexity_score * 100)}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="meter-row">
                      <div className="meter-label-line">
                        <span>{c.labelReasoning}</span>
                        <span className="meter-label-val mono">
                          {previewRouting.reasoning_depth_score.toFixed(3)}
                        </span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{
                            width: `${Math.min(100, previewRouting.reasoning_depth_score * 100)}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="meter-row">
                      <div className="meter-label-line">
                        <span>{c.labelBudgetPressure}</span>
                        <span className="meter-label-val mono">
                          {previewRouting.budget_pressure.toFixed(3)}
                        </span>
                      </div>
                      <div className="meter-track">
                        <div
                          className={`meter-fill ${previewRouting.budget_pressure >= 0.65 ? 'warn' : ''}`}
                          style={{
                            width: `${Math.min(100, previewRouting.budget_pressure * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="candidate-list">
                    {TIER_DISPLAY_ORDER.map((tier) => {
                      const util = previewRouting.candidate_scores[tier];
                      const winner = selectedSpan
                        ? selectedSpan.model_executed
                        : previewRouting.selected_model;
                      const isWinner = winner === tier;
                      return (
                        <div
                          key={tier}
                          className={`candidate-row mono ${isWinner ? 'selected' : ''}`}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span className="legend-dot" style={{ background: swatch[tier] }} />
                            <span>{tier}</span>
                          </span>
                          <span>
                            {util.toFixed(3)}
                            {isWinner ? ' ✓' : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="detail-box">
                    <div className="detail-box-label">{c.labelRationale}</div>
                    <div>{renderTextWithInlineCode(previewRouting.rationale)}</div>
                  </div>
                </>
              )}

              {inspectorTab === 'output' && (
                <>
                  {selectedSpan?.error && (
                    <div className="error-callout mono">
                      {renderTextWithInlineCode(selectedSpan.error)}
                    </div>
                  )}

                  {selectedSpan && (
                    <div className="inspector-sub-chips mono">
                      <span className="mini-chip">
                        {selectedSpan.fallback_used
                          ? `${COMPACT_TIER_LABEL[selectedSpan.model_requested]} → ${COMPACT_TIER_LABEL[selectedSpan.model_executed]}`
                          : COMPACT_TIER_LABEL[selectedSpan.model_executed]}
                      </span>
                      <span className="mini-chip">{selectedSpan.duration_ms.toFixed(1)}ms</span>
                      <span className="mini-chip">
                        {selectedSpan.input_tokens}/{selectedSpan.output_tokens} tok
                      </span>
                      <span className="mini-chip">${selectedSpan.cost_usd.toFixed(6)}</span>
                      <span className="mini-chip">
                        {c.labelTries}={selectedSpan.attempt_count}
                      </span>
                    </div>
                  )}

                  <div className="detail-box">
                    {renderTextWithInlineCode(
                      selectedSpan
                        ? selectedSpan.output_text
                        : selectedNode.simulated_finding[locale]
                    )}
                  </div>

                  <div className="detail-box">
                    <div className="detail-box-label">{c.labelDirective}</div>
                    <div style={{ fontSize: 11.5 }}>{selectedNode.prompt_template}</div>
                  </div>
                </>
              )}

              {inspectorTab === 'otel' && (
                <div className="json-viewer-wrap">
                  <button type="button" className="copy-json-btn" onClick={handleCopySpanJson}>
                    {copiedJson ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedJson ? c.btnCopied : c.btnCopy}</span>
                  </button>
                  <pre className="json-pre">{selectedSpanOtelJson}</pre>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ===== Execution Waterfall Timeline ===== */}
        <section className="panel-card">
          <div className="panel-header">
            <div className="panel-title-wrap">
              <h2 className="panel-title">
                <Clock size={13} />
                <span>{c.waterfallTitle}</span>
              </h2>
              <p className="panel-subtitle">{c.waterfallSubtitle}</p>
            </div>

            <button
              type="button"
              className="btn-secondary btn-compact"
              disabled={!runSummary}
              onClick={handleExportOtlpJson}
            >
              <Download size={12} />
              <span>{c.exportOtlpBtn}</span>
            </button>
          </div>

          <div className="waterfall-ruler mono">
            <span>{c.wfColSpan}</span>
            <div className="ruler-ticks">
              <span>0ms</span>
              <span>{(maxTimelineMs * 0.25).toFixed(0)}ms</span>
              <span>{(maxTimelineMs * 0.5).toFixed(0)}ms</span>
              <span>{(maxTimelineMs * 0.75).toFixed(0)}ms</span>
              <span>{maxTimelineMs.toFixed(1)}ms</span>
            </div>
            <span style={{ textAlign: 'right' }}>{c.wfColMeta}</span>
          </div>

          {liveSpans.length === 0 ? (
            <div className="wf-empty">{c.wfEmpty}</div>
          ) : (
            <div className="waterfall-rows">
              {liveSpans.map((span) => {
                const nodeDef = nodeMap.get(span.node_id);
                const displayName = nodeDef ? nodeDef.name[locale] : span.node_name;
                const leftPct = Math.min(
                  97,
                  Math.max(0, (span.start_offset_ms / maxTimelineMs) * 100)
                );
                const widthPct = Math.min(
                  100 - leftPct,
                  Math.max(1.5, (span.duration_ms / maxTimelineMs) * 100)
                );

                const barColor =
                  span.status === 'FAILED' || span.status === 'CIRCUIT_OPEN'
                    ? semanticColors.crimson
                    : span.status === 'BUDGET_HALTED'
                      ? semanticColors.ochre
                      : swatch[span.model_executed];

                const showInnerLabel = widthPct >= 14;

                return (
                  <div
                    key={`${span.span_id}-${span.node_id}`}
                    className={`waterfall-row ${selectedNodeId === span.node_id ? 'selected' : ''}`}
                    onClick={() => setSelectedNodeId(span.node_id)}
                  >
                    <div className="wf-node-col">
                      <span className="wf-node-name">{displayName}</span>
                      {span.on_critical_path && (
                        <span className="crit-pill mono">CRIT</span>
                      )}
                    </div>

                    <div className="wf-track-col">
                      <div
                        className={`wf-span-bar mono ${span.on_critical_path ? 'critical' : ''}`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          background: barColor,
                          color: semanticColors.barText,
                        }}
                        title={`${displayName}: ${span.start_offset_ms.toFixed(1)}ms → ${span.end_offset_ms.toFixed(1)}ms (${span.duration_ms.toFixed(1)}ms)`}
                      >
                        {showInnerLabel
                          ? `${span.duration_ms.toFixed(1)}ms${span.fallback_used ? ' · failover' : ''}`
                          : ''}
                      </div>
                    </div>

                    <div className="wf-meta-col mono">
                      <span className="wf-tier-label">
                        <span
                          className="legend-dot"
                          style={{ background: swatch[span.model_executed] }}
                        />
                        <span>{COMPACT_TIER_LABEL[span.model_executed]}</span>
                      </span>
                      <span>{span.duration_ms.toFixed(0)}ms</span>
                      <span>${span.cost_usd.toFixed(5)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* ===== Empirical Benchmark Table ===== */}
        <section className="panel-card">
          <div className="panel-header">
            <div className="panel-title-wrap">
              <h2 className="panel-title">
                <Activity size={13} />
                <span>{c.benchTitle}</span>
              </h2>
              <p className="panel-subtitle">{c.benchSubtitle}</p>
            </div>
          </div>

          <div className="bench-table-wrap">
            <table className="bench-table">
              <thead>
                <tr>
                  <th>{c.benchColScenario}</th>
                  <th>{c.benchCol15}</th>
                  <th>{c.benchCol30}</th>
                  <th>{c.benchColCi}</th>
                  <th>{c.benchColFailed}</th>
                </tr>
              </thead>
              <tbody>
                {RETESTED.rows.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row === withBreaker ? 'row-aegis' : row === plainRetry ? 'row-degraded' : undefined
                    }
                  >
                    <td>{row.label[locale]}</td>
                    <td className="mono">{row.at15Pct.toFixed(1)}%</td>
                    <td className="mono">
                      <div className="p50-bar-cell">
                        <span>{row.at30Pct.toFixed(1)}%</span>
                        <div className="p50-mini-track">
                          <div
                            className="p50-mini-fill"
                            style={{
                              width: `${row.at30Pct}%`,
                              background:
                                row === withBreaker
                                  ? semanticColors.sage
                                  : row === plainRetry
                                    ? semanticColors.crimson
                                    : semanticColors.inkSubtle,
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="mono">
                      {row.ci95At30[0].toFixed(1)}–{row.ci95At30[1].toFixed(1)}%
                    </td>
                    <td className="mono">{row.failedCallsAt30.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bench-footnote">{c.benchFootnote}</div>
        </section>

        {/* ===== Footer ===== */}
        <footer className="studio-footer">
          <div>
            <strong>aegis-flow</strong> v1.0.0 ·{' '}
            <strong>{PROFILE_CONFIG.displayName}</strong> · {PROFILE_CONFIG.affiliation} ·{' '}
            <span className="mono">@{PROFILE_CONFIG.githubHandle}</span> /{' '}
            <span className="mono">@{PROFILE_CONFIG.alternateHandle}</span>
          </div>
          <div className="footer-links">
            <a href={PROFILE_CONFIG.portfolioHubUrl}>{c.homeLabel}</a>
            {PROFILE_CONFIG.siblingStudios.map((s) => (
              <a key={s.id} href={s.liveUrl} className="mono">
                {s.name}
              </a>
            ))}
            <a href={PROFILE_CONFIG.currentRepoUrl} target="_blank" rel="noreferrer">
              {c.footerSource}
            </a>
          </div>
        </footer>
      </main>

      {/* ===== Optional BYOK Live Gemini Modal ===== */}
      {isByokOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="byok-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsByokOpen(false);
          }}
        >
          <div className="modal-card">
            <h3 id="byok-modal-title" className="modal-title">
              <Lock size={15} />
              <span>{c.byokTitle}</span>
            </h3>
            <p className="modal-desc">{c.byokDesc}</p>

            <input
              type="password"
              className="studio-input mono"
              placeholder={c.byokPlaceholder}
              value={draftApiKey}
              onChange={(e) => setDraftApiKey(e.target.value)}
              autoComplete="off"
            />

            <div className="ram-notice">{c.byokNotice}</div>

            <div className="modal-actions">
              {isLiveGemini && (
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => {
                    setGeminiApiKey('');
                    setDraftApiKey('');
                    setIsByokOpen(false);
                  }}
                >
                  {c.byokClear}
                </button>
              )}
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => setIsByokOpen(false)}
              >
                {c.byokCancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-compact"
                style={{ height: 30 }}
                onClick={() => {
                  setGeminiApiKey(draftApiKey.trim());
                  setIsByokOpen(false);
                }}
              >
                {c.byokSave}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
