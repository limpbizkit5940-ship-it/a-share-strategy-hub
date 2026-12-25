import { checkScreenerSignal, readMarketSource } from '../../shared/screener-transport.js';
// Public Eastmoney data-centre reports only. No keys, private APIs or per-security scraping.
export type R = Record<string, unknown>;
export type Periods = { asOf: string; yearEnds: string[]; current: string; prev: string; annual: string; divFrom: string };
export type RawFacts = { listings: R[]; income: R[]; equity: R[]; debt: R[]; ocf: R[]; dividends: R[] };
export type Facts = { byCode: Map<string,RawFacts>; failures: number };
const base = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
const dayMs=86400000;
export const day = (v: unknown) => typeof v==='string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0,10) : '';
export const num = (v: unknown) => (typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v)) ? Number(v): null;
export function calendar(now: number): Periods {
  const asOf = new Date(now+8*3600000).toISOString().slice(0,10), y=+asOf.slice(0,4), md=asOf.slice(5);
  // Use the latest *uniform*, statutory disclosure cutoff; do not mix interim quarters between companies.
  const current = md>='11-01' ? y+'-09-30' : md>='09-01' ? y+'-06-30' : md>='05-01' ? y+'-03-31' : (y-1)+'-09-30';
  const yr=+current.slice(0,4), lastAnnual=md>='05-01' ? y-1 : y-2;
  const start=new Date(asOf+'T00:00:00Z'); const m=start.getUTCMonth(); start.setUTCFullYear(start.getUTCFullYear()-1); if(start.getUTCMonth()!==m) start.setUTCDate(0);
  return { asOf,current,prev:(yr-1)+current.slice(4),annual:(yr-1)+'-12-31',yearEnds:Array.from({length:5},(_,i)=>(lastAnnual-i)+'-12-31'),divFrom:start.toISOString().slice(0,10) };
}
type Body = { success?:boolean; code?:number; message?:string; result?:{count:number;pages:number;data:R[]} };
const memo=new Map<string,{rows:R[];at:number}>();
function save(key:string,rows:R[]) {
  if(memo.size>260) memo.delete(memo.keys().next().value!);
  memo.set(key,{rows,at:Date.now()});
}
async function allRows(report:string,columns:string,filter:string,sortColumns:string,signal:AbortSignal):Promise<R[]> {
  const key=[report,columns,filter,sortColumns].join('|'), cached=memo.get(key);
  checkScreenerSignal(signal); if(cached && Date.now()-cached.at<20*60_000)return cached.rows;
  async function page(p:number) {
    let last:unknown;
    for(let attempt=0;attempt<2;attempt++){
      checkScreenerSignal(signal);
      try {
        const url=base+'?'+new URLSearchParams({reportName:report,columns,filter,sortColumns,sortTypes:sortColumns.split(',').map(()=>'1').join(','),pageSize:'500',pageNumber:String(p),source:'WEB',client:'WEB'});
        const body=await readMarketSource(url,{},signal,res=>res.json()) as Body;
        if(body.code===9201&&body.message?.includes('为空')&&p===1) return {count:0,pages:0,data:[] as R[]};
        const v=body.result;
        if(!body.success||!v||!Array.isArray(v.data)||!Number.isInteger(v.count)||!Number.isInteger(v.pages)||v.pages<1||v.pages>32)throw Error(report+' 分页不可核对');
        return v;
      }catch(e){last=e}
    }
    throw last;
  }
  const first=await page(1), out=[...first.data];
  for(let p=2;p<=first.pages;p++) {const next=await page(p);if(next.pages!==first.pages||next.count!==first.count)throw Error('财报数据分页已变化');out.push(...next.data)}
  if(out.length!==first.count)throw Error('财报返回不完整');
  save(key,out); return out;
}
const inList=(name:string,values:string[],date=false)=>'('+name+' in ('+values.map(v=>(date?"'":'"')+v+(date?"'":'"')).join(',')+'))';
export async function readAnnual(periods:Periods,signal:AbortSignal) {
  const results=await Promise.all(periods.yearEnds.map(async date=>{
    const rows=await allRows('RPT_LICO_FN_CPD','SECUCODE,REPORTDATE,NOTICE_DATE,UPDATE_DATE,WEIGHTAVG_ROE,PARENT_NETPROFIT','(SECURITY_TYPE="A股")(REPORTDATE=\''+date+'\')','SECUCODE',signal);
    const map=new Map<string,R>();
    for(const r of rows){const code=String(r.SECUCODE);if(map.has(code)) throw Error('年报分页存在重复股票，暂停排名');map.set(code,r)}
    return map;
  }));return results;
}
export async function readDetails(ids:string[],p:Periods,signal:AbortSignal):Promise<Facts>{
  const byCode=new Map<string,RawFacts>(), bad=new Set<string>();
  const reportPeriods=[p.current,p.annual,p.prev], current="(REPORT_DATE='"+p.current+"')", dateFilter=inList('REPORT_DATE',reportPeriods,true);
  const specs: Array<[keyof RawFacts,string,string,string,string]>=[
    ['listings','RPT_F10_BASIC_ORGINFO','SECUCODE,LISTING_DATE','','SECUCODE'],
    ['income','RPT_DMSK_FN_INCOME','SECUCODE,REPORT_DATE,NOTICE_DATE,PARENT_NETPROFIT,DEDUCT_PARENT_NETPROFIT,INDUSTRY_NAME',dateFilter,'SECUCODE,REPORT_DATE'],
    ['equity','RPT_F10_FINANCE_GBALANCE','SECUCODE,REPORT_DATE,NOTICE_DATE,TOTAL_PARENT_EQUITY',inList('REPORT_DATE',[p.current,p.prev],true),'SECUCODE,REPORT_DATE'],
    ['debt','RPT_DMSK_FN_BALANCE','SECUCODE,REPORT_DATE,NOTICE_DATE,DEBT_ASSET_RATIO',current,'SECUCODE'],
    ['ocf','RPT_DMSK_FN_CASHFLOW','SECUCODE,REPORT_DATE,NOTICE_DATE,NETCASH_OPERATE',current,'SECUCODE'],
    ['dividends','RPT_SHAREBONUS_DET','SECUCODE,REPORT_DATE,NOTICE_DATE,EX_DIVIDEND_DATE,PRETAX_BONUS_RMB,BONUS_RATIO,IT_RATIO,ASSIGN_PROGRESS',"(EX_DIVIDEND_DATE>'"+p.divFrom+"')(EX_DIVIDEND_DATE<='"+p.asOf+"')",'SECUCODE,EX_DIVIDEND_DATE']
  ];
  const jobs:Array<()=>Promise<void>>=[];
  for(let i=0;i<ids.length;i+=48){
    const chunk=ids.slice(i,i+48), filter=inList('SECUCODE',chunk), allowed=new Set(chunk);
    for(const id of chunk)byCode.set(id,{listings:[],income:[],equity:[],debt:[],ocf:[],dividends:[]});
    for(const [key,report,columns,extra,sort] of specs)jobs.push(async()=>{
      const rows=await allRows(report,columns,filter+extra,sort,signal);
      for(const row of rows){const k=String(row.SECUCODE);if(!allowed.has(k))throw Error('财报代码集合不匹配');byCode.get(k)![key].push(row)}
    });
    for(let j=jobs.length-6;j<jobs.length;j++){const run=jobs[j];jobs[j]=async()=>{try{await run()}catch(e){checkScreenerSignal(signal);for(const id of chunk)bad.add(id)}}}
  }
  let next=0;
  await Promise.all(Array.from({length:Math.min(5,jobs.length)},async()=>{while(next<jobs.length){checkScreenerSignal(signal);await jobs[next++]()}}));
  for(const id of bad)byCode.delete(id);
  return {byCode,failures:bad.size};
}
export const oneYearAgo=(p:Periods)=>p.divFrom;
export const DAY=dayMs;
