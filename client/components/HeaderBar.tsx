import React, { useEffect, useRef, useState } from 'react';
import { Activity, Globe, ListFilter, Search, Trophy, TrendingUp } from 'lucide-react';
import { StockQuote, StockSearchItem, TunnelStatus } from '../../shared/types';
import { searchStocks, isStandaloneNative } from '../lib/api';

interface Props {
  activeTab: 'workbench' | 'screen' | 'arena';
  onTabChange: (tab: 'workbench' | 'screen' | 'arena') => void;
  selectedCode: string;
  onSelectStock: (code: string) => void;
  watchlist: StockQuote[];
  feedConnected: boolean;
  tunnel: TunnelStatus;
  onOpenTunnelModal: () => void;
}

export const HeaderBar: React.FC<Props> = ({
  activeTab,
  onTabChange,
  selectedCode,
  onSelectStock,
  watchlist,
  feedConnected,
  tunnel,
  onOpenTunnelModal
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StockSearchItem[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const standalone = isStandaloneNative();

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      void searchStocks(query).then((items) => {
        if (alive) setResults(items);
      });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const pickStock = (code: string) => {
    onSelectStock(code);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const cleaned = query.replace(/[^0-9]/g, '');
      if (cleaned.length === 6) {
        pickStock(cleaned);
      } else if (results.length > 0) {
        pickStock(results[0].code);
      }
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0B1120]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5 sm:py-2.5">
        {/* 左侧品牌 + 页面切换（手机端底部已有导航栏，顶部精简省空间） */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-400/15 text-teal-300">
              <TrendingUp className="h-[18px] w-[18px]" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight text-white">
                隆神策略
              </div>
            </div>
          </div>

          <nav className="ml-1 hidden items-center rounded-lg border border-slate-800 bg-slate-900/80 p-0.5 text-xs md:flex">
            <button
              type="button"
              onClick={() => onTabChange('workbench')}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                activeTab === 'workbench'
                  ? 'bg-teal-400 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              策略工作台
            </button>
            <button
              type="button"
              onClick={() => onTabChange('screen')}
              aria-current={activeTab === 'screen' ? 'page' : undefined}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${activeTab === 'screen' ? 'bg-teal-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
            >
              <ListFilter className="h-3.5 w-3.5" />
              选股
            </button>

            <button
              type="button"
              onClick={() => onTabChange('arena')}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                activeTab === 'arena'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              策略赛马场
            </button>
          </nav>
        </div>

        {/* 中间股票代码/简称搜索框 */}
        {activeTab !== 'screen' && (
          <div ref={boxRef} className="relative order-last w-full md:order-none md:w-64">
            <div className="flex items-center rounded-lg border border-slate-700/90 bg-slate-900/90 px-2.5 py-1.5 focus-within:border-rose-400">
              <Search className="mr-2 h-4 w-4 shrink-0 text-slate-400" />
              <input
                type="text"
                value={query}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
                onKeyDown={handleKeyDown}
                aria-label="搜索股票" placeholder="股票名称或代码"
                className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none"
              />
            </div>

            {open && results.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-[#111827] p-1 shadow-2xl">
                {results.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => pickStock(item.code)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-slate-800"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-rose-300">{item.code}</span>
                      <span className="font-medium text-slate-100">{item.name}</span>
                    </div>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {item.boardCn} ±{item.limitPct}%
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 右侧状态 + 公网网址（手机独立 App 只显示直连状态） */}
        <div className="flex items-center gap-2">
          <div
            className={`items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-[11px] ${
              'flex'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                feedConnected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
              }`}
            />
            <span className="text-slate-300">
              {feedConnected ? '行情已连' : '连接中'}
            </span>
          </div>

          {!standalone && (
            <button
              type="button"
              aria-label="手机访问地址" title="手机访问地址" onClick={onOpenTunnelModal}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                tunnel.active
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-rose-400/60'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{tunnel.active ? '公网已开启' : '手机公网网址'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 热门自选快捷条（单行横向滑动，一秒切换） */}
      {activeTab !== 'screen' && watchlist.length > 0 && (
        <div className="border-t border-slate-800/60 bg-[#090D16]/70">
          <div className="mx-auto flex max-w-[1480px] flex-nowrap items-center gap-1.5 overflow-x-auto px-3 py-1.5 sm:px-5">
            {watchlist.map((w) => {
              const isSelected = w.code === selectedCode;
              const isUp = w.changePct >= 0;
              return (
                <button
                  key={w.code}
                  type="button"
                  onClick={() => onSelectStock(w.code)}
                  className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition ${
                    isSelected
                      ? 'border-teal-400/60 bg-teal-400/10 text-teal-200'
                      : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className="font-medium">{w.name}</span>
                  <span className="hidden font-mono text-[10px] text-slate-400 md:inline">{w.code}</span>
                  <span className={`tabular-nums font-semibold ${isUp ? 'text-rose-400' : 'text-emerald-400'}`}>
                    <span className="hidden md:inline">{w.last.toFixed(2)} </span>{isUp ? '+' : ''}
                    {w.changePct.toFixed(2)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
};
