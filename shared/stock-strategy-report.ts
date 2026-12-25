export type AuditStatus = 'pass' | 'no' | 'missing' | 'skipped' | 'info';
export interface AuditCheck {
  label: string;
  value: string;
  rule?: string;
  status: AuditStatus;
}
export interface StrategyAudit {
  status: 'pass' | 'no' | 'missing';
  checks: AuditCheck[];
}
export interface StockStrategyReport {
  code: string;
  name: string | null;
  market: string | null;
  price: number | null;
  quotedAt: number | null;
  quoteSource: string | null;
  checkedAt: number;
  history: { source: string; bars: number; firstDate: string; lastDate: string; recent: boolean } | null;
  strategies: Record<'balanced' | 'quality' | 'breakout', StrategyAudit>;
}
