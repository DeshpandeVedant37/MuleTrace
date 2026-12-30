export type Band = "Low" | "Elevated" | "High" | "Critical";
export interface Party { id: string; name: string; kind: string; type: string; score: number; band: Band; network: string | null }
export interface Txn { id: string; sender: Party; receiver: Party; amount: number; timestamp: string; type: string; status: string; narration: string; score: number; band: Band }
export interface AccountRow extends Party {
  bank: string; city: string; opened_at: string | null; synthetic: boolean; in_count: number; out_count: number; in_amount: number; out_amount: number;
  connected: number; first_seen: string | null; last_seen: string | null; lead_signal: string | null; signal_count: number;
}
export interface Signal {
  id: string; category: "rule" | "statistical" | "graph"; category_label: string; title: string; weight: number; strength: number; points: number; detail: string;
  at: string | null; transactions: string[]; facts: [string, string][]; caveat: string; account_refs: Party[];
  review: { verdict: string; rationale: string; author: string; at: string } | null;
}
export interface Network {
  id: string; label: string; size: number; internal_value: number; inbound_value: number; sources: number; transfers: number; density: number;
  peak_score: number; mean_score: number; first: string; last: string; band: Band; members?: (Party & { role: string })[];
}
export interface AccountDetail extends AccountRow {
  breakdown: { category: string; label: string; points: number; raw: number; cap: number }[]; signals: Signal[];
  centrality: { degree: number; betweenness: number }; community: number | null; features: Record<string, number>;
  anomaly: { isolation: number; percentile: number; drivers: { feature: string; z: number; value: number }[] } | null;
  identifiers: { id: string; kind: string; label: string; shared_with: Party[] }[];
  counterparties: (Party & { in_amount: number; out_amount: number; count: number })[];
  daily: { date: string; inflow: number; outflow: number }[]; network_info: Network | null; alert: Alert | null;
  investigations: { id: string; title: string; status: string }[];
}
export interface TxnDetail extends Txn {
  risk_parts: { label: string; points: number; cap: number; detail: string }[]; synthetic: boolean; sender_detail: AccountRow; receiver_detail: AccountRow;
  previous: Txn[]; subsequent: Txn[]; related: Txn[]; indicators: { account: Party; id: string; title: string; detail: string; category_label: string; caveat: string }[];
}
export interface Alert {
  id: string; account: Party; detection_type: string; category: string; risk_score: number; band: Band; summary: string; detected_at: string; status: string;
  status_reason: string; status_at: string | null; investigation_id: string | null; seen: boolean; connected_count: number; transaction_count: number;
}
export interface AlertDetail extends Alert {
  evidence: { id: string; title: string; category_label: string; points: number; weight: number; detail: string; facts: [string, string][]; caveat: string }[];
  connected_accounts: Party[]; transactions: Txn[];
}
export interface GNode extends Party { community: number | null; hidden_neighbours: number; betweenness: number; synthetic: boolean; role: string | null; x: number; y: number }
export interface GEdge { id: string; source: string; target: string; relation: string; detail?: string; txns: { id: string; ts: string; amount: number; type: string; score: number }[] }
export interface GraphData { nodes: GNode[]; edges: GEdge[]; network?: Network }
export type Attribution = "observed" | "continuation" | "inferred" | "uncertain";
export interface TrailEdge {
  id: string; source: string; target: string; amount: number; timestamp: string; type: string; hop: number; kind: Attribution; estimate: number; low: number; high: number;
  delay_minutes: number | null; rapid: boolean; returns: boolean;
}
export interface TrailNode extends Party { hop: number; role: string; in_amount: number; out_amount: number; traced_in: number; resting: number }
export interface TrailEvent { account: Party; parties: Party[]; amount: number; at: string; transactions: string[] }
export interface Trail {
  origin: Party; nodes: TrailNode[]; edges: TrailEdge[]; splits: TrailEvent[]; consolidations: TrailEvent[]; omitted: number; limitation: string;
  origin_inflow: { count: number; amount: number; transactions: string[] };
  summary: { hops: number; accounts: number; transfers: number; origin_outflow: number; total_moved: number; rapid: number; kinds: Record<Attribution, number> };
  labels: Record<Attribution, { title: string; description: string }>;
}
export interface InvestigationSummary {
  id: string; title: string; description: string; status: string; priority: string; created_by: string; created_at: string; updated_at: string;
  account_count: number; transaction_count: number; note_count: number; value: number; peak_score: number;
}
export interface Investigation extends InvestigationSummary {
  accounts: AccountRow[]; transactions: Txn[]; alerts: Alert[]; notes: { id: number; author: string; body: string; created_at: string; updated_at: string | null }[];
  history: { id: number; kind: string; detail: string; author: string; at: string }[]; timeline: { kind: string; at: string; title: string; ref: string; detail: string }[];
}
export interface Report { id: string; investigation_id: string; title: string; sha256: string; size_bytes: number; pages: number; created_by: string; created_at: string }
export interface Overview {
  as_of: string; dataset: { name: string; currency: string; synthetic: boolean; notes: string[]; loaded_at: string }; analysis_ms: number; metrics: Record<string, number>;
  activity: { date: string; other: number; flagged: number; count: number; flagged_count: number }[]; distribution: { id: string; name: string; score: number; band: Band }[];
  bands: Record<Band, number>; networks: (Network & { thumb: { nodes: { id: string; x: number; y: number; score: number; kind: string }[]; edges: [string, string][] } })[];
  investigations: Record<string, number>; alerts: Alert[]; recent: Txn[];
}
