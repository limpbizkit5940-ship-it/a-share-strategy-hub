import { StockStrategyLookup } from './StockStrategyLookup';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ListFilter, Loader2 } from 'lucide-react';
import { breakoutSource } from '../../server/engine/platform-breakout';
import { defaultScreenerFacets, screenerFacets, screenModes, type ScreenMode, type ScreenCandidate, type ScreenerFacet, type ScreenResult } from '../../server/engine/screener';
import { rankingPlugin } from '../../server/engine/github-stock-analyzer';
import { indicatorMaxLength, parseIndicatorQuery, type IndicatorQuery } from '../../shared/screener-expression';
import type { CustomFilterResult, CustomMatch } from '../../server/engine/custom-screener';
import { filterScreenStocks, scanStocks } from '../lib/api';

const labels: Record<ScreenerFacet, string> = { finance: '业绩', activity: '成交活跃度', valuation: '估值', technical: '技术面' };
const fmt = (v: number | null, digits = 2) => v === null ? '—' : v.toFixed(digits);
const maxDisplayed = 30;
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

const amountFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const quoteAmount = (amount: number | null) => amount === null ? '—' : amountFormatter.format(amount) + ' 元';
const quoteTime = (time: number | null) => time === null ? '未知' : dateFormatter.format(time);
const has = (...values: (number | null | undefined)[]) => values.every(v => v !== null && v !== undefined);

