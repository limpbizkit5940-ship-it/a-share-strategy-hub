import React, { useEffect, useState } from 'react';
import type { StockSearchItem } from '../../shared/types';
import type { AuditStatus, StockStrategyReport } from '../../shared/stock-strategy-report';
import { inspectScreenStock, searchStocks } from '../lib/api';
import { breakoutSource } from '../../server/engine/platform-breakout';
import { rankingPlugin } from '../../server/engine/github-stock-analyzer';

const strategies = {
  balanced: { name:'综合均衡', source:rankingPlugin.repo, label:'隆神四维初筛 + stock-analyzer 1.4.1' },
  quality: { name:'质量价值', source:'https://github.com/JetQiao/stock-selection-skill/tree/3292ba067648a9bfd0f381c5852388de297be128', label:'PB-ROE 严格规则 · 3292ba06' },
  breakout: { name:'放量突破', source:breakoutSource, label:'InStock 平台突破规则 · b6e0ca22' }
} as const;
const keys=Object.keys(strategies) as (keyof typeof strategies)[];
const statusLabels:Record<AuditStatus,string>={pass:'已通过',no:'未达标',missing:'数据不足',skipped:'未用于判定',info:'参考'};
const colors:Record<AuditStatus,string>={pass:'text-teal-200',no:'text-rose-200',missing:'text-amber-200',skipped:'text-slate-300',info:'text-slate-400'};
const formatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const codePattern=/^(?:60|68|00|30|92|[48]\d)\d{4}$/;

