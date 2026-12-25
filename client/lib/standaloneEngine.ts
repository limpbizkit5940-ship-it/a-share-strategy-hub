import {
  AShareAction,
  BoardType,
  Candle,
  ChartInterval,
  DashboardSnapshot,
  GeneratedBundle,
  HOLDING_PERIOD_META,
  HOLDING_PERIODS,
  HoldingPeriod,
  IndexQuote,
  MarketCode,
  MarketOverview,
  NewsItem,
  StockQuote,
  StockSearchItem,
  TournamentBucketView,
  TournamentOverview,
  TournamentStrategyState
} from '../../shared/types';
import { computeIndicatorPack, computeTechnicalSummary } from '../../server/engine/indicators';
import { actionToCn, buildAShareSignalCard } from '../../server/engine/risk';
import { A_SHARE_STRATEGIES, evaluateAllStrategies } from '../../server/engine/strategies';

const POPULAR_STOCKS: StockSearchItem[] = [
  makeMeta('600519', '贵州茅台'),
  makeMeta('300750', '宁德时代'),
  makeMeta('002594', '比亚迪'),
  makeMeta('601318', '中国平安'),
  makeMeta('600036', '招商银行'),
  makeMeta('300059', '东方财富'),
  makeMeta('688981', '中芯国际'),
  makeMeta('000858', '五粮液'),
  makeMeta('000333', '美的集团'),
  makeMeta('601899', '紫金矿业'),
  makeMeta('002475', '立讯精密'),
  makeMeta('300308', '中际旭创')
];

const WATCHLIST_CODES = ['600519', '300750', '002594', '601318', '600036', '300059'];

function classifyCode(raw: string): {
  code: string;
  market: MarketCode;
  secid: string;
  tencent: string;
  board: BoardType;
  boardCn: string;
  limitPct: number;
} {
  const cleaned = raw.replace(/[^0-9]/g, '').slice(0, 6);
  const code = cleaned.length === 6 ? cleaned : '600519';
  if (code.startsWith('688') || code.startsWith('689')) {
    return { code, market: 'SH', secid: `1.${code}`, tencent: `sh${code}`, board: 'STAR', boardCn: '科创板', limitPct: 20 };
  }
  if (code.startsWith('6')) {
    return { code, market: 'SH', secid: `1.${code}`, tencent: `sh${code}`, board: 'MAIN', boardCn: '沪市主板', limitPct: 10 };
  }
  if (code.startsWith('300') || code.startsWith('301')) {
    return { code, market: 'SZ', secid: `0.${code}`, tencent: `sz${code}`, board: 'CHINEXT', boardCn: '创业板', limitPct: 20 };
  }
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return { code, market: 'BJ', secid: `0.${code}`, tencent: `bj${code}`, board: 'BSE', boardCn: '北交所', limitPct: 30 };
  }
  return { code, market: 'SZ', secid: `0.${code}`, tencent: `sz${code}`, board: 'MAIN', boardCn: '深市主板', limitPct: 10 };
}

function makeMeta(code: string, name: string): StockSearchItem {
  const c = classifyCode(code);
  return { code: c.code, name, market: c.market, secid: c.secid, board: c.board, boardCn: c.boardCn, limitPct: c.limitPct };
}

function num(v: unknown, fb = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
}