function StockScreenDetails({ stock, previous, position, applied, quoteSource, id }: {
  stock: ScreenCandidate; previous: ScreenCandidate | undefined; position: number; applied: ScreenerFacet[]; quoteSource: string; id: string;
}) {
  const f = stock.finance;
  const t = stock.technical;
  const status = (facet: ScreenerFacet, dataAvailable: boolean) => !applied.includes(facet) ? '未启用' : dataAvailable ? '已通过' : '数据缺失';
  const orderNote = !previous ? '在本次已核对结果中排第 1。' :
    applied.includes('technical') && previous.technical?.plugin?.score !== t?.plugin?.score ? '插件原始技术分低于上一名。' :
      previous.amount !== stock.amount ? '与上一名的前序排序项相同，成交额低于上一名。' : '与上一名的前序排序项相同，按股票代码顺序排列。';
  return (
    <div id={id} className="mt-3 space-y-3 border-t border-slate-800 pt-3 text-sm leading-relaxed text-slate-300">
      <h4 className="font-bold text-white">{stock.name}（{stock.code}）选股详情</h4>
      <p>用的是隆神初筛和 GitHub 开源 <a className="text-teal-200 underline" href={rankingPlugin.repo + '/tree/' + rankingPlugin.commit} target="_blank" rel="noreferrer">{rankingPlugin.name} {rankingPlugin.version}</a> 技术评分。插件不负责财报、估值、量能门槛。入选仅表示符合条件，不是买入建议。</p>
      <dl className="space-y-2">
        <div>
          <dt className="font-bold text-white">1. 股票范围与有效行情</dt>
          <dd>扫描沪深京 A 股，排除 ST、退市和无有效成交；只纳入近期且价格、成交额为正的行情。</dd>
          <dd>{stock.market} {stock.code} · 股价 {stock.price === null ? '—' : '¥' + fmt(stock.price)} · 成交额 {quoteAmount(stock.amount)} · {quoteSource}行情时间 {quoteTime(stock.quotedAt)}（北京时间）。</dd>
        </div>
        <div>
          <dt className="font-bold text-white">2. 成交活跃度 · {status('activity', has(stock.amount, stock.turnover, stock.ratio))}</dt>
          <dd className="text-amber-200">{screenerFacets.activity}。</dd>
          <dd>成交额 {quoteAmount(stock.amount)} · 换手率 {fmt(stock.turnover)}% · 量比 {fmt(stock.ratio)}。使用上述个股行情。</dd>
        </div>
        <div>
          <dt className="font-bold text-white">3. 估值 · {status('valuation', has(stock.pe, stock.pb))}</dt>
          <dd className="text-amber-200">{screenerFacets.valuation}。</dd>
          <dd>动态 PE <strong className="text-cyan-200">{fmt(stock.pe)}</strong> · 市净率 <strong className="text-cyan-200">{fmt(stock.pb)}</strong>。使用上述个股行情。</dd>
        </div>
        <div>
          <dt className="font-bold text-white">4. 业绩 · {status('finance', has(f?.profit, f?.revenueYoy, f?.profitYoy, f?.roe))}</dt>
          <dd className="text-amber-200">{screenerFacets.finance}。</dd>
          <dd>{f ? <>归母净利润 {quoteAmount(f.profit)} · 营收同比 {fmt(f.revenueYoy)}% · 净利同比 {fmt(f.profitYoy)}% · ROE {fmt(f.roe)}% · 东方财富财报，报告期 {f.period}，公告日 {f.notice}。</> : '本次没有财报数据可展示。'}</dd>
        </div>
        <div>
          <dt className="font-bold text-white">5. 隆神技术初筛 · {status('technical', !!t)}</dt>
          <dd className="text-amber-200">{screenerFacets.technical}。至少需要 80 根有效日线，盘中日线不计。</dd>
          <dd>{applied.includes('technical') ? (t ? <>采用{t.source ?? "东方财富"}截至 {t.date} 的前复权已收盘日线{t.bars ? '（有效 ' + t.bars + ' 根）' : ''}，命中 {t.score}/8。以下数值为显示精度，判定用原值。</> : '未取得足够日线，无法核对。') : '本次未启用，不影响位次。'}</dd>
          {t && applied.includes('technical') && (t.checks?.length ?
            <ul className="mt-1 ml-4 list-disc space-y-1">
              {t.checks.map(check => <li key={check.rule}><span className={check.passed ? 'text-teal-200' : 'text-slate-400'}>{check.passed ? '命中' : '未命中'}</span>：{check.rule}。{check.evidence}。</li>)}
            </ul> : <p>这份结果未附逐项实测值。已命中：{t.matched.join('；') || '无'}。可重新筛选获取完整依据。</p>)}
        </div>
        <div>
          <dt className="font-bold text-white">6. GitHub 插件技术评分</dt>
          {t?.plugin ? <>
            <dd className="mt-1">插件技术原始加权分 <strong className="text-teal-200">{t.plugin.score}</strong>（换算 {t.plugin.normalized}/100）；插件对这只股票的走势状态：{t.plugin.state}。未启用大盘指数，使用插件默认中性设置。</dd>
            <dd>{t.plugin.breakdown}</dd>
            <dd><ul className="mt-1 ml-4 list-disc space-y-1">
              {t.plugin.indicators.map(indicator => <li key={indicator.name}>
                <strong>{indicator.name}</strong>{indicator.score === undefined ? '' : '：' + indicator.score + ' 分'}
                {indicator.values.length > 0 && ' · ' + indicator.values.map(v => v.label + ' ' + v.value).join('；')}
                {indicator.signals.length > 0 && ' · ' + indicator.signals.join('；')}
              </li>)}
            </ul></dd>
          </> : <dd>{applied.includes('technical') ? '本条结果未附插件评分。请重新筛选。' : '本次未启用技术面，不运行插件评分。'}</dd>}
        </div>
        <div>
          <dt className="font-bold text-white">7. 为何排第 {position}</dt>
          <dd>通过已启用条件的交集后，按{applied.includes('technical') ? 'GitHub 插件技术原始分、' : ''}成交额从高到低排，仍相同时按代码排序。</dd>
          <dd>此股{t?.plugin && applied.includes('technical') ? '插件技术原始分 ' + t.plugin.score + '，' : ''}成交额 {quoteAmount(stock.amount)}。{orderNote}</dd>
        </div>
      </dl>
    </div>
  );
}


const modeLabels: Record<ScreenMode, { label: string; feature: string; order: string; source?: string; sourceName?: string }> = {
  balanced: { label: '综合均衡', feature: '兼顾业绩、估值、成交活跃度和技术面。' , order: '筛选后按插件技术分、成交额排序；同分按代码。' },
  quality: { label: '质量价值', feature: '看扣非 ROE、现金流、分红和同业 PB。', order: '按已核对的 ROE / PB 由高到低排序；同分按代码。', source: 'https://github.com/JetQiao/stock-selection-skill/tree/3292ba067648a9bfd0f381c5852388de297be128', sourceName: 'PB-ROE 选股规则' },
  breakout: { label: '放量突破', feature: '找近60个交易日放量上穿60日均线的股票。', order: 'InStock 判断是否入选；隆神按命中日由近到远、量比、成交估算和代码排序。', source: breakoutSource, sourceName: 'InStock 平台突破规则' }
};

