/*
 * Port of JetQiao/stock-selection-skill/scripts/pb_roe_filter.py (strict rules), pinned at
 * 3292ba067648a9bfd0f381c5852388de297be128. Source https://github.com/JetQiao/stock-selection-skill
 * Copyright (c) 2026 Qiao
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions: The above copyright notice and this
 * permission notice shall be included in all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
 * BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
import type { MarketRow, QualityScan, ModeEvidence, ScreenBackup } from './screener.js';
import type { AuditCheck, AuditStatus, StrategyAudit } from '../../shared/stock-strategy-report.js';
import { calendar, day, num, readAnnual, readDetails, DAY, type Periods, type RawFacts, type R } from '../feeds/quality-value-data.js';

const fmt=(n:number,places=2)=>n.toLocaleString('zh-CN',{minimumFractionDigits:places,maximumFractionDigits:places});
const yuan=(n:number)=>fmt(n)+' 元';
const ev=(label:string,value:string,rule?:string):ModeEvidence=>({label,value,rule});
const suffix=(q:MarketRow)=>q.code+({沪:'.SH',深:'.SZ',京:'.BJ'} as const)[q.market];
const banned=/^(?:银行|保险|证券|多元金融|非银金融|房地产|股份制银行|国有大型银行|城商行|农商行)|金融控股|房地产开发|房地产服务|其他银行/;
const known=(v:number|null):v is number=>v!==null;
const disclosed=(r:R,report:string,asOf:string)=>day(r.NOTICE_DATE)>=report&&day(r.NOTICE_DATE)<=asOf;
const safeProfit=(rows:R[],period:string,p:Periods,field:string)=>{const r=one(rows,period,p);return r?num(r[field]):null};
function one(rows:R[],date:string,p:Periods) {
  const found=rows.filter(r=>day(r.REPORT_DATE)===date&&disclosed(r,date,p.asOf));
  return found.length===1?found[0]:null;
}
type Hist={ roes:number[]; annuals:R[]; avg:number };
type Fail='missing'|'no';
export function annualCheck(q:MarketRow,series:Map<string,R>[],p:Periods,now:number):Hist|Fail{
  if(/ST|退/i.test(q.name))return 'no';
  if(!q.quotedAt||q.quotedAt>now+5*60_000||now-q.quotedAt>10*DAY||!known(q.pb)||!known(q.price)||!known(q.amount))return 'missing';
  if(q.price<=0||q.pb<=0||q.amount<=0)return 'no';
  const annuals=series.map(s=>s.get(suffix(q))), knowns=annuals.map((r,i)=>r&&day(r.REPORTDATE)===p.yearEnds[i]&&disclosed(r,p.yearEnds[i],p.asOf)&&(!day(r.UPDATE_DATE)||day(r.UPDATE_DATE)<=p.asOf)?num(r.WEIGHTAVG_ROE):null);
  if(knowns.slice(0,3).some(n=>known(n)&&n<12))return 'no';
  if(!knowns.every(known))return 'missing';
  const avg=knowns.reduce((a,b)=>a+b,0)/5;
  return avg<15?'no':{annuals:annuals as R[],roes:knowns,avg};
}
export function cashYield(rows:R[],p:Periods,price:number):{pct:number;dps:number;note:string}|null{
  // Tax-inclusive cash per current share across executed ex-dates only. Normalize cash for bonus shares
  // or transfers at each event; never silently add cash on pre- and post-distribution share bases.
  let dps=0;const seen=new Set<string>(),parts:string[]=[];
  for(const r of [...rows].sort((a,b)=>String(a.EX_DIVIDEND_DATE).localeCompare(String(b.EX_DIVIDEND_DATE)))){
    const ex=day(r.EX_DIVIDEND_DATE);if(!ex||ex<=p.divFrom||ex>p.asOf)continue;
    if(r.ASSIGN_PROGRESS!=='实施分配')continue;
    if(!day(r.NOTICE_DATE)||day(r.NOTICE_DATE)>ex||seen.has(ex))return null;
    seen.add(ex);
    const split=r.BONUS_RATIO==null?0:num(r.BONUS_RATIO),trans=r.IT_RATIO==null?0:num(r.IT_RATIO),cash=r.PRETAX_BONUS_RMB==null?0:num(r.PRETAX_BONUS_RMB);
    if(cash===null||split===null||trans===null||cash<0||split<0||trans<0)return null;
    dps=(dps+cash/10)/(1+(split+trans)/10);
    parts.push(ex+' 每10股派'+fmt(cash)+'元'+(split+trans>0?'，送转'+fmt(split+trans)+'股':''));
  }
  return {pct:dps/price*100,dps,note:parts.join('；')||'近一年无已实施记录'};
}
type Core={q:MarketRow;h:Hist;f:RawFacts;income:R;industry:string;listed:string;roe:number;profit:number;profitParts:number[];equities:number[];docs:R[]};
function ttmParts(f: RawFacts, p: Periods) {
  const inc=[p.current,p.annual,p.prev].map(d=>one(f.income,d,p)), eq=[p.current,p.prev].map(d=>one(f.equity,d,p));
  return { inc,eq,profitParts:inc.map(r=>r?num(r.DEDUCT_PARENT_NETPROFIT):null),equities:eq.map(r=>r?num(r.TOTAL_PARENT_EQUITY):null) };
}
function core(q:MarketRow,h:Hist,f:RawFacts|undefined,p:Periods):Core|Fail {
  if(!f)return 'missing';
  const listed=f.listings.length===1?day(f.listings[0].LISTING_DATE):'';
  if(!listed)return 'missing';if(listed>=p.divFrom)return 'no';
  const income=one(f.income,p.current,p); const industry=typeof income?.INDUSTRY_NAME==='string'?income.INDUSTRY_NAME.trim():'';
  if(!income||!industry)return 'missing';if(banned.test(industry))return 'no';
  const {inc,eq,profitParts,equities}=ttmParts(f,p);
  if(!profitParts.every(known)||!equities.every(known))return 'missing';
  if(equities.some(e=>e<=0))return 'no';
  const profit=profitParts[0]+profitParts[1]-profitParts[2],roe=100*profit/((equities[0]+equities[1])/2);
  if(roe<15)return 'no';
  return {q,h,f,income,industry,listed,roe,profit,profitParts,equities,docs:[...inc,...eq] as R[]};
}
export function rankQuality(items:{q:MarketRow;h:Hist}[],byCode:Map<string,RawFacts>,p:Periods, inspect?: { code: string; median?: number; peers?: number }) {
  const cores:Core[]=[],groups=new Map<string,number[]>();
  let missing=0;
  for(const {q,h} of items){const c=core(q,h,byCode.get(suffix(q)),p);if(c==='missing'){missing++;continue}if(c==='no')continue;cores.push(c);const v=groups.get(c.industry)??[];v.push(q.pb!);groups.set(c.industry,v)}
  for(const vs of groups.values())vs.sort((a,b)=>a-b);
  const rows:Awaited<ReturnType<QualityScan>>['rows']=[];
  for(const c of cores){
    const {q,h,f,income,roe,industry}=c;const vs=groups.get(industry)!, m=Math.floor(vs.length/2), median=vs.length%2?vs[m]:(vs[m-1]+vs[m])/2;
    if(inspect?.code===q.code){inspect.median=median;inspect.peers=vs.length}
    if(q.pb!>median)continue;
    const debtDoc=one(f.debt,p.current,p), cfDoc=one(f.ocf,p.current,p), debt=debtDoc?num(debtDoc.DEBT_ASSET_RATIO):null,cf=cfDoc?num(cfDoc.NETCASH_OPERATE):null;
    const profit=num(income.PARENT_NETPROFIT),end=num(h.annuals[0].PARENT_NETPROFIT),start=num(h.annuals[3].PARENT_NETPROFIT),div=cashYield(f.dividends,p,q.price!);
    // Named conditions are mandatory, unlike upstream's pass-on-missing advanced filters.
    if((known(debt)&&debt>60)||(known(profit)&&profit<=0)||(known(end)&&end<=0)||(known(start)&&start<=0)||(div&&div.pct<1))continue;
    if(debt===null||cf===null||profit===null||start===null||end===null||!div){missing++;continue}
    const ratio=cf/profit,growth=(Math.cbrt(end/start)-1)*100;if(ratio<0.8||growth<10)continue;
    const score=roe/q.pb!,nDates=[p.current,p.annual,p.prev], ages=[p.current,p.prev];
    const evidence=[
      ev('策略来源','JetQiao/stock-selection-skill · 3292ba06 · MIT','PB-ROE 严格条件适配；本系统不把报告期ROE当作扣非TTM，不把同比当作三年复合增速，缺项不放行。'),
      ev('本轮行情',q.name+' '+q.code+'，价格 '+fmt(q.price!)+' 元，PB '+fmt(q.pb!,4)+' 倍',new Date(q.quotedAt!).toISOString().replace('T',' ').slice(0,19)+' UTC；PB须为正。'),
      ev('上市时间与行业',c.listed+'；'+industry,'东财公司概况、利润表；上市超过1年，排除ST、退市、金融及房地产。'),
      ev('扣非ROE（TTM）',fmt(roe,3)+'%','≥15%；近12月扣非归母净利 ÷ 期初期末平均归母净资产，不是公告加权ROE。'),
      ev('近12月扣非归母净利',yuan(c.profit),nDates.map((d,i)=>d+'：'+yuan(c.profitParts[i])).join('；')+'。本期累计＋上年全年－上年同期。'),
      ev('归母净资产',ages.map((d,i)=>d+'：'+yuan(c.equities[i])).join('；'),'期末和上年同期末的算术平均；来源：东财合并资产负债表。'),
      ev('连续五年年报加权ROE',p.yearEnds.map((d,i)=>d.slice(0,4)+'年 '+fmt(h.roes[i])+'%').join('；'),'最近3年逐年≥12%；5年均值 '+fmt(h.avg)+'%（≥15%）。来源：东财业绩报表。'),
      ev('同行PB中位数',fmt(median,4)+' 倍；同行样本 '+vs.length+' 家','按原策略：先剔除不合规标的并做ROE初筛，再按行业分组；本股PB '+fmt(q.pb!,4)+' ≤ 同组中位数（并非全行业）。'),
      ev('资产负债率',fmt(debt)+'%',p.current+'；东财资产负债表，≤60%。'),
      ev('现金流覆盖净利润',fmt(ratio,3)+' 倍',p.current+' 合并经营现金流净额 '+yuan(cf)+' / 同期归母净利 '+yuan(profit)+'，须≥0.8。'),
      ev('三年归母净利复合增速',fmt(growth)+'%',p.yearEnds[3]+' '+yuan(start)+' 至 '+p.yearEnds[0]+' '+yuan(end)+'；(期末/期初)^(1/3)−1 ≥10%。'),
      ev('近一年税前现金股息率',fmt(div.pct)+'%',div.note+'；折合每股 '+fmt(div.dps,4)+' 元 ÷ 报价 '+fmt(q.price!)+' 元，须≥1%。来源：东财已实施分红除息记录。'),
      ev('公告与统计截止',p.asOf+'；统一财报期 '+p.current,'年度报表公告：'+h.annuals.map(r=>day(r.NOTICE_DATE)).join('、')+'；利润表/归母权益公告：'+c.docs.map(r=>day(r.NOTICE_DATE)).join('、')+'；负债/现金流公告：'+day(debtDoc!.NOTICE_DATE)+'、'+day(cfDoc!.NOTICE_DATE)+'。'),
      ev('排序分（不是收益率）',fmt(score,4),fmt(roe,4)+' ÷ '+fmt(q.pb!,4)+'；降序排列，同分按股票代码。最多30只。')
    ];
    rows.push({code:q.code,score,reasons:['盈利连续达标','同行估值不高于中位数','现金流、负债、分红和成长达标'],evidence});
  }
  rows.sort((a,b)=>b.score-a.score||a.code.localeCompare(b.code));
  return {rows,missing};
}
export const evaluateQualityUniverse:QualityScan=async(quotes,now,signal)=>{
  const p=calendar(now);const tables=await readAnnual(p,signal);
  let missing=0;const items:{q:MarketRow;h:Hist}[]=[];
  for(const q of quotes){const h=annualCheck(q,tables,p,now);if(h==='missing')missing++;else if(h!=='no')items.push({q,h})}
  const facts=await readDetails(items.map(({q})=>suffix(q)),p,signal);
  if(facts.failures)throw Error('质量价值：部分财报批次未完整取得，不能可靠计算同行中位数；请稍后再试。');
  const out=rankQuality(items,facts.byCode,p);missing+=out.missing;
  return {rows:out.rows,checked:quotes.length,missing,warnings:missing?['质量价值：'+missing+' 只缺核验所需数据，未计为达标。']:[]};
};

const compare = (value: number | null, accept: (value: number) => boolean): AuditStatus =>
  value === null ? 'missing' : accept(value) ? 'pass' : 'no';

export async function inspectQualityStock(q: MarketRow, now: number, backup: ScreenBackup, signal: AbortSignal): Promise<StrategyAudit> {
  const p=calendar(now), id=suffix(q), checks:AuditCheck[]=[];
  const add=(label:string,value:string,rule:string,status:AuditStatus='info')=>checks.push({label,value,rule,status});
  const [annualData, ownFacts] = await Promise.allSettled([readAnnual(p,signal),readDetails([id],p,signal)]);
  const tables=annualData.status==='fulfilled'?annualData.value:null;
  const f=ownFacts.status==='fulfilled'?ownFacts.value.byCode.get(id):undefined;
  const roes=p.yearEnds.map((d,i)=>{
    const r=tables?.[i].get(id);
    return r&&day(r.REPORTDATE)===d&&disclosed(r,d,p.asOf)&&(!day(r.UPDATE_DATE)||day(r.UPDATE_DATE)<=p.asOf)?num(r.WEIGHTAVG_ROE):null;
  });
  const avg=roes.every(known)?roes.reduce((a,b)=>a+b,0)/5:null;
  const h=tables?annualCheck(q,tables,p,now):undefined;
  const pre=h&&h!=='no'&&h!=='missing'?core(q,h,f,p):undefined;
  const report=(r:R|null|undefined)=>r?'（公告 '+day(r.NOTICE_DATE)+'）':'';
  const qualifiedPrice=q.price!==null&&q.price>0;
  const validQuote=q.quotedAt!==null&&q.quotedAt<=now+5*60_000&&now-q.quotedAt<=10*DAY;
  add('财报覆盖',p.asOf+' 截止 · 统一财报期 '+p.current,'东财业绩报表、合并财务报表、公司概况及已实施分红；只读截至本次已披露记录。');
  add('股票范围与行情',q.name+'；PB '+(q.pb===null?'缺数据':fmt(q.pb,4)+' 倍'),'排除 ST / 退市；有效行情不超过10日，正常成交且股价、PB为正。',
    /ST|退/i.test(q.name)?'no':!validQuote||q.price===null||q.pb===null||q.amount===null?'missing':qualifiedPrice&&q.pb>0&&q.amount>0?'pass':'no');
  roes.forEach((r,i)=>add(p.yearEnds[i].slice(0,4)+'年年报加权 ROE',r===null?'缺少可核对的年报':fmt(r)+'%'+report(tables?.[i].get(id)),
    i<3?'最近3年逐年≥12%':'计入五年平均值',r===null?'missing':i<3?(r>=12?'pass':'no'):'info'));
  add('五年平均加权 ROE',avg===null?'未取得五期完整年报':fmt(avg)+'%','五年均值≥15%。',compare(avg,x=>x>=15));
  const listed=f?.listings.length===1?day(f.listings[0].LISTING_DATE):'';
  add('上市时间',listed||'缺数据','上市超过1年。',listed?(listed<p.divFrom?'pass':'no'):'missing');
  const income=f?one(f.income,p.current,p):null, iName=income?.INDUSTRY_NAME;
  const industry=typeof iName==='string'?iName.trim():'';
  add('行业',industry?industry+report(income):'缺数据','排除金融和房地产。',industry?(banned.test(industry)?'no':'pass'):'missing');
  const parts=f?ttmParts(f,p):null, profits=parts?.profitParts??[null,null,null], equities=parts?.equities??[null,null];
  const ttm=profits.every(known)?profits[0]+profits[1]-profits[2]:null;
  const roe=ttm!==null&&equities.every(known)&&equities.every(x=>x>0)?100*ttm/((equities[0]!+equities[1]!)/2):null;
  add('扣非 ROE（TTM）',roe===null?'缺少有效利润或归母权益':fmt(roe,3)+'%','≥15%；TTM 扣非归母净利 ÷ 期初期末平均归母净资产。',compare(roe,x=>x>=15));
  add('扣非归母净利 / 归母净资产',
    [p.current,p.annual,p.prev].map((d,i)=>d+' 扣非净利 '+(profits[i]===null?'缺数据':yuan(profits[i]!)+report(parts?.inc[i]))).concat(
      [p.current,p.prev].map((d,i)=>d+' 归母权益 '+(equities[i]===null?'缺数据':yuan(equities[i]!)+report(parts?.eq[i])))).join('；'),
    '近12月扣非净利＝本期累计＋上年全年－上年同期；两期归母净资产必须为正。',equities.some(v=>v!==null&&v<=0)?'no':equities.every(known)?'info':'missing');
  const downstreamStart=checks.length;
  const debtDoc=f?one(f.debt,p.current,p):null, cfDoc=f?one(f.ocf,p.current,p):null;
  const debt=debtDoc?num(debtDoc.DEBT_ASSET_RATIO):null, cf=cfDoc?num(cfDoc.NETCASH_OPERATE):null, profit=income?num(income.PARENT_NETPROFIT):null;
  const endDoc=tables?.[0].get(id), startDoc=tables?.[3].get(id);
  const end=roes[0]===null?null:num(endDoc?.PARENT_NETPROFIT), start=roes[3]===null?null:num(startDoc?.PARENT_NETPROFIT);
  const growth=end!==null&&start!==null&&start>0&&end>0?(Math.cbrt(end/start)-1)*100:null;
  const div=f&&qualifiedPrice?cashYield(f.dividends,p,q.price!):null;
  const ratio=cf!==null&&profit!==null&&profit>0?cf/profit:null;
  add('资产负债率',debt===null?'缺数据':fmt(debt)+'%'+report(debtDoc),'同期资产负债率≤60%。',compare(debt,x=>x<=60));
  add('经营现金流 / 归母净利', (ratio===null?'无法计算':fmt(ratio,3)+' 倍')+'；经营现金流 '+(cf===null?'缺数据':yuan(cf)+report(cfDoc))+'；归母净利 '+(profit===null?'缺数据':yuan(profit)+report(income)),
    '归母净利必须为正，现金流覆盖≥0.8。',profit!==null&&profit<=0?'no':compare(ratio,x=>x>=0.8));
  add('三年归母净利复合增速',(growth===null?'无法计算':fmt(growth)+'%')+'；'+p.yearEnds[3]+' '+(start===null?'缺数据':yuan(start)+report(startDoc))+' → '+p.yearEnds[0]+' '+(end===null?'缺数据':yuan(end)+report(endDoc)),
    '期初、期末归母净利均为正，三年复合增速≥10%。',(start!==null&&start<=0)||(end!==null&&end<=0)?'no':compare(growth,x=>x>=10));
  add('近一年税前现金股息率',div?fmt(div.pct)+'%；'+div.note:'缺少可核对记录或报价','按已实施除息的现金分红，现金股息率≥1%。',compare(div?.pct??null,x=>x>=1));

  const mark = (r: unknown): StrategyAudit['status'] => r==='no'?'no':'missing';
  if (!pre || pre==='no' || pre==='missing' || !tables || !f || !h || h==='no' || h==='missing') {
    for (const x of checks.slice(downstreamStart)) {
      if(x.status==='pass'||x.status==='no') {
        x.value += '（该指标参考阈值'+(x.status==='pass'?'已满足':'未满足')+'）';
        x.status='skipped';
      }
    }
    add('同行 PB 中位数','未进入同行估值阶段','先过行情、行业和盈利能力初筛；已能读取的后续财务数值仍列出，仅供核对。','skipped');
    return {status:mark(pre??h),checks};
  }
  try {
    const snapshot=await backup.market(signal);
    const universe=snapshot.rows;
    const same=universe.find(u=>u.code===q.code);
    if (universe.length!==snapshot.total||!same) throw new Error('行情覆盖不全');
    const items=universe.flatMap(u=>{
      if(u.code===q.code)return [{q,h}];
      const peer=annualCheck(u,tables,p,now);
      return peer==='no'||peer==='missing'?[]:[{q:u,h:peer}];
    });
    const financial=await readDetails(items.filter(({q:u})=>u.code!==q.code).map(({q:u})=>suffix(u)),p,signal);
    if(financial.failures)throw new Error('同行财报数据不齐');
    financial.byCode.set(id,f);
    const inspected:{code:string;median?:number;peers?:number}={code:q.code};
    const ranked=rankQuality(items,financial.byCode,p,inspected);
    if(inspected.median===undefined||!inspected.peers)throw new Error('无可核对的同行组');
    add('同行 PB 中位数',fmt(inspected.median,4)+' 倍；初筛同行 '+inspected.peers+' 家，本股 '+fmt(q.pb!,4)+' 倍',
      '本股 PB ≤ 同行初筛组中位数；本次交易所清单行情覆盖 '+universe.length+'/'+snapshot.total+'，不是用本股代替行业。',q.pb!<=inspected.median?'pass':'no');
    const selected=ranked.rows.find(row=>row.code===q.code);
    if(selected) {
      add('排序分（仅规则分）',fmt(selected.score,4),'扣非 ROE（TTM）÷ PB；这里不标本股在最新市场榜的名次。');
      return {status:'pass',checks};
    }
    return {status:checks.some(k=>k.status==='no')?'no':'missing',checks};
  } catch {
    add('同行 PB 中位数','本次无法确认同行中位数','没有使用部分行情、历史榜单或本股 PB 代替，不认定已通过。','missing');
    return {status:checks.some(k=>k.status==='no')?'no':'missing',checks};
  }
}
