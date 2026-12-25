import scorer from '@kamuira/stock-analyzer/scoring.js';
import type { Candle } from '../../shared/types.js';

export const rankingPlugin = {
  name: '@kamuira/stock-analyzer',
  version: '1.4.1',
  repo: 'https://github.com/guiwzh/stock-analyzer',
  commit: 'd6d5b4a5c8d74d65721ab4012bc7d68eaf2edc44'
} as const;

export interface PluginEvidence {
  score: number;
  normalized: number;
  breakdown: string;
  state: string;
  indicators: { name: string; score?: number; signals: string[]; values: { label: string; value: number }[] }[];
}

const indicatorNames: Record<string, string> = {
  ma: '均线', macd: 'MACD', rsi: 'RSI', kdj: 'KDJ', boll: '布林带',
  volume: '量价', trend: '趋势', adx: 'ADX', atr: 'ATR',
  divergence: '顶底背离', volumeDivergence: '量价背离', patterns: '形态',
  momentum: '动量', gaps: '缺口', fibonacci: '斐波那契'
};
const valueNames: Record<string, string> = { dif: 'DIF', dea: 'DEA', histogram: '柱值' };

export function scoreWithGithubPlugin(candles: Candle[]): PluginEvidence | null {
  try {
    // Keep default neutral index context: no claim to have fetched a market trend.
    const output = scorer.computeScore(candles);
    const { totalScore, normalizedScore, breakdown } = output.summary;
    if (!Number.isFinite(totalScore) || !Number.isFinite(normalizedScore)) return null;
    return {
      score: totalScore,
      normalized: normalizedScore,
      breakdown,
      state: output.marketState,
      indicators: Object.entries(output.indicators).map(([key, v]) => ({
        name: indicatorNames[key] ?? key,
        score: typeof v.score === 'number' && Number.isFinite(v.score) ? v.score : undefined,
        signals: v.signals,
        values: [
          ...Object.entries(v.values ?? {}).filter(([, value]) => Number.isFinite(value)).map(([label, value]) => ({ label: valueNames[label] ?? label, value })),
          ...(typeof v.value === 'number' && Number.isFinite(v.value) ? [{ label: indicatorNames[key] ?? key, value: v.value }] : [])
        ]
      }))
    };
  } catch {
    return null;
  }
}