interface PanelProps { active: boolean; onSelectStock: (code: string) => void }
interface Restriction { expression: string; query: IndicatorQuery }
interface FilterState { data?: CustomFilterResult; error?: string }

export function StockScreenerPanel({ active, onSelectStock }: PanelProps) {
  const [mode, setMode] = useState<ScreenMode>('balanced');
  const [draft, setDraft] = useState('');
  const [restriction, setRestriction] = useState<Restriction | null>(null);
  const [inputError, setInputError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const query = parseIndicatorQuery(draft);
      setRestriction({ expression: draft, query });
      setInputError('');
    } catch (err) {
      setInputError(err instanceof Error ? err.message : '自定义条件无效。');
    }
  };
  const clear = () => { setDraft(''); setRestriction(null); setInputError(''); };

  return (
    <section hidden={!active} className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-5">
        <h1 className="flex items-center gap-2 text-xl font-bold text-white"><ListFilter className="h-5 w-5 text-teal-300" /> A 股选股</h1>
        <nav aria-label="选股模式" className="mt-3 grid grid-cols-3 gap-1.5">
          {screenModes.map(key => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
              className={'min-h-11 min-w-0 rounded-lg border px-1 py-2 text-sm font-bold sm:text-base ' + (mode === key ? 'border-teal-500 bg-teal-950 text-teal-200' : 'border-slate-700 bg-slate-900 text-slate-200')}>
              {modeLabels[key].label}
            </button>
          ))}
        </nav>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{modeLabels[mode].feature}</p>
      </div>
      <StockStrategyLookup active={active} />
      <details className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 sm:px-5">
        <summary className="min-h-11 cursor-pointer pt-2 text-sm font-semibold text-slate-300">榜单指标筛选（可选）</summary>
      <form onSubmit={submit} className="pb-2">
        <label htmlFor="custom-stock-condition" className="text-base font-bold text-white">榜单指标条件</label>
        <p id="custom-stock-help" className="mt-1 text-sm leading-relaxed text-slate-300">
          在本模式的全部候选中先筛选，再显示前30名。支持收盘价、RSI14、MA5/10/20/60、DIF、DEA，以及 MACD 金叉/死叉；最多6项，用「且」连接。
        </p>
        <input id="custom-stock-condition" value={draft} onChange={e => { setDraft(e.currentTarget.value); setInputError(''); }}
          aria-describedby={inputError ? 'custom-stock-help custom-stock-error' : 'custom-stock-help'} aria-invalid={!!inputError}
          maxLength={indicatorMaxLength} autoComplete="off" spellCheck={false}
          placeholder="例如：RSI14 < 35 且 收盘价 > MA20"
          className="mt-2 min-h-11 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-400" />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="submit" className="min-h-11 rounded-lg bg-teal-500 px-3 py-2 text-sm font-bold text-slate-950">应用条件</button>
          <button type="button" onClick={clear} className="min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200">清除</button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2" aria-label="自定义条件示例">
          <span className="text-sm text-slate-400">示例</span>
          {['RSI14 < 35 且 收盘价 > MA20', 'MACD金叉', '收盘价大于20日均线'].map(sample => <button type="button" key={sample}
            className="min-h-11 max-w-full break-words rounded-lg border border-slate-700 px-2 py-1 text-left text-sm text-teal-200"
            onClick={() => { setDraft(sample); setInputError(''); }}>{sample}</button>)}
        </div>
        {inputError && <p id="custom-stock-error" role="alert" className="mt-2 text-sm text-rose-200">{inputError}{restriction ? ' 仍使用上次已应用的条件。' : ''}</p>}
        {restriction && <p className="mt-2 break-words text-sm text-teal-200">已应用：{restriction.query.label}</p>}
      </form>
      </details>
      {screenModes.map(key => <ScreenerModePanel key={key} mode={key} active={active && mode === key} restriction={restriction} onSelectStock={onSelectStock} />)}
    </section>
  );
}

