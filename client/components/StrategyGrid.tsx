import React from 'react';
import { Loader2, Sparkles, Trophy } from 'lucide-react';
import { AShareAction, HoldingPeriod, StrategySignalCard } from '../../shared/types';

interface Props {
  stockName: string;
  stockCode: string;
  overallAction?: AShareAction;
  overallActionCn?: string;
  overallSummaryCn?: string;
  onGenerate: () => void;
  loading: boolean;
  cards: StrategySignalCard[];
  selectedPeriod: HoldingPeriod;
  onSelectPeriod: (p: HoldingPeriod) => void;
  lastGeneratedAt?: number;
}

function actionStyle(action: AShareAction): { badge: string; border: string } {
  switch (action) {
    case 'STRONG_BUY':
      return {
        badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        border: 'border-rose-500/40'
      };
    case 'BUY':
      return {
        badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        border: 'border-amber-500/35'
      };
    case 'AVOID':
    case 'REDUCE':
      return {
        badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        border: 'border-emerald-500/35'
      };
    default:
      return {
        badge: 'bg-slate-700/60 text-slate-300 border-slate-600/60',
        border: 'border-slate-700/80'
      };
  }
}

export const StrategyGrid: React.FC<Props> = ({
  stockName,
  stockCode,
  overallAction,
  overallActionCn,
  onGenerate,
  loading,
  cards,
  selectedPeriod,
  onSelectPeriod,
  lastGeneratedAt
}) => {
  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3 shadow-xl">
      {/* 顶部标题与一键生成按钮 */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-extrabold text-white">
              {stockName} ({stockCode})
            </span>
            {overallAction && overallActionCn && (
              <span
                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                  actionStyle(overallAction).badge
                }`}
              >
                {overallActionCn.split(' · ')[0]}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            7 周期纯做多点位 · 点击卡片联动左侧 K 线画线
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onGenerate}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-500 to-amber-500 px-3 py-1.5 text-xs font-extrabold text-white shadow-md shadow-rose-500/20 transition hover:brightness-110 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          一键生成策略
        </button>
      </div>

      {/* 手机端专属：7 周期横滑胶囊 + 当前周期大号清晰卡片（单手大拇指秒切） */}
      {(() => {
        const active = cards.find((c) => c.period === selectedPeriod) ?? cards[0];
        if (!active) return null;
        const st = actionStyle(active.action);
        return (
          <div className="mt-2.5 lg:hidden">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
              {cards.map((c) => {
                const isSel = c.period === active.period;
                return (
                  <button
                    key={c.period}
                    type="button"
                    onClick={() => onSelectPeriod(c.period)}
                    className={`shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
                      isSel
                        ? 'border-rose-400 bg-rose-500 text-white shadow-sm'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    {c.periodLabel}
                  </button>
                );
              })}
            </div>

            <div className={`mt-1.5 rounded-xl border p-3 ${st.border} bg-slate-900/90`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded-md border px-2 py-0.5 text-xs font-extrabold ${st.badge}`}>
                  {active.actionCn}
                </span>
                <span className="text-xs font-extrabold text-amber-300">{active.positionLabelCn}</span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="rounded-lg bg-slate-950/80 p-2">
                  <div className="text-[10px] text-slate-400">建议进场低吸区</div>
                  <div className="mt-0.5 text-sm font-black text-amber-300">
                    ¥{active.entryZoneLow.toFixed(2)} ~ {active.entryZoneHigh.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-950/80 p-2">
                  <div className="text-[10px] text-slate-400">防守止损位</div>
                  <div className="mt-0.5 text-sm font-black text-emerald-400">
                    ¥{active.stopLoss.toFixed(2)} (-{active.stopLossPct.toFixed(1)}%)
                  </div>
                </div>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-[11px] tabular-nums">
                {active.takeProfits.map((tp) => (
                  <div key={tp.label} className="rounded-lg bg-slate-950/80 px-1.5 py-1.5">
                    <div className="text-[10px] text-slate-400">出场 {tp.label}</div>
                    <div className="font-black text-rose-400">¥{tp.price.toFixed(2)}</div>
                    <div className="text-[9px] text-rose-300/80">+{tp.pct.toFixed(1)}%</div>
                  </div>
                ))}
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1 truncate">
                  <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">{active.championStrategyName}</span>
                </span>
                <span className="shrink-0 tabular-nums">胜率 {active.championWinRate}%</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-amber-300/90">{active.t1WarningCn}</p>
            </div>
          </div>
        );
      })()}

      {/* 电脑端：7 周期紧凑卡片竖排全览 */}
      <div className="mt-2 hidden flex-1 space-y-1.5 overflow-y-auto pr-0.5 lg:block">
        {cards.map((c) => {
          const isSelected = c.period === selectedPeriod;
          const st = actionStyle(c.action);
          return (
            <button
              key={c.period}
              type="button"
              onClick={() => onSelectPeriod(c.period)}
              className={`w-full cursor-pointer rounded-xl border p-2 text-left transition ${
                isSelected
                  ? 'border-rose-400 bg-rose-500/10 shadow-[0_0_12px_rgba(244,63,94,0.16)]'
                  : `${st.border} bg-slate-900/75 hover:bg-slate-900`
              }`}
            >
              {/* 第一行：周期 + 方向 + 仓位 */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-black text-white">
                    {c.periodLabel}
                  </span>
                  <span className="text-[10px] text-slate-400">{c.periodSubLabel}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${st.badge}`}>
                    {c.actionCn.split(' · ')[0]}
                  </span>
                </div>
                <span className="text-[10px] font-bold text-amber-300">{c.positionLabelCn}</span>
              </div>

              {/* 第二行：进场区 + 止损 + 出场目标位 */}
              <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-[10px] tabular-nums">
                <div className="rounded bg-slate-950/70 px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">进场低吸区</div>
                  <div className="font-bold text-amber-300">
                    {c.entryZoneLow.toFixed(2)}~{c.entryZoneHigh.toFixed(2)}
                  </div>
                </div>
                <div className="rounded bg-slate-950/70 px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">防守止损</div>
                  <div className="font-bold text-emerald-400">
                    {c.stopLoss.toFixed(2)} (-{c.stopLossPct.toFixed(1)}%)
                  </div>
                </div>
                <div className="rounded bg-slate-950/70 px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">出场 TP1 / TP2</div>
                  <div className="font-bold text-rose-400">
                    {c.takeProfits[0]?.price.toFixed(2)} / {c.takeProfits[1]?.price.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* 第三行：冠军策略来源 */}
              <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                <span className="flex items-center gap-1 truncate">
                  <Trophy className="h-3 w-3 shrink-0 text-amber-400" />
                  <span className="truncate">{c.championStrategyName}</span>
                </span>
                <span className="shrink-0 tabular-nums text-slate-500">
                  胜率 {c.championWinRate}% · 置信 {c.confidence}%
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {lastGeneratedAt && (
        <div className="mt-1.5 text-right text-[10px] text-slate-500">
          最新生成：{new Date(lastGeneratedAt).toLocaleTimeString('zh-CN')}
        </div>
      )}
    </div>
  );
};
