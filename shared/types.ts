export type HoldingPeriod = '1D' | '3D' | '5D' | '10D' | '20D' | '30D' | '60D';

export const HOLDING_PERIODS: HoldingPeriod[] = ['1D', '3D', '5D', '10D', '20D', '30D', '60D'];

export const HOLDING_PERIOD_META: Record<
  HoldingPeriod,
  { label: string; shortLabel: string; days: number; styleCn: string }
> = {
  '1D': { label: '1 天', shortLabel: '1天', days: 1, styleCn: '隔日超短' },
  '3D': { label: '3 天', shortLabel: '3天', days: 3, styleCn: '短线脉冲' },
  '5D': { label: '5 天', shortLabel: '5天', days: 5, styleCn: '周线波段' },
  '10D': { label: '10 天', shortLabel: '10天', days: 10, styleCn: '半月波段' },
  '20D': { label: '20 天', shortLabel: '20天', days: 20, styleCn: '月度趋势' },
  '30D': { label: '30 天', shortLabel: '30天', days: 30, styleCn: '中线波段' },
  '60D': { label: '60 天', shortLabel: '60天', days: 60, styleCn: '季度主升' }
};

export type ChartInterval = '1D' | '1W' | '60M';

export type AShareAction = 'STRONG_BUY' | 'BUY' | 'HOLD_WAIT' | 'AVOID' | 'REDUCE';

export type MarketCode = 'SH' | 'SZ' | 'BJ';
export type BoardType = 'MAIN' | 'CHINEXT' | 'STAR' | 'BSE';

export interface StockSearchItem {
  code: string;
  name: string;
  market: MarketCode;
  secid: string; // e.g. 1.600519 / 0.000001
  board: BoardType;
  boardCn: string;
  limitPct: number; // 10 / 20 / 30
}

export interface Candle {
  ts: number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  amount?: number;
  turnoverRate?: number;
}

export interface StockQuote extends StockSearchItem {
  last: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  change: number;
  changePct: number;
  volume: number; // 手
  amount: number; // 元
  turnoverRate: number; // %
  volumeRatio: number; // 量比
  pe: number;
  pb: number;
  totalMvYi: number; // 总市值（亿元）
  isLimitUp: boolean;
  isLimitDown: boolean;
  updatedAt: number;
}

export interface IndexQuote {
  code: string;
  name: string;
  last: number;
  change: number;
  changePct: number;
  amountYi: number;
}

export interface NewsItem {
  title: string;
  source: string;
  pubDate: string;
  link: string;
  sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  impactScore: number;
}

export interface MarketOverview {
  sentiment: {
    score: number; // 0..100
    labelCn: string;
    upCount: number;
    downCount: number;
    flatCount: number;
    limitUpCount: number;
    limitDownCount: number;
    totalAmountYi: number;
    updatedAt: number;
  };
  indices: IndexQuote[];
  news: {
    score: number;
    sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
    summaryCn: string;
    items: NewsItem[];
    updatedAt: number;
  };
  oneLinerCn: string;
  updatedAt: number;
}

export interface TechnicalIndicatorLight {
  name: string;
  status: 'BUY' | 'NEUTRAL' | 'SELL';
  conclusionCn: string;
}

export interface TechnicalSummary {
  code: string;
  name: string;
  score: number; // 0..100
  rating: 'STRONG_AVOID' | 'AVOID' | 'NEUTRAL' | 'BUY' | 'STRONG_BUY';
  ratingCn: string;
  buyCount: number;
  neutralCount: number;
  sellCount: number;
  rsrsScore: number;
  maAlignmentCn: string;
  lights: TechnicalIndicatorLight[];
  updatedAt: number;
}

export interface TakeProfitTarget {
  label: string;
  price: number;
  pct: number;
  rr: number;
  sellRatioCn: string;
}

