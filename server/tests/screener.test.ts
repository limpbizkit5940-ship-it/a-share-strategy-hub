import { parseTencentAdjustedHistory, parseTencentSnapshots } from '../feeds/screener-backup.js';
import scorer from '@kamuira/stock-analyzer/scoring.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCheap, checkTechnical, completedCandles, defaultScreenerFacets, parseFinance, parseMarketRow, recentReportPeriods, screenAShares } from '../engine/screener.js';

const now = Date.parse('2026-12-25T16:00:00+08:00');
const quote = (code: string, market = 0, name = '样例公司') => ({ f12: code, f13: market, f14: name, f2: 14, f6: 135e6, f8: 3, f10: 1.4, f9: 20, f23: 2, f124: now / 1000 });
const fin = (code: string, profit = 22e6) => ({
  SECURITY_CODE: code, SECURITY_TYPE: 'A股', REPORTDATE: '2026-09-30 00:00:00', NOTICE_DATE: '2026-10-10',
  TOTAL_OPERATE_INCOME: 200e6, PARENT_NETPROFIT: profit, YSTZ: 12, SJLTZ: 16, WEIGHTAVG_ROE: 8
});
const history = Array.from({ length: 100 }, (_, i) => {
  const day = new Date(now - (99 - i) * 86_400_000).toISOString().slice(0, 10);
  const price = 10 + i * 0.02 + Math.sin(i / 2) * 0.12;
  return [day, price, price, price + 0.4, price - 0.4, 20_000].join(',');
});

test('按沪深京代码归属，宁可排除缺数据和 ST，也不把空值算进达标', () => {
  const bj = parseMarketRow(quote('920992'))!;
  assert.equal(bj.market, '京');
  assert.equal(bj.secid, '0.920992');
  assert.equal(parseMarketRow(quote('600519', 1))?.market, '沪');
  assert.equal(parseMarketRow(quote('000001'))?.market, '深');
  assert.deepEqual(recentReportPeriods(now), ['2026-09-30', '2026-06-30', '2026-03-31']);
  assert.equal(checkCheap(bj, null, ['finance'], now).missing, 'finance');
  assert.equal(checkCheap({ ...bj, pe: null }, null, ['valuation'], now).missing, 'quote');
  assert.equal(checkCheap({ ...bj, name: '*ST样本' }, null, ['valuation'], now).pass, false);
  assert.equal(checkCheap({ ...bj, amount: 0 }, null, ['activity'], now).pass, false);
  assert.equal(checkCheap(bj, parseFinance(fin(bj.code), now), defaultScreenerFacets, now).pass, true);
  assert.equal(parseFinance({ ...fin(bj.code), NOTICE_DATE: '2026-12-26' }, now), null);
});

test('盘中今天的日线不纳入技术指标，至少需要 80 根新鲜完整日线', () => {
  const intraDay = Date.parse('2026-12-25T14:30:00+08:00');
  assert.equal(completedCandles(history, intraDay).at(-1)?.date, '2026-12-24');
  assert.equal(completedCandles(history, now).at(-1)?.date, '2026-12-25');
  assert.equal(checkTechnical(completedCandles(history.slice(-79), now), now), null);
  assert.ok(checkTechnical(completedCandles(history, now), now)!.score >= 5);
});

test('抓尽行情分页、正确连接已公告数据、缺日线时标明部分覆盖并过滤', async () => {
  const calls: string[] = [];
  const reply = async (arg: string) => {
    const u = new URL(arg);
    if (u.pathname.includes('clist')) {
      const page = u.searchParams.get('pn');
      calls.push('page:' + page);
      return { data: { total: 3, diff: [page === '1' ? quote('600519', 1) : page === '2' ? quote('920992') : quote('000001')] } };
    }
    if (u.hostname.includes('datacenter')) return { success: true, result: { pages: 1, data: [fin('600519'), fin('920992'), fin('000001', -100)] } };
    const id = u.searchParams.get('secid');
    calls.push('daily:' + id);
    return { data: { klines: id === '1.600519' ? history : [] } };
  };
  const r = await screenAShares(defaultScreenerFacets, reply, now);
  assert.deepEqual(calls.filter(x => x.startsWith('page:')).sort(), ['page:1', 'page:2', 'page:3']);
  assert.deepEqual(calls.filter(x => x.startsWith('daily:')).sort(), ['daily:0.920992', 'daily:1.600519']);
  assert.equal(r.received, 3);
  assert.equal(r.technicalChecked, 1);
  assert.equal(r.technicalMissing, 1);
  assert.deepEqual(r.candidates.map(x => x.code), ['600519']);
  assert.equal(r.complete, false);
});


