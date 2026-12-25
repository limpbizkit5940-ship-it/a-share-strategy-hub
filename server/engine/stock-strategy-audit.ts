import { withScreenerDeadline } from '../../shared/screener-transport.js';
import type { AuditCheck, StrategyAudit, StockStrategyReport } from '../../shared/stock-strategy-report.js';
import type { Candle } from '../../shared/types.js';
import { getTencentStockQuote, marketCode, officialTencentBackup } from '../feeds/screener-backup.js';
import { breakoutEvidence, breakoutPlatform, type BreakoutTrace } from './platform-breakout.js';
import { inspectQualityStock } from './quality-value.js';
import { checkCheap, checkTechnical, completedCandles, fetchScreenJson, parseFinance, recentReportPeriods, screenerFacets, technicalRuleNames, type FinancialRow, type MarketRow } from './screener.js';
import { scoreWithGithubPlugin } from './github-stock-analyzer.js';

const day = 86_400_000;
const shown = (n: number | null, suffix = '') => n === null ? '缺数据' : Number.isFinite(n) ? Number(n.toPrecision(7)).toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + suffix : n === Infinity ? '+∞' : '无法计算';

async function reportForStock(code: string, now: number, signal: AbortSignal): Promise<FinancialRow | null> {
  for (const period of recentReportPeriods(now)) {
    const query = new URLSearchParams({
      reportName: 'RPT_LICO_FN_CPD', filter: '(SECURITY_CODE="' + code + '")(REPORTDATE=\'' + period + '\')',
      pageNumber: '1', pageSize: '50', sortColumns: 'SECURITY_CODE,UPDATE_DATE', sortTypes: '1,-1',
      source: 'WEB', client: 'WEB', columns: 'SECURITY_CODE,REPORTDATE,NOTICE_DATE,SECURITY_TYPE,TOTAL_OPERATE_INCOME,YSTZ,PARENT_NETPROFIT,SJLTZ,WEIGHTAVG_ROE'
    });
    const raw = await fetchScreenJson('https://datacenter-web.eastmoney.com/api/data/v1/get?' + query, signal)
      .catch(() => fetchScreenJson('https://datacenter-web.eastmoney.com/api/data/v1/get?' + query, signal)) as
      { success?: boolean; code?: number; result?: { pages: number; data?: Record<string, unknown>[] } | null };
    if (raw.code===9201 || (raw.success && raw.result===null)) continue;
    if (!raw.success || raw.result?.pages!==1 || !Array.isArray(raw.result.data)) throw new Error('单股财报返回不完整');
    const rows = raw.result.data.filter(r=>r.SECURITY_CODE===code).map(r=>parseFinance(r,now))
      .filter((r):r is FinancialRow=>r!==null).sort((a,b)=>b.notice.localeCompare(a.notice));
    if (rows.length) return rows[0];
  }
  return null;
}

function baseChecks(q: MarketRow | null, now: number): AuditCheck {
  const rule='排除 ST、退市，股价和成交额为正，行情为近10日内的数据。';
  if(!q) return {label:'股票范围与有效行情',value:'未取得可核对的该股行情',rule,status:'missing'};
  const v=checkCheap(q,null,[],now);
  return {label:'股票范围与有效行情',value:q.name+' · 股价 '+shown(q.price,' 元')+' · 成交 '+shown(q.amount,' 元'),rule,
    status:v.pass?'pass':v.missing?'missing':'no'};
}
function row(label:string,value:string,rule:string,status:AuditCheck['status']): AuditCheck { return {label,value,rule,status}; }
function complete(checks:AuditCheck[]): StrategyAudit['status'] {
  return checks.some(x=>x.status==='no')?'no':checks.some(x=>x.status==='missing')?'missing':'pass';
}

