import { Locale } from '../types/aegis';

export interface UIStrings {
  portfolioHub: string;
  suiteLabel: string;
  byokButtonDeterministic: string;
  byokButtonLive: string;
  heroBadge: string;
  heroTitle: string;
  heroSubtitle: string;
  selectPresetLabel: string;
  executeDagBtn: string;
  executingBtn: string;
  replayCheckpointBtn: string;
  resetStudioBtn: string;
  queryPromptLabel: string;
  chaosPanelTitle: string;
  chaosPanelSubtitle: string;
  toggle429: string;
  toggle429Desc: string;
  toggleTimeout: string;
  toggleTimeoutDesc: string;
  toggleTightBudget: string;
  toggleTightBudgetDesc: string;
  toggleCircuitBreaker: string;
  toggleCircuitBreakerDesc: string;
  toggleSemanticRouter: string;
  toggleSemanticRouterDesc: string;
  toggleSequential: string;
  toggleSequentialDesc: string;
  metricWallClock: string;
  metricSpeedup: string;
  metricCost: string;
  metricSavings: string;
  metricTokens: string;
  metricFailovers: string;
  canvasTitle: string;
  canvasHint: string;
  circuitMatrixTitle: string;
  waterfallTitle: string;
  waterfallSubtitle: string;
  exportOtlpBtn: string;
  criticalPathBadge: string;
  inspectorTitle: string;
  inspectorTabRouting: string;
  inspectorTabOutput: string;
  inspectorTabOtel: string;
  benchmarkSectionTitle: string;
  benchmarkSectionSubtitle: string;
  benchColScenario: string;
  benchColP50: string;
  benchColP95: string;
  benchColP99: string;
  benchColSuccess: string;
  benchColCost: string;
  byokModalTitle: string;
  byokModalDesc: string;
  byokInputPlaceholder: string;
  byokRamNotice: string;
  byokSaveBtn: string;
  byokClearBtn: string;
  byokCancelBtn: string;
  checkpointBannerTitle: string;
  checkpointBannerDesc: string;
}

