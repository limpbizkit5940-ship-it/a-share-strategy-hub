import cors from 'cors';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import {
  AShareAction,
  ChartInterval,
  DashboardSnapshot,
  GeneratedBundle,
  HOLDING_PERIODS,
  HoldingPeriod
} from '../shared/types.js';
import { computeTechnicalSummary } from './engine/indicators.js';
import { actionToCn, buildAShareSignalCard } from './engine/risk.js';
import { evaluateAllStrategies } from './engine/strategies.js';
import { AShareTournamentEngine } from './engine/tournament.js';
import { AShareFeed, BENCHMARK_STOCKS, classifyAShareCode } from './feeds/ashare.js';
import { MarketOverviewService } from './feeds/news.js';
import { TunnelManager } from './tunnel.js';
import { filterIndicatorCandidates, loadIndicatorSeries } from './engine/custom-screener.js';
import { parseIndicatorQuery } from '../shared/screener-expression.js';
import { marketCode, officialTencentBackup } from './feeds/screener-backup.js';
import { inspectStockStrategies } from './engine/stock-strategy-audit.js';
import { evaluateQualityUniverse } from './engine/quality-value.js';
import { defaultScreenerFacets, readFacets, readScreenMode, screenAShares } from './engine/screener.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// 编译后位于 dist/server/server/index.js，开发态位于 server/index.ts
const PROJECT_ROOT = __dirname.includes(path.join('dist', 'server'))
  ? path.resolve(__dirname, '..', '..', '..')
  : path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 3899);
const DEFAULT_CODE = '600519';

const app = express();
app.use(cors());
app.use(express.json());

// 零依赖原生 Gzip 压缩中间件：大幅缩小手机 4G/5G 传输体积（省 70%+ 流量，秒开）
app.use((req, res, next) => {
  const ae = String(req.headers['accept-encoding'] ?? '');
  if (!ae.includes('gzip')) {
    next();
    return;
  }
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    if (raw.length < 512) return origJson(body);
    zlib.gzip(raw, (err, compressed) => {
      if (err) {
        origJson(body);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.end(compressed);
    });
    return res;
  }) as typeof res.json;
  next();
});

const feed = new AShareFeed();
const marketService = new MarketOverviewService(feed);
const tournament = new AShareTournamentEngine(path.join(PROJECT_ROOT, 'data'));
const tunnel = new TunnelManager(PORT);

const WATCHLIST_CODES = ['600519', '300750', '002594', '601318', '600036', '300059'];

async function buildDashboardSnapshot(): Promise<DashboardSnapshot> {
  const [watchlist, market] = await Promise.all([
    feed.getQuotes(WATCHLIST_CODES),
    marketService.getOverview()
  ]);

  return {
    feedConnected: feed.connected,
    feedSource: feed.sourceLabel,
    defaultCode: DEFAULT_CODE,
    watchlist,
    market,
    tunnel: tunnel.getStatus(),
    tournamentSummary: tournament.getSummary(),
    serverTime: Date.now()
  };
}

// 后台赛马数据同步与预热
async function refreshTournamentPool() {
  const map = new Map<string, { name: string; candles: Awaited<ReturnType<typeof feed.getCandles>> }>();
  await Promise.all(
    BENCHMARK_STOCKS.map(async (item) => {
      const candles = await feed.getCandles(item.code, '1D', 150);
      if (candles.length >= 60) {
        map.set(item.code, { name: item.name, candles });
      }
    })
  );
  if (tournament.needsWarmup()) {
    tournament.warmupWithHistory(map);
  } else {
    tournament.tickLive(map);
  }
}

// -------------------- API 路由 --------------------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, port: PORT, connected: feed.connected, time: Date.now() });
});