export function auditBalanced(q:MarketRow|null,f:FinancialRow|null,candles:Candle[],now:number): StrategyAudit {
  const common=baseChecks(q,now);
  const condition=(values:(number|null)[], test:()=>boolean):AuditCheck['status']=>values.some(x=>x===null)?'missing':test()?'pass':'no';
  const tech=checkTechnical(candles,now);
  const measures = [
    common,
    row('业绩',f?f.period+' 财报期，公告 '+f.notice+' · 归母净利 '+shown(f.profit,' 元')+' · 营收同比 '+shown(f.revenueYoy,'%')+' · 净利同比 '+shown(f.profitYoy,'%')+' · ROE '+shown(f.roe,'%'):'最近3个候选财报期无可核对记录或读取失败',
      screenerFacets.finance+'；东方财富财报。',f?condition([f.profit,f.revenueYoy,f.profitYoy,f.roe],()=>f.profit!>0&&f.revenueYoy!>0&&f.profitYoy!>0&&f.roe!>0):'missing'),
    row('成交活跃度',q?'成交 '+shown(q.amount,' 元')+' · 换手 '+shown(q.turnover,'%')+' · 量比 '+shown(q.ratio):'没有有效行情',screenerFacets.activity,
      q&&common.status==='pass'?condition([q.amount,q.turnover,q.ratio],()=>q.amount!>=1e8&&q.turnover!>=1&&q.turnover!<=20&&q.ratio!>=1):'skipped'),
    row('估值',q?'动态 PE '+shown(q.pe)+' · PB '+shown(q.pb):'没有有效行情',screenerFacets.valuation,
      q&&common.status==='pass'?condition([q.pe,q.pb],()=>q.pe!>0&&q.pe!<=50&&q.pb!>0&&q.pb!<=8):'skipped'),
    row('技术面总门槛',tech?'符合 '+tech.score+'/8 项（截至 '+tech.date+' 收盘）':'日线不足80根或最后一个收盘已超过10日',screenerFacets.technical,tech?(tech.score>=5?'pass':'no'):'missing')
  ];
  const pre = q ? checkCheap(q,f,['activity','valuation','finance'],now) : {pass:false,missing:'quote'};
  const stockScore = tech ? scoreWithGithubPlugin(candles) : null;
  const output = [
    ...measures,
    ...(tech?.checks?tech.checks.map(x=>row(x.rule,x.evidence,'判定使用同一批已收盘日线；个别未达标不等于技术总门槛未通过。',x.passed?'pass':'no')):technicalRuleNames.map(name=>row(name,'未取得足够新鲜日线',name,'missing'))),
    row('GitHub 插件技术分',stockScore?String(stockScore.score)+' 原始分':'没有有效插件评分','@kamuira/stock-analyzer 1.4.1；未接入指数，使用插件默认中性。仅通过全部门槛才用此分排序。',pre.pass&&tech&&tech.score>=5?(stockScore?'pass':'missing'):'skipped'),
    ...(stockScore?.indicators??[]).map(x=>row(x.name,
      [...x.values.map(v=>v.label+' '+shown(v.value)),...x.signals].join(' · ')||'插件未返回单项数值或信号','插件原始输出，仅作参考。','info'))
  ];
  const status=!pre.pass?(pre.missing?'missing':'no'):!tech?'missing':tech.score<5?'no':stockScore?'pass':'missing';
  return {status,checks:output};
}

