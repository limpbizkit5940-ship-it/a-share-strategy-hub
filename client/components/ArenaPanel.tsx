import React, { useState } from 'react';
import { Calendar, FastForward, RotateCcw, ShieldAlert, Skull, Trophy } from 'lucide-react';
import { HOLDING_PERIOD_META, HOLDING_PERIODS, HoldingPeriod, TournamentOverview } from '../../shared/types';

interface Props {
  overview: TournamentOverview | null;
  onAdvanceMonth: (period: HoldingPeriod) => Promise<void>;
  onResetAll: () => Promise<void>;
}

export const ArenaPanel: React.FC<Props> = ({ overview, onAdvanceMonth, onResetAll }) => {
  const [selectedPeriod, setSelectedPeriod] = useState<HoldingPeriod>('5D');
  const [busy, setBusy] = useState(false);

  if (!overview) {
    return (
      <div className="flex h-64 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/60 text-sm text-slate-400">
        正在加载 16 套 A 股冠军策略赛马场数据...
      </div>
    );
  }

  const bucket = overview.buckets.find((b) => b.period === selectedPeriod) ?? overview.buckets[0];

  const handleAdvance = async () => {
    setBusy(true);
    try {
      await onAdvanceMonth(bucket.period);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('确认重置所有 7 个周期的模拟盘与年度淘汰记录吗？')) return;
    setBusy(true);
    try {
      await onResetAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* 顶部赛制说明与周期切换 */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
              <Trophy className="h-5 w-5 text-amber-400" />
              16 套 A 股冠军策略赛马场（月度记垫底 · 年底真淘汰）
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              规则：纯做多 T+1 无杠杆模拟盘。每 <strong className="text-amber-300">1 个月</strong>{' '}
              结算一次并记住当月<strong className="text-rose-300">最后一名</strong>（记 1 张月度黄牌）；
              满 <strong className="text-amber-300">12 个月（到年底）</strong> 时，将全年当最后一名次数
              <strong className="text-rose-400">最多</strong>的策略正式淘汰出局！
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAdvance()}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              <FastForward className="h-3.5 w-3.5" />
              手动推进 1 个月（结算本月）
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReset()}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-rose-500/60 hover:text-rose-300 disabled:opacity-60"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置赛马
            </button>
          </div>
        </div>

        {/* 7 周期切换 Tabs */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {HOLDING_PERIODS.map((p) => {
            const b = overview.buckets.find((x) => x.period === p);
            const active = p === bucket.period;
            return (
              <button
                key={p}
                type="button"
                onClick={() => setSelectedPeriod(p)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>{HOLDING_PERIOD_META[p].label}</span>
                <span className="text-[10px] font-normal opacity-80">
                  ({b?.activeCount ?? 16}活/{b?.eliminatedCount ?? 0}淘)
                </span>
              </button>
            );
          })}
        </div>

        {/* 当前年度进度条 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-amber-400" />
            <span className="font-bold text-white">
              {bucket.periodLabel}池 · 第 {bucket.yearCycle} 年度 · 当前第{' '}
              <span className="text-amber-300">{bucket.monthRound}</span> / {bucket.monthsPerYear} 个月
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
            <span>
              当前领跑冠军：<strong className="text-amber-300">{bucket.championStrategyName}</strong>
            </span>
            <span>
              存活 <strong className="text-emerald-400">{bucket.activeCount}</strong> / 已淘汰{' '}
              <strong className="text-rose-400">{bucket.eliminatedCount}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 手机端专属：16 套策略紧凑卡片列表（免左右滑表） */}
      <div className="space-y-2 md:hidden">
        {bucket.strategies.map((s, idx) => {
          const elim = s.status === 'ELIMINATED';
          return (
            <div
              key={s.strategyId}
              className={`rounded-xl border p-3 text-xs ${
                elim
                  ? 'border-slate-800 bg-slate-950/70 opacity-55'
                  : idx === 0
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-slate-800 bg-[#0F172A]/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {elim ? (
                    <Skull className="h-4 w-4 shrink-0 text-slate-500" />
                  ) : idx === 0 ? (
                    <span className="shrink-0 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-black text-slate-950">
                      #1 冠军
                    </span>
                  ) : (
                    <span className="shrink-0 font-mono font-bold text-slate-400">#{idx + 1}</span>
                  )}
                  <span className={`truncate font-bold ${elim ? 'line-through text-slate-500' : 'text-white'}`}>
                    {s.strategyName}
                  </span>
                </div>
                {s.monthlyBottomStrikes > 0 ? (
                  <span className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-black text-amber-300">
                    🟨 × {s.monthlyBottomStrikes}
                  </span>
                ) : (
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {elim ? `第${s.eliminatedAtYear}年底淘汰` : '0黄牌'}
                  </span>
                )}
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                <div className="rounded-lg bg-slate-950/70 px-2 py-1">
                  <div className="text-[9px] text-slate-500">累计收益</div>
                  <div className={`font-bold ${s.totalPnlPct >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {s.totalPnlPct >= 0 ? '+' : ''}
                    {s.totalPnlPct.toFixed(2)}%
                  </div>
                </div>
                <div className="rounded-lg bg-slate-950/70 px-2 py-1">
                  <div className="text-[9px] text-slate-500">本月收益</div>
                  <div className={`font-bold ${s.currentMonthPnlPct >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {s.currentMonthPnlPct >= 0 ? '+' : ''}
                    {s.currentMonthPnlPct.toFixed(2)}%
                  </div>
                </div>
                <div className="rounded-lg bg-slate-950/70 px-2 py-1">
                  <div className="text-[9px] text-slate-500">胜率 / 笔数</div>
                  <div className="font-bold text-slate-200">
                    {s.winRate.toFixed(0)}% ({s.tradesCount})
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 电脑端：16 套策略排名主表 */}
      <div className="hidden overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 shadow-xl md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/80 text-[11px] text-slate-400">
              <tr>
                <th className="px-3 py-2.5">排名</th>
                <th className="px-3 py-2.5">策略名称 / GitHub 来源</th>
                <th className="px-3 py-2.5">风格</th>
                <th className="px-3 py-2.5">状态</th>
                <th className="px-3 py-2.5 text-right">累计收益</th>
                <th className="px-3 py-2.5 text-right">本月收益</th>
                <th className="px-3 py-2.5 text-right">胜率</th>
                <th className="px-3 py-2.5 text-right">最大回撤</th>
                <th className="px-3 py-2.5 text-center">本年垫底(黄牌)</th>
                <th className="px-3 py-2.5">当前模拟持仓</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              {bucket.strategies.map((s, idx) => {
                const elim = s.status === 'ELIMINATED';
                return (
                  <tr
                    key={s.strategyId}
                    className={`${
                      elim
                        ? 'bg-slate-950/70 opacity-50'
                        : idx === 0
                          ? 'bg-amber-500/10'
                          : 'hover:bg-slate-900/70'
                    }`}
                  >
                    <td className="px-3 py-2 font-bold">
                      {elim ? (
                        <Skull className="h-4 w-4 text-slate-500" />
                      ) : idx === 0 ? (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-black text-slate-950">
                          #1 冠军
                        </span>
                      ) : (
                        <span className="text-slate-400">#{idx + 1}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className={`font-bold ${elim ? 'line-through text-slate-500' : 'text-slate-100'}`}>
                        {s.strategyName}
                      </div>
                      <div className="text-[10px] text-slate-500">{s.sourceRepo}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {s.styleTag}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {elim ? (
                        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                          第{s.eliminatedAtYear}年底淘汰
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          存活赛马中
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-bold ${
                        s.totalPnlPct >= 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {s.totalPnlPct >= 0 ? '+' : ''}
                      {s.totalPnlPct.toFixed(2)}%
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${
                        s.currentMonthPnlPct >= 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {s.currentMonthPnlPct >= 0 ? '+' : ''}
                      {s.currentMonthPnlPct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-2 text-right text-slate-300">
                      {s.winRate.toFixed(1)}% ({s.tradesCount}笔)
                    </td>
                    <td className="px-3 py-2 text-right text-emerald-300">
                      -{s.maxDrawdownPct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-2 text-center">
                      {s.monthlyBottomStrikes > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-black text-amber-300">
                          🟨 × {s.monthlyBottomStrikes}
                        </span>
                      ) : (
                        <span className="text-slate-600">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      {s.openPosition ? (
                        <span className="text-slate-300">
                          {s.openPosition.stockName}{' '}
                          <span
                            className={
                              s.openPosition.unrealizedPnlPct >= 0 ? 'text-rose-400' : 'text-emerald-400'
                            }
                          >
                            ({s.openPosition.unrealizedPnlPct >= 0 ? '+' : ''}
                            {s.openPosition.unrealizedPnlPct.toFixed(2)}%)
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-500">空仓待机</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 底部两栏：月度垫底记录 + 年底淘汰榜 */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5">
          <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
            <ShieldAlert className="h-4 w-4" />
            月度结算记录（每月记最后一名黄牌）
          </h3>
          {bucket.recentMonthlyHistory.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              尚未完成首个自然月结算，可点击上方「手动推进 1 个月」立刻体验月度记垫底与年底淘汰机制。
            </p>
          ) : (
            <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-[11px]">
              {bucket.recentMonthlyHistory.map((h, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between rounded-lg bg-slate-900/80 px-2.5 py-1.5"
                >
                  <span className="font-semibold text-slate-300">
                    第{h.yearCycle}年 第{h.monthRound}月
                  </span>
                  <span className="text-amber-300">冠军: {h.topStrategyName}</span>
                  <span className="text-rose-300">
                    🟨 垫底: {h.bottomStrategyName} ({h.bottomMonthPnlPct.toFixed(2)}%)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5">
          <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-rose-400">
            <Skull className="h-4 w-4" />
            年底正式淘汰记录（全年垫底次数最多者出局）
          </h3>
          {bucket.eliminationLog.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              当前处于第 {bucket.yearCycle} 年度第 {bucket.monthRound}/12 个月，满 12 个月年底自动淘汰全年垫底最多次的策略。
            </p>
          ) : (
            <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-[11px]">
              {bucket.eliminationLog.map((e, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
                >
                  <div className="font-bold">
                    第 {e.yearCycle} 年度淘汰：{e.eliminatedStrategyName}（全年垫底 {e.bottomCountInYear} 次）
                  </div>
                  <div className="mt-0.5 text-[10px] text-rose-300/80">{e.reasonCn}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
