import type { Candle } from '../../shared/types.js';

// TypeScript adaptation of InStock by myhhub, Apache-2.0.
// Pinned b6e0ca2268cfbadd02f5ed052159c187b6670231:
// instock/core/strategy/breakthrough_platform.py + enter.py and stockfetch.py input units.
export const breakoutCommit = 'b6e0ca2268cfbadd02f5ed052159c187b6670231';
export const breakoutSource = 'https://github.com/myhhub/stock/tree/' + breakoutCommit + '/instock/core/strategy';

export interface BreakoutSignal {
  index: number;
  date: string;
  open: number;
  close: number;
  ma60: number;
  roc: number;
  shares: number;
  fiveDayShares: number;
  volumeRatio: number;
  amount: number;
  priorCount: number;
  minGap: number | null;
  maxGap: number | null;
}

function meanAt(values: number[], index: number, width: number): number {
  if (index < width - 1) return 0;
  let total = 0;
  for (let i = index - width + 1; i <= index; i++) total += values[i];
  return total / width;
}

export interface BreakoutTrace {
  tested: number;
  crossed: number;
  last?: Omit<BreakoutSignal, 'priorCount' | 'minGap' | 'maxGap'>;
  badPlatform?: { date: string; gap: number };
}

export function breakoutPlatform(candles: Candle[], volumeMultiplier: number, trace?: BreakoutTrace): BreakoutSignal | null {
  if (candles.length < 61 || volumeMultiplier <= 0 || !Number.isFinite(volumeMultiplier)) return null;
  const closes = candles.map(c => c.close);
  const volumes = candles.map(c => c.volume * volumeMultiplier);
  const start = candles.length - 60;
  for (let i = start; i < candles.length; i++) {
    const bar = candles[i];
    const ma60 = meanAt(closes, i, 60);
    if (i < 60) continue;
    const crossed = bar.open < ma60 && ma60 <= bar.close;
    if (!crossed && !trace) continue;
    const roc = (bar.close / closes[i - 1] - 1) * 100;
    const shares = volumes[i];
    const amount = bar.close * shares;
    const fiveDayShares = meanAt(volumes, i - 1, 5);
    const volumeRatio = shares / fiveDayShares;
    if (trace) {
      trace.tested++;
      if (crossed) trace.crossed++;
      trace.last = { index: i, date: bar.date, open: bar.open, close: bar.close, ma60, roc, shares, fiveDayShares, volumeRatio, amount };
    }
    if (!crossed) continue;
    if (roc < 2 || bar.close < bar.open || amount < 2e8 || !(volumeRatio >= 2)) continue;
    // The upstream applies this to ALL usable earlier days within the last 60 bars,
    // and stops at the first day that meets the breakout plus volume test.
    const priorGaps: number[] = [];
    for (let j = start; j < i; j++) {
      const mean = meanAt(closes, j, 60);
      if (mean <= 0) continue;
      const gap = (mean - closes[j]) / mean;
      if (!(gap > -.05 && gap < .20)) {
        if (trace) trace.badPlatform = { date: candles[j].date, gap };
        return null;
      }
      priorGaps.push(gap);
    }
    const date = new Date(bar.ts + 8 * 3_600_000).toISOString().slice(0, 10);
    return { index: i, date, open: bar.open, close: bar.close, ma60, roc, shares, fiveDayShares, volumeRatio, amount,
      priorCount: priorGaps.length, minGap: priorGaps.length ? Math.min(...priorGaps) : null,
      maxGap: priorGaps.length ? Math.max(...priorGaps) : null };
  }
  return null;
}

export function breakoutEvidence(hit: BreakoutSignal, source: string, lastDate: string) {
  const f = (n: number, d = 2) => Number.isFinite(n) ? n.toFixed(d) : '+∞';
  return [
    { label: '前复权日线来源', value: source + '，核对至 ' + lastDate + ' 收盘' },
    { label: '命中交易日', value: hit.date, rule: '最近60根已收盘日线中，按时间从旧到新检查' },
    { label: '开盘 / MA60 / 收盘', value: f(hit.open) + ' / ' + f(hit.ma60, 4) + ' / ' + f(hit.close), rule: '开盘 < MA60 ≤ 收盘' },
    { label: '当日涨幅', value: f(hit.roc, 4) + '%', rule: '前复权收盘相对前日 ≥ 2%，且收盘不低于开盘' },
    { label: '成交估算', value: f(hit.amount / 1e8) + ' 亿元', rule: '当日收盘 × 成交股数 ≥ 2 亿元（非交易所逐笔成交额）' },
    { label: '放量倍数', value: f(hit.volumeRatio) + ' 倍 · ' + f(hit.shares, 0) + ' 股 / 前5日均量 ' + f(hit.fiveDayShares, 0) + ' 股', rule: '量比 ≥ 2' },
    { label: '突破前平台', value: hit.priorCount ? '核对 ' + hit.priorCount + ' 日，偏离 ' + f(hit.minGap! * 100) + '% 至 ' + f(hit.maxGap! * 100) + '%' : '窗口内没有突破前可核对日线（原规则不要求必有）', rule: '每个可核对日前的 (MA60 − 收盘) / MA60 均严格介于 −5% 与 20%' },
  ];
}