export interface StrategySignalCard {
  code: string;
  name: string;
  period: HoldingPeriod;
  periodLabel: string;
  periodSubLabel: string;
  action: AShareAction;
  actionCn: string;
  confidence: number;
  currentPrice: number;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  stopLossPct: number;
  takeProfits: TakeProfitTarget[];
  recommendedPositionPct: number; // 0..60 (%)
  positionLabelCn: string; // e.g. "3成仓" / "空仓观望"
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  t1WarningCn: string;
  championStrategyId: string;
  championStrategyName: string;
  championSourceRepo: string;
  championWinRate: number;
  championPnlPct: number;
  yearCycle: number;
  monthRound: number;
  monthsPerYear: number;
  activeStrategiesCount: number;
  consensus: {
    buy: number;
    wait: number;
    avoid: number;
  };
  reasonCn: string;
  generatedAt: number;
}

export interface GeneratedBundle {
  code: string;
  name: string;
  quote: StockQuote;
  technical: TechnicalSummary;
  overallAction: AShareAction;
  overallActionCn: string;
  overallSummaryCn: string;
  cards: StrategySignalCard[];
  generatedAt: number;
}

export interface SimPosition {
  stockCode: string;
  stockName: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  openedAt: number;
  holdDays: number;
  maxHoldDays: number;
  unrealizedPnlPct: number;
}

export interface SimTradeRecord {
  id: string;
  period: HoldingPeriod;
  stockCode: string;
  stockName: string;
  strategyId: string;
  strategyName: string;
  entryPrice: number;
  exitPrice: number;
  pnlPct: number;
  exitReason: 'TP' | 'SL' | 'TIME_EXIT' | 'SIGNAL' | 'MONTH_CLOSE';
  openedAt: number;
  closedAt: number;
}

export interface TournamentStrategyState {
  strategyId: string;
  strategyName: string;
  sourceRepo: string;
  styleTag: string;
  status: 'ACTIVE' | 'ELIMINATED';
  eliminatedAtYear: number | null;
  equity: number;
  monthStartEquity: number;
  currentMonthPnlPct: number;
  totalPnlPct: number;
  tradesCount: number;
  monthTradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  peakEquity: number;
  compositeScore: number;
  monthlyBottomStrikes: number; // 本年度当最后一名次数
  totalBottomStrikes: number; // 历史累计垫底次数
  openPosition: SimPosition | null;
}

export interface MonthlyRoundRecord {
  yearCycle: number;
  monthRound: number; // 1..12
  bottomStrategyId: string;
  bottomStrategyName: string;
  bottomMonthPnlPct: number;
  topStrategyId: string;
  topStrategyName: string;
  topMonthPnlPct: number;
  timestamp: number;
}

export interface YearEndEliminationRecord {
  yearCycle: number;
  eliminatedStrategyId: string;
  eliminatedStrategyName: string;
  bottomCountInYear: number;
  reasonCn: string;
  timestamp: number;
}

export interface TournamentBucketView {
  period: HoldingPeriod;
  periodLabel: string;
  periodSubLabel: string;
  yearCycle: number;
  monthRound: number;
  monthsPerYear: number;
  activeCount: number;
  eliminatedCount: number;
  championStrategyId: string;
  championStrategyName: string;
  championSourceRepo: string;
  strategies: TournamentStrategyState[];
  recentMonthlyHistory: MonthlyRoundRecord[];
  eliminationLog: YearEndEliminationRecord[];
}

export interface TournamentOverview {
  runningSince: number;
  benchmarkStocks: { code: string; name: string }[];
  totalSimulatedTrades: number;
  totalMonthsCompleted: number;
  totalEliminations: number;
  monthsPerYear: number;
  minSurvivors: number;
  buckets: TournamentBucketView[];
  recentTrades: SimTradeRecord[];
}

export interface TunnelStatus {
  active: boolean;
  starting: boolean;
  publicUrl: string | null;
  localUrl: string;
  lanUrls: string[];
  error: string | null;
}

export interface DashboardSnapshot {
  feedConnected: boolean;
  feedSource: string;
  defaultCode: string;
  watchlist: StockQuote[];
  market: MarketOverview;
  tunnel: TunnelStatus;
  tournamentSummary: {
    totalSimulatedTrades: number;
    totalMonthsCompleted: number;
    totalEliminations: number;
    monthsPerYear: number;
  };
  serverTime: number;
}
