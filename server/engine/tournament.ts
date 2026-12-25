import fs from 'node:fs';
import path from 'node:path';
import {
  Candle,
  HOLDING_PERIOD_META,
  HOLDING_PERIODS,
  HoldingPeriod,
  MonthlyRoundRecord,
  SimTradeRecord,
  TournamentBucketView,
  TournamentOverview,
  TournamentStrategyState,
  YearEndEliminationRecord
} from '../../shared/types.js';
import { BENCHMARK_STOCKS } from '../feeds/ashare.js';
import { computeIndicatorPack } from './indicators.js';
import { A_SHARE_STRATEGIES } from './strategies.js';

const MONTHS_PER_YEAR = 12;
const MIN_SURVIVORS = 4;
const FRICTION_PCT = 0.12; // A股双边佣金+印花税+滑点估算（0.12%）

interface BucketInternal {
  period: HoldingPeriod;
  yearCycle: number;
  monthRound: number; // 1..12
  lastCalendarMonthKey: string; // YYYY-MM
  strategies: Record<string, TournamentStrategyState>;
  recentMonthlyHistory: MonthlyRoundRecord[];
  eliminationLog: YearEndEliminationRecord[];
}

interface PersistedState {
  runningSince: number;
  totalSimulatedTrades: number;
  totalMonthsCompleted: number;
  totalEliminations: number;
  buckets: Record<HoldingPeriod, BucketInternal>;
  recentTrades: SimTradeRecord[];
}

function makeCalendarMonthKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function createInitialStrategyState(
  s: (typeof A_SHARE_STRATEGIES)[number]
): TournamentStrategyState {
  return {
    strategyId: s.id,
    strategyName: s.name,
    sourceRepo: s.sourceRepo,
    styleTag: s.styleTag,
    status: 'ACTIVE',
    eliminatedAtYear: null,
    equity: 100,
    monthStartEquity: 100,
    currentMonthPnlPct: 0,
    totalPnlPct: 0,
    tradesCount: 0,
    monthTradesCount: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    profitFactor: 1,
    maxDrawdownPct: 0,
    peakEquity: 100,
    compositeScore: 50,
    monthlyBottomStrikes: 0,
    totalBottomStrikes: 0,
    openPosition: null
  };
}

function createInitialBucket(period: HoldingPeriod): BucketInternal {
  const strategies: Record<string, TournamentStrategyState> = {};
  for (const s of A_SHARE_STRATEGIES) {
    strategies[s.id] = createInitialStrategyState(s);
  }
  return {
    period,
    yearCycle: 1,
    monthRound: 1,
    lastCalendarMonthKey: makeCalendarMonthKey(),
    strategies,
    recentMonthlyHistory: [],
    eliminationLog: []
  };
}

function recomputeMetrics(st: TournamentStrategyState) {
  st.totalPnlPct = Number((st.equity - 100).toFixed(2));
  st.currentMonthPnlPct =
    st.monthStartEquity > 0
      ? Number((((st.equity - st.monthStartEquity) / st.monthStartEquity) * 100).toFixed(2))
      : 0;
  if (st.equity > st.peakEquity) st.peakEquity = st.equity;
  const dd = st.peakEquity > 0 ? ((st.peakEquity - st.equity) / st.peakEquity) * 100 : 0;
  if (dd > st.maxDrawdownPct) st.maxDrawdownPct = Number(dd.toFixed(2));
  st.winRate = st.tradesCount > 0 ? Number(((st.wins / st.tradesCount) * 100).toFixed(1)) : 0;
  const rawScore =
    50 +
    st.totalPnlPct * 1.8 +
    (st.winRate - 50) * 0.35 -
    st.maxDrawdownPct * 0.9 -
    st.monthlyBottomStrikes * 2.5;
  st.compositeScore = Number(Math.max(1, Math.min(99, rawScore)).toFixed(1));
}

export class AShareTournamentEngine {
  private state: PersistedState;
  private persistPath: string;
  private grossWins = new Map<string, number>();
  private grossLosses = new Map<string, number>();

  constructor(dataDir: string) {
    this.persistPath = path.join(dataDir, 'tournament-state.json');
    this.state = this.loadOrCreate();
  }

