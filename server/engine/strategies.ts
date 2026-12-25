import { Candle, HoldingPeriod } from '../../shared/types.js';
import { computeIndicatorPack, IndicatorPack } from './indicators.js';

export type RawStrategyVote = 'BUY' | 'WAIT' | 'AVOID';

export interface StrategyEvalResult {
  vote: RawStrategyVote;
  confidence: number; // 0..100
  reasonCn: string;
}

export interface AShareStrategyDefinition {
  id: string;
  name: string;
  sourceRepo: string;
  styleTag: string;
  evaluate: (candles: Candle[], pack: IndicatorPack, period: HoldingPeriod) => StrategyEvalResult;
}

function periodBias(period: HoldingPeriod): { shortTerm: boolean; longTerm: boolean } {
  return {
    shortTerm: period === '1D' || period === '3D' || period === '5D',
    longTerm: period === '20D' || period === '30D' || period === '60D'
  };
}

export const A_SHARE_STRATEGIES: AShareStrategyDefinition[] = [
  {
    id: 'rsrs_timing',
    name: '光大 RSRS 阻力支撑择时',
    sourceRepo: 'JoinQuant / 光大证券研报',
    styleTag: '趋势择时',
    evaluate: (candles, p, period) => {
      const z = p.rsrs.zScore;
      const i = candles.length - 1;
      const aboveMa20 = candles[i].close >= (p.ma20[i] || candles[i].close);
      if (z >= 0.55 && aboveMa20) {
        return { vote: 'BUY', confidence: Math.min(92, Math.round(68 + z * 18)), reasonCn: `RSRS 右偏标准分 +${z.toFixed(2)}，下方支撑强于上方阻力` };
      }
      if (z <= -0.55) {
        return { vote: 'AVOID', confidence: Math.min(88, Math.round(64 + Math.abs(z) * 16)), reasonCn: `RSRS 标准分 ${z.toFixed(2)}，上方抛压较重建议回避` };
      }
      return { vote: 'WAIT', confidence: 52, reasonCn: `RSRS 处于中性区（${z.toFixed(2)}），适配${period}周期等待突破` };
    }
  },
  {
    id: 'oneil_rps_breakout',
    name: '欧奈尔 RPS 动量突破',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '动量强势',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const c = candles[i].close;
      const c20 = candles[Math.max(0, i - 20)].close;
      const c60 = candles[Math.max(0, i - 60)].close;
      const ret20 = c20 > 0 ? ((c - c20) / c20) * 100 : 0;
      const ret60 = c60 > 0 ? ((c - c60) / c60) * 100 : 0;
      const volOk = p.volMa5[i] > 0 && candles[i].volume >= p.volMa5[i] * 1.05;
      if (ret20 > 4 && ret60 > 8 && c > p.ma20[i] && volOk) {
        return { vote: 'BUY', confidence: 82, reasonCn: `20日涨+${ret20.toFixed(1)}%/60日涨+${ret60.toFixed(1)}%，强势动量延续` };
      }
      if (ret20 < -7 && c < p.ma20[i]) {
        return { vote: 'AVOID', confidence: 76, reasonCn: `中期动量转弱（20日 ${ret20.toFixed(1)}%），暂不逆势抄底` };
      }
      return { vote: 'WAIT', confidence: 50, reasonCn: '动量强度未达欧奈尔强势门槛，继续观察' };
    }
  },
  {
    id: 'turtle_donchian',
    name: '海龟 20 日通道突破',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '通道突破',
    evaluate: (candles, _p, period) => {
      const i = candles.length - 1;
      const win = period === '1D' || period === '3D' ? 10 : 20;
      const slice = candles.slice(Math.max(0, i - win), i);
      const hi = Math.max(...slice.map((x) => x.high));
      const lo = Math.min(...slice.map((x) => x.low));
      const c = candles[i].close;
      if (c >= hi * 0.992) {
        return { vote: 'BUY', confidence: 80, reasonCn: `收盘逼近/突破近 ${win} 日海龟上轨 ${hi.toFixed(2)}` };
      }
      if (c <= lo * 1.01) {
        return { vote: 'AVOID', confidence: 78, reasonCn: `跌破近 ${win} 日通道下轨 ${lo.toFixed(2)}，触发海龟防守` };
      }
      return { vote: 'WAIT', confidence: 48, reasonCn: `股价在 ${win} 日海龟通道内部震荡，等待放量突破` };
    }
  },
  {
    id: 'ma_bull_volume',
    name: '均线多头放量主升',
    sourceRepo: 'ethqunzhong/InStock',
    styleTag: '多头趋势',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const c = candles[i].close;
      const bull = c > p.ma5[i] && p.ma5[i] > p.ma10[i] && p.ma10[i] > p.ma20[i];
      const volUp = p.volMa20[i] > 0 && candles[i].volume >= p.volMa20[i] * 1.1;
      if (bull && volUp) {
        return { vote: 'BUY', confidence: 84, reasonCn: 'MA5>MA10>MA20 标准多头排列且成交量站上20日均量' };
      }
      if (c < p.ma20[i] && p.ma5[i] < p.ma10[i]) {
        return { vote: 'AVOID', confidence: 72, reasonCn: '均线空头压制，跌破20日线以回避为主' };
      }
      return { vote: 'WAIT', confidence: 52, reasonCn: '均线尚未完全理顺多头排列，暂观望' };
    }
  },
  {
    id: 'limit_up_pullback',
    name: '涨停洗盘回踩低吸',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '龙回头低吸',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const lookback = candles.slice(Math.max(1, i - 10), i);
      const hasBigYang = lookback.some((c, idx) => {
        const prev = candles[Math.max(0, i - 10) + idx - 1];
        return prev && prev.close > 0 && (c.close - prev.close) / prev.close >= 0.075;
      });
      const c = candles[i].close;
      const nearMa10 = Number.isFinite(p.ma10[i]) && Math.abs(c - p.ma10[i]) / p.ma10[i] <= 0.028;
      const shrinkVol = p.volMa5[i] > 0 && candles[i].volume <= p.volMa5[i] * 0.95;
      if (hasBigYang && nearMa10 && c >= p.ma20[i] && shrinkVol) {
        return { vote: 'BUY', confidence: 81, reasonCn: '近10日有强势大阳/涨停基因，缩量回踩10日线迎来低吸点' };
      }
      if (c < p.ma20[i] * 0.97) {
        return { vote: 'AVOID', confidence: 68, reasonCn: '跌破洗盘支撑区，放弃接飞刀' };
      }
      return { vote: 'WAIT', confidence: 49, reasonCn: '未出现“大阳起爆+缩量回踩”经典形态' };
    }
  },
  {
    id: 'apron_consolidation',
    name: '停机坪强势蓄势',
    sourceRepo: 'ethqunzhong/InStock',
    styleTag: '强势平台',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const recent3 = candles.slice(Math.max(0, i - 3), i + 1);
      const maxC = Math.max(...recent3.map((x) => x.close));
      const minC = Math.min(...recent3.map((x) => x.close));
      const tight = minC > 0 && (maxC - minC) / minC <= 0.045;
      const prev5 = candles[Math.max(0, i - 6)].close;
      const priorRally = prev5 > 0 && (candles[i].close - prev5) / prev5 >= 0.05;
      if (tight && priorRally && candles[i].close > p.ma10[i]) {
        return { vote: 'BUY', confidence: 79, reasonCn: '拉升后在高位窄幅横盘“停机坪”蓄势，易二次起飞' };
      }
      if (candles[i].close < p.ma20[i]) {
        return { vote: 'AVOID', confidence: 66, reasonCn: '平台跌破中轨，暂不介入' };
      }
      return { vote: 'WAIT', confidence: 50, reasonCn: '平台振幅或前期涨幅未达停机坪标准' };
    }
  },
  {
    id: 'macd_water_golden',
    name: 'MACD 零轴水上金叉',
    sourceRepo: 'ahhqwllx/A-stock-trading-bot',
    styleTag: '指标共振',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const dif = p.macd.dif[i];
      const dea = p.macd.dea[i];
      const prevDif = p.macd.dif[i - 1] ?? dif;
      const prevDea = p.macd.dea[i - 1] ?? dea;
      const golden = dif > dea && prevDif <= prevDea;
      if (dif > dea && dif > 0 && (golden || p.macd.hist[i] > (p.macd.hist[i - 1] ?? 0))) {
        return { vote: 'BUY', confidence: golden ? 85 : 75, reasonCn: golden ? 'MACD 零轴上方金叉起爆' : 'MACD 水上红柱持续放大' };
      }
      if (dif < dea && dif < 0) {
        return { vote: 'AVOID', confidence: 74, reasonCn: 'MACD 位于零轴下方死叉，空头主导' };
      }
      return { vote: 'WAIT', confidence: 51, reasonCn: 'MACD 动能收敛，等待方向选择' };
    }
  },
  {
    id: 'kdj_oversold_turn',
    name: 'KDJ 超卖金叉低吸',
    sourceRepo: 'ahhqwllx/A-stock-trading-bot',
    styleTag: '超跌反弹',
    evaluate: (candles, p, period) => {
      const i = candles.length - 1;
      const k = p.kdj.k[i];
      const d = p.kdj.d[i];
      const j = p.kdj.j[i];
      const prevK = p.kdj.k[i - 1] ?? k;
      const prevD = p.kdj.d[i - 1] ?? d;
      const { shortTerm } = periodBias(period);
      if ((k > d && prevK <= prevD && k < 55) || (j < 12 && candles[i].close >= candles[i].open)) {
        return { vote: 'BUY', confidence: shortTerm ? 80 : 72, reasonCn: `KDJ 低位拐头（K=${k.toFixed(0)}, J=${j.toFixed(0)}），短线反弹窗口打开` };
      }
      if (j > 98 && k < prevK) {
        return { vote: 'AVOID', confidence: 75, reasonCn: `KDJ 极度超买钝化（J=${j.toFixed(0)}），防短线回吐` };
      }
      return { vote: 'WAIT', confidence: 49, reasonCn: 'KDJ 处于中位区间，无明显超买超卖' };
    }
  },
  {
    id: 'boll_squeeze_break',
    name: '布林带缩口放量突破',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '波动突破',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const c = candles[i].close;
      const width = p.boll.widthPct[i];
      const prevWidth = p.boll.widthPct[Math.max(0, i - 5)] ?? width;
      const volUp = p.volMa5[i] > 0 && candles[i].volume > p.volMa5[i] * 1.15;
      if (c > p.boll.mid[i] && width <= 16 && width >= prevWidth * 0.95 && volUp) {
        return { vote: 'BUY', confidence: 81, reasonCn: `布林带带宽 ${width.toFixed(1)}% 窄幅蓄势后放量向上开口` };
      }
      if (c < p.boll.lower[i]) {
        return { vote: 'AVOID', confidence: 75, reasonCn: '跌穿布林带下轨，下行惯性未止' };
      }
      return { vote: 'WAIT', confidence: 50, reasonCn: '布林带开口方向尚不明确' };
    }
  },
  {
    id: 'ma_adhesion_launch',
    name: '均线粘合放量启动',
    sourceRepo: 'ethqunzhong/InStock',
    styleTag: '变盘启动',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const vals = [p.ma5[i], p.ma10[i], p.ma20[i]].filter((v) => Number.isFinite(v));
      if (vals.length < 3) return { vote: 'WAIT', confidence: 48, reasonCn: '均线数据不足' };
      const spread = (Math.max(...vals) - Math.min(...vals)) / Math.min(...vals);
      const c = candles[i].close;
      const greenDay = c > candles[i].open;
      if (spread <= 0.032 && c > Math.max(...vals) && greenDay) {
        return { vote: 'BUY', confidence: 82, reasonCn: `5/10/20日均线粘合度仅 ${(spread * 100).toFixed(1)}%，阳线一阳穿三线` };
      }
      if (c < Math.min(...vals) * 0.97) {
        return { vote: 'AVOID', confidence: 70, reasonCn: '均线发散向下，规避弱势' };
      }
      return { vote: 'WAIT', confidence: 49, reasonCn: '均线尚未形成密集粘合形态' };
    }
  },
  {
    id: 'ma20_lifeline_dip',
    name: '回踩 20 日生命线企稳',
    sourceRepo: 'ethqunzhong/InStock',
    styleTag: '波段低吸',
    evaluate: (candles, p, period) => {
      const i = candles.length - 1;
      const c = candles[i].close;
      const ma20 = p.ma20[i];
      const ma60 = Number.isFinite(p.ma60[i]) ? p.ma60[i] : ma20;
      const dist = ma20 > 0 ? (c - ma20) / ma20 : 0;
      const { longTerm } = periodBias(period);
      if (ma20 >= ma60 * 0.98 && dist >= -0.015 && dist <= 0.035 && c >= candles[i].open) {
        return { vote: 'BUY', confidence: longTerm ? 83 : 76, reasonCn: `趋势向上且精准回踩 20 日生命线（${ma20.toFixed(2)}）收阳企稳` };
      }
      if (dist < -0.04) {
        return { vote: 'AVOID', confidence: 73, reasonCn: '有效跌破 20 日生命线超 4%，波段走坏' };
      }
      return { vote: 'WAIT', confidence: 51, reasonCn: '当前偏离 20 日线较远，不追高等待回踩' };
    }
  },
  {
    id: 'volume_price_surge',
    name: '量价齐升突破前高',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '放量突破',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const prevHigh = Math.max(...candles.slice(Math.max(0, i - 15), i).map((x) => x.high));
      const volRatio = p.volMa5[i] > 0 ? candles[i].volume / p.volMa5[i] : 1;
      const c = candles[i].close;
      if (c >= prevHigh * 0.99 && volRatio >= 1.25 && c > candles[i].open) {
        return { vote: 'BUY', confidence: 84, reasonCn: `放量 ${volRatio.toFixed(1)}x 突破近15日高点 ${prevHigh.toFixed(2)}` };
      }
      if (volRatio >= 1.5 && c < candles[i].open && c < p.ma10[i]) {
        return { vote: 'AVOID', confidence: 78, reasonCn: '放量阴线跌破10日线，警惕主力出货' };
      }
      return { vote: 'WAIT', confidence: 50, reasonCn: '量价尚未形成放量过前高共振' };
    }
  },
  {
    id: 'high_tight_flag',
    name: '高窄旗形强势整理',
    sourceRepo: 'sngyai/Sequoia-X',
    styleTag: '主升中继',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const base40 = candles[Math.max(0, i - 40)].close;
      const runUp = base40 > 0 ? (candles[i].close - base40) / base40 : 0;
      const recent8 = candles.slice(Math.max(0, i - 8), i + 1);
      const hi = Math.max(...recent8.map((x) => x.high));
      const lo = Math.min(...recent8.map((x) => x.low));
      const dd = hi > 0 ? (hi - lo) / hi : 0;
      if (runUp >= 0.12 && dd <= 0.09 && candles[i].close >= p.ma10[i]) {
        return { vote: 'BUY', confidence: 80, reasonCn: `前期涨幅+${(runUp * 100).toFixed(0)}%，近期回撤仅${(dd * 100).toFixed(1)}%呈高窄旗形` };
      }
      if (runUp < -0.1) {
        return { vote: 'AVOID', confidence: 71, reasonCn: '中期处于下跌通道，不符合旗形主升结构' };
      }
      return { vote: 'WAIT', confidence: 48, reasonCn: '未满足高窄旗形涨幅与回撤条件' };
    }
  },
  {
    id: 'cci_trend_launch',
    name: 'CCI 顺势突破起爆',
    sourceRepo: 'vnpy/vnpy A股策略库',
    styleTag: '顺势加速',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const cur = p.cci14[i];
      const prev = p.cci14[i - 1] ?? cur;
      if (cur > 100 && prev <= 115 && candles[i].close > p.ma10[i]) {
        return { vote: 'BUY', confidence: 79, reasonCn: `CCI 站上 +100 强势线（${cur.toFixed(0)}），进入顺势加速区` };
      }
      if (cur < -100) {
        return { vote: 'AVOID', confidence: 74, reasonCn: `CCI 跌破 -100（${cur.toFixed(0)}），弱势下行回避` };
      }
      return { vote: 'WAIT', confidence: 50, reasonCn: `CCI=${cur.toFixed(0)} 处于震荡区间` };
    }
  },
  {
    id: 'atr_trend_swing',
    name: 'ATR 超级趋势波段',
    sourceRepo: 'fasiondog/hikyuu',
    styleTag: 'ATR波段',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const c = candles[i].close;
      const mid = (candles[i].high + candles[i].low) / 2;
      const atrVal = p.atr14[i] || c * 0.025;
      const lowerBand = mid - 2.2 * atrVal;
      const upperStop = (p.ma20[i] || c) + 1.5 * atrVal;
      if (c > p.ma20[i] && c > lowerBand && c < upperStop) {
        return { vote: 'BUY', confidence: 76, reasonCn: `价格运行在 ATR 趋势支撑 ${lowerBand.toFixed(2)} 上方且乖离健康` };
      }
      if (c < p.ma20[i] - atrVal) {
        return { vote: 'AVOID', confidence: 75, reasonCn: '跌破 ATR 趋势防守线，波段转空' };
      }
      return { vote: 'WAIT', confidence: 52, reasonCn: '接近 ATR 上沿或方向未定，等待回踩' };
    }
  },
  {
    id: 'low_vol_reversal',
    name: '地量企稳放量反转',
    sourceRepo: 'MisakaMikoto128/china-astock-quant',
    styleTag: '底部反转',
    evaluate: (candles, p) => {
      const i = candles.length - 1;
      const prevVolRatio = p.volMa20[i - 1] > 0 ? candles[i - 1].volume / p.volMa20[i - 1] : 1;
      const curVolRatio = p.volMa5[i] > 0 ? candles[i].volume / p.volMa5[i] : 1;
      const rsi14 = p.rsi14[i];
      if (prevVolRatio <= 0.8 && curVolRatio >= 1.15 && candles[i].close > candles[i].open && rsi14 < 62) {
        return { vote: 'BUY', confidence: 78, reasonCn: '前期缩出地量后今日温和放量收阳，资金开始回流' };
      }
      if (rsi14 < 32 && candles[i].close < candles[i].open) {
        return { vote: 'AVOID', confidence: 72, reasonCn: '阴跌未见企稳阳线，耐心等右侧信号' };
      }
      return { vote: 'WAIT', confidence: 49, reasonCn: '暂未出现地量见底+放量阳线反转组合' };
    }
  }
];

export function evaluateAllStrategies(
  candles: Candle[],
  period: HoldingPeriod
): Map<string, StrategyEvalResult> {
  const pack = computeIndicatorPack(candles);
  const map = new Map<string, StrategyEvalResult>();
  for (const s of A_SHARE_STRATEGIES) {
    map.set(s.id, s.evaluate(candles, pack, period));
  }
  return map;
}
