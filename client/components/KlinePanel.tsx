import React, { useMemo } from 'react';
import { Candle, ChartInterval, StockQuote, StrategySignalCard } from '../../shared/types';

interface Props {
  quote: StockQuote | null;
  interval: ChartInterval;
  onIntervalChange: (iv: ChartInterval) => void;
  candles: Candle[];
  activeCard: StrategySignalCard | null;
}

function calcSma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export const KlinePanel: React.FC<Props> = ({
  quote,
  interval,
  onIntervalChange,
  candles,
  activeCard
}) => {
  const visible = useMemo(() => candles.slice(-80), [candles]);

  const chart = useMemo(() => {
    if (visible.length < 2) return null;
    const closes = visible.map((c) => c.close);
    const ma5 = calcSma(closes, 5);
    const ma10 = calcSma(closes, 10);
    const ma20 = calcSma(closes, 20);

    let hi = Math.max(...visible.map((c) => c.high));
    let lo = Math.min(...visible.map((c) => c.low));
    if (activeCard) {
      hi = Math.max(hi, activeCard.takeProfits[0]?.price ?? hi);
      lo = Math.min(lo, activeCard.stopLoss);
    }
    const pad = (hi - lo) * 0.08 || hi * 0.02;
    hi += pad;
    lo = Math.max(0.01, lo - pad);

    const maxVol = Math.max(...visible.map((c) => c.volume), 1);
    return { ma5, ma10, ma20, hi, lo, maxVol };
  }, [visible, activeCard]);

  const isUp = (quote?.changePct ?? 0) >= 0;
  const W = 760;
  const H = 310;
  const PRICE_H = 225;
  const VOL_TOP = 240;
  const VOL_H = 52;
  const PAD_L = 10;
  const PAD_R = 64;

  const yOf = (price: number) => {
    if (!chart) return 0;
    return 14 + ((chart.hi - price) / (chart.hi - chart.lo)) * (PRICE_H - 20);
  };

  const buildPath = (arr: (number | null)[], stepX: number) => {
    let d = '';
    arr.forEach((v, idx) => {
      if (v === null) return;
      const x = PAD_L + idx * stepX + stepX / 2;
      const y = yOf(v);
      d += d ? ` L ${x.toFixed(1)} ${y.toFixed(1)}` : `M ${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return d;
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-800/80 bg-[#0F172A]/90 p-3.5 shadow-xl">
      {/* 顶部股票头信息 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold text-white">
                {quote?.name ?? '加载中...'}
              </h1>
              <span className="font-mono text-xs font-bold text-slate-400">
                {quote?.code ?? ''}
              </span>
              {quote && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                  {quote.boardCn} ±{quote.limitPct}%
                </span>
              )}
              {quote?.isLimitUp && (
                <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                  涨停警示
                </span>
              )}
              {quote?.isLimitDown && (
                <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  跌停警示
                </span>
              )}
            </div>
          </div>

          {quote && (
            <div className="flex items-baseline gap-2">
              <span
                className={`tabular-nums text-2xl font-black ${
                  isUp ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                ¥{quote.last.toFixed(2)}
              </span>
              <span
                className={`tabular-nums text-xs font-bold ${
                  isUp ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {isUp ? '+' : ''}
                {quote.change.toFixed(2)} ({isUp ? '+' : ''}
                {quote.changePct.toFixed(2)}%)
              </span>
            </div>
          )}
        </div>

        {/* K 线周期切换 */}
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5 text-[11px]">
          {(['1D', '1W', '60M'] as ChartInterval[]).map((iv) => (
            <button
              key={iv}
              type="button"
              onClick={() => onIntervalChange(iv)}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
                interval === iv
                  ? 'bg-rose-500 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {iv === '1D' ? '日 K' : iv === '1W' ? '周 K' : '60 分'}
            </button>
          ))}
        </div>
      </div>

      {/* 个股核心指标一行 */}
      {quote && (
        <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] sm:grid-cols-6">
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">今开 / 昨收</div>
            <div className="tabular-nums font-semibold text-slate-200">
              {quote.open.toFixed(2)} / {quote.prevClose.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">最高 / 最低</div>
            <div className="tabular-nums font-semibold text-slate-200">
              <span className="text-rose-400">{quote.high.toFixed(2)}</span> /{' '}
              <span className="text-emerald-400">{quote.low.toFixed(2)}</span>
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">换手率</div>
            <div className="tabular-nums font-semibold text-amber-300">
              {quote.turnoverRate.toFixed(2)}%
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">量比</div>
            <div className="tabular-nums font-semibold text-cyan-300">
              {quote.volumeRatio.toFixed(2)}x
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">市盈率 PE</div>
            <div className="tabular-nums font-semibold text-slate-200">
              {quote.pe > 0 ? quote.pe.toFixed(1) : '--'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500">总市值</div>
            <div className="tabular-nums font-semibold text-slate-200">
              {quote.totalMvYi > 0 ? `${quote.totalMvYi.toFixed(0)} 亿` : '--'}
            </div>
          </div>
        </div>
      )}

      {/* 均线图例 + 当前画线说明 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-3 text-slate-400">
          <span className="flex items-center gap-1">
            <i className="inline-block h-1.5 w-3 rounded bg-amber-400" /> MA5
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-1.5 w-3 rounded bg-cyan-400" /> MA10
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-1.5 w-3 rounded bg-fuchsia-400" /> MA20
          </span>
        </div>
        {activeCard && (
          <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
            <span className="text-amber-300">
              [{activeCard.periodLabel}] 参考买点: ¥{activeCard.entryPrice.toFixed(2)}
            </span>
            <span className="text-emerald-400">
              止损: ¥{activeCard.stopLoss.toFixed(2)}
            </span>
            {activeCard.takeProfits[0] && (
              <span className="text-rose-400">
                TP1: ¥{activeCard.takeProfits[0].price.toFixed(2)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* SVG K 线主图 */}
      <div className="mt-1.5 flex-1 overflow-hidden rounded-xl border border-slate-800/80 bg-[#090D16] p-1">
        {chart ? (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-[310px] w-full">
            {/* 网格线与右侧价格刻度 */}
            {[0, 0.25, 0.5, 0.75, 1].map((r) => {
              const p = chart.hi - (chart.hi - chart.lo) * r;
              const y = yOf(p);
              return (
                <g key={r}>
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="#1E293B"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  <text
                    x={W - PAD_R + 5}
                    y={y + 3}
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {p.toFixed(2)}
                  </text>
                </g>
              );
            })}

            {/* 策略参考线：买点 / 止损 / TP1 */}
            {activeCard && (
              <>
                <line
                  x1={PAD_L}
                  x2={W - PAD_R}
                  y1={yOf(activeCard.entryPrice)}
                  y2={yOf(activeCard.entryPrice)}
                  stroke="#FBBF24"
                  strokeDasharray="5 3"
                  strokeWidth="1.2"
                />
                <line
                  x1={PAD_L}
                  x2={W - PAD_R}
                  y1={yOf(activeCard.stopLoss)}
                  y2={yOf(activeCard.stopLoss)}
                  stroke="#10B981"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
                {activeCard.takeProfits[0] && (
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={yOf(activeCard.takeProfits[0].price)}
                    y2={yOf(activeCard.takeProfits[0].price)}
                    stroke="#FB7185"
                    strokeDasharray="4 4"
                    strokeWidth="1.2"
                  />
                )}
              </>
            )}

            {/* 蜡烛与成交量（国内红涨绿跌） */}
            {(() => {
              const stepX = (W - PAD_L - PAD_R) / visible.length;
              const bodyW = Math.max(2.5, stepX * 0.62);
              return (
                <>
                  {visible.map((c, idx) => {
                    const up = c.close >= c.open;
                    const color = up ? '#F43F5E' : '#10B981';
                    const xCenter = PAD_L + idx * stepX + stepX / 2;
                    const yHigh = yOf(c.high);
                    const yLow = yOf(c.low);
                    const yOpen = yOf(c.open);
                    const yClose = yOf(c.close);
                    const top = Math.min(yOpen, yClose);
                    const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                    const volH = (c.volume / chart.maxVol) * VOL_H;
                    return (
                      <g key={`${c.date}-${idx}`}>
                        <line
                          x1={xCenter}
                          x2={xCenter}
                          y1={yHigh}
                          y2={yLow}
                          stroke={color}
                          strokeWidth="1.1"
                        />
                        <rect
                          x={xCenter - bodyW / 2}
                          y={top}
                          width={bodyW}
                          height={bodyH}
                          fill={color}
                          rx="0.6"
                        />
                        <rect
                          x={xCenter - bodyW / 2}
                          y={VOL_TOP + (VOL_H - volH)}
                          width={bodyW}
                          height={Math.max(1, volH)}
                          fill={color}
                          opacity="0.45"
                        />
                      </g>
                    );
                  })}
                  <path d={buildPath(chart.ma5, stepX)} fill="none" stroke="#FBBF24" strokeWidth="1.2" />
                  <path d={buildPath(chart.ma10, stepX)} fill="none" stroke="#22D3EE" strokeWidth="1.2" />
                  <path d={buildPath(chart.ma20, stepX)} fill="none" stroke="#E879F9" strokeWidth="1.2" />
                </>
              );
            })()}

            {/* 底部日期标尺 */}
            {[0, Math.floor(visible.length / 2), visible.length - 1].map((idx) => {
              const stepX = (W - PAD_L - PAD_R) / visible.length;
              const x = PAD_L + idx * stepX;
              return (
                <text key={idx} x={x} y={H - 4} fill="#64748B" fontSize="9.5" fontFamily="monospace">
                  {visible[idx]?.date ?? ''}
                </text>
              );
            })}
          </svg>
        ) : (
          <div className="flex h-[310px] items-center justify-center text-xs text-slate-500">
            正在加载前复权 K 线...
          </div>
        )}
      </div>

      {/* 选中周期的详细进出场与 T+1 提示栏 */}
      {activeCard && (
        <div className="mt-2.5 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-100">
              当前查看：{activeCard.periodLabel}（{activeCard.periodSubLabel}）· 冠军策略「
              <span className="text-amber-300">{activeCard.championStrategyName}</span>」
            </span>
            <span className="text-[11px] text-slate-400">
              16策略共识：看多 <strong className="text-rose-400">{activeCard.consensus.buy}</strong> / 观望{' '}
              <strong className="text-slate-300">{activeCard.consensus.wait}</strong> / 回避{' '}
              <strong className="text-emerald-400">{activeCard.consensus.avoid}</strong>
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-300">{activeCard.reasonCn}</p>
          <p className="mt-0.5 text-[11px] text-amber-300/90">{activeCard.t1WarningCn}</p>
        </div>
      )}
    </div>
  );
};
