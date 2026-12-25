import {
  AShareAction,
  Candle,
  HOLDING_PERIOD_META,
  HoldingPeriod,
  StockQuote,
  StrategySignalCard,
  TakeProfitTarget
} from '../../shared/types.js';
import { computeIndicatorPack } from './indicators.js';
import { StrategyEvalResult } from './strategies.js';

const PERIOD_RISK_PARAMS: Record<
  HoldingPeriod,
  {
    stopAtrMult: number;
    minStopPct: number;
    maxStopPct: number;
    tpMultipliers: [number, number, number];
    basePosPct: number;
  }
> = {
  '1D': { stopAtrMult: 1.1, minStopPct: 2.2, maxStopPct: 4.5, tpMultipliers: [1.1, 1.8, 2.5], basePosPct: 20 },
  '3D': { stopAtrMult: 1.4, minStopPct: 3.0, maxStopPct: 5.8, tpMultipliers: [1.2, 2.0, 2.8], basePosPct: 25 },
  '5D': { stopAtrMult: 1.7, minStopPct: 3.8, maxStopPct: 7.0, tpMultipliers: [1.3, 2.2, 3.2], basePosPct: 30 },
  '10D': { stopAtrMult: 2.0, minStopPct: 4.5, maxStopPct: 8.5, tpMultipliers: [1.4, 2.4, 3.5], basePosPct: 35 },
  '20D': { stopAtrMult: 2.3, minStopPct: 5.5, maxStopPct: 10.0, tpMultipliers: [1.5, 2.6, 3.8], basePosPct: 40 },
  '30D': { stopAtrMult: 2.6, minStopPct: 6.5, maxStopPct: 11.5, tpMultipliers: [1.6, 2.8, 4.2], basePosPct: 45 },
  '60D': { stopAtrMult: 3.0, minStopPct: 8.0, maxStopPct: 14.0, tpMultipliers: [1.8, 3.2, 4.8], basePosPct: 50 }
};

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function posToCheng(pct: number): string {
  if (pct <= 0) return '空仓观望';
  const cheng = Math.max(1, Math.round(pct / 10));
  return `${cheng}成仓（${pct}%）`;
}

export function actionToCn(action: AShareAction): string {
  switch (action) {
    case 'STRONG_BUY':
      return '强烈看多 · 建议买入';
    case 'BUY':
      return '偏多看涨 · 逢低吸纳';
    case 'HOLD_WAIT':
      return '震荡观望 · 暂不追高';
    case 'AVOID':
      return '偏弱回避 · 空仓等待';
    case 'REDUCE':
      return '高位风险 · 逢高减仓';
  }
}