test('排行确实调用固定版本 GitHub 插件并按原始分领先成交额', async () => {
  const makeHistory = (slope: number, amplitude: number) => history.map((line, i) => {
    const day = line.split(',')[0];
    const price = 10 + i * slope + Math.sin(i / 2) * amplitude;
    return [day, price, price, price + 0.4, price - 0.4, 20_000].join(',');
  });
  const options = [makeHistory(0.02, 0.12), makeHistory(0.02, 0.21), makeHistory(0.03, 0.12),
    makeHistory(0.035, 0.20), makeHistory(0.017, 0.21)].flatMap(lines => {
    const candles = completedCandles(lines, now);
    if ((checkTechnical(candles, now)?.score ?? 0) < 5) return [];
    return [{ lines, expected: scorer.computeScore(candles).summary.totalScore }];
  }).sort((a, b) => b.expected - a.expected);
  const high = options[0], low = options.at(-1)!;
  assert.ok(high.expected > low.expected);
  const result = await screenAShares(defaultScreenerFacets, async raw => {
    const url = new URL(raw);
    if (url.pathname.includes('clist')) return { data: { total: 2, diff: [
      { ...quote('600519', 1), f6: 150e6 }, { ...quote('000001'), f6: 250e6 }
    ] } };
    if (url.hostname.includes('datacenter')) return { success: true, result: { pages: 1, data: [fin('600519'), fin('000001')] } };
    return { data: { klines: url.searchParams.get('secid') === '1.600519' ? high.lines : low.lines } };
  }, now);
  assert.deepEqual(result.candidates.map(x => [x.code, x.technical?.plugin?.score]), [
    ['600519', high.expected], ['000001', low.expected]
  ]);
  assert.ok(result.candidates[0].technical?.plugin?.indicators.some(x => x.name === 'MACD' && x.values.length === 3));
  const tech = result.candidates[0].technical;
  assert.equal(tech?.checks?.filter(c => c.passed).length, tech?.score);
  assert.ok(tech?.checks?.every(c => c.evidence.length > 0));
});

test('备用腾讯行情解析只用动态 PE 字段 52，保留报价时间，不把空值当达标', () => {
  const a = Array<string>(88).fill('');
  for (const [i, value] of [[1, '浦发银行'], [2, '600000'], [3, '10.9'], [30, '20261225161455'], [35, '10.90/401138/438503617'],
    [37, '43850'], [38, '2.10'], [39, '71'], [46, '0.48'], [49, '1.23'], [52, '6.71']] as const) a[i] = value;
  const req = new Map([['sh600000', { code: '600000', prefix: 'sh', market: '沪' } as const]]);
  const normalized = (row: string[]) => parseTencentSnapshots('v_sh600000="' + row.join('~') + '";', req)[0];
  const finance = parseFinance(fin('600000'), now);
  const tested = normalized(a);
  assert.deepEqual([tested.pe, tested.pb, tested.ratio, tested.amount], [6.71, 0.48, 1.23, 438503617]);
  assert.equal(tested.quotedAt, Date.parse('2026-12-25T16:14:55+08:00'));
  assert.equal(checkCheap(tested, finance, ['valuation'], now + 20 * 60_000).pass, true);
  a[52] = '';
  assert.equal(checkCheap(normalized(a), finance, ['valuation'], now + 20 * 60_000).missing, 'quote');
  a[30] = '20260231154000';
  assert.equal(normalized(a).quotedAt, null);
  assert.equal(parseTencentSnapshots('anythingElse();', req).length, 0);
});

