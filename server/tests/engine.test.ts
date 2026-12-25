import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Candle, HOLDING_PERIODS, StockQuote } from '../../shared/types.js';
import { computeTechnicalSummary } from '../engine/indicators.js';
import { buildAShareSignalCard } from '../engine/risk.js';
import { A_SHARE_STRATEGIES, evaluateAllStrategies } from '../engine/strategies.js';
import { AShareTournamentEngine } from '../engine/tournament.js';

function makeMockCandles(count = 120): Candle[] {
  const out: Candle[] = [];
  let price = 100;
  const start = Date.now() - count * 86_400_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.25) * 1.8 + 0.35;
    const open = price;
    const close = Math.max(10, open + wave);
    const high = Math.max(open, close) + 1.4;
    const low = Math.min(open, close) - 1.2;
    out.push({
      ts: start + i * 86_400_000,
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 100_000 + (i % 7) * 25_000
    });
    price = close;
  }
  return out;
}

const mockQuote: StockQuote = {
  code: '600519',
  name: '贵州茅台',
  market: 'SH',
  secid: '1.600519',
  board: 'MAIN',
  boardCn: '沪市主板',
  limitPct: 10,
  last: 1520,
  open: 1510,
  high: 1532,
  low: 1505,
  prevClose: 1508,
  change: 12,
  changePct: 0.8,
  volume: 32000,
  amount: 4_800_000_000,
  turnoverRate: 0.28,
  volumeRatio: 1.25,
  pe: 22.5,
  pb: 8.2,
  totalMvYi: 19100,
  isLimitUp: false,
  isLimitDown: false,
  updatedAt: Date.now()
};

test('A股技术指标与16套纯做多策略全周期计算正常', () => {
  const candles = makeMockCandles(120);
  const summary = computeTechnicalSummary('600519', '贵州茅台', candles);
  assert.ok(summary.score >= 0 && summary.score <= 100);
  assert.equal(summary.lights.length, 8);

  assert.equal(A_SHARE_STRATEGIES.length, 16);
  for (const period of HOLDING_PERIODS) {
    const evals = evaluateAllStrategies(candles, period);
    assert.equal(evals.size, 16);
  }
});

test('A股纯做多风控引擎输出合理买点、止损与TP1~TP3出场位', () => {
  const candles = makeMockCandles(120);
  for (const period of HOLDING_PERIODS) {
    const card = buildAShareSignalCard({
      quote: mockQuote,
      candles,
      period,
      marketSentimentScore: 62,
      championEval: { vote: 'BUY', confidence: 82, reasonCn: '均线多头放量' },
      championMeta: {
        strategyId: 'ma_bull_volume',
        strategyName: '均线多头放量主升',
        sourceRepo: 'ethqunzhong/InStock',
        winRate: 62.5,
        pnlPct: 14.2,
        yearCycle: 1,
        monthRound: 3,
        monthsPerYear: 12,
        activeStrategiesCount: 16
      },
      consensus: { buy: 10, wait: 4, avoid: 2 }
    });

    assert.ok(card.entryZoneLow < card.entryPrice);
    assert.ok(card.stopLoss < card.entryPrice);
    assert.equal(card.takeProfits.length, 3);
    assert.ok(card.takeProfits[0].price > card.entryPrice);
    assert.ok(card.takeProfits[1].price > card.takeProfits[0].price);
    assert.ok(card.takeProfits[2].price > card.takeProfits[1].price);
    assert.ok(card.t1WarningCn.includes('T+1'));
  }
});

test('月度记最后一名 + 满12个月年底淘汰年度垫底最多者', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ashare-tourn-'));
  try {
    const engine = new AShareTournamentEngine(tmpDir);
    const candles = makeMockCandles(120);
    const map = new Map([['600519', { name: '贵州茅台', candles }]]);
    engine.warmupWithHistory(map);

    // 推进 11 个月：应当记录 11 次月度垫底，但尚未发生年底淘汰
    for (let m = 1; m <= 11; m++) {
      engine.finalizeMonth('5D', true);
    }
    const midView = engine.getBucketView('5D');
    assert.equal(midView.yearCycle, 1);
    assert.equal(midView.monthRound, 12);
    assert.equal(midView.activeCount, 16);
    assert.equal(midView.eliminatedCount, 0);
    assert.equal(midView.recentMonthlyHistory.length, 11);

    // 推进第 12 个月（年底总清算）：应当淘汰全年垫底最多次的 1 套策略，并进入第 2 年度第 1 月
    const yearEndView = engine.finalizeMonth('5D', true);
    assert.equal(yearEndView.yearCycle, 2);
    assert.equal(yearEndView.monthRound, 1);
    assert.equal(yearEndView.activeCount, 15);
    assert.equal(yearEndView.eliminatedCount, 1);
    assert.equal(yearEndView.eliminationLog.length, 1);
    assert.ok(yearEndView.eliminationLog[0].bottomCountInYear >= 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