export function StockStrategyLookup({active}:{active:boolean}) {
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState<StockSearchItem|null>(null);
  const [items,setItems]=useState<StockSearchItem[]>([]);
  const [searchInfo,setSearchInfo]=useState('');
  const [report,setReport]=useState<StockStrategyReport|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const trimmed=query.trim();
  const code=selected?.code??(codePattern.test(trimmed)?trimmed:null);
  useEffect(()=>{
    setItems([]);setSearchInfo('');
    if(!active||selected||!trimmed) return;
    let ignore=false;
    const timer=window.setTimeout(()=>{
      setSearchInfo('正在查找…');
      void searchStocks(trimmed).then(found=>{
        if(ignore)return;
        const valid=found.filter(x=>codePattern.test(x.code)&&x.name!=='A股 '+x.code);
        setItems(valid);
        setSearchInfo(valid.length?'':code?'可直接按完整代码核对。':'没有匹配的股票，请试完整6位代码。');
      }).catch(()=>{if(!ignore)setSearchInfo('股票联想暂不可用，也可直接输入6位代码。');});
    },250);
    return ()=>{ignore=true;window.clearTimeout(timer);};
  },[active,selected,trimmed,code]);

  async function generate(event:React.FormEvent) {
    event.preventDefault();
    const target=code??(items.length===1?items[0].code:null);
    if(busy)return;
    if(!target){setError('请先点选一只股票，或输入完整的6位 A 股代码。');return;}
    if(!code&&items.length===1)setSelected(items[0]);
    setError('');setBusy(true);setReport(null);
    try {
      const data=await inspectScreenStock(target);
      if(data.code!==target)throw new Error('数据和选中的股票不一致，没有显示其他股票。');
      setReport(data);
    } catch(e) {
      setError(e instanceof Error?e.message:'暂时无法完成核对。');
    } finally {setBusy(false);}
  }

  return <section aria-label="自定义选股" className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-5">
    <form onSubmit={generate}>
      <label htmlFor="single-stock-query" className="text-base font-bold text-white">自定义选股</label>
      <p id="single-stock-help" className="mt-1 text-sm leading-relaxed text-slate-300">
        选一只 A 股，点一次「一键生成」，在同一页查看三套策略的指标、门槛和核对结果，不影响下方市场排行。
      </p>
      <div className="mt-2 flex gap-2">
        <input id="single-stock-query" aria-describedby="single-stock-help" aria-invalid={!!error} className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-400"
          value={query} disabled={busy} maxLength={22} autoComplete="off" placeholder="股票名称或6位代码，如贵州茅台"
          onChange={e=>{setQuery(e.currentTarget.value);setSelected(null);setReport(null);setError('');}} />
        <button type="submit" disabled={busy} className="min-h-11 shrink-0 rounded-lg bg-teal-500 px-3 text-sm font-bold text-slate-950 disabled:opacity-60">一键生成</button>
      </div>
      {selected&&<p className="mt-2 text-sm text-teal-200">已选：{selected.name}（{selected.code}）</p>}
      {items.length>0&&!selected&&<ul aria-label="匹配股票" className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950">
        {items.map(item=><li key={item.code}>
          <button type="button" disabled={busy} className="min-h-11 w-full break-words border-b border-slate-800 px-3 py-2 text-left text-sm text-slate-100 hover:bg-slate-800"
            onClick={()=>{setSelected(item);setQuery(item.name+'（'+item.code+'）');setReport(null);setError('');}}>{item.name} · {item.code}</button>
        </li>)}
      </ul>}
      {!busy&&searchInfo&&<p role="status" className="mt-2 text-sm text-slate-400">{searchInfo}</p>}
      {busy&&<p role="status" className="mt-2 text-sm text-teal-200">正在核对三套策略。质量价值如需核对同行财报，可能稍慢。</p>}
      {error&&<p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
    </form>
    {report&&<div className="mt-4 space-y-3 border-t border-slate-800 pt-3 text-sm leading-relaxed text-slate-200" aria-label="单股三套策略明细">
      <div>
        <h2 className="text-lg font-bold text-white">{report.name??'股票名称未核实'}（{report.code}）· 策略明细</h2>
        <p>{report.market??''} A 股 · {report.quoteSource??'未取得报价'}{report.price!==null&&<> · 股价 <strong className="text-cyan-200">¥{report.price.toFixed(2)}</strong></>}{report.quotedAt&&' · '+formatter.format(report.quotedAt)+'（北京时间）'}</p>
        <p>{report.history?<>{report.history.source} · <strong className="text-cyan-200">{report.history.bars} 根</strong>已收盘日线（{report.history.firstDate} 至 {report.history.lastDate}）{!report.history.recent&&' · 日线过期，不能用于当前规则'}</>:'未取得可核对的历史日线。'}</p>
        <p>核对时间：{formatter.format(report.checkedAt)}（北京时间）。仅作规则研究，不是买卖建议。</p>
      </div>
      <nav aria-label="跳至策略明细" className="flex flex-wrap gap-1.5">
        {keys.map(key=><a key={key} href={'#single-stock-'+key} className="min-h-11 rounded-lg border border-slate-700 px-2.5 py-2 font-semibold text-slate-100">{strategies[key].name} · <span className={colors[report.strategies[key].status]}>{statusLabels[report.strategies[key].status]}</span></a>)}
      </nav>
      {keys.map(key=>{
        const result=report.strategies[key], info=strategies[key];
        return <details open key={report.checkedAt+key} id={'single-stock-'+key} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950/50 p-3">
          <summary className="min-h-9 cursor-pointer text-base font-bold text-white">{info.name} · <span className={colors[result.status]}>{statusLabels[result.status]}</span></summary>
          <p><a href={info.source} target="_blank" rel="noreferrer" className="break-words text-sky-200 underline">{info.label}</a></p>
          <dl className="mt-2 grid gap-x-4 gap-y-2 lg:grid-cols-2">
            {result.checks.map((check,index)=><div key={index} className="min-w-0 break-words border-t border-slate-800 py-2">
              <dt className="font-semibold text-white">{check.label} <span className={'text-sm font-medium '+colors[check.status]}>· {statusLabels[check.status]}</span></dt>
              <dd className="text-cyan-200">{check.value}</dd>
              {check.rule&&<dd className="text-slate-300">判定：{check.rule}</dd>}
            </div>)}
          </dl>
        </details>;
      })}
    </div>}
  </section>;
}