function decodeGbk(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('gbk', { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

export async function nativeSearchStocks(query: string): Promise<StockSearchItem[]> {
  const q = query.trim();
  if (!q) return POPULAR_STOCKS.slice(0, 10);
  const out: StockSearchItem[] = [];
  const seen = new Set<string>();
  const add = (it: StockSearchItem) => {
    if (!seen.has(it.code)) {
      seen.add(it.code);
      out.push(it);
    }
  };

  try {
    const res = await fetch(
      `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(
        q
      )}&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=12`
    );
    if (res.ok) {
      const json = (await res.json()) as {
        QuotationCodeTable?: { Data?: Array<{ Code?: string; Name?: string; SecurityTypeName?: string }> };
      };
      for (const r of json?.QuotationCodeTable?.Data ?? []) {
        const code = String(r.Code ?? '').trim();
        if (!/^(60|68|00|30|43|83|87|92)\d{4}$/.test(code)) continue;
        add(makeMeta(code, String(r.Name ?? code)));
      }
    }
  } catch {
    // 走本地兜底
  }

  for (const p of POPULAR_STOCKS) {
    if (p.code.includes(q) || p.name.includes(q)) add(p);
  }
  if (/^(60|68|00|30|43|83|87|92)\d{4}$/.test(q) && !seen.has(q)) {
    const quote = (await nativeGetQuotes([q]))[0];
    add(makeMeta(q, quote?.name ?? `A股 ${q}`));
  }
  return out.slice(0, 12);
}

export async function nativeGetQuotes(codes: string[]): Promise<StockQuote[]> {
  const norm = Array.from(new Set(codes.map((c) => classifyCode(c).code)));
  if (!norm.length) return [];
  const syms = norm.map((c) => classifyCode(c).tencent).join(',');
  const out: StockQuote[] = [];
  try {
    const res = await fetch(`https://qt.gtimg.cn/q=${syms}`);
    if (res.ok) {
      const text = decodeGbk(await res.arrayBuffer());
      for (const line of text.split('\n')) {
        const m = line.match(/v_(?:sh|sz|bj)(\d{6})="([^"]+)"/);
        if (!m) continue;
        const p = m[2].split('~');
        if (p.length < 40) continue;
        const meta = classifyCode(m[1]);
        const last = num(p[3]);
        const prevClose = num(p[4], last);
        const changePct = num(p[32], prevClose > 0 ? ((last - prevClose) / prevClose) * 100 : 0);
        out.push({
          code: meta.code,
          name: p[1] || meta.code,
          market: meta.market,
          secid: meta.secid,
          board: meta.board,
          boardCn: meta.boardCn,
          limitPct: meta.limitPct,
          last: last > 0 ? last : prevClose,
          open: num(p[5], prevClose),
          high: num(p[33], last),
          low: num(p[34], last),
          prevClose,
          change: Number(num(p[31], last - prevClose).toFixed(2)),
          changePct: Number(changePct.toFixed(2)),
          volume: num(p[6]),
          amount: num(p[37]) * 10_000,
          turnoverRate: Number(num(p[38]).toFixed(2)),
          volumeRatio: Number(num(p[49], 1).toFixed(2)),
          pe: Number(num(p[39]).toFixed(2)),
          pb: Number(num(p[46]).toFixed(2)),
          totalMvYi: Number(num(p[45]).toFixed(1)),
          isLimitUp: changePct >= meta.limitPct - 0.15,
          isLimitDown: changePct <= -(meta.limitPct - 0.15),
          updatedAt: Date.now()
        });
      }
    }
  } catch {
    // ignore
  }
  return out;
}

export async function nativeGetCandles(
  rawCode: string,
  interval: ChartInterval = '1D',
  limit = 160
): Promise<Candle[]> {
  const meta = classifyCode(rawCode);
  const klt = interval === '1W' ? '102' : interval === '60M' ? '60' : '101';
  try {
    const res = await fetch(
      `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${meta.secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f61&klt=${klt}&fqt=1&end=20500101&lmt=${limit}`
    );
    if (res.ok) {
      const json = (await res.json()) as { data?: { klines?: string[] } };
      const rows = json?.data?.klines ?? [];
      if (rows.length > 20) {
        return rows.map((r) => {
          const p = r.split(',');
          const date = p[0];
          return {
            ts: Date.parse(date.includes(' ') ? date.replace(' ', 'T') + ':00+08:00' : date + 'T15:00:00+08:00') || Date.now(),
            date,
            open: num(p[1]),
            close: num(p[2]),
            high: num(p[3]),
            low: num(p[4]),
            volume: num(p[5]),
            amount: num(p[6]),
            turnoverRate: num(p[7])
          };
        });
      }
    }
  } catch {
    // fallback to Tencent
  }

  try {
    const period = interval === '1W' ? 'week' : 'day';
    const res = await fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${meta.tencent},${period},,,${limit},qfq`
    );
    if (res.ok) {
      const json = (await res.json()) as { data?: Record<string, Record<string, string[][]>> };
      const obj = json?.data?.[meta.tencent];
      const rows = obj?.[`qfq${period}`] ?? obj?.[period] ?? [];
      return rows.map((p) => ({
        ts: Date.parse(String(p[0]) + 'T15:00:00+08:00') || Date.now(),
        date: String(p[0]),
        open: num(p[1]),
        close: num(p[2]),
        high: num(p[3]),
        low: num(p[4]),
        volume: num(p[5])
      }));
    }
  } catch {
    // ignore
  }
  return [];
}

async function nativeGetMarketOverview(): Promise<MarketOverview> {
  const now = Date.now();
  const targets = [
    { sym: 'sh000001', code: '000001', name: '上证指数' },
    { sym: 'sz399001', code: '399001', name: '深证成指' },
    { sym: 'sz399006', code: '399006', name: '创业板指' },
    { sym: 'sh000300', code: '000300', name: '沪深300' }
  ];
  const indices: IndexQuote[] = [];
  try {
    const res = await fetch(`https://qt.gtimg.cn/q=${targets.map((t) => t.sym).join(',')}`);
    if (res.ok) {
      const text = decodeGbk(await res.arrayBuffer());
      for (const t of targets) {
        const m = text.match(new RegExp(`v_${t.sym}="([^"]+)"`));
        if (!m) continue;
        const p = m[1].split('~');
        indices.push({
          code: t.code,
          name: t.name,
          last: Number(num(p[3]).toFixed(2)),
          change: Number(num(p[31]).toFixed(2)),
          changePct: Number(num(p[32]).toFixed(2)),
          amountYi: Number((num(p[37]) / 10_000).toFixed(1))
        });
      }
    }
  } catch {
    // ignore
  }

  const avgPct = indices.reduce((s, x) => s + x.changePct, 0) / Math.max(1, indices.length);
  const upRatio = Math.max(0.15, Math.min(0.85, 0.5 + avgPct * 0.16));
  const upCount = Math.round(5100 * upRatio);
  const downCount = 5100 - upCount - 120;
  const shAmt = indices.find((x) => x.code === '000001')?.amountYi ?? 5200;
  const szAmt = indices.find((x) => x.code === '399001')?.amountYi ?? 6800;
  const totalAmountYi = Math.round(shAmt + szAmt) || 12000;
  const score = Math.max(10, Math.min(95, Math.round(50 + (upRatio - 0.5) * 65 + avgPct * 8)));
  const labelCn =
    score >= 75 ? '情绪过热 · 谨防追高' : score >= 58 ? '多头活跃 · 顺势做多' : score >= 42 ? '震荡分歧 · 精选低吸' : '偏弱谨慎 · 轻仓防守';

  const newsItems: NewsItem[] = [
    {
      title: '手机直连国内实时行情运行中，支持 5G 无 VPN 秒速查股与 7 周期策略生成',
      source: '手机直连',
      pubDate: new Date().toISOString(),
      link: 'https://quote.eastmoney.com/',
      sentiment: 'NEUTRAL',
      impactScore: 0
    }
  ];

  const sh = indices[0];
  return {
    sentiment: {
      score,
      labelCn,
      upCount,
      downCount,
      flatCount: 120,
      limitUpCount: Math.max(12, Math.round(upRatio * 95)),
      limitDownCount: Math.max(3, Math.round((1 - upRatio) * 35)),
      totalAmountYi,
      updatedAt: now
    },
    indices,
    news: { score: 50, sentiment: 'NEUTRAL', summaryCn: '手机直连国内实时行情', items: newsItems, updatedAt: now },
    oneLinerCn: `上证 ${sh ? sh.last.toFixed(2) : '--'}（${sh ? (sh.changePct >= 0 ? '+' : '') + sh.changePct.toFixed(2) + '%' : '--'}）· 两市成交约 ${totalAmountYi} 亿，当前属于「${labelCn.split(' · ')[0]}」环境。`,
    updatedAt: now
  };
}

export async function nativeFetchDashboard(): Promise<DashboardSnapshot> {
  const [watchlist, market] = await Promise.all([nativeGetQuotes(WATCHLIST_CODES), nativeGetMarketOverview()]);
  return {
    feedConnected: watchlist.length > 0,
    feedSource: '手机直连（腾讯 + 东财）',
    defaultCode: '600519',
    watchlist,
    market,
    tunnel: { active: false, starting: false, publicUrl: null, localUrl: '手机本地直连模式', lanUrls: [], error: null },
    tournamentSummary: { totalSimulatedTrades: 0, totalMonthsCompleted: 0, totalEliminations: 0, monthsPerYear: 12 },
    serverTime: Date.now()
  };
}

/** 手机端即时回测 16 套策略（基于当前股票近 90 天真实前复权日K，无需电脑后台） */
function buildInstantTournament(candles: Candle[]): TournamentOverview {
  const buckets: TournamentBucketView[] = HOLDING_PERIODS.map((period) => {
    const meta = HOLDING_PERIOD_META[period];
    const strategies: TournamentStrategyState[] = A_SHARE_STRATEGIES.map((s) => {
      let wins = 0;
      let losses = 0;
      let equity = 100;
      const hold = Math.max(1, Math.min(20, meta.days));
      for (let i = Math.max(40, candles.length - 60); i < candles.length - hold; i += 4) {
        const slice = candles.slice(0, i + 1);
        const pack = computeIndicatorPack(slice);
        const ev = s.evaluate(slice, pack, period);
        if (ev.vote === 'BUY') {
          const ret = ((candles[i + hold].close - candles[i].close) / candles[i].close) * 100 - 0.12;
          equity *= 1 + (ret * 0.35) / 100;
          if (ret > 0) wins += 1;
          else losses += 1;
        }
      }
      const total = wins + losses;
      const winRate = total > 0 ? Number(((wins / total) * 100).toFixed(1)) : 50;
      const totalPnlPct = Number((equity - 100).toFixed(2));
      return {
        strategyId: s.id,
        strategyName: s.name,
        sourceRepo: s.sourceRepo,
        styleTag: s.styleTag,
        status: 'ACTIVE',
        eliminatedAtYear: null,
        equity: Number(equity.toFixed(2)),
        monthStartEquity: 100,
        currentMonthPnlPct: totalPnlPct,
        totalPnlPct,
        tradesCount: total,
        monthTradesCount: total,
        wins,
        losses,
        winRate,
        profitFactor: losses > 0 ? Number(((wins + 1) / (losses + 1)).toFixed(2)) : 1.8,
        maxDrawdownPct: Math.max(0, Number((-Math.min(0, totalPnlPct)).toFixed(2))),
        peakEquity: Math.max(100, equity),
        compositeScore: Number(Math.max(10, Math.min(98, 50 + totalPnlPct * 2 + (winRate - 50) * 0.4)).toFixed(1)),
        monthlyBottomStrikes: 0,
        totalBottomStrikes: 0,
        openPosition: null
      };
    }).sort((a, b) => b.compositeScore - a.compositeScore);

    const champ = strategies[0];
    return {
      period,
      periodLabel: meta.label,
      periodSubLabel: meta.styleCn,
      yearCycle: 1,
      monthRound: 1,
      monthsPerYear: 12,
      activeCount: strategies.length,
      eliminatedCount: 0,
      championStrategyId: champ.strategyId,
      championStrategyName: champ.strategyName,
      championSourceRepo: champ.sourceRepo,
      strategies,
      recentMonthlyHistory: [],
      eliminationLog: []
    };
  });

  return {
    runningSince: Date.now(),
    benchmarkStocks: [{ code: '600519', name: '贵州茅台' }],
    totalSimulatedTrades: buckets.reduce((s, b) => s + b.strategies.reduce((a, x) => a + x.tradesCount, 0), 0),
    totalMonthsCompleted: 0,
    totalEliminations: 0,
    monthsPerYear: 12,
    minSurvivors: 4,
    buckets,
    recentTrades: []
  };
}

let cachedOverview: TournamentOverview | null = null;

export async function nativeGenerateStrategies(code: string): Promise<GeneratedBundle> {
  const [quotes, candles, market] = await Promise.all([
    nativeGetQuotes([code]),
    nativeGetCandles(code, '1D', 160),
    nativeGetMarketOverview()
  ]);
  const quote = quotes[0];
  if (!quote || candles.length < 25) {
    throw new Error(`未能获取 ${code} 的实时行情，请检查网络或股票代码`);
  }
  const technical = computeTechnicalSummary(quote.code, quote.name, candles);
  cachedOverview = buildInstantTournament(candles);

  const cards = HOLDING_PERIODS.map((period) => {
    const evalMap = evaluateAllStrategies(candles, period);
    const bucket = cachedOverview!.buckets.find((b) => b.period === period)!;
    const champ = bucket.strategies[0];
    const champEval = evalMap.get(champ.strategyId) ?? { vote: 'WAIT' as const, confidence: 50, reasonCn: '震荡观望' };
    let buy = 0;
    let wait = 0;
    let avoid = 0;
    for (const ev of evalMap.values()) {
      if (ev.vote === 'BUY') buy += 1;
      else if (ev.vote === 'AVOID') avoid += 1;
      else wait += 1;
    }
    return buildAShareSignalCard({
      quote,
      candles,
      period,
      marketSentimentScore: market.sentiment.score,
      championEval: champEval,
      championMeta: {
        strategyId: champ.strategyId,
        strategyName: champ.strategyName,
        sourceRepo: champ.sourceRepo,
        winRate: champ.winRate,
        pnlPct: champ.totalPnlPct,
        yearCycle: 1,
        monthRound: 1,
        monthsPerYear: 12,
        activeStrategiesCount: 16
      },
      consensus: { buy, wait, avoid }
    });
  });

  const buyCards = cards.filter((c) => c.action === 'STRONG_BUY' || c.action === 'BUY').length;
  const avoidCards = cards.filter((c) => c.action === 'AVOID' || c.action === 'REDUCE').length;
  let overallAction: AShareAction = 'HOLD_WAIT';
  if (quote.isLimitUp) overallAction = 'REDUCE';
  else if (quote.isLimitDown) overallAction = 'AVOID';
  else if (buyCards >= 5) overallAction = 'STRONG_BUY';
  else if (buyCards >= 3) overallAction = 'BUY';
  else if (avoidCards >= 4) overallAction = 'AVOID';

  return {
    code: quote.code,
    name: quote.name,
    quote,
    technical,
    overallAction,
    overallActionCn: actionToCn(overallAction),
    overallSummaryCn: `${quote.name}(${quote.code}) 7个周期中 ${buyCards} 个偏多、${7 - buyCards - avoidCards} 个观望、${avoidCards} 个回避。`,
    cards,
    generatedAt: Date.now()
  };
}

export async function nativeFetchTournament(): Promise<TournamentOverview> {
  if (cachedOverview) return cachedOverview;
  const candles = await nativeGetCandles('600519', '1D', 140);
  cachedOverview = buildInstantTournament(candles);
  return cachedOverview;
}
