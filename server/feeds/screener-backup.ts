import { checkScreenerSignal, readMarketSource } from '../../shared/screener-transport.js';
import type { MarketRow, ScreenBackup, ScreenMarketCoverage } from '../engine/screener.js';

type Code = { code: string; prefix: 'sh' | 'sz' | 'bj'; market: MarketRow['market'] };
type Page = { total: number; pages: number; entries: string[] };
const tickerUrl = 'https://qt.gtimg.cn/q=';
const historyUrl = 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get';
const sse = 'https://query.sse.com.cn/sseQuery/commonQuery.do';
const szse = 'https://www.szse.cn/api/report/ShowReport/data';
const bse = 'https://www.bse.cn/nqxxController/nqxxCnzq.do';
const datetimePattern = /^\d{14}$/;

async function getText(url: string, signal: AbortSignal, init?: RequestInit, encoding = 'utf-8'): Promise<string> {
  let error: unknown;
  for (let i = 0; i < 2 && !signal.aborted; i++) {
    try {
      return await readMarketSource(url, init ?? {}, signal, async res => new TextDecoder(encoding).decode(await res.arrayBuffer()));
    } catch (e) { error = e; }
  }
  throw error ?? new Error('扫描已中止');
}

async function parallel<T>(items: T[], width: number, job: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (i < items.length) await job(items[i++]);
  }));
}

function param(base: string, params: Record<string, string>) {
  return base + '?' + new URLSearchParams(params).toString();
}

function pageCount(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 400) throw new Error('交易所清单的总页数无效');
  return Array.from({ length: n - 1 }, (_, i) => i + 2);
}

async function allCodes(fetchPage: (p: number) => Promise<Page>, valid: RegExp, signal: AbortSignal): Promise<string[]> {
  const first = await fetchPage(1);
  const unique = new Set(first.entries);
  let recs = first.entries.length, failures = 0;
  await parallel(pageCount(first.pages), 5, async p => {
    if (signal.aborted) { failures++; return; }
    try {
      const page = await fetchPage(p);
      if (page.total !== first.total || page.pages !== first.pages || !page.entries.length) { failures++; return; }
      for (const code of page.entries) unique.add(code);
      recs += page.entries.length;
    } catch { failures++; }
  });
  if (failures || first.total !== recs || first.total !== unique.size || [...unique].some(code => !valid.test(code))) {
    throw new Error('交易所上市名单未能分页核对，不生成所谓全市场排行');
  }
  return [...unique];
}

async function shPage(page: number, signal: AbortSignal): Promise<Page> {
  const p = String(page);
  const body = await getText(param(sse, { STOCK_TYPE: '1,8', REG_PROVINCE: '', CSRC_CODE: '', STOCK_CODE: '',
    sqlId: 'COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L', COMPANY_STATUS: '2,4,5,7,8', type: 'inParams', isPagination: 'true',
    'pageHelp.pageSize': '2000', 'pageHelp.pageNo': p, 'pageHelp.beginPage': p, 'pageHelp.cacheSize': '1', 'pageHelp.endPage': p
  }), signal, { headers: { Referer: 'https://www.sse.com.cn/' } });
  const { pageHelp } = JSON.parse(body) as { pageHelp: { total: number; pageNo: number; pageCount: number; data: { A_STOCK_CODE: string }[] } };
  if (pageHelp.pageNo !== page || !Array.isArray(pageHelp.data)) throw new Error('上交所未返回指定页');
  return { total: pageHelp.total, pages: pageHelp.pageCount, entries: pageHelp.data.map(r => r.A_STOCK_CODE) };
}

async function szPage(page: number, signal: AbortSignal): Promise<Page> {
  const body = await getText(param(szse, { SHOWTYPE: 'JSON', CATALOGID: '1110', TABKEY: 'tab1', PAGENO: String(page) }), signal);
  const tab = (JSON.parse(body) as { metadata: { tabkey: string; pageno: number; pagecount: number; recordcount: number }; data: { agdm: string }[] }[])
    .find(r => r.metadata?.tabkey === 'tab1');
  if (!tab || tab.metadata.pageno !== page || !Array.isArray(tab.data)) throw new Error('深交所未返回指定页');
  return { total: tab.metadata.recordcount, pages: tab.metadata.pagecount, entries: tab.data.map(r => r.agdm) };
}

