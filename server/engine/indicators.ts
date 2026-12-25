import { Candle, TechnicalIndicatorLight, TechnicalSummary } from '../../shared/types.js';

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(values: number[], period = 14): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(values: number[], fast = 12, slow = 26, signal = 9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const dif = values.map((_, i) =>
    Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i]) ? emaFast[i] - emaSlow[i] : NaN
  );
  const validStart = dif.findIndex((v) => Number.isFinite(v));
  const dea = new Array<number>(values.length).fill(NaN);
  if (validStart >= 0 && values.length - validStart >= signal) {
    const slice = dif.slice(validStart);
    const sigArr = ema(slice, signal);
    for (let i = 0; i < sigArr.length; i++) {
      dea[validStart + i] = sigArr[i];
    }
  }
  const hist = dif.map((v, i) => (Number.isFinite(v) && Number.isFinite(dea[i]) ? (v - dea[i]) * 2 : NaN));
  return { dif, dea, hist };
}

export function kdj(candles: Candle[], period = 9) {
  const k = new Array<number>(candles.length).fill(50);
  const d = new Array<number>(candles.length).fill(50);
  const j = new Array<number>(candles.length).fill(50);
  for (let i = 0; i < candles.length; i++) {
    const start = Math.max(0, i - period + 1);
    let low = Infinity;
    let high = -Infinity;
    for (let m = start; m <= i; m++) {
      if (candles[m].low < low) low = candles[m].low;
      if (candles[m].high > high) high = candles[m].high;
    }
    const rsv = high === low ? 50 : ((candles[i].close - low) / (high - low)) * 100;
    const prevK = i > 0 ? k[i - 1] : 50;
    const prevD = i > 0 ? d[i - 1] : 50;
    k[i] = (2 / 3) * prevK + (1 / 3) * rsv;
    d[i] = (2 / 3) * prevD + (1 / 3) * k[i];
    j[i] = 3 * k[i] - 2 * d[i];
  }
  return { k, d, j };
}

export function bollinger(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array<number>(values.length).fill(NaN);
  const lower = new Array<number>(values.length).fill(NaN);
  const widthPct = new Array<number>(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    const m = mid[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = values[j] - m;
      variance += diff * diff;
    }
    const std = Math.sqrt(variance / period);
    upper[i] = m + mult * std;
    lower[i] = m - mult * std;
    widthPct[i] = m > 0 ? ((upper[i] - lower[i]) / m) * 100 : 0;
  }
  return { upper, mid, lower, widthPct };
}

export function atr(candles: Candle[], period = 14): number[] {
  const tr = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });
  return sma(tr, period);
}

export function cci(candles: Candle[], period = 14): number[] {
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const ma = sma(tp, period);
  const out = new Array<number>(candles.length).fill(NaN);
  for (let i = period - 1; i < candles.length; i++) {
    let md = 0;
    for (let j = i - period + 1; j <= i; j++) {
      md += Math.abs(tp[j] - ma[i]);
    }
    md /= period;
    out[i] = md === 0 ? 0 : (tp[i] - ma[i]) / (0.015 * md);
  }
  return out;
}

/** 光大证券经典 RSRS 阻力支撑斜率（OLS 回归 High 对 Low 的斜率及右偏标准分） */
export function rsrs(candles: Candle[], regWindow = 18, zWindow = 60): {
  slope: number;
  r2: number;
  zScore: number;
} {
  if (candles.length < regWindow + 2) {
    return { slope: 1, r2: 0.5, zScore: 0 };
  }
  const slopes: number[] = [];
  let lastR2 = 0.5;

  const startIdx = Math.max(regWindow - 1, candles.length - zWindow);
  for (let end = startIdx; end < candles.length; end++) {
    let sumX = 0;
    let sumY = 0;
    for (let i = end - regWindow + 1; i <= end; i++) {
      sumX += candles[i].low;
      sumY += candles[i].high;
    }
    const meanX = sumX / regWindow;
    const meanY = sumY / regWindow;
    let cov = 0;
    let varX = 0;
    let varY = 0;
    for (let i = end - regWindow + 1; i <= end; i++) {
      const dx = candles[i].low - meanX;
      const dy = candles[i].high - meanY;
      cov += dx * dy;
      varX += dx * dx;
      varY += dy * dy;
    }
    const beta = varX > 0 ? cov / varX : 1;
    const r2 = varX > 0 && varY > 0 ? (cov * cov) / (varX * varY) : 0.5;
    slopes.push(beta);
    if (end === candles.length - 1) lastR2 = r2;
  }

  const latest = slopes[slopes.length - 1] ?? 1;
  const mean = slopes.reduce((a, b) => a + b, 0) / Math.max(1, slopes.length);
  const std = Math.sqrt(
    slopes.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, slopes.length)
  );
  const z = std > 0.0001 ? ((latest - mean) / std) * lastR2 : 0;
  return {
    slope: Number(latest.toFixed(3)),
    r2: Number(lastR2.toFixed(3)),
    zScore: Number(z.toFixed(2))
  };
}