export const TRANSLATIONS: Record<Locale, UIStrings> = {
  en: {
    portfolioHub: 'Portfolio Hub',
    suiteLabel: 'AI Systems Suite',
    byokButtonDeterministic: 'Deterministic Engine',
    byokButtonLive: 'Live Gemini API (RAM)',
    heroBadge: 'STAFF AI SYSTEMS · DETERMINISTIC ASYNC DAG RUNTIME',
    heroTitle: 'Aegis-Flow Observability & Chaos Studio',
    heroSubtitle:
      'Topological parallel multi-agent scheduler with 3-state Circuit Breakers, Semantic Complexity/Budget Routing, SHA-256 Checkpoint Replay, and OpenTelemetry Critical-Path Flamegraphs.',
    selectPresetLabel: 'Multi-Agent Topology Preset',
    executeDagBtn: 'Execute Async DAG',
    executingBtn: 'Executing Waves...',
    replayCheckpointBtn: 'Resume SHA-256 Checkpoint (+Budget)',
    resetStudioBtn: 'Reset Breakers',
    queryPromptLabel: 'Workflow Task Input',
    chaosPanelTitle: 'Chaos Fault-Injection & Guardrails',
    chaosPanelSubtitle: 'Inject live production failures to observe circuit tripping & semantic tier rerouting',
    toggle429: 'Inject HTTP 429 Rate-Limit Storm',
    toggle429Desc: 'Throttles frontier Sonnet/Pro endpoints to trip circuit OPEN & trigger tier failover',
    toggleTimeout: 'Inject Latency Timeout Spike',
    toggleTimeoutDesc: 'Forces per-node deadline timeout & exponential backoff retry with jitter',
    toggleTightBudget: 'Tight Cost Guardrail ($0.005)',
    toggleTightBudgetDesc: 'Enforces strict $0.005 ceiling; halts safely & emits replayable checkpoint',
    toggleCircuitBreaker: '3-State Circuit Breaker & Failover',
    toggleCircuitBreakerDesc: 'CLOSED → OPEN → HALF_OPEN health state machine with cross-tier promotion/demotion',
    toggleSemanticRouter: 'Semantic Complexity & Budget Router',
    toggleSemanticRouterDesc: 'Scores reasoning depth, SLA & USD budget across Cloud Frontier + Local vLLM',
    toggleSequential: 'Force Sequential Chain (Disable Gather)',
    toggleSequentialDesc: 'Disables asyncio.gather concurrency to benchmark parallel fan-out speedup',
    metricWallClock: 'Wall-Clock Latency',
    metricSpeedup: 'Parallel Speedup',
    metricCost: 'Workflow Spend',
    metricSavings: 'vs Static Frontier',
    metricTokens: 'Total Tokens',
    metricFailovers: 'Failovers / Trips',
    canvasTitle: 'Interactive Topological DAG Canvas',
    canvasHint: 'Click any agent node to inspect routing scores, output & OTel span',
    circuitMatrixTitle: 'Live 4-Tier Model Circuit Breakers',
    waterfallTitle: 'OpenTelemetry Execution Waterfall & Critical Path',
    waterfallSubtitle: 'Millisecond timeline overlap across concurrent topological waves',
    exportOtlpBtn: 'Export OTLP JSON',
    criticalPathBadge: 'CRITICAL PATH',
    inspectorTitle: 'Agent Node & Span Inspector',
    inspectorTabRouting: 'Semantic Router',
    inspectorTabOutput: 'Agent Output',
    inspectorTabOtel: 'OTel Span JSON',
    benchmarkSectionTitle: 'Empirical Benchmark Suite (300 Multi-Agent 6-Node DAG Runs)',
    benchmarkSectionSubtitle:
      'Measured via benchmarks/run_benchmarks.py across sequential, parallel asyncio.gather, and 15% HTTP 429 fault injection',
    benchColScenario: 'Architecture Configuration',
    benchColP50: 'p50 Latency',
    benchColP95: 'p95 Latency',
    benchColP99: 'p99 Latency',
    benchColSuccess: 'Success Rate',
    benchColCost: 'Avg USD Cost',
    byokModalTitle: 'Optional Live Gemini API Mode (BYOK)',
    byokModalDesc:
      'Aegis-Flow runs 100% zero-config out of the box via its deterministic engine. Optionally paste a Google Gemini API key to execute live LLM calls across every DAG node.',
    byokInputPlaceholder: 'AIzaSy... (held strictly in volatile browser RAM)',
    byokRamNotice:
      'Zero-persistence guarantee: Your key stays exclusively in React volatile memory (never written to localStorage, cookies, or external servers) and calls generativelanguage.googleapis.com directly.',
    byokSaveBtn: 'Activate Live Gemini Mode',
    byokClearBtn: 'Revert to Deterministic Engine',
    byokCancelBtn: 'Close',
    checkpointBannerTitle: 'Budget Guardrail Halted Execution — Deterministic Checkpoint Saved',
    checkpointBannerDesc:
      'Completed upstream nodes were committed with SHA-256 state digest. Click Resume Checkpoint to allocate +$0.045 budget and execute only remaining nodes without re-running completed work.',
  },
  zh: {
    portfolioHub: '作品集主页',
    suiteLabel: 'AI 系统旗舰套件',
    byokButtonDeterministic: '确定性仿真引擎',
    byokButtonLive: 'Gemini 实时推理 (内存态)',
    heroBadge: 'STAFF 级 AI 系统工程 · 确定性异步多智能体 DAG 运行时',
    heroTitle: 'Aegis-Flow 可观测性与混沌工程实验室',
    heroSubtitle:
      '基于拓扑并发调度的多智能体引擎，内置三态熔断器、语义复杂度与预算路由器、SHA-256 状态检查点重放及 OpenTelemetry 关键路径火焰图。',
    selectPresetLabel: '多智能体 DAG 拓扑预设',
    executeDagBtn: '执行异步 DAG',
    executingBtn: '拓扑并发执行中...',
    replayCheckpointBtn: '从 SHA-256 检查点恢复 (+追加预算)',
    resetStudioBtn: '重置熔断器',
    queryPromptLabel: '工作流任务输入',
    chaosPanelTitle: '混沌故障注入与预算护栏',
    chaosPanelSubtitle: '实时注入生产级故障，观测三态熔断跳闸与跨模型层级自动降级/升级',
    toggle429: '注入 HTTP 429 限流风暴',
    toggle429Desc: '对前沿 Sonnet/Pro 节点注入配额限流，触发 OPEN 熔断与跨模型无缝故障转移',
    toggleTimeout: '注入长尾超时尖峰',
    toggleTimeoutDesc: '触发单节点超时截止线与带抖动的指数退避重试',
    toggleTightBudget: '严格成本护栏 ($0.005)',
    toggleTightBudgetDesc: '强制 $0.005 预算上限；超限前安全停机并生成可重放检查点快照',
    toggleCircuitBreaker: '三态熔断器与自动故障转移',
    toggleCircuitBreakerDesc: 'CLOSED → OPEN → HALF_OPEN 状态机，支持跨云端与本地模型自动切换',
    toggleSemanticRouter: '语义复杂度与预算感知路由',
    toggleSemanticRouterDesc: '综合推理深度、延迟 SLA 与剩余美元预算在 4 层模型间动态寻优',
    toggleSequential: '强制串行链执行 (禁用并发 Gather)',
    toggleSequentialDesc: '关闭拓扑波次并发，直观对比并行扇出加速比',
    metricWallClock: '端到端墙钟延迟',
    metricSpeedup: '并行加速比',
    metricCost: '本次运行成本',
    metricSavings: '对比全量前沿模型',
    metricTokens: '总 Token 消耗',
    metricFailovers: '故障转移 / 熔断次数',
    canvasTitle: '交互式拓扑 DAG 执行画布',
    canvasHint: '点击任意智能体节点，深入检查路由评分、执行输出与 OTel Span 属性',
    circuitMatrixTitle: '四层模型实时熔断器矩阵',
    waterfallTitle: 'OpenTelemetry 执行瀑布流与关键路径火焰图',
    waterfallSubtitle: '毫秒级时间轴并发重叠视图与瓶颈关键路径高亮',
    exportOtlpBtn: '导出 OTLP JSON',
    criticalPathBadge: '关键路径',
    inspectorTitle: '智能体节点与 Span 检查器',
    inspectorTabRouting: '语义路由决策',
    inspectorTabOutput: '智能体输出',
    inspectorTabOtel: 'OTel Span JSON',
    benchmarkSectionTitle: '实测基准测试报告 (300 次 6 节点多智能体 DAG 运行)',
    benchmarkSectionSubtitle:
      '由 benchmarks/run_benchmarks.py 实测：对比串行链、拓扑并发 DAG 以及 15% HTTP 429 限流注入表现',
    benchColScenario: '架构配置方案',
    benchColP50: 'p50 延迟',
    benchColP95: 'p95 延迟',
    benchColP99: 'p99 延迟',
    benchColSuccess: '工作流成功率',
    benchColCost: '平均美元成本',
    byokModalTitle: '可选 Gemini API 实时调用模式 (BYOK)',
    byokModalDesc:
      'Aegis-Flow 默认通过确定性引擎开箱即用（零配置）。评审者也可粘贴 Gemini API Key 在各 DAG 节点间执行真实大模型并发推理。',
    byokInputPlaceholder: 'AIzaSy... (仅保存在浏览器易失内存中)',
    byokRamNotice:
      '零持久化安全承诺：您的密钥仅驻留在浏览器 React 内存状态中（绝不写入 localStorage、Cookie 或任何第三方服务器），仅直连 Google 官方接口。',
    byokSaveBtn: '启用 Gemini 实时推理',
    byokClearBtn: '切回确定性仿真引擎',
    byokCancelBtn: '关闭',
    checkpointBannerTitle: '触发美元预算护栏停机 — 已保存确定性 SHA-256 检查点',
    checkpointBannerDesc:
      '已完成的上游节点状态与哈希摘要已锁定。点击“从检查点恢复”可追加 $0.045 预算并仅执行剩余未完成节点，实现零重复计算重放。',
  },
  ja: {
    portfolioHub: 'ポートフォリオ Hub',
    suiteLabel: 'AI システムスイート',
    byokButtonDeterministic: '決定論的エンジン',
    byokButtonLive: 'Gemini 実 API (RAM保持)',
    heroBadge: 'STAFF AI SYSTEMS · 決定論的非同期マルチエージェント DAG ランタイム',
    heroTitle: 'Aegis-Flow 可観測性 & カオスエンジニアリング Studio',
    heroSubtitle:
      'トポロジカル並列スケジューラ、3状態サーキットブレーカー、セマンティック予算ルーター、SHA-256 チェックポイント再生、OpenTelemetry クリティカルパス・フレームグラフを統合。',
    selectPresetLabel: 'マルチエージェント DAG トポロジープリセット',
    executeDagBtn: '非同期 DAG を実行',
    executingBtn: '並列ウェーブ実行中...',
    replayCheckpointBtn: 'SHA-256 チェックポイントから再開 (+予算追加)',
    resetStudioBtn: 'ブレーカー初期化',
    queryPromptLabel: 'ワークフロー入力クエリ',
    chaosPanelTitle: 'カオス障害注入 & コストガードレール',
    chaosPanelSubtitle: '本番想定のレート制限やタイムアウトを注入し、自動フェイルオーバーを可視化',
    toggle429: 'HTTP 429 レート制限ストーム注入',
    toggle429Desc: '上位 Sonnet/Pro 層に 429 を発生させ、OPEN 遮断と代替ティアへの自動迂回を検証',
    toggleTimeout: 'タイムアウト遅延スパイク注入',
    toggleTimeoutDesc: 'ノード単位のタイムアウトとジッター付き指数バックオフ再試行を強制発動',
    toggleTightBudget: '厳格コスト上限 ($0.005)',
    toggleTightBudgetDesc: '$0.005 の予算上限を適用し、超過前に安全停止してチェックポイントを保存',
    toggleCircuitBreaker: '3状態サーキットブレーカー & 自動迂回',
    toggleCircuitBreakerDesc: 'CLOSED → OPEN → HALF_OPEN 状態遷移によりクラウド/ローカル層を自動切替',
    toggleSemanticRouter: 'セマンティック複雑度・予算ルーター',
    toggleSemanticRouterDesc: '推論深度・SLA・残余予算を評価し、4つのモデルティアから最適解を選択',
    toggleSequential: '逐次チェーン強制 (並列 Gather 無効化)',
    toggleSequentialDesc: '並列実行をオフにしてトポロジカル並列化の高速化倍率を比較計測',
    metricWallClock: '実時間レイテンシ',
    metricSpeedup: '並列スピードアップ',
    metricCost: '実行コスト (USD)',
    metricSavings: '上位固定比コスト削減',
    metricTokens: '総トークン数',
    metricFailovers: '自動迂回 / 遮断回数',
    canvasTitle: 'インタラクティブ DAG トポロジーキャンバス',
    canvasHint: '任意のノードをクリックしてルーティング根拠・出力・OTel Span を検査',
    circuitMatrixTitle: '4階層モデル サーキットブレーカー状態',
    waterfallTitle: 'OpenTelemetry 実行ウォーターフォール & クリティカルパス',
    waterfallSubtitle: '並列ウェーブのミリ秒タイムライン重なりとボトルネック経路の強調表示',
    exportOtlpBtn: 'OTLP JSON 出力',
    criticalPathBadge: 'クリティカルパス',
    inspectorTitle: 'エージェントノード & Span インスペクタ',
    inspectorTabRouting: 'セマンティックルーター',
    inspectorTabOutput: 'エージェント出力',
    inspectorTabOtel: 'OTel Span JSON',
    benchmarkSectionTitle: '実測ベンチマーク結果 (6ノード DAG × 300回実行)',
    benchmarkSectionSubtitle:
      'benchmarks/run_benchmarks.py による実測値：逐次実行、並列 DAG、15% HTTP 429 障害注入下の比較',
    benchColScenario: 'アーキテクチャ構成',
    benchColP50: 'p50 遅延',
    benchColP95: 'p95 遅延',
    benchColP99: 'p99 遅延',
    benchColSuccess: '成功率',
    benchColCost: '平均 USD コスト',
    byokModalTitle: 'ライブ Gemini API モード (任意・BYOK)',
    byokModalDesc:
      'Aegis-Flow は設定不要の決定論的エンジンで即座に動作します。オプションで Gemini API キーを入力すると、各 DAG ノードで実際の LLM 推論を並列実行できます。',
    byokInputPlaceholder: 'AIzaSy... (ブラウザの揮発性 RAM のみに保持)',
    byokRamNotice:
      'ゼロ永続化ポリシー：APIキーは React のメモリ状態のみに保持され、localStorage や外部サーバーには一切保存されません。',
    byokSaveBtn: 'ライブ Gemini モードを有効化',
    byokClearBtn: '決定論的エンジンに戻す',
    byokCancelBtn: '閉じる',
    checkpointBannerTitle: '予算ガードレールにより安全停止 — SHA-256 チェックポイント保存完了',
    checkpointBannerDesc:
      '完了済みノードの出力はハッシュ署名付きで保存されました。「チェックポイントから再開」を押すと +$0.045 の予算を追加し、未完了ノードのみを再実行します。',
  },
};
