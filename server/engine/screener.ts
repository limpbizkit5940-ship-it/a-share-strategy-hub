import { readMarketSource } from '../../shared/screener-transport.js';
import { breakoutEvidence, breakoutPlatform } from './platform-breakout.js';
import { computeIndicatorPack } from './indicators.js';
import { scoreWithGithubPlugin, type PluginEvidence } from './github-stock-analyzer.js';
import type { Candle } from '../../shared/types.js';

export const screenerFacets = {
  finance: '业绩：归母净利润、营收同比、净利润同比和 ROE 均为正',
  activity: '活跃度：成交额不少于 1 亿元，换手率 1%–20%，量比不少于 1',
  valuation: '估值：动态 PE 0–50、市净率 0–8（均排除 0）',
  technical: '技术面：已收盘日线，趋势、动量、波动、量价共 8 项，至少满足 5 项'
} as const;
export type ScreenerFacet = keyof typeof screenerFacets;
export const defaultScreenerFacets: ScreenerFacet[] = ['finance', 'activity', 'valuation', 'technical'];
type Row = Record<string, unknown>;
type FetchJson = (url: string, signal: AbortSignal) => Promise<unknown>;

export interface MarketRow {
  code: string; name: string; market: '沪' | '深' | '京'; secid: string;
  price: number | null; amount: number | null; turnover: number | null;
  ratio: number | null; pe: number | null; pb: number | null; quotedAt: number | null;
}
export interface FinancialRow { period: string; notice: string; revenue: number | null; profit: number | null; revenueYoy: number | null; profitYoy: number | null; roe: number | null }
export interface TechnicalCheck { rule: string; passed: boolean; evidence: string }
export interface TechnicalRow { date: string; score: number; matched: string[]; bars?: number; checks?: TechnicalCheck[]; plugin?: PluginEvidence; source?: string }
export interface ScreenCandidate extends MarketRow { finance: FinancialRow | null; technical: TechnicalRow | null; reasons: string[]; rankScore?: number; modeEvidence?: ModeEvidence[] }
export interface ScreenMarketCoverage { label: string; listed: number; quoted: number }
export interface ScreenBackup {
  market(signal: AbortSignal): Promise<{ rows: MarketRow[]; total: number; coverage: ScreenMarketCoverage[] }>;
  technical(row: MarketRow, signal: AbortSignal): Promise<string[]>;
}

export const screenModes = ['balanced', 'quality', 'breakout'] as const;
export type ScreenMode = typeof screenModes[number];
export function readScreenMode(input: unknown): ScreenMode {
  if (input === undefined) return 'balanced';
  if (screenModes.includes(input as ScreenMode)) return input as ScreenMode;
  throw new Error('请选择有效的选股模式');
}
export type ModeEvidence = { label: string; value: string; rule?: string };
export type QualityScan = (quotes: MarketRow[], now: number, signal: AbortSignal) => Promise<{
  rows: Array<{ code: string; score: number; evidence: ModeEvidence[]; reasons: string[] }>;
  checked: number; missing: number; warnings: string[];
}>;

export interface ScreenResult {
  mode?: ScreenMode;
  candidates: ScreenCandidate[]; facets: ScreenerFacet[]; marketTotal: number; received: number; eligible: number;
  quoteSource?: '东方财富' | '腾讯财经'; quoteCoverage?: ScreenMarketCoverage[];
  quoteLatest: number | null; complete: boolean; warnings: string[]; finish: number;
  quoteMissing: number; financeMissing: number; technicalMissing: number; technicalChecked: number; pluginMissing?: number;
}

export function readFacets(raw: unknown): ScreenerFacet[] {
  if (!Array.isArray(raw) || !raw.length || raw.some(name => typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(screenerFacets, name))) throw new Error('请至少选择一项筛选条件');
  return [...new Set(raw as ScreenerFacet[])];
}

function number(v: unknown): number | null {
  return (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) ? Number(v) : null;
}

