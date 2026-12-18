export type Locale = 'en' | 'zh' | 'ja';

export type ModelTier =
  | 'local-qwen-vllm'
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'claude-3.7-sonnet';

export type NodeStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'FALLBACK_REROUTED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CIRCUIT_OPEN'
  | 'BUDGET_HALTED';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface LocalizedText {
  en: string;
  zh: string;
  ja: string;
}

export interface AgentNodeDef {
  node_id: string;
  name: LocalizedText;
  role: string;
  prompt_template: string;
  preferred_model?: ModelTier;
  requires_tool_schema: boolean;
  strict_latency_sla_ms?: number;
  timeout_ms: number;
  max_retries: number;
  estimated_input_tokens: number;
  estimated_output_tokens: number;
  x: number;
  y: number;
  simulated_finding: LocalizedText;
}

export interface DAGEdgeDef {
  source: string;
  target: string;
  conditional_label?: string;
}

export interface WorkflowPresetDef {
  preset_id: string;
  title: LocalizedText;
  subtitle: LocalizedText;
  default_query: LocalizedText;
  default_budget_usd: number;
  nodes: AgentNodeDef[];
  edges: DAGEdgeDef[];
}

export interface CircuitSnapshot {
  tier: ModelTier;
  provider: string;
  state: CircuitState;
  failure_count: number;
  failure_threshold: number;
  total_trips: number;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
  typical_latency_ms: number;
  last_error?: string;
}

export interface RoutingBreakdown {
  selected_model: ModelTier;
  complexity_score: number;
  reasoning_depth_score: number;
  budget_pressure: number;
  estimated_cost_usd: number;
  estimated_latency_ms: number;
  candidate_scores: Record<ModelTier, number>;
  rationale: string;
}

export interface SpanRecord {
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  node_id: string;
  node_name: string;
  role: string;
  status: NodeStatus;
  model_requested: ModelTier;
  model_executed: ModelTier;
  fallback_used: boolean;
  circuit_state: CircuitState;
  start_offset_ms: number;
  end_offset_ms: number;
  duration_ms: number;
  attempt_count: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  on_critical_path: boolean;
  replayed_from_checkpoint?: boolean;
  error?: string;
  output_text: string;
  routing: RoutingBreakdown;
  otel_attributes: Record<string, string | number | boolean>;
}

export interface CheckpointData {
  workflow_id: string;
  run_id: string;
  trace_id: string;
  state_hash: string;
  completed_nodes: string[];
  spent_usd: number;
  total_input_tokens: number;
  total_output_tokens: number;
  spans: SpanRecord[];
}

export interface ChaosConfig {
  inject429RateLimit: boolean;
  injectTimeoutSpike: boolean;
  tightCostBudget: boolean;
  enableCircuitBreaker: boolean;
  enableSemanticRouter: boolean;
  forceSequential: boolean;
}

export interface WorkflowRunSummary {
  workflow_id: string;
  run_id: string;
  trace_id: string;
  status: 'SUCCEEDED' | 'BUDGET_EXCEEDED' | 'FAILED';
  wall_clock_ms: number;
  sequential_sum_ms: number;
  parallel_speedup: number;
  critical_path_ms: number;
  critical_path_nodes: string[];
  total_cost_usd: number;
  frontier_baseline_cost_usd: number;
  cost_savings_pct: number;
  budget_limit_usd: number;
  total_tokens: number;
  fallback_reroutes: number;
  circuit_trips: number;
  replayed_nodes: number;
  spans: SpanRecord[];
  checkpoint: CheckpointData;
  execution_mode: 'deterministic' | 'gemini-live';
}
