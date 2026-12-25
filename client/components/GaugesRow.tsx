import React from 'react';
import { Flame, Gauge, Newspaper } from 'lucide-react';
import { MarketOverview, TechnicalSummary } from '../../shared/types';

interface Props {
  market: MarketOverview;
  technical: TechnicalSummary | null;
}

const SemiGauge: React.FC<{ value: number; color: string; label: string }> = ({
  value,
  color,
  label
}) => {
  const clamped = Math.max(0, Math.min(100, value));
  const angle = -90 + (clamped / 100) * 180;
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 180 102" className="h-24 w-44">
        <path
          d="M 18 90 A 72 72 0 0 1 162 90"
          fill="none"
          stroke="#1E293B"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d="M 18 90 A 72 72 0 0 1 162 90"
          fill="none"
          stroke={color}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${(clamped / 100) * 226.2} 226.2`}
        />
        <g transform={`translate(90,90) rotate(${angle})`}>
          <line x1="0" y1="0" x2="0" y2="-56" stroke="#F8FAFC" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="0" cy="0" r="4.5" fill="#F8FAFC" />
        </g>
        <text
          x="90"
          y="78"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="22"
          fontWeight="900"
          fontFamily="monospace"
        >
          {clamped}
        </text>
      </svg>
      <div className="-mt-1 text-xs font-bold text-slate-200">{label}</div>
    </div>
  );
};

export const GaugesRow: React.FC<Props> = ({ market, technical }) => {
  const s = market.sentiment;
  const totalStocks = Math.max(1, s.upCount + s.downCount + s.flatCount);
  const upWidth = (s.upCount / totalStocks) * 100;
  const downWidth = (s.downCount / totalStocks) * 100;

  const sentimentColor =
    s.score >= 60 ? '#F43F5E' : s.score <= 40 ? '#10B981' : '#F59E0B';
  const techScore = technical?.score ?? 50;
  const techColor =
    techScore >= 60 ? '#F43F5E' : techScore <= 40 ? '#10B981' : '#F59E0B';

  return (
    <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {/* 1. A 股大盘情绪温度计 */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-extrabold text-white">
            <Flame className="h-4 w-4 text-rose-400" />
            A 股大盘情绪温度计
          </h2>
          <span className="tabular-nums text-[11px] font-semibold text-amber-300">
            两市成交 ≈ {s.totalAmountYi} 亿
          </span>
        </div>

        <div className="mt-1 flex items-center justify-around gap-2">
          <SemiGauge value={s.score} color={sentimentColor} label={s.labelCn} />
          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">上涨家数</span>
              <span className="tabular-nums font-bold text-rose-400">{s.upCount} 家</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">下跌家数</span>
              <span className="tabular-nums font-bold text-emerald-400">{s.downCount} 家</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">涨停 / 跌停</span>
              <span className="tabular-nums font-bold">
                <span className="text-rose-400">{s.limitUpCount}</span> /{' '}
                <span className="text-emerald-400">{s.limitDownCount}</span>
              </span>
            </div>
          </div>
        </div>

        {/* 涨跌家数进度条 */}
        <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-slate-800">
          <div style={{ width: `${upWidth}%` }} className="bg-rose-500" />
          <div style={{ width: `${Math.max(0, 100 - upWidth - downWidth)}%` }} className="bg-slate-600" />
          <div style={{ width: `${downWidth}%` }} className="bg-emerald-500" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{market.oneLinerCn}</p>
      </div>

      {/* 2. 个股常用技术指标综合表 */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-extrabold text-white">
            <Gauge className="h-4 w-4 text-cyan-400" />
            个股常用技术指标仪表盘
          </h2>
          {technical && (
            <span className="text-[11px] text-slate-400">
              看多 <strong className="text-rose-400">{technical.buyCount}</strong> · 中性{' '}
              <strong className="text-slate-300">{technical.neutralCount}</strong> · 偏空{' '}
              <strong className="text-emerald-400">{technical.sellCount}</strong>
            </span>
          )}
        </div>

        {technical ? (
          <>
            <div className="mt-1 flex items-center justify-around">
              <SemiGauge value={technical.score} color={techColor} label={technical.ratingCn} />
              <div className="space-y-1.5 text-[11px]">
                <div className="rounded-lg bg-slate-900/80 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">均线形态</div>
                  <div className="font-bold text-slate-100">{technical.maAlignmentCn}</div>
                </div>
                <div className="rounded-lg bg-slate-900/80 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">光大 RSRS 择时分</div>
                  <div
                    className={`tabular-nums font-bold ${
                      technical.rsrsScore >= 0.4
                        ? 'text-rose-400'
                        : technical.rsrsScore <= -0.4
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {technical.rsrsScore >= 0 ? '+' : ''}
                    {technical.rsrsScore.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10px]">
              {technical.lights.slice(0, 6).map((l) => (
                <div
                  key={l.name}
                  className="flex items-center justify-between rounded-lg bg-slate-900/75 px-2 py-1"
                >
                  <span className="truncate font-semibold text-slate-300">{l.name}</span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-bold ${
                      l.status === 'BUY'
                        ? 'bg-rose-500/20 text-rose-300'
                        : l.status === 'SELL'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-700/70 text-slate-300'
                    }`}
                  >
                    {l.status === 'BUY' ? '看多' : l.status === 'SELL' ? '回避' : '中性'}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="flex h-40 items-center justify-center text-xs text-slate-500">
            正在计算技术指标...
          </div>
        )}
      </div>

      {/* 3. 四大指数盘面 + A 股实时快讯 */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-extrabold text-white">
            <Newspaper className="h-4 w-4 text-amber-400" />
            核心指数与 A 股快讯
          </h2>
          <span className="text-[10px] text-slate-400">{market.news.summaryCn}</span>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {market.indices.map((idx) => {
            const up = idx.changePct >= 0;
            return (
              <div
                key={idx.code}
                className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/75 px-2.5 py-1.5 text-[11px]"
              >
                <span className="font-semibold text-slate-300">{idx.name}</span>
                <div className="text-right tabular-nums">
                  <div className={`font-bold ${up ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {idx.last.toFixed(2)}
                  </div>
                  <div className={`text-[10px] ${up ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {up ? '+' : ''}
                    {idx.changePct.toFixed(2)}%
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-2.5 max-h-32 space-y-1.5 overflow-y-auto pr-0.5 text-[11px]">
          {market.news.items.slice(0, 5).map((n, i) => (
            <a
              key={i}
              href={n.link}
              target="_blank"
              rel="noreferrer"
              className="flex items-start justify-between gap-2 rounded-lg bg-slate-900/60 px-2 py-1.5 transition hover:bg-slate-800/80"
            >
              <span className="line-clamp-1 text-slate-300">{n.title}</span>
              <span
                className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-bold ${
                  n.sentiment === 'BULLISH'
                    ? 'bg-rose-500/20 text-rose-300'
                    : n.sentiment === 'BEARISH'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-700/70 text-slate-400'
                }`}
              >
                {n.source}
              </span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
};