export function auditBreakout(q:MarketRow|null,candles:Candle[],now:number):StrategyAudit {
  const common=baseChecks(q,now), checks=[common];
  const dataLabel='InStock：近60个交易日（按旧到新查找）；至少61根有效日线，最后一日不超过10日。';
  const eligible=candles.length>=61&&now-candles[candles.length-1].ts<=10*day;
  checks.push(row('突破历史窗口',eligible?String(candles.length)+' 根可用，核对至 '+candles[candles.length-1].date:'历史日线缺失、过期或不足61根',dataLabel,eligible?'pass':'missing'));
  if (eligible) {
    const trace:BreakoutTrace={tested:0,crossed:0};
    const multiplier=q&&/^68[89]/.test(q.code)?1:100;
    const hit=breakoutPlatform(candles,multiplier,trace);
    if (hit) {
      checks.push(...breakoutEvidence(hit,'腾讯财经',candles[candles.length-1].date).map(x=>({...x,status:common.status==='pass'?'pass' as const:'info' as const})));
    } else if (trace.last) {
      const x=trace.last, ruleStatus=(v:boolean):AuditCheck['status']=>v?'pass':'no';
      checks.push(row('突破判定',trace.badPlatform?'满足放量的候选日被突破前平台规则否决。':'没有交易日同时满足上穿和放量条件。',
        '核对 '+trace.tested+' 个可计算交易日，'+trace.crossed+' 日开盘低于并收于 MA60 或以上；下列数字为最后一个检查日 '+x.date+'（供复核，不代替窗口结论）。','no'));
      checks.push(row('开盘 / MA60 / 收盘',[x.open,x.ma60,x.close].map(v=>shown(v)).join(' / '),'开盘 < MA60 ≤ 收盘',ruleStatus(x.open<x.ma60&&x.ma60<=x.close)));
      checks.push(row('当日涨幅',shown(x.roc,'%'),'相对上一个前复权收盘 ≥2%，且收盘不低于开盘。',ruleStatus(x.roc>=2&&x.close>=x.open)));
      checks.push(row('成交额估算',shown(x.amount,' 元'),'前复权收盘 × 当日成交股数 ≥2亿元。',ruleStatus(x.amount>=2e8)));
      checks.push(row('放量倍数',shown(x.volumeRatio,' 倍')+' · '+shown(x.shares,' 股')+' / '+shown(x.fiveDayShares,' 股'),'当日成交股数 ÷ 此前5日均量 ≥2。',ruleStatus(x.volumeRatio>=2)));
      checks.push(row('突破前平台',trace.badPlatform?trace.badPlatform.date+' 偏离 '+shown(trace.badPlatform.gap*100,'%'):'前置放量与上穿条件未同时成立，未进入平台检查。',
        '此前每个可核对日 (MA60 − 收盘)/MA60 必须严格介于 −5% 与20%。',trace.badPlatform?'no':'skipped'));
    }
    const status=common.status==='pass'?(hit?'pass':'no'):common.status==='no'?'no':'missing';
    return {status,checks};
  }
  checks.push(
    row('均线上穿','没有足够的新鲜日线','开盘 < MA60 ≤ 收盘。','skipped'),
    row('当日涨幅与成交','没有足够的新鲜日线','相对前一根收盘 ≥2%，收盘不低于开盘；收盘 × 股数 ≥2亿元。','skipped'),
    row('放量倍数','没有足够的新鲜日线','当日成交股数 ÷ 此前5日均量 ≥2。','skipped'),
    row('突破前平台','没有足够的新鲜日线','此前每个可核对日的偏离严格介于 −5% 与20%。','skipped')
  );
  return {status:complete(checks),checks};
}

export async function inspectStockStrategies(code: string, now = Date.now()):Promise<StockStrategyReport> {
  const item=marketCode(code);
  if (!item) throw new Error('只支持沪深京 A 股的6位股票代码。');
  return withScreenerDeadline(90_000, async signal => {
    const meta={...item,secid:(item.market==='沪'?'1.':'0.')+code,name:code,price:null,amount:null,turnover:null,ratio:null,pe:null,pb:null,quotedAt:null};
    const [quote, finance, raw] = await Promise.all([
      getTencentStockQuote(code,signal).catch(()=>null),reportForStock(code,now,signal).catch(()=>null),
      officialTencentBackup.technical(meta,signal).catch(()=>[])
    ]);
    const breakoutDaily = completedCandles(raw,now,true);
    const balancedDaily = breakoutDaily.filter(x=>x.volume>0);
    const first=breakoutDaily[0], last=breakoutDaily[breakoutDaily.length-1];
    const quality=await inspectQualityStock(quote??meta,now,officialTencentBackup,signal);
    return {
      code, name:quote?.name??null, market:item.market, price:quote?.price??null, quotedAt:quote?.quotedAt??null,
      quoteSource:quote?'腾讯财经':null, checkedAt:Date.now(),
      history:first&&last?{source:'腾讯财经前复权日线', bars:breakoutDaily.length,firstDate:first.date,lastDate:last.date,recent:now-last.ts<=10*day}:null,
      strategies:{balanced:auditBalanced(quote,finance,balancedDaily,now),quality,breakout:auditBreakout(quote??meta,breakoutDaily,now)}
    };
  });
}
