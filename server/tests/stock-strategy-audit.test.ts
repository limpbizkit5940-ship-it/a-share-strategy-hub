import test from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../../shared/types.js';
import { auditBalanced, auditBreakout } from '../engine/stock-strategy-audit.js';
import { breakoutPlatform } from '../engine/platform-breakout.js';
import type { FinancialRow, MarketRow } from '../engine/screener.js';
const now=Date.parse('2026-12-25T19:30:00+08:00');
const quote:MarketRow={code:'600999',name:'测试股票',market:'沪',secid:'1.600999',price:101,amount:2e8,turnover:5,ratio:3,pe:22,pb:2,quotedAt:now};
const finance:FinancialRow={period:'2026-09-30',notice:'2026-10-31',revenue:8e8,profit:2e8,revenueYoy:4,profitYoy:3,roe:8};
function bars(hit=false):Candle[]{
  return Array.from({length:100},(_,i)=>{
    const ts=now-(100-i)*86_400_000, end=hit&&i===99;
    return {ts,date:new Date(ts).toISOString().slice(0,10),open:end?98:101,close:end?103:100,high:end?104:102,low:end?97:99,volume:end?3_000_000:1_000_000};
  });
}
test('single stock balanced audit preserves early failure and includes eight technical checks',()=>{
  const d=auditBalanced({...quote,pb:9},finance,bars(),now);
  assert.equal(d.status,'no');
  assert.equal(d.checks.find(x=>x.label==='估值')?.status,'no');
  assert.equal(d.checks.filter(x=>x.rule?.includes('个别未达标')).length,8);
  assert.equal(d.checks.find(x=>x.label==='GitHub 插件技术分')?.status,'skipped');
});
test('missing/stale history never passes and the explicit unavailable state is preserved',()=>{
  const balanced=auditBalanced(quote,null,[],now);
  assert.equal(balanced.status,'missing');
  assert.equal(balanced.checks.filter(x=>x.value==='未取得足够新鲜日线'&&x.status==='missing').length,8);
  assert.equal(auditBreakout(null,[],now).status,'missing');
  assert.equal(auditBreakout({...quote,quotedAt:now-11*86_400_000},bars(true),now).status,'missing');
});
test('breakout audit uses the actual platform plugin and shows real negative indicator evidence',()=>{
  assert.ok(breakoutPlatform(bars(true),100));
  assert.equal(auditBreakout(quote,bars(true),now).status,'pass');
  assert.equal(breakoutPlatform(bars(),100),null);
  const d=auditBreakout(quote,bars(),now);
  assert.equal(d.status,'no');
  assert.equal(d.checks.find(x=>x.label==='突破判定')?.status,'no');
  assert.ok(d.checks.some(x=>x.label==='开盘 / MA60 / 收盘'&&x.value.includes('100')));
});