export function parseMarketRow(r: Row): MarketRow | null {
  const code = typeof r.f12 === 'string' ? r.f12 : '';
  const name = typeof r.f14 === 'string' ? r.f14.trim() : '';
  if (!/^(?:00|30|60|68|92|[84][0-9])[0-9]{4}$/.test(code) || !name || ![0, 1].includes(Number(r.f13))) return null;
  const market = /^(92|[84])/.test(code) ? '京' : /^6/.test(code) ? '沪' : '深';
  const timestamp = number(r.f124);
  return { code, name, market, secid: Number(r.f13) + '.' + code, price: number(r.f2), amount: number(r.f6), turnover: number(r.f8), ratio: number(r.f10), pe: number(r.f9), pb: number(r.f23), quotedAt: timestamp !== null && timestamp > 0 ? timestamp * 1000 : null };
}

function dateStr(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}
function isoDay(v: unknown): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '';
}
export function recentReportPeriods(now: number): string[] {
  const day = dateStr(now);
  const year = Number(day.slice(0, 4));
  return [year, year - 1].flatMap(y => ['12-31', '09-30', '06-30', '03-31'].map(d => y + '-' + d)).filter(d => d < day).slice(0, 3);
}
export function parseFinance(r: Row, now: number): FinancialRow | null {
  const period = isoDay(r.REPORTDATE), notice = isoDay(r.NOTICE_DATE);
  if (r.SECURITY_TYPE !== 'A股' || !period || !notice || notice < period || notice > dateStr(now)) return null;
  return { period, notice, revenue: number(r.TOTAL_OPERATE_INCOME), profit: number(r.PARENT_NETPROFIT), revenueYoy: number(r.YSTZ), profitYoy: number(r.SJLTZ), roe: number(r.WEIGHTAVG_ROE) };
}

export function checkCheap(q: MarketRow, f: FinancialRow | null, facets: ScreenerFacet[], now: number): { reasons: string[]; missing: 'finance' | 'quote' | null; pass: boolean } {
  const reasons: string[] = [];
  const reject = (missing: 'finance' | 'quote' | null = null) => ({ reasons, missing, pass: false });
  if (/\*?ST|退市|退$/i.test(q.name)) return reject();
  if (q.price === null || q.amount === null || q.quotedAt === null || q.quotedAt > now + 5 * 60_000 || now - q.quotedAt > 10 * 86400_000) return reject('quote');
  if (q.price <= 0 || q.amount <= 0) return reject();
  if (facets.includes('activity')) {
    if (q.turnover === null || q.ratio === null) return reject('quote');
    if (q.amount < 1e8 || q.turnover < 1 || q.turnover > 20 || q.ratio < 1) return reject();
    reasons.push('量能活跃');
  }
  if (facets.includes('valuation')) {
    if (q.pe === null || q.pb === null) return reject('quote');
    if (q.pe <= 0 || q.pe > 50 || q.pb <= 0 || q.pb > 8) return reject();
    reasons.push('估值在筛选区间');
  }
  if (facets.includes('finance')) {
    if (!f || f.profit === null || f.revenueYoy === null || f.profitYoy === null || f.roe === null) return reject('finance');
    if (f.profit <= 0 || f.revenueYoy <= 0 || f.profitYoy <= 0 || f.roe <= 0) return reject();
    reasons.push('盈利、双增、ROE 为正');
  }
  return { reasons, missing: null, pass: true };
}

export function completedCandles(raw: unknown, now: number, allowZeroVolume = false): Candle[] {
  const sh = new Date(now + 8 * 3600_000);
  const today = dateStr(now);
  if (!Array.isArray(raw)) return [];
  const seen = new Map<string, Candle>();
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const [date, o, c, h, l, v] = entry.split(',');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || (date === today && sh.getUTCHours() * 60 + sh.getUTCMinutes() < 15 * 60 + 10)) continue;
    const [open, close, high, low, volume] = [o, c, h, l, v].map(number);
    if (open === null || close === null || high === null || low === null || volume === null || low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0 || (!allowZeroVolume && volume === 0)) continue;
    const ts = Date.parse(date + 'T15:00:00+08:00');
    if (Number.isFinite(ts)) seen.set(date, { ts, date, open, close, high, low, volume });
  }
  return [...seen.values()].sort((a, b) => a.ts - b.ts);
}