async function bjPage(page: number, signal: AbortSignal): Promise<Page> {
  const body = await getText(bse, signal, { method: 'POST', body: new URLSearchParams({ page: String(page - 1), typejb: 'T', 'xxfcbj[]': '2' }),
    headers: { Referer: 'https://www.bse.cn/' } });
  const wrapped = body.trim().match(/^null\(([\s\S]*?)\);?$/);
  if (!wrapped) throw new Error('北交所未返回上市清单');
  const [result] = JSON.parse(wrapped[1]) as { number: number; totalElements: number; totalPages: number; content: { xxzqdm: string; xxfcbj: string }[] }[];
  if (!result || result.number !== page - 1 || !Array.isArray(result.content) || result.content.some(r => r.xxfcbj !== '2')) {
    throw new Error('北交所未返回指定页或混入非北交股票');
  }
  return { total: result.totalElements, pages: result.totalPages, entries: result.content.map(r => r.xxzqdm) };
}

const markets: { prefix: Code['prefix']; market: Code['market']; list: (p: number, signal: AbortSignal) => Promise<Page>; prefixPattern: RegExp }[] = [
  { prefix: 'sh', market: '沪', list: shPage, prefixPattern: /^(60|68)\d{4}$/ },
  { prefix: 'sz', market: '深', list: szPage, prefixPattern: /^(00|30)\d{4}$/ },
  { prefix: 'bj', market: '京', list: bjPage, prefixPattern: /^(92|[48]\d)\d{4}$/ }
];

const num = (v: string | undefined): number | null => !!v?.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
function quoteTime(v: string | undefined) {
  if (!v || !datetimePattern.test(v)) return null;
  const date = v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6, 8) + 'T' + v.slice(8, 10) + ':' + v.slice(10, 12) + ':' + v.slice(12);
  const time = Date.parse(date + '+08:00');
  return Number.isFinite(time) && new Date(time + 8 * 3600_000).toISOString().slice(0, 19) === date ? time : null;
}

export function parseTencentSnapshots(body: string, requested: ReadonlyMap<string, Code>): MarketRow[] {
  const result: MarketRow[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = line.trim().match(/^v_((?:sh|sz|bj)\d{6})="([^"]*)";?$/);
    if (!m) continue;
    const item = requested.get(m[1]);
    if (!item) continue;
    const row = m[2].split('~');
    if (row.length < 53 || row[2] !== item.code || !row[1]?.trim()) continue;
    const amountWan = num(row[37]);
    // Field 35 includes the unscaled amount; the web page uses 万元 in field 37.
    const rawAmount = num(row[35]?.split('/')[2]);
    result.push({
      code: item.code, market: item.market, name: row[1].trim(), secid: (item.prefix === 'sh' ? '1.' : '0.') + item.code,
      price: num(row[3]), amount: rawAmount ?? (amountWan === null ? null : amountWan * 10_000),
      turnover: num(row[38]), ratio: num(row[49]), pe: num(row[52]), pb: num(row[46]),
      quotedAt: quoteTime(row[30])
    });
  }
  return result;
}

export function marketCode(code: string): Code | undefined {
  const match = markets.find(m => m.prefixPattern.test(code));
  return match ? { code, market: match.market, prefix: match.prefix } : undefined;
}

export async function getTencentStockQuote(code: string, signal: AbortSignal): Promise<MarketRow | null> {
  const item = marketCode(code);
  if (!item) return null;
  const symbol = item.prefix + item.code;
  const body = await getText(tickerUrl + symbol, signal, undefined, 'gb18030');
  return parseTencentSnapshots(body, new Map([[symbol, item]]))[0] ?? null;
}
export function parseTencentAdjustedHistory(text: string, symbol: string): string[] {
  const wrapped = text.trim().match(/^kline_dayqfq\s*=\s*({[\s\S]*})\s*;?$/);
  if (!wrapped) return [];
  const body = JSON.parse(wrapped[1]) as { code: number; data?: Record<string, { qfqday?: unknown }> };
  const days = body.data?.[symbol]?.qfqday;
  if (body.code !== 0 || !Array.isArray(days)) return [];
  return days.filter(row => Array.isArray(row) && row.length >= 6).map(row => row.slice(0, 6).join(','));
}