export function buildAShareSignalCard(params: {
  quote: StockQuote;
  candles: Candle[];
  period: HoldingPeriod;
  marketSentimentScore: number;
  championEval: StrategyEvalResult;
  championMeta: {
    strategyId: string;
    strategyName: string;
    sourceRepo: string;
    winRate: number;
    pnlPct: number;
    yearCycle: number;
    monthRound: number;
    monthsPerYear: number;
    activeStrategiesCount: number;
  };
  consensus: { buy: number; wait: number; avoid: number };
}): StrategySignalCard {
  const { quote, candles, period, marketSentimentScore, championEval, championMeta, consensus } = params;
  const meta = HOLDING_PERIOD_META[period];
  const rp = PERIOD_RISK_PARAMS[period];
  const pack = computeIndicatorPack(candles);
  const idx = candles.length - 1;
  const price = quote.last > 0 ? quote.last : candles[idx]?.close ?? 10;
  const atrVal = Number.isFinite(pack.atr14[idx]) && pack.atr14[idx] > 0 ? pack.atr14[idx] : price * 0.025;

  // 决定纯做多方向（结合冠军策略 + 16套策略共识 + 是否涨跌停）
  const totalVotes = Math.max(1, consensus.buy + consensus.wait + consensus.avoid);
  const buyRatio = consensus.buy / totalVotes;
  const avoidRatio = consensus.avoid / totalVotes;

  let action: AShareAction = 'HOLD_WAIT';
  if (quote.isLimitUp) {
    action = 'REDUCE';
  } else if (quote.isLimitDown) {
    action = 'AVOID';
  } else if (championEval.vote === 'BUY' && buyRatio >= 0.45 && championEval.confidence >= 76) {
    action = 'STRONG_BUY';
  } else if (championEval.vote === 'BUY' || buyRatio >= 0.42) {
    action = 'BUY';
  } else if (championEval.vote === 'AVOID' && avoidRatio >= 0.35) {
    action = 'AVOID';
  } else if (avoidRatio >= 0.5) {
    action = 'AVOID';
  } else if (pack.rsi14[idx] > 80) {
    action = 'REDUCE';
  } else {
    action = 'HOLD_WAIT';
  }

  // 计算止损幅度（受 ATR 与周期约束，并贴近 A 股无杠杆波段）
  const rawStopPct = (atrVal * rp.stopAtrMult) / price * 100;
  const stopLossPct = Number(
    Math.max(rp.minStopPct, Math.min(rp.maxStopPct, rawStopPct)).toFixed(2)
  );

  // 进场区间：鼓励分批低吸，绝不追高
  const dipFactor = period === '1D' || period === '3D' ? 0.008 : 0.015;
  const entryPrice = round2(price * (1 - dipFactor * 0.45));
  const entryZoneLow = round2(price * (1 - dipFactor * 1.4));
  const entryZoneHigh = round2(price * (1 + dipFactor * 0.25));

  // 止损参考价（取计算止损与近期支撑的合理平衡）
  const stopLoss = round2(entryPrice * (1 - stopLossPct / 100));
  const riskPerShare = Math.max(0.01, entryPrice - stopLoss);

  // 分批出场目标位（TP1 / TP2 / TP3）
  const sellRatios = ['止盈 1/3', '止盈 1/3', '留底仓移动止盈'];
  const takeProfits: TakeProfitTarget[] = rp.tpMultipliers.map((mult, i) => {
    const targetPrice = round2(entryPrice + riskPerShare * mult);
    const gainPct = Number((((targetPrice - entryPrice) / entryPrice) * 100).toFixed(2));
    return {
      label: `TP${i + 1}`,
      price: targetPrice,
      pct: gainPct,
      rr: mult,
      sellRatioCn: sellRatios[i]
    };
  });

  // 建议仓位（无杠杆，按成数控制，大盘冰点自动降仓）
  let recommendedPositionPct = 0;
  if (action === 'STRONG_BUY') {
    recommendedPositionPct = rp.basePosPct;
  } else if (action === 'BUY') {
    recommendedPositionPct = Math.max(10, Math.round((rp.basePosPct * 0.7) / 10) * 10);
  }
  if (marketSentimentScore < 35 && recommendedPositionPct > 10) {
    recommendedPositionPct = Math.max(10, recommendedPositionPct - 10);
  }

  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    quote.isLimitUp || quote.isLimitDown || quote.limitPct >= 20
      ? 'HIGH'
      : stopLossPct >= 7.5
        ? 'MEDIUM'
        : 'LOW';

  let t1WarningCn = `${quote.boardCn}涨跌停 ±${quote.limitPct}% · T+1 今日买入次日方可卖出，跌破 ${stopLoss.toFixed(2)} 严格止损。`;
  if (quote.isLimitUp) {
    t1WarningCn = `当前已接近/封住 ${quote.limitPct}% 涨停，A股 T+1 严禁盲目排板追高，已持仓可逢高分批锁盈。`;
  } else if (quote.isLimitDown) {
    t1WarningCn = `当前触及 -${quote.limitPct}% 跌停，流动性枯竭且无法当日止损，坚决空仓回避。`;
  }

  const confidence = Math.max(
    35,
    Math.min(
      94,
      Math.round(
        championEval.confidence * 0.65 +
          (action === 'STRONG_BUY' || action === 'BUY' ? buyRatio * 35 : (1 - buyRatio) * 28)
      )
    )
  );

  return {
    code: quote.code,
    name: quote.name,
    period,
    periodLabel: meta.label,
    periodSubLabel: meta.styleCn,
    action,
    actionCn: actionToCn(action),
    confidence,
    currentPrice: round2(price),
    entryPrice,
    entryZoneLow,
    entryZoneHigh,
    stopLoss,
    stopLossPct,
    takeProfits,
    recommendedPositionPct,
    positionLabelCn: posToCheng(recommendedPositionPct),
    riskLevel,
    t1WarningCn,
    championStrategyId: championMeta.strategyId,
    championStrategyName: championMeta.strategyName,
    championSourceRepo: championMeta.sourceRepo,
    championWinRate: championMeta.winRate,
    championPnlPct: championMeta.pnlPct,
    yearCycle: championMeta.yearCycle,
    monthRound: championMeta.monthRound,
    monthsPerYear: championMeta.monthsPerYear,
    activeStrategiesCount: championMeta.activeStrategiesCount,
    consensus,
    reasonCn: championEval.reasonCn,
    generatedAt: Date.now()
  };
}