export const technicalRuleNames = ['收盘 ≥ MA20 ≥ MA60', 'MACD DIF ≥ DEA', 'RSI14 45–72', 'KDJ K ≥ D 且 K ≤ 85', '布林中轨以上、不过上轨 3%', '20 日动量为正', '日线量比 ≥ 0.9', 'ATR14 不超过股价 6%'] as const;

export function checkTechnical(candles: Candle[], now: number): TechnicalRow | null {
  const i = candles.length - 1;
  if (i < 79 || now - candles[i].ts > 10 * 86400_000) return null;
  const p = computeIndicatorPack(candles), c = candles[i].close, vol = candles[i].volume;
  const ma20 = p.ma20[i], ma60 = p.ma60[i], dif = p.macd.dif[i], dea = p.macd.dea[i];
  const rsi = p.rsi14[i], k = p.kdj.k[i], d = p.kdj.d[i], mid = p.boll.mid[i], upper = p.boll.upper[i];
  const then = candles[i - 20].close, volAvg = p.volMa20[i - 1], atr = p.atr14[i], atrPct = atr / c;
  const show = (v: number) => Number.isFinite(v) ? String(Number(v.toPrecision(8))) : '缺数据';
  const rules: [boolean, string][] = [
    [ c >= ma20 && ma20 >= ma60, '收盘 ' + show(c) + ' · MA20 ' + show(ma20) + ' · MA60 ' + show(ma60)],
    [ dif >= dea, 'DIF ' + show(dif) + ' · DEA ' + show(dea)],
    [ rsi >= 45 && rsi <= 72, 'RSI14 ' + show(rsi)],
    [ k >= d && k <= 85, 'K ' + show(k) + ' · D ' + show(d)],
    [ c >= mid && c <= upper * 1.03, '收盘 ' + show(c) + ' · 中轨 ' + show(mid) + ' · 上轨 × 1.03 = ' + show(upper * 1.03)],
    [ c > then, '收盘 ' + show(c) + ' · 20 根前收盘 ' + show(then)],
    [ vol >= volAvg * 0.9, '当日成交量 ' + show(vol) + ' · 前 20 日均量 ' + show(volAvg)],
    [ atr > 0 && atrPct <= 0.06, 'ATR14 ' + show(atr) + ' · ATR14 / 收盘 ' + show(atrPct * 100) + '%']
  ];
  const checks = rules.map(([passed, evidence], i) => ({ rule: technicalRuleNames[i], passed, evidence }));
  const matched = checks.filter(c => c.passed).map(c => c.rule);
  return { date: candles[i].date, score: matched.length, matched, bars: candles.length, checks };
}

const spotUrl = 'https://push2.eastmoney.com/api/qt/clist/get';
const financeUrl = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
const historyUrl = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
const spotParams = { pz: '100', po: '1', np: '1', fltt: '2', fid: 'f12', ut: 'bd1d9ddb04089700cf9c27f6f7426281', fs: 'm:0 t:6,m:0 t:80,m:1 t:2,m:1 t:23,m:0 t:81 s:2048', fields: 'f2,f6,f8,f9,f10,f12,f13,f14,f23,f124' };
const financeParams = { pageSize: '500', sortColumns: 'SECURITY_CODE,UPDATE_DATE', sortTypes: '1,-1', reportName: 'RPT_LICO_FN_CPD', source: 'WEB', client: 'WEB', columns: 'SECURITY_CODE,SECUCODE,REPORTDATE,NOTICE_DATE,SECURITY_TYPE,TOTAL_OPERATE_INCOME,YSTZ,PARENT_NETPROFIT,SJLTZ,WEIGHTAVG_ROE' };