test('主行情断开启用核对过的备用覆盖，且不以未复权日线冒充前复权', async () => {
  const parsed = parseMarketRow(quote('920001'))!;
  const result = await screenAShares(defaultScreenerFacets, async u => {
    if (u.includes('clist')) throw new Error('模拟东方财富断连');
    if (u.includes('datacenter')) return { success: true, result: { pages: 1, data: [fin('920001')] } };
    throw new Error('备用时不重复打已断开的日线服务');
  }, now, 5000, {
    market: async () => ({ rows: [parsed], total: 3, coverage: [
      { label: '沪主板', listed: 1, quoted: 0 }, { label: '深主板', listed: 1, quoted: 0 }, { label: '北交所', listed: 1, quoted: 1 }
    ] }),
    technical: async () => history
  });
  assert.equal(result.quoteSource, '腾讯财经');
  assert.equal(result.received, 1);
  assert.equal(result.marketTotal, 3);
  assert.equal(result.complete, false);
  assert.equal(result.candidates[0].technical?.source, '腾讯财经');
  assert.ok(result.quoteCoverage?.some(r => r.label === '北交所' && r.quoted === 1));
  const testSymbol = 'bj920001';
  const text = (value: object) => 'kline_dayqfq=' + JSON.stringify({ code: 0, data: { [testSymbol]: value } }) + ';';
  assert.equal(parseTencentAdjustedHistory(text({ day: history }), testSymbol).length, 0);
  const today = ['2026-12-25', '1.0', '1.3', '1.5', '0.9', '12345', 'discard'];
  assert.deepEqual(parseTencentAdjustedHistory(text({ qfqday: [today] }), testSymbol), [today.slice(0, 6).join(',')]);
});

test('放量模式独立使用 InStock 规则而不混用财报或均衡评分', async () => {
  const makeSeries = (close: number) => Array.from({length:126}, (_, i) => {
    const date = new Date(now - (125-i)*86400000).toISOString().slice(0,10);
    return i === 125 ? [date,99,close,110,98,25000].join(',') : [date,100,100,101,99,5000].join(',');
  });
  const reply = async (arg: string) => {
    const u = new URL(arg);
    if (u.pathname.includes('clist')) return { data: { total: 2, diff: [quote('600519', 1),quote('000001')] } };
    if (u.hostname.includes('datacenter')) throw Error('Breakout should not query financials');
    return { data: { klines: makeSeries(u.searchParams.get('secid') === '1.600519' ? 103 : 101) } };
  };
  const r = await screenAShares(defaultScreenerFacets, reply, now, 5000, undefined, 'breakout');
  assert.equal(r.mode, 'breakout'); assert.equal(r.technicalChecked,2);
  assert.deepEqual(r.candidates.map(q=>q.code),['600519']);
  assert.ok(r.candidates[0].modeEvidence?.find(e=>e.label==='放量倍数'&&e.value.includes('5.00')));
  assert.equal(r.candidates[0].technical,null);
});
test('质量模式单独按 ROE/PB 排序；不沿用综合模式的技术分', async () => {
  const reply = async (url: string) => {
    assert.match(url,/clist/);
    return { data: { total: 2, diff: [quote('600519', 1),quote('000001')] } };
  };
  const r = await screenAShares(defaultScreenerFacets, reply, now, 5000, undefined, 'quality', async rows=>({
    rows: rows.map((x,i)=>({code:x.code,score:i+1,evidence:[{label:'测试实际值',value:'非实盘测试'}],reasons:['模拟'] })),
    checked:rows.length,missing:0,warnings:[]
  }));
  assert.equal(r.mode,'quality'); assert.deepEqual(r.candidates.map(q=>q.code),['000001','600519']);
  assert.deepEqual(r.candidates.map(q=>q.rankScore),[2,1]);
  assert.ok(r.candidates.every(q=>q.technical===null&&q.modeEvidence?.[0].value==='非实盘测试'));
});
