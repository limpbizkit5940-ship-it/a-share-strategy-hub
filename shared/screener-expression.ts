// Deliberately small, shared grammar: no arbitrary code or implicit inference.
export const indicatorMaxLength = 160;
const maxConditions = 6;
export type IndicatorId = 'CLOSE' | 'RSI14' | 'MA5' | 'MA10' | 'MA20' | 'MA60' | 'DIF' | 'DEA';
export type Op = '>' | '>=' | '<' | '<=' | '=';
export type IndicatorCondition =
  | { kind: 'compare'; left: IndicatorId; op: Op; right: IndicatorId | number; label: string }
  | { kind: 'cross'; direction: 'up' | 'down'; label: string };
export interface IndicatorQuery { key: string; label: string; conditions: IndicatorCondition[] }

export const indicatorLabels: Record<IndicatorId, string> = {
  CLOSE: '收盘价', RSI14: 'RSI14', MA5: 'MA5', MA10: 'MA10', MA20: 'MA20', MA60: 'MA60', DIF: 'DIF', DEA: 'DEA'
};
const opLabel: Record<Op, string> = {'>':'>','>=':'≥','<':'<','<=':'≤','=':'='};
const known = new Set<string>(Object.keys(indicatorLabels));

export function parseIndicatorQuery(input: unknown): IndicatorQuery {
  if (typeof input !== 'string' || !input.trim()) throw new Error('请先输入一个技术指标条件。');
  if (input.length > indicatorMaxLength) throw new Error('条件最多 160 个字符。');
  const text = input.normalize('NFKC').trim().toUpperCase()
    .replace(/RSI\s*\(\s*14\s*\)/g, 'RSI14')
    .replace(/(?:收盘价格|收盘价|收盘)/g, 'CLOSE')
    .replace(/(60|20|10|5)\s*日均线/g, 'MA$1')
    .replace(/大于等于|不低于|不少于|至少|≥/g, '>=')
    .replace(/小于等于|不高于|不超过|至多|≤/g, '<=')
    .replace(/大于|高于/g, '>').replace(/小于|低于/g, '<').replace(/等于/g, '=');
  const pieces = text.split(/(?:并且|且|&&|,|\bAND\b)/u).map(x => x.trim());
  if (pieces.length > maxConditions) throw new Error('最多支持 6 个条件，条件之间用「且」连接。');
  const conditions = pieces.map((piece, i): IndicatorCondition => {
    const fail = () => new Error('第 ' + (i + 1) + ' 个条件无法识别。请用「指标 比较符 数字或指标」，或「MACD金叉 / MACD死叉」。');
    if (!piece) throw fail();
    const cross = piece.match(/^MACD\s*(金叉|死叉)$/u);
    if (cross) return { kind: 'cross', direction: cross[1] === '金叉' ? 'up' : 'down', label: 'MACD' + cross[1] };
    const m = piece.match(/^([A-Z][A-Z0-9]*)\s*(>=|<=|==|=|>|<)\s*([A-Z][A-Z0-9]*|[-+]?(?:\d{1,10}(?:\.\d{1,8})?|\.\d{1,8}))$/u);
    if (!m || !known.has(m[1])) throw fail();
    const left = m[1] as IndicatorId;
    const op = (m[2] === '==' ? '=' : m[2]) as Op;
    const right = known.has(m[3]) ? m[3] as IndicatorId : Number(m[3]);
    if (typeof right === 'number' && (!Number.isFinite(right) || Math.abs(right) > 1e9)) throw fail();
    return { kind: 'compare', left, op, right, label: indicatorLabels[left] + ' ' + opLabel[op] + ' ' + (typeof right === 'number' ? right : indicatorLabels[right]) };
  });
  return { key: conditions.map(c => c.label).join(' AND '), label: conditions.map(c => c.label).join(' 且 '), conditions };
}
