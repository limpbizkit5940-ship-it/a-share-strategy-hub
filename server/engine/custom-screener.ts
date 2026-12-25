import type { Candle } from '../../shared/types.js';
import type { IndicatorId, IndicatorQuery, Op } from '../../shared/screener-expression.js';
import { indicatorLabels } from '../../shared/screener-expression.js';
import { computeIndicatorPack } from './indicators.js';
import { completedCandles, fetchScreenJson, type ScreenBackup, type ScreenCandidate, type ScreenMode, type ScreenResult } from './screener.js';

export interface ConditionEvidence { label: string; values: string }
export interface CustomMatch { code: string; source: string; date: string; bars: number; evidence: ConditionEvidence[] }
export interface CustomFilterResult {
  mode: ScreenMode; baseFinish: number; filterKey: string; checked: number; missing: number; total: number;
  matches: CustomMatch[];
}
export interface ConditionSeries { candles: Candle[]; source: string }
type LoadSeries = (candidate: ScreenCandidate, now: number, signal: AbortSignal) => Promise<ConditionSeries>;

const needBars: Record<IndicatorId, number> = { CLOSE: 1, RSI14: 15, MA5: 5, MA10: 10, MA20: 20, MA60: 60, DIF: 34, DEA: 34 };
const format = (n: number) => Number(n.toPrecision(7)).toString();
const comparison: Record<Op, (a: number, b: number) => boolean> = {
  '>': (a, b) => a > b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '=': (a, b) => a === b
};

export function evaluateIndicatorQuery(query: IndicatorQuery, candles: Candle[]): { status: 'missing' | 'pass' | 'no'; evidence: ConditionEvidence[] } {
  if (!candles.length) return { status: 'missing', evidence: [] };
  const last = candles.length - 1;
  const p = computeIndicatorPack(candles);
  const series: Record<IndicatorId, number[]> = { CLOSE: p.close, RSI14: p.rsi14, MA5: p.ma5, MA10: p.ma10, MA20: p.ma20, MA60: p.ma60, DIF: p.macd.dif, DEA: p.macd.dea };
  const evidence: ConditionEvidence[] = [];
  let failed = false;
  for (const cond of query.conditions) {
    if (cond.kind === 'cross') {
      if (candles.length < 35) return { status: 'missing', evidence: [] };
      const [pd, pe, d, e] = [p.macd.dif[last - 1], p.macd.dea[last - 1], p.macd.dif[last], p.macd.dea[last]];
      if (![pd, pe, d, e].every(Number.isFinite)) return { status: 'missing', evidence: [] };
      if (!(cond.direction === 'up' ? pd <= pe && d > e : pd >= pe && d < e)) failed = true;
      evidence.push({ label: cond.label, values: '前一日 DIF ' + format(pd) + ' / DEA ' + format(pe) + '；本日 DIF ' + format(d) + ' / DEA ' + format(e) });
    } else {
      const left = series[cond.left][last];
      const right = typeof cond.right === 'number' ? cond.right : series[cond.right][last];
      if (candles.length < Math.max(needBars[cond.left], typeof cond.right === 'number' ? 0 : needBars[cond.right]) ||
          !Number.isFinite(left) || !Number.isFinite(right)) return { status: 'missing', evidence: [] };
      if (!comparison[cond.op](left, right)) failed = true;
      evidence.push({ label: cond.label, values: indicatorLabels[cond.left] + ' ' + format(left) +
        (typeof cond.right === 'number' ? '；比较值 ' : '；' + indicatorLabels[cond.right] + ' ') + format(right) });
    }
  }
  return { status: failed ? 'no' : 'pass', evidence };
}

export async function filterIndicatorCandidates(base: ScreenResult, query: IndicatorQuery, load: LoadSeries, signal: AbortSignal): Promise<CustomFilterResult> {
  const results: (CustomMatch | undefined)[] = new Array(base.candidates.length);
  let i = 0, checked = 0;
  const now = base.finish;
  await Promise.all(Array.from({ length: Math.min(5, base.candidates.length) }, async () => {
    while (!signal.aborted && i < base.candidates.length) {
      const index = i++;
      const item = base.candidates[index];
      try {
        const series = await load(item, now, signal);
        const candle = series.candles[series.candles.length-1];
        if (!candle || now - candle.ts > 10 * 86_400_000) continue;
        const verdict = evaluateIndicatorQuery(query, series.candles);
        if (verdict.status === 'missing') continue;
        checked++;
        if (verdict.status === 'pass') results[index] = { code: item.code, source: series.source, date: candle.date, bars: series.candles.length, evidence: verdict.evidence };
      } catch { /* This candidate is counted as unchecked below, never passed. */ }
    }
  }));
  return { mode: base.mode ?? 'balanced', baseFinish: base.finish, filterKey: query.key, total: base.candidates.length, checked, missing: base.candidates.length - checked,
    matches: results.filter((row): row is CustomMatch => !!row) };
}

const eastmoneyHistory = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
export function loadIndicatorSeries(base: ScreenResult, backup: ScreenBackup): LoadSeries {
  return async (candidate, now, signal) => {
    if (candidate.technical?.source === '东方财富' || base.quoteSource !== '腾讯财经') {
      try {
        const query = new URLSearchParams({ secid: candidate.secid, fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53,f54,f55,f56,f57', klt: '101', fqt: '1', end: '20500101', lmt: '126' });
        const x = await fetchScreenJson(eastmoneyHistory + '?' + query.toString(), signal) as { data?: { klines?: unknown } };
        const candles = completedCandles(x.data?.klines, now, true);
        if (candles.length && now - candles[candles.length - 1].ts <= 10 * 86_400_000) return { candles, source: '东方财富' };
      } catch (error) { if (signal.aborted) throw error; }
    }
    return { candles: completedCandles(await backup.technical(candidate, signal), now, true), source: '腾讯财经' };
  };
}