app.get('/api/dashboard', async (_req, res) => {
  try {
    const snap = await buildDashboardSnapshot();
    res.json(snap);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '');
    const items = await feed.searchStocks(q);
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/quote/:code', async (req, res) => {
  try {
    const quote = await feed.getQuote(req.params.code);
    if (!quote) {
      res.status(404).json({ error: '未找到该股票代码的行情数据' });
      return;
    }
    res.json(quote);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/candles', async (req, res) => {
  try {
    const code = classifyAShareCode(String(req.query.code ?? DEFAULT_CODE)).code;
    const rawInterval = String(req.query.interval ?? '1D').toUpperCase();
    const interval: ChartInterval =
      rawInterval === '1W' || rawInterval === '60M' ? rawInterval : '1D';
    const [quote, candles] = await Promise.all([
      feed.getQuote(code),
      feed.getCandles(code, interval, 180)
    ]);
    res.json({ code, interval, quote, candles });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post('/api/generate', async (req, res) => {
  try {
    const rawCode = String(req.body?.code ?? DEFAULT_CODE);
    const code = classifyAShareCode(rawCode).code;
    const [quote, candles, market] = await Promise.all([
      feed.getQuote(code),
      feed.getCandles(code, '1D', 200),
      marketService.getOverview()
    ]);

    if (!quote || candles.length < 25) {
      res.status(400).json({ error: `股票 ${code} 历史 K 线数据不足，请确认是否为有效 A 股代码` });
      return;
    }

    const technical = computeTechnicalSummary(quote.code, quote.name, candles);

    const cards = HOLDING_PERIODS.map((period) => {
      const evalMap = evaluateAllStrategies(candles, period);
      const champInfo = tournament.getChampion(period);
      const champEval = evalMap.get(champInfo.strategy.strategyId) ?? {
        vote: 'WAIT' as const,
        confidence: 50,
        reasonCn: '指标中性等待确认'
      };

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
          strategyId: champInfo.strategy.strategyId,
          strategyName: champInfo.strategy.strategyName,
          sourceRepo: champInfo.strategy.sourceRepo,
          winRate: champInfo.strategy.winRate,
          pnlPct: champInfo.strategy.totalPnlPct,
          yearCycle: champInfo.yearCycle,
          monthRound: champInfo.monthRound,
          monthsPerYear: champInfo.monthsPerYear,
          activeStrategiesCount: champInfo.activeCount
        },
        consensus: { buy, wait, avoid }
      });
    });

    // 综合 7 周期给出顶部总方向结论（纯做多）
    const buyCards = cards.filter((c) => c.action === 'STRONG_BUY' || c.action === 'BUY').length;
    const avoidCards = cards.filter((c) => c.action === 'AVOID' || c.action === 'REDUCE').length;
    let overallAction: AShareAction = 'HOLD_WAIT';
    if (quote.isLimitUp) overallAction = 'REDUCE';
    else if (quote.isLimitDown) overallAction = 'AVOID';
    else if (buyCards >= 5) overallAction = 'STRONG_BUY';
    else if (buyCards >= 3) overallAction = 'BUY';
    else if (avoidCards >= 4) overallAction = 'AVOID';

    const overallSummaryCn = `${quote.name}(${quote.code}) 7个周期中 ${buyCards} 个偏多、${
      7 - buyCards - avoidCards
    } 个观望、${avoidCards} 个回避；技术综合分 ${technical.score}（${technical.maAlignmentCn}）。`;

    const bundle: GeneratedBundle = {
      code: quote.code,
      name: quote.name,
      quote,
      technical,
      overallAction,
      overallActionCn: actionToCn(overallAction),
      overallSummaryCn,
      cards,
      generatedAt: Date.now()
    };

    res.json(bundle);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});


const screenActive = new Map<string, { key: string; task: ReturnType<typeof screenAShares> }>();
const screenCache = new Map<string, { finish: number; data: Awaited<ReturnType<typeof screenAShares>> }>();
const screenHistory = new Map<string, Awaited<ReturnType<typeof screenAShares>>>();
app.post('/api/screener', async (req, res) => {
  let facets, mode;
  try {
    mode = readScreenMode(req.body?.mode);
    facets = mode === 'balanced' ? readFacets(req.body?.facets) : [...defaultScreenerFacets];
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : '筛选条件无效' });
  }
  const key = mode + ':' + (mode === 'balanced' ? facets.sort().join(',') : '');
  const cached = screenCache.get(key);
  const maxAge = mode === 'balanced' ? 60_000 : 5 * 60_000;
  if (cached && Date.now() - cached.finish < maxAge) return res.json(cached.data);
  const active = screenActive.get(mode);
  if (active && active.key !== key) return res.status(429).json({ error: '该模式的另一组条件正在扫描，请稍后重试。' });
  const task = active?.task ?? screenAShares(facets, undefined, undefined, mode === 'balanced' ? 88_000 : 240_000, officialTencentBackup, mode, evaluateQualityUniverse);
  screenActive.set(mode, { key, task });
  try {
    const data = await task;
    screenCache.set(key, { finish: Date.now(), data });
    if (screenHistory.size >= 48) screenHistory.delete(screenHistory.keys().next().value!);
    screenHistory.set(key + ':' + data.finish, data);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : '数据源暂时不可用，请稍后重试。' });
  } finally {
    if (screenActive.get(mode)?.task === task) screenActive.delete(mode);
  }
});

