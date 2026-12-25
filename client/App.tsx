import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Check, Copy, Globe, Loader2, ListFilter, Power, Trophy, X } from 'lucide-react';
import {
  Candle,
  ChartInterval,
  DashboardSnapshot,
  GeneratedBundle,
  HoldingPeriod,
  StockQuote,
  TournamentOverview,
  TunnelStatus
} from '../shared/types';
import { ArenaPanel } from './components/ArenaPanel';
import { GaugesRow } from './components/GaugesRow';
import { HeaderBar } from './components/HeaderBar';
import { KlinePanel } from './components/KlinePanel';
import { StrategyGrid } from './components/StrategyGrid';
import { StockScreenerPanel } from './components/StockScreenerPanel';
import {
  advanceMonthRound,
  fetchCandles,
  fetchDashboard,
  fetchTournament,
  generateStrategies,
  isStandaloneNative,
  resetTournament,
  startTunnel,
  stopTunnel
} from './lib/api';

export default function App() {
  const [activeTab, setActiveTab] = useState<'workbench' | 'screen' | 'arena'>('workbench');
  const [selectedCode, setSelectedCode] = useState<string>('600519');
  const [chartInterval, setChartInterval] = useState<ChartInterval>('1D');
  const [selectedPeriod, setSelectedPeriod] = useState<HoldingPeriod>('5D');

  const [dashboard, setDashboard] = useState<DashboardSnapshot | null>(null);
  const [activeQuote, setActiveQuote] = useState<StockQuote | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [bundle, setBundle] = useState<GeneratedBundle | null>(null);
  const [tournament, setTournament] = useState<TournamentOverview | null>(null);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tunnelModalOpen, setTunnelModalOpen] = useState(false);
  const [tunnelLoading, setTunnelLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const handleGenerate = useCallback(async (code: string) => {
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await generateStrategies(code);
      const boardReminder = `${res.quote.boardCn}涨跌停 ±${res.quote.limitPct}% · T+1 今日买入次日方可卖出，`;
      setBundle({
        ...res,
        cards: res.cards.map(card => ({
          ...card,
          t1WarningCn: card.t1WarningCn.startsWith(boardReminder)
            ? card.t1WarningCn.slice(boardReminder.length)
            : card.t1WarningCn
        }))
      });
      setActiveQuote(res.quote);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成策略失败，请检查股票代码');
    } finally {
      setGenerating(false);
    }
  }, []);

  // 初始化大盘仪表盘 + WebSocket 实时推送
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;

    void fetchDashboard().then((snap) => {
      if (alive) setDashboard(snap);
    });

    // 安卓独立 App 模式：直接定时轮询国内实时行情，不连本地 WebSocket
    if (isStandaloneNative()) {
      const timer = setInterval(() => {
        void fetchDashboard().then((snap) => {
          if (alive) setDashboard(snap);
        });
      }, 12_000);
      return () => {
        alive = false;
        clearInterval(timer);
      };
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'dashboard' && msg.data) {
            setDashboard(msg.data as DashboardSnapshot);
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (alive) setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      alive = false;
      ws?.close();
    };
  }, []);

  // 切换股票或 K 线周期时刷新前复权 K 线
  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchCandles(selectedCode, chartInterval).then((res) => {
        if (!alive) return;
        setCandles(res.candles);
        if (res.quote) setActiveQuote(res.quote);
      });
    };
    load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [selectedCode, chartInterval]);

  // 切换股票时自动生成 7 周期策略
  useEffect(() => {
    void handleGenerate(selectedCode);
  }, [selectedCode, handleGenerate]);

  // 切换到第二页「策略赛马场」时拉取战况
  useEffect(() => {
    if (activeTab !== 'arena') return;
    let alive = true;
    const load = () => {
      void fetchTournament().then((data) => {
        if (alive) setTournament(data);
      });
    };
    load();
    const timer = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeTab]);

  const handleToggleTunnel = async (enable: boolean) => {
    setTunnelLoading(true);
    try {
      const status: TunnelStatus = enable ? await startTunnel() : await stopTunnel();
      setDashboard((prev) => (prev ? { ...prev, tunnel: status } : prev));
    } finally {
      setTunnelLoading(false);
    }
  };

  const copyText = (url: string) => {
    void navigator.clipboard.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 1600);
  };

  if (!dashboard) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#090D16] text-slate-300">
        <Loader2 className="h-8 w-8 animate-spin text-rose-400" />
        <p className="text-sm font-medium">正在连接行情…</p>
      </div>
    );
  }

  const workbenchCards = bundle?.cards.filter(({ period }) => period !== '1D' && period !== '3D') ?? [];
  const activeCard = workbenchCards.find((c) => c.period === selectedPeriod) ?? workbenchCards[0] ?? null;

  return (
    <div className="min-h-screen bg-[#090D16] pb-20 text-slate-100 md:pb-6">
      <HeaderBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        selectedCode={selectedCode}
        onSelectStock={(code) => {
          setSelectedCode(code);
          setActiveTab('workbench');
        }}
        watchlist={dashboard.watchlist}
        feedConnected={dashboard.feedConnected}
        tunnel={dashboard.tunnel}
        onOpenTunnelModal={() => setTunnelModalOpen(true)}
      />

      <main className="mx-auto mt-3 max-w-[1480px] space-y-3 px-2.5 sm:px-5">
        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        <StockScreenerPanel active={activeTab === 'screen'} onSelectStock={(code) => {
          setSelectedCode(code);
          setActiveTab('workbench');
        }} />

        {activeTab === 'workbench' ? (
          <>
            <section className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              <div className="lg:col-span-7 xl:col-span-8">
                <KlinePanel
                  quote={activeQuote}
                  interval={chartInterval}
                  onIntervalChange={setChartInterval}
                  candles={candles}
                  activeCard={activeCard}
                />
              </div>

              <div className="order-first lg:order-none lg:col-span-5 xl:col-span-4">
                <StrategyGrid
                  stockName={activeQuote?.name ?? bundle?.name ?? '加载中'}
                  stockCode={selectedCode}
                  overallAction={bundle?.overallAction}
                  overallActionCn={bundle?.overallActionCn}
                  overallSummaryCn={bundle?.overallSummaryCn}
                  onGenerate={() => void handleGenerate(selectedCode)}
                  loading={generating}
                  cards={workbenchCards}
                  selectedPeriod={selectedPeriod}
                  onSelectPeriod={setSelectedPeriod}
                  lastGeneratedAt={bundle?.generatedAt}
                />
              </div>
            </section>

            <GaugesRow market={dashboard.market} technical={bundle?.technical ?? null} />

            <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-900/40 px-4 py-2 text-[11px] text-slate-400">
              <span>
                模拟成交{' '}
                <strong className="tabular-nums text-slate-200">
                  {dashboard.tournamentSummary.totalSimulatedTrades}
                </strong>{' '}
                笔 · 已结算{' '}
                <strong className="tabular-nums text-slate-200">
                  {dashboard.tournamentSummary.totalMonthsCompleted}
                </strong>{' '}
                个月 · 已淘汰{' '}
                <strong className="tabular-nums text-rose-300">
                  {dashboard.tournamentSummary.totalEliminations}
                </strong>{' '}
                次
              </span>
              <span className="text-slate-500">
                T+1 · 纯做多 · 无杠杆 · 模拟研究
              </span>
            </footer>
          </>
        ) : activeTab === 'arena' ? (
          <ArenaPanel
            overview={tournament}
            onAdvanceMonth={async (period) => {
              const res = await advanceMonthRound(period);
              setTournament(res.overview);
            }}
            onResetAll={async () => {
              const res = await resetTournament();
              setTournament(res.overview);
            }}
          />
        ) : null}
      </main>

      {/* 临时公网网址弹窗（仅电脑网页模式） */}
      {!isStandaloneNative() && tunnelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#111827] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Globe className="h-5 w-5 text-rose-400" />
                访问地址与一键生成临时公网网址
              </h2>
              <button
                type="button"
                onClick={() => setTunnelModalOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-slate-400">本机电脑打开</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="text-sm font-semibold text-rose-300">{dashboard.tunnel.localUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText(dashboard.tunnel.localUrl)}
                    className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:border-rose-400"
                  >
                    {copiedUrl === dashboard.tunnel.localUrl ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {dashboard.tunnel.lanUrls.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                  <div className="text-slate-400">同 Wi-Fi 手机/平板直接打开</div>
                  <div className="mt-1 space-y-1.5">
                    {dashboard.tunnel.lanUrls.map((u) => (
                      <div key={u} className="flex items-center justify-between gap-2">
                        <code className="text-sm font-semibold text-amber-300">{u}</code>
                        <button
                          type="button"
                          onClick={() => copyText(u)}
                          className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:border-amber-400"
                        >
                          {copiedUrl === u ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-rose-200">出门手机 5G 临时公网网址</span>
                  {dashboard.tunnel.active && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      运行中
                    </span>
                  )}
                </div>

                {dashboard.tunnel.publicUrl ? (
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2">
                    <a
                      href={dashboard.tunnel.publicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate text-sm font-bold text-emerald-300 underline"
                    >
                      {dashboard.tunnel.publicUrl}
                    </a>
                    <button
                      type="button"
                      onClick={() => copyText(dashboard.tunnel.publicUrl!)}
                      className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-emerald-200 hover:bg-emerald-500/25"
                    >
                      {copiedUrl === dashboard.tunnel.publicUrl ? '已复制' : '复制'}
                    </button>
                  </div>
                ) : (
                <p className="mt-1.5 text-slate-400">
                  自动优先调用国内无 VPN 高速节点（<strong className="text-amber-300">cpolar</strong>，若本机已安装）；未安装时自动兜底免注册临时公网网址。
                </p>
                )}

                {dashboard.tunnel.error && (
                  <p className="mt-2 text-rose-400">{dashboard.tunnel.error}</p>
                )}

                <div className="mt-3 flex items-center gap-2">
                  {!dashboard.tunnel.active ? (
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => void handleToggleTunnel(true)}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-rose-400 disabled:opacity-60"
                    >
                      {tunnelLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Globe className="h-4 w-4" />
                      )}
                      {tunnelLoading ? '正在生成临时公网网址...' : '一键生成临时公网网址'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => void handleToggleTunnel(false)}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-bold text-rose-300 transition hover:bg-rose-500/25"
                    >
                      <Power className="h-4 w-4" />
                      关闭临时公网网址
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* 手机端底部固定导航栏（安卓单手大拇指直达） */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-slate-800 bg-[#0B1120]/95 px-2 py-2 backdrop-blur-md md:hidden">
        <button
          type="button"
          onClick={() => setActiveTab('workbench')}
          className={`flex flex-1 flex-col items-center gap-0.5 text-[11px] font-bold ${
            activeTab === 'workbench' ? 'text-teal-300' : 'text-slate-400'
          }`}
        >
          <Activity className="h-[18px] w-[18px]" />
          策略工作台
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('screen')}
          aria-current={activeTab === 'screen' ? 'page' : undefined}
          className={`flex flex-1 flex-col items-center gap-0.5 text-[11px] font-bold ${activeTab === 'screen' ? 'text-teal-300' : 'text-slate-400'}`}
        >
          <ListFilter className="h-[18px] w-[18px]" />
          选股
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('arena')}
          className={`flex flex-1 flex-col items-center gap-0.5 text-[11px] font-bold ${
            activeTab === 'arena' ? 'text-teal-300' : 'text-slate-400'
          }`}
        >
          <Trophy className="h-[18px] w-[18px]" />
          策略赛马场
        </button>
      </nav>
    </div>
  );
}