function StockModeDetails({ mode, stock, position, quoteSource, id }: { mode: ScreenMode; stock: ScreenCandidate; position: number; quoteSource: string; id: string }) {
  const info = modeLabels[mode];
  return (
    <div id={id} className="mt-3 space-y-3 border-t border-slate-800 pt-3 text-sm leading-relaxed text-slate-200">
      <h4 className="text-base font-bold text-white">{stock.name}（{stock.code}）选股详情</h4>
      <p className="text-teal-200">已通过「{info.label}」本次可核对规则 · 第{position}名</p>
      <p>{quoteSource}行情时间：<time>{quoteTime(stock.quotedAt)}</time>（北京时间） · 股价 <strong className="text-cyan-200">{stock.price === null ? '—' : '¥' + fmt(stock.price)}</strong></p>
      <p>来源：<a href={info.source} className="text-sky-200 underline" target="_blank" rel="noreferrer">{info.sourceName}</a>（固定版本规则的本地实现）。仅作研究，不是买入建议。</p>
      <dl className="space-y-2">
        {stock.modeEvidence?.map((line, i) => <div key={line.label + i}>
          <dt className="font-semibold text-white">{line.label}</dt>
          <dd className="break-words font-medium text-teal-200">{line.value}</dd>
          {line.rule && <dd className="break-words text-amber-200">判定 / 参照：{line.rule}</dd>}
        </div>)}
      </dl>
      <p>{info.order}{stock.rankScore !== undefined && <>本股 ROE / PB：<strong className="text-teal-200">{stock.rankScore.toFixed(2)}</strong>。</>}</p>
    </div>
  );
}


function CustomEvidence({ match, originalRank, rank }: { match: CustomMatch; originalRank: number; rank: number }) {
  return (
    <div className="mt-2 rounded-lg border border-teal-700/60 bg-teal-950/30 p-3 text-sm leading-relaxed text-slate-200">
      <h4 className="text-base font-bold text-teal-200">自定义条件核对 · 已通过</h4>
      <p>原榜第{originalRank}名，筛选后第{rank}名。{match.source}前复权日线，核对至 {match.date} 收盘（{match.bars} 根）。</p>
      <ul className="mt-1 space-y-1">
        {match.evidence.map((item, i) => <li key={i} className="break-words">
          <strong className="text-amber-200">{item.label}</strong> · 实际值 <span className="text-cyan-200">{item.values}</span>
        </li>)}
      </ul>
    </div>
  );
}