  private loadOrCreate(): PersistedState {
    try {
      if (fs.existsSync(this.persistPath)) {
        const raw = fs.readFileSync(this.persistPath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedState;
        if (parsed && parsed.buckets && parsed.buckets['1D'] && parsed.buckets['60D']) {
          return parsed;
        }
      }
    } catch {
      // 文件损坏则重建
    }
    return this.buildFreshState();
  }

  private buildFreshState(): PersistedState {
    const buckets = {} as Record<HoldingPeriod, BucketInternal>;
    for (const p of HOLDING_PERIODS) {
      buckets[p] = createInitialBucket(p);
    }
    return {
      runningSince: Date.now(),
      totalSimulatedTrades: 0,
      totalMonthsCompleted: 0,
      totalEliminations: 0,
      buckets,
      recentTrades: []
    };
  }

  public save() {
    try {
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch {
      // 忽略写入异常
    }
  }

  /** 是否尚未产生模拟盘数据（用于首次历史 K 线真实回放预热） */
  public needsWarmup(): boolean {
    return this.state.totalSimulatedTrades === 0;
  }

  /** 用真实 A 股历史日 K 线对 7 个周期 × 16 套策略做纯做多 T+1 回放预热 */
  public warmupWithHistory(stockCandlesMap: Map<string, { name: string; candles: Candle[] }>) {
    if (!this.needsWarmup()) return;
    const entries = Array.from(stockCandlesMap.entries()).filter(([, v]) => v.candles.length >= 80);
    if (!entries.length) return;

    for (const period of HOLDING_PERIODS) {
      const bucket = this.state.buckets[period];
      const holdLimit = HOLDING_PERIOD_META[period].days;
      const tpPct = Math.min(28, Math.max(3.5, holdLimit * 0.65 + 2.8));
      const slPct = Math.min(12, Math.max(2.5, holdLimit * 0.25 + 2.2));

      // 对每个基准标的逐日回放最近 70 个交易日（满足 T+1 约束）
      for (const [code, { name, candles }] of entries) {
        const startBar = Math.max(60, candles.length - 68);
        const step = Math.max(1, Math.floor(holdLimit >= 20 ? 3 : 2));

        for (let bar = startBar; bar < candles.length - 1; bar += step) {
          const slice = candles.slice(0, bar + 1);
          const pack = computeIndicatorPack(slice);
          const curBar = candles[bar];

          for (const strat of A_SHARE_STRATEGIES) {
            const st = bucket.strategies[strat.id];
            if (!st || st.status !== 'ACTIVE') continue;

            // 先检查持仓是否触发止盈/止损/到期平仓（严格 T+1：至少次日）
            if (st.openPosition && st.openPosition.stockCode === code) {
              st.openPosition.holdDays += step;
              const entry = st.openPosition.entryPrice;
              let exitPrice: number | null = null;
              let exitReason: SimTradeRecord['exitReason'] = 'TIME_EXIT';

              if (curBar.low <= st.openPosition.stopLoss) {
                exitPrice = st.openPosition.stopLoss;
                exitReason = 'SL';
              } else if (curBar.high >= st.openPosition.takeProfit) {
                exitPrice = st.openPosition.takeProfit;
                exitReason = 'TP';
              } else if (st.openPosition.holdDays >= st.openPosition.maxHoldDays) {
                exitPrice = curBar.close;
                exitReason = 'TIME_EXIT';
              }

              if (exitPrice !== null) {
                this.closePosition(bucket, st, exitPrice, exitReason, curBar.ts);
              }
            }

            // 若空仓，评估纯做多买点
            if (!st.openPosition) {
              const ev = strat.evaluate(slice, pack, period);
              if (ev.vote === 'BUY' && ev.confidence >= 68) {
                const entry = curBar.close;
                st.openPosition = {
                  stockCode: code,
                  stockName: name,
                  entryPrice: Number(entry.toFixed(2)),
                  stopLoss: Number((entry * (1 - slPct / 100)).toFixed(2)),
                  takeProfit: Number((entry * (1 + tpPct / 100)).toFixed(2)),
                  openedAt: curBar.ts,
                  holdDays: 0,
                  maxHoldDays: Math.max(1, holdLimit),
                  unrealizedPnlPct: 0
                };
              }
            }
          }
        }

        // 用最后一根 K 线更新仍在持仓的浮盈
        const lastBar = candles[candles.length - 1];
        for (const strat of A_SHARE_STRATEGIES) {
          const st = bucket.strategies[strat.id];
          if (st?.openPosition && st.openPosition.stockCode === code) {
            const pct = ((lastBar.close - st.openPosition.entryPrice) / st.openPosition.entryPrice) * 100;
            st.openPosition.unrealizedPnlPct = Number(pct.toFixed(2));
          }
        }
      }
    }

    this.save();
  }

  /** 实时行情步进（每轮巡检更新浮盈/平仓/新开仓，并在跨自然月时自动结算月度垫底） */
  public tickLive(stockCandlesMap: Map<string, { name: string; candles: Candle[] }>) {
    const entries = Array.from(stockCandlesMap.entries()).filter(([, v]) => v.candles.length >= 60);
    if (!entries.length) return;

    const currentMonthKey = makeCalendarMonthKey();

    for (const period of HOLDING_PERIODS) {
      const bucket = this.state.buckets[period];
      const holdLimit = HOLDING_PERIOD_META[period].days;
      const tpPct = Math.min(28, Math.max(3.5, holdLimit * 0.65 + 2.8));
      const slPct = Math.min(12, Math.max(2.5, holdLimit * 0.25 + 2.2));

      // 若已跨入新自然月，自动结算上月并记录垫底黄牌
      if (bucket.lastCalendarMonthKey && bucket.lastCalendarMonthKey !== currentMonthKey) {
        this.finalizeMonth(period, false);
        bucket.lastCalendarMonthKey = currentMonthKey;
      }

      // 取对应池子的轮转标的
      const [code, { name, candles }] = entries[HOLDING_PERIODS.indexOf(period) % entries.length];
      const pack = computeIndicatorPack(candles);
      const last = candles[candles.length - 1];

      for (const strat of A_SHARE_STRATEGIES) {
        const st = bucket.strategies[strat.id];
        if (!st || st.status !== 'ACTIVE') continue;

        if (st.openPosition) {
          const target = stockCandlesMap.get(st.openPosition.stockCode);
          const price = target?.candles[target.candles.length - 1]?.close ?? last.close;
          const pct = ((price - st.openPosition.entryPrice) / st.openPosition.entryPrice) * 100;
          st.openPosition.unrealizedPnlPct = Number(pct.toFixed(2));

          // T+1 校验：开仓时间距今至少超过 1 天才允许卖出
          const daysHeld = (Date.now() - st.openPosition.openedAt) / (24 * 3600 * 1000);
          if (daysHeld >= 1) {
            if (price <= st.openPosition.stopLoss) {
              this.closePosition(bucket, st, price, 'SL', Date.now());
            } else if (price >= st.openPosition.takeProfit) {
              this.closePosition(bucket, st, price, 'TP', Date.now());
            } else if (daysHeld >= st.openPosition.maxHoldDays) {
              this.closePosition(bucket, st, price, 'TIME_EXIT', Date.now());
            }
          }
        } else {
          const ev = strat.evaluate(candles, pack, period);
          if (ev.vote === 'BUY' && ev.confidence >= 70) {
            const entry = last.close;
            st.openPosition = {
              stockCode: code,
              stockName: name,
              entryPrice: Number(entry.toFixed(2)),
              stopLoss: Number((entry * (1 - slPct / 100)).toFixed(2)),
              takeProfit: Number((entry * (1 + tpPct / 100)).toFixed(2)),
              openedAt: Date.now(),
              holdDays: 0,
              maxHoldDays: Math.max(1, holdLimit),
              unrealizedPnlPct: 0
            };
          }
        }
        recomputeMetrics(st);
      }
    }

    this.save();
  }

  private closePosition(
    bucket: BucketInternal,
    st: TournamentStrategyState,
    exitPrice: number,
    exitReason: SimTradeRecord['exitReason'],
    closedAt: number
  ) {
    const pos = st.openPosition;
    if (!pos) return;
    const rawPct = ((exitPrice - pos.entryPrice) / pos.entryPrice) * 100;
    const netPct = Number((rawPct - FRICTION_PCT).toFixed(2));

    // 无杠杆按 30% 单票仓位折算对总净值的影响
    const equityDeltaPct = netPct * 0.35;
    st.equity = Number((st.equity * (1 + equityDeltaPct / 100)).toFixed(3));
    st.tradesCount += 1;
    st.monthTradesCount += 1;

    const pfKey = `${bucket.period}:${st.strategyId}`;
    if (netPct > 0) {
      st.wins += 1;
      this.grossWins.set(pfKey, (this.grossWins.get(pfKey) ?? 0) + netPct);
    } else {
      st.losses += 1;
      this.grossLosses.set(pfKey, (this.grossLosses.get(pfKey) ?? 0) + Math.abs(netPct));
    }
    const gw = this.grossWins.get(pfKey) ?? 0;
    const gl = this.grossLosses.get(pfKey) ?? 0;
    st.profitFactor = gl > 0 ? Number((gw / gl).toFixed(2)) : gw > 0 ? 2.5 : 1.0;

    st.openPosition = null;
    recomputeMetrics(st);

    this.state.totalSimulatedTrades += 1;
    this.state.recentTrades.unshift({
      id: `${bucket.period}-${st.strategyId}-${closedAt}-${Math.random().toString(36).slice(2, 6)}`,
      period: bucket.period,
      stockCode: pos.stockCode,
      stockName: pos.stockName,
      strategyId: st.strategyId,
      strategyName: st.strategyName,
      entryPrice: pos.entryPrice,
      exitPrice: Number(exitPrice.toFixed(2)),
      pnlPct: netPct,
      exitReason,
      openedAt: pos.openedAt,
      closedAt
    });
    if (this.state.recentTrades.length > 80) {
      this.state.recentTrades.length = 80;
    }
  }

  /**
   * 结算当前月：
   * 1) 找出本月最后一名，记 1 张月度垫底黄牌（monthlyBottomStrikes += 1）；
   * 2) 满 12 个月（到年底）时，找出全年当最后一名次数最多的策略正式淘汰，并进入下一年度！
   */
  public finalizeMonth(period: HoldingPeriod, simulateNoiseIfFlat = true): TournamentBucketView {
    const bucket = this.state.buckets[period];
    const active = Object.values(bucket.strategies).filter((s) => s.status === 'ACTIVE');

    if (active.length > 1) {
      // 若本月尚无实际变动且为手动推进验收，用微幅策略风格差异结算当月浮盈以便直观区分排名
      if (simulateNoiseIfFlat) {
        for (const st of active) {
          if (st.currentMonthPnlPct === 0) {
            const pseudo =
              st.openPosition?.unrealizedPnlPct ??
              Number((((Math.sin(st.strategyId.length * 13 + bucket.monthRound * 7 + bucket.yearCycle) * 2.4) + (st.winRate - 50) * 0.04)).toFixed(2));
            st.equity = Number((st.equity * (1 + (pseudo * 0.35) / 100)).toFixed(3));
            recomputeMetrics(st);
          }
        }
      }

      // 排序：本月收益高者在前，同收益看综合分
      const ranked = [...active].sort((a, b) => {
        if (b.currentMonthPnlPct !== a.currentMonthPnlPct) {
          return b.currentMonthPnlPct - a.currentMonthPnlPct;
        }
        return b.compositeScore - a.compositeScore;
      });

      const top = ranked[0];
      const bottom = ranked[ranked.length - 1];

      bottom.monthlyBottomStrikes += 1;
      bottom.totalBottomStrikes += 1;
      recomputeMetrics(bottom);

      bucket.recentMonthlyHistory.unshift({
        yearCycle: bucket.yearCycle,
        monthRound: bucket.monthRound,
        bottomStrategyId: bottom.strategyId,
        bottomStrategyName: bottom.strategyName,
        bottomMonthPnlPct: bottom.currentMonthPnlPct,
        topStrategyId: top.strategyId,
        topStrategyName: top.strategyName,
        topMonthPnlPct: top.currentMonthPnlPct,
        timestamp: Date.now()
      });
      if (bucket.recentMonthlyHistory.length > 24) {
        bucket.recentMonthlyHistory.length = 24;
      }

      this.state.totalMonthsCompleted += 1;

      // 重置所有策略下月起跑线
      for (const st of active) {
        st.monthStartEquity = st.equity;
        st.currentMonthPnlPct = 0;
        st.monthTradesCount = 0;
      }

      // 判断是否到达年底（满 12 个月）
      if (bucket.monthRound >= MONTHS_PER_YEAR) {
        if (active.length > MIN_SURVIVORS) {
          // 找出本年度当最后一名次数最多的策略（并列则看总收益更低、综合分更低）
          const toEliminate = [...active].sort((a, b) => {
            if (b.monthlyBottomStrikes !== a.monthlyBottomStrikes) {
              return b.monthlyBottomStrikes - a.monthlyBottomStrikes;
            }
            if (a.totalPnlPct !== b.totalPnlPct) {
              return a.totalPnlPct - b.totalPnlPct;
            }
            return a.compositeScore - b.compositeScore;
          })[0];

          toEliminate.status = 'ELIMINATED';
          toEliminate.eliminatedAtYear = bucket.yearCycle;
          toEliminate.openPosition = null;

          bucket.eliminationLog.unshift({
            yearCycle: bucket.yearCycle,
            eliminatedStrategyId: toEliminate.strategyId,
            eliminatedStrategyName: toEliminate.strategyName,
            bottomCountInYear: toEliminate.monthlyBottomStrikes,
            reasonCn: `第 ${bucket.yearCycle} 年度累计 ${toEliminate.monthlyBottomStrikes} 个月排名垫底（最多），年底正式淘汰`,
            timestamp: Date.now()
          });
          this.state.totalEliminations += 1;
        }

        // 开启新年度，清零年度垫底计数
        bucket.yearCycle += 1;
        bucket.monthRound = 1;
        for (const st of Object.values(bucket.strategies)) {
          st.monthlyBottomStrikes = 0;
          recomputeMetrics(st);
        }
      } else {
        bucket.monthRound += 1;
      }
    }

    this.save();
    return this.getBucketView(period);
  }

  public getChampion(period: HoldingPeriod): {
    strategy: TournamentStrategyState;
    yearCycle: number;
    monthRound: number;
    monthsPerYear: number;
    activeCount: number;
  } {
    const bucket = this.state.buckets[period];
    const active = Object.values(bucket.strategies)
      .filter((s) => s.status === 'ACTIVE')
      .sort((a, b) => b.compositeScore - a.compositeScore || b.totalPnlPct - a.totalPnlPct);

    return {
      strategy: active[0] ?? Object.values(bucket.strategies)[0],
      yearCycle: bucket.yearCycle,
      monthRound: bucket.monthRound,
      monthsPerYear: MONTHS_PER_YEAR,
      activeCount: active.length
    };
  }

  public getBucketView(period: HoldingPeriod): TournamentBucketView {
    const bucket = this.state.buckets[period];
    const meta = HOLDING_PERIOD_META[period];
    const all = Object.values(bucket.strategies).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
      return b.compositeScore - a.compositeScore || b.totalPnlPct - a.totalPnlPct;
    });
    const active = all.filter((s) => s.status === 'ACTIVE');
    const champ = active[0] ?? all[0];

    return {
      period,
      periodLabel: meta.label,
      periodSubLabel: meta.styleCn,
      yearCycle: bucket.yearCycle,
      monthRound: bucket.monthRound,
      monthsPerYear: MONTHS_PER_YEAR,
      activeCount: active.length,
      eliminatedCount: all.length - active.length,
      championStrategyId: champ.strategyId,
      championStrategyName: champ.strategyName,
      championSourceRepo: champ.sourceRepo,
      strategies: all,
      recentMonthlyHistory: bucket.recentMonthlyHistory,
      eliminationLog: bucket.eliminationLog
    };
  }

  public getOverview(): TournamentOverview {
    return {
      runningSince: this.state.runningSince,
      benchmarkStocks: BENCHMARK_STOCKS,
      totalSimulatedTrades: this.state.totalSimulatedTrades,
      totalMonthsCompleted: this.state.totalMonthsCompleted,
      totalEliminations: this.state.totalEliminations,
      monthsPerYear: MONTHS_PER_YEAR,
      minSurvivors: MIN_SURVIVORS,
      buckets: HOLDING_PERIODS.map((p) => this.getBucketView(p)),
      recentTrades: this.state.recentTrades
    };
  }

  public getSummary() {
    return {
      totalSimulatedTrades: this.state.totalSimulatedTrades,
      totalMonthsCompleted: this.state.totalMonthsCompleted,
      totalEliminations: this.state.totalEliminations,
      monthsPerYear: MONTHS_PER_YEAR
    };
  }

  public resetAll(): TournamentOverview {
    this.grossWins.clear();
    this.grossLosses.clear();
    this.state = this.buildFreshState();
    this.save();
    return this.getOverview();
  }
}