export interface IndicatorPack {
  close: number[];
  ma5: number[];
  ma10: number[];
  ma20: number[];
  ma60: number[];
  ema12: number[];
  ema26: number[];
  rsi6: number[];
  rsi14: number[];
  macd: { dif: number[]; dea: number[]; hist: number[] };
  kdj: { k: number[]; d: number[]; j: number[] };
  boll: { upper: number[]; mid: number[]; lower: number[]; widthPct: number[] };
  atr14: number[];
  cci14: number[];
  volMa5: number[];
  volMa20: number[];
  rsrs: { slope: number; r2: number; zScore: number };
}

export function computeIndicatorPack(candles: Candle[]): IndicatorPack {
  const close = candles.map((c) => c.close);
  const volume = candles.map((c) => c.volume);
  return {
    close,
    ma5: sma(close, 5),
    ma10: sma(close, 10),
    ma20: sma(close, 20),
    ma60: sma(close, 60),
    ema12: ema(close, 12),
    ema26: ema(close, 26),
    rsi6: rsi(close, 6),
    rsi14: rsi(close, 14),
    macd: macd(close),
    kdj: kdj(candles, 9),
    boll: bollinger(close, 20, 2),
    atr14: atr(candles, 14),
    cci14: cci(candles, 14),
    volMa5: sma(volume, 5),
    volMa20: sma(volume, 20),
    rsrs: rsrs(candles)
  };
}