export async function fetchScreenJson(url: string, signal: AbortSignal): Promise<unknown> {
  return readMarketSource(url, {}, signal, response => response.json());
}
async function pool<T>(values: T[], width: number, signal: AbortSignal, work: (v: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, values.length) }, async () => {
    while (!signal.aborted && next < values.length) await work(values[next++]);
  }));
}
function seq(total: number): number[] {
  if (!Number.isInteger(total) || total < 1 || total > 150) throw new Error('行情源分页范围异常');
  return Array.from({ length: total - 1 }, (_, i) => i + 2);
}
function url(base: string, p: Record<string, string>): string { return base + '?' + new URLSearchParams(p).toString(); }
function isRow(v: unknown): v is Row { return !!v && typeof v === 'object' && !Array.isArray(v); }
function rows(v: unknown): Row[] { return Array.isArray(v) ? v.filter(isRow) : isRow(v) ? Object.values(v).filter(isRow) : []; }

function hasRecentDaily(candles: Candle[], now: number) {
  return candles.length >= 61 && now - candles[candles.length - 1].ts <= 10 * 86_400_000;
}

export async function screenAShares(facets: ScreenerFacet[], fetchJson = fetchScreenJson, now = Date.now(), deadlineMs = 88_000, backup?: ScreenBackup, mode: ScreenMode = "balanced", quality?: QualityScan): Promise<ScreenResult> {
  facets = readFacets(facets);
  const controller = new AbortController(), signal = controller.signal;
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  const warnings: string[] = [], quotes = new Map<string, MarketRow>(), finances = new Map<string, FinancialRow>();
  let marketTotal = 0, received = 0, eligible = 0, quoteMissing = 0, financeMissing = 0, technicalMissing = 0, technicalChecked = 0, pluginMissing = 0;
  let quoteLatest: number | null = null, quoteFailures = 0, financeFailures = 0;
  let quoteSource: ScreenResult['quoteSource'] = '东方财富';
  let quoteCoverage: ScreenMarketCoverage[] | undefined;
  const candidates: ScreenCandidate[] = [];
  const result = (): ScreenResult => {
    if (signal.aborted) warnings.push('本次扫描达到时间上限；仅列出已完成核对的候选。');
    return { mode, candidates, facets: mode === 'balanced' ? facets : [], marketTotal, received: quotes.size, eligible, quoteSource, quoteCoverage, quoteLatest, complete: !warnings.length, warnings, finish: Date.now(), quoteMissing, financeMissing, technicalMissing, technicalChecked, pluginMissing };
  };
  const call = async (u: string) => {
    try { return await fetchJson(u, signal); }
    catch (e) { if (signal.aborted) throw e; return await fetchJson(u, signal); }
  };
  async function spot(page: number) {
    const x = await call(url(spotUrl, { ...spotParams, pn: String(page) })) as { data?: { total?: number; diff?: unknown } };
    const list = rows(x?.data?.diff);
    if (!list.length || !Number.isInteger(x?.data?.total)) throw new Error('行情源未返回有效股票列表');
    for (const row of list) {
      const q = parseMarketRow(row);
      if (!q) continue;
      quotes.set(q.code, q);
      if (q.quotedAt && q.quotedAt <= now + 5 * 60_000) quoteLatest = Math.max(quoteLatest ?? 0, q.quotedAt);
    }
    received += list.length;
    return { total: x.data!.total!, size: list.length };
  }
  async function report(period: string, page: number) {
    const x = await call(url(financeUrl, { ...financeParams, pageNumber: String(page), filter: "(REPORTDATE='" + period + "')" })) as { success?: boolean; result?: { pages?: number; data?: unknown } };
    if (x?.success && x.result === null) return 1;
    if (!x?.success || !Number.isInteger(x.result?.pages) || !Array.isArray(x.result?.data)) throw new Error('财报源未返回有效分页');
    for (const row of rows(x.result!.data)) {
      if (typeof row.SECURITY_CODE !== 'string') continue;
      const f = parseFinance(row, now), old = finances.get(row.SECURITY_CODE);
      if (f && (!old || f.period > old.period || (f.period === old.period && f.notice > old.notice))) finances.set(row.SECURITY_CODE, f);
    }
    return x.result!.pages!;
  }
  async function technicalWithSource(row: MarketRow) {
    if (!backup || quoteSource === '东方财富') {
      try {
        const data = await call(url(historyUrl, { secid: row.secid, fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53,f54,f55,f56,f57', klt: '101', fqt: '1', end: '20500101', lmt: '126' })) as { data?: { klines?: unknown } };
        const candles = completedCandles(data?.data?.klines, now);
        const tech = checkTechnical(candles, now);
        if (tech) return { candles, tech: { ...tech, source: '东方财富' } };
      } catch (e) {
        if (!backup || signal.aborted) throw e;
      }
    }
    if (!backup || signal.aborted) return null;
    const candles = completedCandles(await backup.technical(row, signal), now);
    const tech = checkTechnical(candles, now);
    return tech ? { candles, tech: { ...tech, source: '腾讯财经' } } : null;
  }

  try {
    const financeLoad = mode === 'balanced' && facets.includes('finance') ? (async () => {
      for (const period of recentReportPeriods(now)) {
        if (signal.aborted) break;
        try {
          const pages = await report(period, 1);
          if (pages > 1) await pool(seq(pages), 4, signal, async page => { try { await report(period, page); } catch { financeFailures++; } });
        } catch { financeFailures++; }
      }
    })() : Promise.resolve();
    const quoteLoad = (async () => {
      try {
        const first = await spot(1);
        marketTotal = first.total;
        await pool(seq(Math.ceil(first.total / first.size)), 5, signal, async page => { try { await spot(page); } catch { quoteFailures++; } });
        if (quotes.size) return;
      } catch (error) {
        if (!backup || signal.aborted) throw error;
      }
      if (!backup || signal.aborted) return;
      const alternative = await backup.market(signal);
      if (!alternative.rows.length || alternative.total <= 0) throw new Error('腾讯财经未返回交易所清单内的行情。');
      quotes.clear();
      marketTotal = alternative.total;
      quoteCoverage = alternative.coverage;
      quoteSource = '腾讯财经';
      for (const q of alternative.rows) {
        quotes.set(q.code, q);
        if (q.quotedAt && q.quotedAt <= now + 5 * 60_000) quoteLatest = Math.max(quoteLatest ?? 0, q.quotedAt);
      }
      received = quotes.size;
    })();
    const [quoteDone] = await Promise.allSettled([quoteLoad, financeLoad]);
    if (quoteDone.status === 'rejected' || !quotes.size) throw new Error(backup ? '东方财富和备用行情均未取得可核对的沪深京数据；请稍后重试。' : '未取得沪深京行情；请检查网络后重试。');
    if (mode === 'balanced' && facets.includes('finance') && !finances.size) warnings.push('财报数据暂不可用，要求业绩的股票不会入选。');
    if (quoteFailures || received < marketTotal || quotes.size < marketTotal) warnings.push('行情分页或代码覆盖不完整，结果不是全市场结论。');
    if (financeFailures) warnings.push('部分财报分页失败，缺失个股未入选。');
    if (mode === 'breakout') {
      const pre = [...quotes.values()].filter(row => {
        const v = checkCheap(row, null, [], now);
        if (v.missing === 'quote') quoteMissing++;
        return v.pass;
      });
      eligible = pre.length;
      const matches: { candidate: ScreenCandidate; time: string; volumeRatio: number; amount: number }[] = [];
      await pool(pre, 6, signal, async row => {
        try {
          let data: Candle[] = [];
          let source = '东方财富';
          let multiplier = 100; // InStock stockfetch converts Eastmoney historical lots into shares.
          if (quoteSource === '东方财富') {
            try {
              const primary = await call(url(historyUrl, { secid: row.secid, fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53,f54,f55,f56,f57', klt: '101', fqt: '1', end: '20500101', lmt: '126' })) as { data?: { klines?: unknown } };
              data = completedCandles(primary.data?.klines, now, true);
            } catch { /* Use the verified Tencent forward-adjusted backup below. */ }
          }
          if (!hasRecentDaily(data, now) && backup && !signal.aborted) {
            data = completedCandles(await backup.technical(row, signal), now, true);
            source = '腾讯财经';
            multiplier = /^68[89]/.test(row.code) ? 1 : 100; // Tencent uses shares for 688/689, lots for the rest.
          }
          if (!hasRecentDaily(data, now)) { technicalMissing++; return; }
          technicalChecked++;
          const hit = breakoutPlatform(data, multiplier);
          if (!hit) return;
          matches.push({ time: hit.date, volumeRatio: hit.volumeRatio, amount: hit.amount,
            candidate: { ...row, finance: null, technical: null, reasons: ['突破 ' + hit.date, '量比 ' + (Number.isFinite(hit.volumeRatio) ? hit.volumeRatio.toFixed(2) : '+∞') + ' 倍'],
              modeEvidence: breakoutEvidence(hit, source, data[data.length - 1].date) } });
        } catch { technicalMissing++; }
      });
      matches.sort((a, b) => b.time.localeCompare(a.time) || b.volumeRatio - a.volumeRatio || b.amount - a.amount || a.candidate.code.localeCompare(b.candidate.code));
      candidates.push(...matches.map(m => m.candidate));
      if (technicalChecked < pre.length) warnings.push('部分日线未取得、过期或不足 61 根，未核对的股票不纳入突破榜。');
      return result();
    }
    if (mode === 'quality') {
      if (!quality) throw new Error('质量价值需通过新版网页后端读取财务与行业数据。');
      const evaluated = await quality([...quotes.values()], now, signal);
      const byCode = new Map(evaluated.rows.map(row => [row.code, row]));
      financeMissing = evaluated.missing;
      eligible = evaluated.checked;
      warnings.push(...evaluated.warnings);
      const viable = [...quotes.values()].filter(q => checkCheap(q, null, [], now).pass && byCode.has(q.code));
      viable.sort((a, b) => byCode.get(b.code)!.score - byCode.get(a.code)!.score || a.code.localeCompare(b.code));
      candidates.push(...viable.map(q => ({ ...q, finance: null, technical: null, reasons: byCode.get(q.code)!.reasons,
        rankScore: byCode.get(q.code)!.score, modeEvidence: byCode.get(q.code)!.evidence })));
      if (financeMissing && !evaluated.warnings.length) warnings.push('有股票缺少质量价值核对数据，未作为已达标入列。');
      return result();
    }

    const pre = [...quotes.values()].flatMap(q => {
      const f = finances.get(q.code) ?? null;
      const verdict = checkCheap(q, f, facets, now);
      if (verdict.missing === 'quote') quoteMissing++;
      if (verdict.missing === 'finance') financeMissing++;
      return verdict.pass ? [{ ...q, finance: f, technical: null, reasons: verdict.reasons } as ScreenCandidate] : [];
    });
    eligible = pre.length;
    if (!facets.includes('technical')) candidates.push(...pre);
    else {
      await pool(pre, 6, signal, async row => {
        try {
          const payload = await technicalWithSource(row);
          if (!payload) { technicalMissing++; return; }
          const { candles, tech } = payload;
          technicalChecked++;
          if (tech.score >= 5) {
            const plugin = scoreWithGithubPlugin(candles);
            if (!plugin) { pluginMissing++; return; }
            candidates.push({ ...row, technical: { ...tech, plugin }, reasons: [...row.reasons, '隆神技术门槛命中 ' + tech.score + '/8', 'GitHub 插件技术分 ' + plugin.score] });
          }
        } catch { technicalMissing++; }
      });
      if (technicalChecked + technicalMissing < pre.length || technicalMissing) warnings.push('部分日线未取得或不足 80 根，未核对的股票不会入选。');
    }
    if (pluginMissing) warnings.push('部分股票未取得 GitHub 插件评分，未计入排行。');

    candidates.sort((a, b) => (b.technical?.plugin?.score ?? 0) - (a.technical?.plugin?.score ?? 0) || (b.amount ?? 0) - (a.amount ?? 0) || a.code.localeCompare(b.code));
    return result();
  } finally { clearTimeout(timer); controller.abort(); }
}