let listCache: { checkedAt: number; codes: Code[] } | null = null;
async function getOfficialUniverse(signal: AbortSignal): Promise<Code[]> {
  if (listCache && Date.now() - listCache.checkedAt < 30 * 60_000) return listCache.codes;
  const lists = await Promise.all(markets.map(async ({ list, prefixPattern, prefix, market }) => {
    const codes = await allCodes(page => list(page, signal), prefixPattern, signal);
    return codes.map(code => ({ code, prefix, market }));
  }));
  if (lists.some(x => !x.length)) throw new Error('沪深京任一市场的交易所名单缺失，暂不报告全市场结果');
  const codes = lists.flat();
  listCache = { checkedAt: Date.now(), codes };
  return codes;
}

const historyCache = new Map<string, { values: string[]; checkedAt: number }>();
let historySession = '';
let historyActive = 0;
const historyQueue: (() => void)[] = [];
function releaseDaily() {
  const next = historyQueue.shift();
  if (next) next();
  else historyActive--;
}
async function historySlot(signal: AbortSignal) {
  checkScreenerSignal(signal);
  if (historyActive < 8) {
    historyActive++;
  } else {
    await new Promise<void>(done => historyQueue.push(done));
    if (signal.aborted) { releaseDaily(); checkScreenerSignal(signal); }
  }
}
function refreshDailyCache(now: number) {
  const key = new Date(now + 8 * 3_600_000 - (15 * 60 + 10) * 60_000).toISOString().slice(0, 10);
  if (key !== historySession) { historySession = key; historyCache.clear(); }
  return key;
}

export const officialTencentBackup: ScreenBackup = {
  async market(signal) {
    const universe = await getOfficialUniverse(signal);
    const chunks: Code[][] = [];
    for (let i = 0; i < universe.length; i += 80) chunks.push(universe.slice(i, i + 80));
    const rows = new Map<string, MarketRow>();
    await parallel(chunks, 5, async batch => {
      if (signal.aborted) return;
      const requested = new Map(batch.map(code => [code.prefix + code.code, code]));
      try {
        const response = await getText(tickerUrl + [...requested.keys()].join(','), signal, undefined, 'gb18030');
        for (const quote of parseTencentSnapshots(response, requested)) rows.set(quote.code, quote);
      } catch { /* Missing batches are counted against the official universe below. */ }
    });
    const coverage: ScreenMarketCoverage[] = [
      { label: '沪主板', listed: 0, quoted: 0 },
      { label: '沪科创板', listed: 0, quoted: 0 },
      { label: '深主板', listed: 0, quoted: 0 },
      { label: '深创业板', listed: 0, quoted: 0 },
      { label: '北交所', listed: 0, quoted: 0 }
    ];
    for (const item of universe) {
      const i = item.prefix === 'sh' ? (item.code.startsWith('68') ? 1 : 0) : item.prefix === 'sz' ? (item.code.startsWith('30') ? 3 : 2) : 4;
      coverage[i].listed++;
      if (rows.has(item.code)) coverage[i].quoted++;
    }
    return { rows: [...rows.values()], total: universe.length, coverage };
  },
  async technical(row, signal) {
    const prefix = row.market === '沪' ? 'sh' : row.market === '深' ? 'sz' : 'bj';
    const symbol = prefix + row.code;
    const start = Date.now(), session = refreshDailyCache(start);
    const current = historyCache.get(symbol);
    if (current && start - current.checkedAt < 90 * 60_000) return current.values;
    await historySlot(signal);
    try {
      const cached = historyCache.get(symbol);
      if (cached && Date.now() - cached.checkedAt < 90 * 60_000) return cached.values;
      const response = await getText(param(historyUrl, { _var: 'kline_dayqfq', param: symbol + ',day,,,126,qfq' }), signal);
      const values = parseTencentAdjustedHistory(response, symbol);
      if (values.length && session === refreshDailyCache(Date.now())) {
        if (historyCache.size >= 6500) historyCache.delete(historyCache.keys().next().value!);
        historyCache.set(symbol, { values, checkedAt: Date.now() });
      }
      return values;
    } finally { releaseDaily(); }
  }
};