export function computeTechnicalSummary(
  code: string,
  name: string,
  candles: Candle[]
): TechnicalSummary {
  const now = Date.now();
  if (candles.length < 25) {
    return {
      code,
      name,
      score: 50,
      rating: 'NEUTRAL',
      ratingCn: '数据积累中 · 暂观望',
      buyCount: 0,
      neutralCount: 1,
      sellCount: 0,
      rsrsScore: 0,
      maAlignmentCn: '均线待确认',
      lights: [],
      updatedAt: now
    };
  }

  const p = computeIndicatorPack(candles);
  const i = candles.length - 1;
  const c = candles[i].close;
  const ma5 = p.ma5[i];
  const ma10 = p.ma10[i];
  const ma20 = p.ma20[i];
  const ma60 = Number.isFinite(p.ma60[i]) ? p.ma60[i] : ma20;

  const lights: TechnicalIndicatorLight[] = [];

  // 1. 均线排列
  const bullMa = c > ma5 && ma5 > ma10 && ma10 > ma20;
  const bearMa = c < ma5 && ma5 < ma10 && ma10 < ma20;
  const maAlignmentCn = bullMa
    ? '标准多头排列'
    : c > ma20 && ma20 >= ma60
      ? '中线多头支撑'
      : bearMa
        ? '空头排列承压'
        : '均线震荡纠缠';
  lights.push({
    name: 'MA 均线系统',
    status: bullMa || (c > ma20 && ma5 >= ma10) ? 'BUY' : bearMa ? 'SELL' : 'NEUTRAL',
    conclusionCn: maAlignmentCn
  });

  // 2. MACD
  const dif = p.macd.dif[i];
  const dea = p.macd.dea[i];
  const hist = p.macd.hist[i];
  const prevHist = p.macd.hist[i - 1] ?? hist;
  lights.push({
    name: 'MACD 趋势',
    status: dif > dea && hist >= prevHist ? 'BUY' : dif < dea && hist < 0 ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      dif > dea && dif > 0
        ? '零轴水上金叉走强'
        : dif > dea
          ? '低位金叉修复中'
          : '死叉回调注意防守'
  });

  // 3. KDJ
  const k = p.kdj.k[i];
  const d = p.kdj.d[i];
  const j = p.kdj.j[i];
  lights.push({
    name: 'KDJ 摆动',
    status: (k > d && k < 78) || j < 15 ? 'BUY' : j > 95 || (k < d && k > 65) ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      j < 15
        ? `J=${j.toFixed(0)} 深度超卖关注低吸`
        : j > 95
          ? `J=${j.toFixed(0)} 短线超买防回踩`
          : k > d
            ? '金叉向上'
            : '死叉偏弱'
  });

  // 4. RSI14
  const r14 = p.rsi14[i];
  lights.push({
    name: 'RSI(14) 强弱',
    status: r14 >= 52 && r14 <= 72 ? 'BUY' : r14 > 78 || r14 < 38 ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      r14 > 78
        ? `RSI ${r14.toFixed(1)} 过热防获利回吐`
        : r14 < 35
          ? `RSI ${r14.toFixed(1)} 弱势区间`
          : `RSI ${r14.toFixed(1)} ${r14 >= 52 ? '多头占优' : '震荡整理'}`
  });

  // 5. BOLL 布林带
  const upper = p.boll.upper[i];
  const mid = p.boll.mid[i];
  const lower = p.boll.lower[i];
  lights.push({
    name: 'BOLL 布林带',
    status: c >= mid && c <= upper * 1.01 ? 'BUY' : c < lower ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      c > upper
        ? '站上上轨防乖离'
        : c >= mid
          ? '运行在中上轨强势区'
          : '位于中轨下方偏弱'
  });

  // 6. RSRS 阻力支撑斜率
  const z = p.rsrs.zScore;
  lights.push({
    name: 'RSRS 择时分',
    status: z >= 0.45 ? 'BUY' : z <= -0.45 ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      z >= 0.6
        ? `标准分 +${z.toFixed(2)} 支撑极强`
        : z <= -0.6
          ? `标准分 ${z.toFixed(2)} 阻力较重`
          : `标准分 ${z >= 0 ? '+' : ''}${z.toFixed(2)} 中性平衡`
  });

  // 7. 量价配合
  const volRatio = p.volMa5[i] > 0 ? candles[i].volume / p.volMa5[i] : 1;
  const dayChange = candles[i - 1]?.close > 0 ? (c - candles[i - 1].close) / candles[i - 1].close : 0;
  lights.push({
    name: '量价共振',
    status: volRatio >= 1.15 && dayChange > 0 ? 'BUY' : volRatio >= 1.3 && dayChange < -0.015 ? 'SELL' : 'NEUTRAL',
    conclusionCn:
      volRatio >= 1.2 && dayChange > 0
        ? `放量 ${volRatio.toFixed(1)}x 阳线抢筹`
        : volRatio >= 1.3 && dayChange < -0.015
          ? `放量 ${volRatio.toFixed(1)}x 阴线派发`
          : `量能 ${volRatio.toFixed(1)}x 温和`
  });

  // 8. 20日动量
  const base20 = candles[Math.max(0, i - 20)].close;
  const mom20 = base20 > 0 ? ((c - base20) / base20) * 100 : 0;
  lights.push({
    name: '20 日动量',
    status: mom20 > 3 ? 'BUY' : mom20 < -5 ? 'SELL' : 'NEUTRAL',
    conclusionCn: `近20日 ${mom20 >= 0 ? '+' : ''}${mom20.toFixed(1)}%`
  });

  const buyCount = lights.filter((l) => l.status === 'BUY').length;
  const neutralCount = lights.filter((l) => l.status === 'NEUTRAL').length;
  const sellCount = lights.filter((l) => l.status === 'SELL').length;
  const score = Math.max(
    8,
    Math.min(95, Math.round(50 + ((buyCount - sellCount) / lights.length) * 46))
  );

  let rating: TechnicalSummary['rating'] = 'NEUTRAL';
  let ratingCn = '震荡中性 · 观望为主';
  if (score >= 74) {
    rating = 'STRONG_BUY';
    ratingCn = '强烈看多 · 共振买入';
  } else if (score >= 58) {
    rating = 'BUY';
    ratingCn = '偏多看涨 · 逢低布局';
  } else if (score <= 28) {
    rating = 'STRONG_AVOID';
    ratingCn = '弱势走空 · 坚决回避';
  } else if (score <= 42) {
    rating = 'AVOID';
    ratingCn = '偏弱承压 · 轻仓观望';
  }

  return {
    code,
    name,
    score,
    rating,
    ratingCn,
    buyCount,
    neutralCount,
    sellCount,
    rsrsScore: z,
    maAlignmentCn,
    lights,
    updatedAt: now
  };
}
