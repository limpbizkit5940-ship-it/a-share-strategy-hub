import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIndicatorQuery } from '../../shared/screener-expression.js';
import type { Candle } from '../../shared/types.js';
import { evaluateIndicatorQuery, filterIndicatorCandidates } from '../engine/custom-screener.js';
import type { ScreenCandidate, ScreenResult } from '../engine/screener.js';
import { computeIndicatorPack } from '../engine/indicators.js';

const now = Date.parse('2026-12-25T19:00:00+08:00');
const series = (values: number[]): Candle[] => values.map((c, i) => {
  const ts = now - (values.length - 1 - i) * 86_400_000 - 4 * 3_600_000;
  return { date: new Date(ts).toISOString().slice(0,10), ts, close:c, open:c, high:c + .1, low:c - .1, volume:100 };
});
test('只解析可验证的中英文条件，支持中文比较与均线别名，拒绝未知语义',()=>{
 aEq(parseIndicatorQuery('RSI(14) 小于 35 且 收盘价大于20日均线').label,'RSI14 < 35 且 收盘价 > MA20');
 aEq(parseIndicatorQuery('CLOSE>=MA20 AND DIF > DEA').conditions.length,2);
 aEq(parseIndicatorQuery('收盘价不低于20日均线，MACD 金叉').label,'收盘价 ≥ MA20 且 MACD金叉');
 for(const text of ['挑涨得好的','RSI14 > 10 OR MA20 < 35','RSI14 < 35 且','fetch(document.cookie)','MA60 ＞ NO_SUCH','收盘价不低于字符串','RSI14 < 1e10','RSI14<35 且 收盘价>MA20 且 收盘价>MA20 且 收盘价>MA20 且 收盘价>MA20 且 收盘价>MA20 且 收盘价>MA20','x'.repeat(161)]) assert.throws(()=>parseIndicatorQuery(text));
});
function aEq(a:unknown,b:unknown) { assert.equal(a,b) }
test('多条件为 AND；任一项无日线或未达到最少样本，不判为通过',()=>{
 const cand=series(Array.from({length:80},(_,i)=>100-i*.15));
 const one=parseIndicatorQuery('RSI14 < 35 且 收盘价 < MA20');
 aEq(evaluateIndicatorQuery(one,cand).status,'pass');
 aEq(evaluateIndicatorQuery(one,cand.slice(-3)).status,'missing');
 aEq(evaluateIndicatorQuery(parseIndicatorQuery('RSI14 < 35 且 收盘价 > MA20'),cand).status,'no');
 const proof=evaluateIndicatorQuery(one,cand).evidence;assert.ok(proof.every(e=>e.values.includes('实际')===false&&e.values.length>3));
});
test('MACD 金叉为当日 DIF 由不高于 DEA 变成高于，前日日线不足不通过',()=>{
 const seriesBefore=Array.from({length:70},(_,i)=>100 - i*.10 - .003*i*i);
 const crossed=[...seriesBefore,95];
 const candles=series(crossed);
 const macd=computeIndicatorPack(candles).macd;
 assert.ok(macd.dif.at(-2)!<=macd.dea.at(-2)!&&macd.dif.at(-1)!>macd.dea.at(-1)!);
 const rule=parseIndicatorQuery('MACD金叉');
 aEq(evaluateIndicatorQuery(rule,candles).status,'pass');
 aEq(evaluateIndicatorQuery(rule,series(seriesBefore)).status,'no');
 aEq(evaluateIndicatorQuery(rule,candles.slice(-5)).status,'missing');
 assert.ok(evaluateIndicatorQuery(rule,candles).evidence[0].values.includes('前一日'));
});
test('用原榜完整候选筛选；第31/32名可入，顺序没变，缺失标识且不入榜',async()=>{
 const items:ScreenCandidate[]=Array.from({length:34},(_,i)=>{
  const code=(600000+i).toString();
  return {code, name:'测试', market:'沪',secid:'1.'+code,price:30,amount:1,turnover:1,ratio:1,pe:1,pb:1,quotedAt:now,finance:null,technical:null,reasons:[]};
 });
 const raw:ScreenResult={mode:'quality',candidates:items,facets:[],marketTotal:100,received:100,eligible:34,quoteLatest:now,complete:true,warnings:[],finish:now,quoteMissing:0,financeMissing:0,technicalMissing:0,technicalChecked:0};
 let calls=0;
 const result=await filterIndicatorCandidates(raw,parseIndicatorQuery('收盘价 > 50'),async candidate=>{
   calls++;const i=Number(candidate.code)-600000;
   if(i>=32) throw Error('mock missing source');
   if(i===30) await new Promise(r=>setTimeout(r,20));
   return {candles:series([i>=30?80:40]),source:'测试来源'};
 },new AbortController().signal);
 assert.deepEqual(result.matches.map(x=>x.code),['600030','600031']);
 aEq(calls,34);aEq(result.total,34);aEq(result.checked,32);aEq(result.missing,2);aEq(result.mode,'quality');
});
