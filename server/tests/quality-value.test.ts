import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calendar,type R,type RawFacts} from '../feeds/quality-value-data.js';
import {annualCheck,cashYield,rankQuality} from '../engine/quality-value.js';
import type {MarketRow} from '../engine/screener.js';

const now=Date.parse('2026-12-25T12:00:00Z'),p=calendar(now);
const quote=(code:string,pb=2):MarketRow=>({name:'测试公司',market:'沪',code,price:10,pb,pe:15,amount:10**8,turnover:1,ratio:1,secid:'1.'+code,quotedAt:now});
const annuals=()=>p.yearEnds.map((d,i)=>({REPORTDATE:d,NOTICE_DATE:(+d.slice(0,4)+1)+'-03-27',WEIGHTAVG_ROE:18+i,PARENT_NETPROFIT:200-i*18} as R));
const hist=()=>({annuals:annuals(),roes:[18,19,20,21,22],avg:20});
const rpt=(d:string,obj:R):R=>({REPORT_DATE:d,NOTICE_DATE:d,...obj});
const dividend=(ex:string,cash:number,extra:R={}):R=>({EX_DIVIDEND_DATE:ex,NOTICE_DATE:ex,PRETAX_BONUS_RMB:cash,ASSIGN_PROGRESS:'实施分配',...extra});
const facts=(industry='通用设备'):RawFacts=>({
  listings:[{LISTING_DATE:'2011-10-10'}],
  income:[rpt(p.current,{INDUSTRY_NAME:industry,DEDUCT_PARENT_NETPROFIT:24,PARENT_NETPROFIT:28}),rpt(p.annual,{DEDUCT_PARENT_NETPROFIT:34}),rpt(p.prev,{DEDUCT_PARENT_NETPROFIT:23})],
  equity:[rpt(p.current,{TOTAL_PARENT_EQUITY:200}),rpt(p.prev,{TOTAL_PARENT_EQUITY:150})],
  debt:[rpt(p.current,{DEBT_ASSET_RATIO:40})],ocf:[rpt(p.current,{NETCASH_OPERATE:30})],
  dividends:[dividend('2026-04-09',2)]
});
function evaluate(fs:RawFacts[],pbs:number[]=fs.map(()=>2)){
 const items=fs.map((_,i)=>({q:quote('60000'+i,pbs[i]),h:hist()}));
 return rankQuality(items,new Map(items.map((v,i)=>[v.q.code+'.SH',fs[i]])),p);
}
test('latest comparable quarter and five published annual periods obey statutory deadlines',()=>{
 assert.equal(p.current,'2026-09-30');assert.deepEqual(p.yearEnds,['2025-12-31','2024-12-31','2023-12-31','2022-12-31','2021-12-31']);
 assert.equal(calendar(Date.parse('2026-04-30T16:00:00Z')).current,'2026-03-31');
 assert.equal(calendar(Date.parse('2026-04-29T16:00:00Z')).current,'2025-09-30');
});
test('annual disclosures reject missing, future, and incomplete historical ROE; recent three all pass',()=>{
 const q=quote('600000'),maps=annuals().map(r=>new Map([['600000.SH',r]]));
 assert.equal(typeof annualCheck(q,maps,p,now),'object');maps[0].get('600000.SH')!.NOTICE_DATE='2026-12-26';
 assert.equal(annualCheck(q,maps,p,now),'missing');maps[1].get('600000.SH')!.WEIGHTAVG_ROE=11;
 assert.equal(annualCheck(q,maps,p,now),'no');
});
test('TTM rolls disclosed periods and uses average parent equity, not latest quarter weighted ROE',()=>{
 const r=evaluate([facts()]);assert.equal(r.rows.length,1);assert.equal(r.rows[0].score,10);
 assert.match(r.rows[0].evidence.find(e=>e.label==='扣非ROE（TTM）')!.value,/20\.000%/);
 const f=facts(); f.income[1].NOTICE_DATE='2026-12-26';assert.equal(evaluate([f]).missing,1);assert.equal(evaluate([f]).rows.length,0);
});
test('industry PB median is formed AFTER ROE filter and BEFORE advanced cash/valuation filters',()=>{
 const fs=[facts(),facts(),facts(),facts()];fs[3].income[0].DEDUCT_PARENT_NETPROFIT=0;fs[0].ocf[0].NETCASH_OPERATE=0;
 const r=evaluate(fs,[1,2,4,100]);assert.deepEqual(r.rows.map(i=>i.code),['600001']);assert.match(r.rows[0].evidence.find(e=>e.label==='同行PB中位数')!.value,/2\.0000 倍；同行样本 3/);
});
test('no pass for a missing cash flow, debt, unknown listing date, negative equity, finance or new listing',()=>{
 const fs=Array.from({length:6},()=>facts());fs[0].debt=[];fs[1].ocf=[];fs[2].listings=[];fs[3].equity[0].TOTAL_PARENT_EQUITY=-1;fs[4].income[0].INDUSTRY_NAME='股份制银行';fs[5].listings[0].LISTING_DATE=p.asOf;
 const r=evaluate(fs);assert.equal(r.rows.length,0);assert.equal(r.missing,3);
});
test('three-year CAGR is actual annual earnings over three intervals and never latest yoy',()=>{
 const q=quote('600000');const h=hist();h.annuals[0].PARENT_NETPROFIT=151;h.annuals[3].PARENT_NETPROFIT=150;h.annuals[0].SJLTZ=200;
 const out=rankQuality([{q,h}],new Map([['600000.SH',facts()]]),p);
 assert.equal(out.rows.length,0);
});
test('cash dividend yield excludes future/proposal and adjusts prior cash for later bonus shares',()=>{
 const a=[dividend('2026-04-01',2),dividend('2026-06-01',0,{BONUS_RATIO:10}),dividend('2027-01-01',99),dividend('2026-10-01',99,{ASSIGN_PROGRESS:'董事会预案'})];
 assert.equal(cashYield(a,p,10)?.pct,1);assert.equal(cashYield(a.concat(a[0]),p,10),null);
 const f=facts();f.dividends=[];assert.equal(evaluate([f]).rows.length,0);
});
test('ranking ties are deterministic and exact threshold boundaries kept',()=>{
 const a=facts();a.debt[0].DEBT_ASSET_RATIO=60;a.ocf[0].NETCASH_OPERATE=28*0.8;
 const r=evaluate([a,facts()]);assert.deepEqual(r.rows.map(i=>i.code),['600000','600001']);
});