const stockAuditActive = new Map<string, ReturnType<typeof inspectStockStrategies>>();
app.post('/api/screener/stock', async (req, res) => {
  const code = req.body?.code;
  if (typeof code !== 'string' || !marketCode(code)) return res.status(400).json({ error: '请输入沪深京 A 股的6位股票代码。' });
  let task = stockAuditActive.get(code);
  if (!task) {
    if (stockAuditActive.size >= 2) return res.status(429).json({ error: '当前已有核对在运行，请稍后再试。' });
    task = inspectStockStrategies(code);
    stockAuditActive.set(code, task);
  }
  try {
    res.json(await task);
  } catch {
    res.status(502).json({ error: '暂时未能核对这只股票，请稍后再试。没有用其他股票替代。' });
  } finally {
    if (stockAuditActive.get(code) === task) stockAuditActive.delete(code);
  }
});
const activeIndicatorFilters = new Map<string, ReturnType<typeof filterIndicatorCandidates>>();
const indicatorFilterCache = new Map<string, { at: number; result: Awaited<ReturnType<typeof filterIndicatorCandidates>> }>();
app.post('/api/screener/custom', async (req, res) => {
  try {
    const mode = readScreenMode(req.body?.mode);
    const facets = mode === 'balanced' ? readFacets(req.body?.facets) : [];
    const query = parseIndicatorQuery(req.body?.expression);
    const baseFinish = req.body?.baseFinish;
    if (!Number.isSafeInteger(baseFinish) || baseFinish <= 0) return res.status(400).json({ error: '缺少原榜单的时间，不能核对自定义条件。' });
    const baseKey = mode + ':' + facets.sort().join(',') + ':' + baseFinish;
    const base = screenHistory.get(baseKey);
    if (!base || Date.now() - base.finish > 30 * 60_000) {
      return res.status(409).json({ error: '这份原榜单已过期。请先点「重新筛选」，再核对自定义条件。' });
    }
    const key = baseKey + ':' + query.key;
    const cached = indicatorFilterCache.get(key);
    if (cached && Date.now() - cached.at < 5 * 60_000) return res.json(cached.result);
    let task = activeIndicatorFilters.get(key);
    if (!task) {
      if (activeIndicatorFilters.size >= 3) return res.status(429).json({ error: '其他自定义核对正在运行，请稍后重试。' });
      task = filterIndicatorCandidates(base, query, loadIndicatorSeries(base, officialTencentBackup), AbortSignal.timeout(100_000));
      activeIndicatorFilters.set(key, task);
    }
    try {
      const result = await task;
      if (indicatorFilterCache.size >= 48) indicatorFilterCache.delete(indicatorFilterCache.keys().next().value!);
      indicatorFilterCache.set(key, { at: Date.now(), result });
      res.json(result);
    } catch {
      res.status(502).json({ error: '未能完成自定义核对，没有用未核验的股票替代。' });
    } finally {
      if (activeIndicatorFilters.get(key) === task) activeIndicatorFilters.delete(key);
    }
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '自定义条件无效。' });
  }
});


app.get('/api/tournament', (_req, res) => {
  res.json(tournament.getOverview());
});

app.post('/api/tournament/advance-month', (req, res) => {
  const period = String(req.body?.period ?? '5D') as HoldingPeriod;
  if (!HOLDING_PERIODS.includes(period)) {
    res.status(400).json({ error: '无效的周期参数' });
    return;
  }
  const bucket = tournament.finalizeMonth(period, true);
  res.json({ ok: true, bucket, overview: tournament.getOverview() });
});

app.post('/api/tournament/reset', async (_req, res) => {
  tournament.resetAll();
  await refreshTournamentPool();
  res.json({ ok: true, overview: tournament.getOverview() });
});

app.post('/api/tunnel/start', async (_req, res) => {
  const status = await tunnel.startTunnel();
  res.json(status);
});

app.post('/api/tunnel/stop', (_req, res) => {
  const status = tunnel.stopTunnel();
  res.json(status);
});

// 托管前端打包产物（带 hash 资源长缓存，安卓手机二次打开零流量秒加载）
const clientDist = path.join(PROJECT_ROOT, 'dist', 'client');
app.use(
  '/assets',
  express.static(path.join(clientDist, 'assets'), {
    maxAge: '365d',
    immutable: true
  })
);
app.use(express.static(clientDist, { maxAge: '5m' }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    next();
    return;
  }
  res.sendFile(path.join(clientDist, 'index.html'));
});

// HTTP + WebSocket 服务
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload: unknown) {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(raw);
    }
  }
}

wss.on('connection', async (ws) => {
  try {
    const snap = await buildDashboardSnapshot();
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'dashboard', data: snap }));
    }
  } catch {
    // ignore
  }
});

// 定时广播大盘与自选股行情（每 8 秒）
setInterval(async () => {
  if (wss.clients.size === 0) return;
  try {
    const snap = await buildDashboardSnapshot();
    broadcast({ type: 'dashboard', data: snap });
  } catch {
    // ignore
  }
}, 8000);

// 定时驱动后台赛马池（每 2 分钟）
setInterval(() => {
  void refreshTournamentPool();
}, 120_000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[A-Share Hub] 服务已启动: http://localhost:${PORT}`);
  void refreshTournamentPool();
});