function ScreenerModePanel({ active, mode, restriction, onSelectStock }: PanelProps & { mode: ScreenMode; restriction: Restriction | null }) {
  const [facets, setFacets] = useState<ScreenerFacet[]>(() => [...defaultScreenerFacets]);
  const [result, setResult] = useState<ScreenResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openCode, setOpenCode] = useState<string | null>(null);
  const opened = useRef(false);
  const inFlight = useRef(false);
  const [checkedRules, setCheckedRules] = useState(() => new Map<string, FilterState>());
  const activeRules = useRef(new Set<string>());

  const scan = useCallback(async (requested: ScreenerFacet[]) => {
    if (inFlight.current || !requested.length) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const data = await scanStocks(requested, mode);
      if (mode !== (data.mode ?? "balanced")) throw new Error("收到不同模式的结果，未更新本榜单。");
      setResult(data);
      setOpenCode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法取得数据，请重试。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [mode]);

  useEffect(() => {
    if (!active || opened.current) return;
    opened.current = true;
    void scan([...defaultScreenerFacets]);
  }, [active, scan]);

  const applied = result?.facets ?? defaultScreenerFacets;
  const changed = mode === "balanced" && !!result && (facets.length !== applied.length || facets.some(f => !applied.includes(f)));
  const refKey = result && restriction ? result.finish + ':' + restriction.query.key : null;
  const filterState = refKey ? checkedRules.get(refKey) : undefined;
  useEffect(() => {
    if (!active || !result || !restriction || !refKey || filterState || activeRules.current.has(refKey)) return;
    activeRules.current.add(refKey);
    const remember = (data: FilterState) => setCheckedRules(old => {
      const copy = new Map(old);
      if (copy.size >= 8) copy.delete(copy.keys().next().value!);
      copy.set(refKey, data);
      return copy;
    });
    void filterScreenStocks(result, restriction.expression).then(data => {
      if (data.mode !== mode || data.baseFinish !== result.finish || data.filterKey !== restriction.query.key) {
        throw new Error('返回条件与本模式不一致，未替换榜单。');
      }
      remember({ data });
    }).catch(e => remember({ error: e instanceof Error ? e.message : '自定义核对暂时失败。' })).finally(() => {
      activeRules.current.delete(refKey);
    });
  }, [active, result, restriction, refKey, filterState, mode]);

  const matched = new Map(filterState?.data?.matches.map(row => [row.code, row]) ?? []);
  const ranked = restriction ? (result?.candidates.filter(stock => matched.has(stock.code)) ?? []) : (result?.candidates ?? []);
  const shown = ranked.slice(0, maxDisplayed);
  const retryRule = () => {
    if (!refKey) return;
    setCheckedRules(old => { const copy = new Map(old); copy.delete(refKey); return copy; });
  };
  const loading = busy || (!result && !error);
  return (
    <section hidden={!active} className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-3 sm:p-5">
        <h2 className="mt-2 text-xl font-bold text-white">{mode !== 'balanced' ? modeLabels[mode].label + '排行 · 前30名' : applied.length === defaultScreenerFacets.length ? '选股排行 · 前30名' : '自定义选股 · 前30名'}</h2>
        <p className="mt-1 text-sm text-slate-400">沪深京 · {mode === 'balanced' ? applied.map(key => labels[key]).join('、') : modeLabels[mode].label} · 仅作研究筛选</p>
        <p className="mt-1 text-sm text-slate-400">{mode === 'balanced' ? '符合条件后，按' + (applied.includes('technical') ? 'GitHub 插件技术原始分、' : '') + '成交额从高到低排；仍相同时按股票代码。' : modeLabels[mode].order}</p>
        {loading && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-teal-200">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          {result ? '正在重新筛选，暂时显示上次结果。' : (mode === 'balanced' ? '正在读取行情和筛选数据，结果出来后自动显示…' : '正在逐只核对' + modeLabels[mode].label + '的数据，首次可能需要几分钟。')}
        </p>}
        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-700/60 bg-rose-950/30 p-2 text-sm text-rose-200">
          {error} {result ? '下方是上次结果，不是本次更新。' : '当前没有可展示的排行。'}
        </p>}
        {changed && !loading && <p className="mt-2 text-sm text-amber-200">条件已调整，点重新筛选后生效。</p>}
        {mode === 'balanced' && (        <details className="mt-2 text-sm text-slate-400">
          <summary className="min-h-11 cursor-pointer pt-2">高级筛选</summary>
          <fieldset disabled={loading} className="mt-2 grid grid-cols-2 gap-2">
            <legend className="sr-only">选股条件</legend>
            {(Object.keys(labels) as ScreenerFacet[]).map(key => (
              <label key={key} className={'flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-sm font-semibold ' + (facets.includes(key) ? 'border-teal-600 bg-teal-950/50 text-teal-200' : 'border-slate-700 text-slate-300')}>
                <input className="h-4 w-4 shrink-0 accent-teal-400" type="checkbox" checked={facets.includes(key)} onChange={e => {
                  setFacets(old => e.target.checked ? [...old, key] : old.filter(v => v !== key));
                }} />
                {labels[key]}
              </label>
            ))}
          </fieldset>
          <ul className="mt-2 ml-4 list-disc space-y-1">
            {facets.map(key => <li key={key}>{screenerFacets[key]}</li>)}
            <li>行情优先用东方财富，断开时尝试腾讯财经和沪深京交易所上市清单；排除 ST、退市、无法确认有效成交或所选条件缺数据的股票。</li>
          </ul>
        </details>)}
        <button type="button" onClick={() => void scan(facets)} disabled={loading || !facets.length} className="mt-2 min-h-11 rounded-lg bg-teal-500 px-3 py-2 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-60">
          {error && !result ? '重试筛选' : '重新筛选'}
        </button>
      </div>
      {restriction && result && !filterState && <p role="status" className="rounded-lg border border-teal-700/50 bg-teal-950/30 px-3 py-2 text-sm text-teal-200">正在从「{modeLabels[mode].label}」的 {result.candidates.length} 只候选中核对自定义条件…</p>}
      {restriction && filterState?.error && (
        <div role="alert" className="rounded-lg border border-rose-700/50 p-3 text-sm text-rose-200">
          {filterState.error} <button type="button" className="ml-1 min-h-11 rounded-lg border border-slate-700 px-2 text-slate-100" onClick={retryRule}>重试核对</button>
        </div>
      )}

      {result && (!restriction || filterState?.data) && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-white">{result.complete ? '符合条件' : '仅已核对部分'} · 展示 {shown.length} 只</h3>
          {filterState?.data && <p className="text-sm leading-relaxed text-slate-300">原榜 {filterState.data.total} 只，已核对 {filterState.data.checked} 只，匹配 {filterState.data.matches.length} 只。{filterState.data.missing ? ' 有 ' + filterState.data.missing + ' 只缺少可核对的技术数据，未入榜。' : ''} 保留原榜排序。</p>}
          {ranked.length > shown.length && <p className="text-sm text-slate-400">有 {ranked.length} 只符合条件，本页仅显示排名最前的 {shown.length} 只。</p>}
          <p className="text-sm text-slate-400">{result.quoteSource ?? "东方财富"}行情覆盖 {result.received}/{result.marketTotal} 只 · {result.quoteLatest ? '最新行情 ' + dateFormatter.format(result.quoteLatest) : '行情时间未知'}</p>
          {result.quoteCoverage && <p className="text-sm text-slate-400">分板覆盖：{result.quoteCoverage.map(m => m.label + ' ' + m.quoted + '/' + m.listed).join(' · ')}</p>}
          {result.quoteSource === '腾讯财经' && <p className="text-sm text-amber-200">东方财富行情暂不可用，已切到腾讯财经。扫描范围以三家交易所上市清单为准；缺失行情不入选。不同供应商的快照可能有时间差。</p>}
          <p className="text-sm text-slate-400">筛选于 {dateFormatter.format(result.finish)} 完成（北京时间）</p>
          <p className="text-sm text-slate-400">{mode === 'quality' ? '进入财务与行业核对流程' : '通过初筛'} {result.eligible} 只{mode === 'breakout' || result.facets.includes('technical') ? ' · 日线已核对 ' + result.technicalChecked + '/' + result.eligible : ''}</p>
          {(result.quoteMissing > 0 || result.financeMissing > 0 || result.technicalMissing > 0 || (result.pluginMissing ?? 0) > 0) && <p className="text-sm text-slate-400">按实际筛选顺序剔除：缺行情 {result.quoteMissing} · 缺财报 {result.financeMissing} · 缺日线 {result.technicalMissing}{result.pluginMissing ? " · 未取得插件评分 " + result.pluginMissing : ""}</p>}
          {result.warnings.map(note => <p key={note} className="rounded-md bg-amber-950/40 p-2 text-sm text-amber-200">{note}</p>)}
          {shown.length === 0 && <p className="rounded-xl border border-slate-800 p-3 text-sm text-slate-300">没有已核对并符合本模式条件的股票。</p>}
          <ol className="space-y-2" aria-label="选股排行">
            {shown.map((stock, index) => {
              const detailId = 'screener-details-' + mode + '-' + stock.code;
              const expanded = openCode === stock.code;
              return (
                <li key={stock.code} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-sm text-slate-300">
                  <div className="flex min-h-9 items-start justify-between gap-2">
                    <h4 className="min-w-0 break-words text-base font-bold text-white"><span className="mr-2 inline-block whitespace-nowrap tabular-nums text-teal-300">第{index + 1}名</span>{stock.name} <small className="text-slate-400">{stock.market} {stock.code}</small></h4>
                    <span className="shrink-0 tabular-nums text-base font-bold text-cyan-200" aria-label="股价">{stock.price === null ? '—' : '¥' + fmt(stock.price)}</span>
                  </div>
                  <p className="mt-1">成交 {fmt(stock.amount === null ? null : stock.amount / 1e8)} 亿 · 换手 {fmt(stock.turnover)}% · 量比 {fmt(stock.ratio)} · PE {fmt(stock.pe, 1)} · PB {fmt(stock.pb)}</p>
                  <p className="mt-1 text-slate-400">{stock.reasons.join(' · ')}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => onSelectStock(stock.code)} className="min-h-11 px-2 text-sm font-semibold text-slate-300">查看策略 ›</button>
                    <button type="button" aria-controls={detailId} aria-expanded={expanded} onClick={() => setOpenCode(expanded ? null : stock.code)} className="min-h-11 rounded-lg border border-teal-600 px-3 text-sm font-bold text-teal-200">{expanded ? '收起选股详情' : '选股详情'}</button>
                  </div>
                  {expanded && matched.has(stock.code) && <CustomEvidence match={matched.get(stock.code)!} originalRank={result.candidates.findIndex(c => c.code === stock.code) + 1} rank={index + 1} />}
                  {expanded && (mode === 'balanced' ?
                    <StockScreenDetails id={detailId} stock={stock} previous={shown[index - 1]} position={index + 1} applied={applied} quoteSource={result.quoteSource ?? "东方财富"} /> :
                    <StockModeDetails id={detailId} mode={mode} stock={stock} position={index + 1} quoteSource={result.quoteSource ?? "东方财富"} />)}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
