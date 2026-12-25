import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { configureScreenerTransport, checkScreenerSignal, marketRequestMs, withScreenerDeadline } from '../../shared/screener-transport';
import { parseIndicatorQuery } from '../../shared/screener-expression';
import { filterIndicatorCandidates, loadIndicatorSeries } from '../../server/engine/custom-screener';
import { inspectStockStrategies } from '../../server/engine/stock-strategy-audit';
import { evaluateQualityUniverse } from '../../server/engine/quality-value';
import { screenAShares, type ScreenMode, type ScreenerFacet, type ScreenResult } from '../../server/engine/screener';
import { officialTencentBackup } from '../../server/feeds/screener-backup';

const dataHosts = new Set([
  'qt.gtimg.cn', 'proxy.finance.qq.com', 'query.sse.com.cn', 'www.szse.cn', 'www.bse.cn',
  'push2.eastmoney.com', 'push2his.eastmoney.com', 'datacenter-web.eastmoney.com'
]);

async function nativeMarketRequest(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  checkScreenerSignal(signal);
  const target=new URL(url);
  const method=(init.method??'GET').toUpperCase();
  if(target.protocol!=='https:'||target.username||target.password||target.port||!dataHosts.has(target.hostname)||
     (method!=='GET' && (method!=='POST'||target.hostname!=='www.bse.cn'||!(init.body instanceof URLSearchParams)))) {
    throw new Error('数据请求超出行情来源范围');
  }
  const headers:Record<string,string>={};
  new Headers(init.headers).forEach((value,key)=>{headers[key]=value});
  const data=init.body instanceof URLSearchParams?init.body.toString():undefined;
  if(data!==undefined)headers['Content-Type']='application/x-www-form-urlencoded; charset=UTF-8';

  return new Promise<Response>((resolve,reject)=>{
    const cancel=()=>reject(new Error('数据请求已停止'));
    signal.addEventListener('abort',cancel,{once:true});
    void CapacitorHttp.request({
      url,method,data,headers,responseType:'arraybuffer',connectTimeout:marketRequestMs,readTimeout:marketRequestMs,
      disableRedirects:true
    }).then(result=>{
      const status=result.status;
      if(status<200||status>=300){return new Response(null,{status});}
      const type=Object.entries(result.headers??{}).find(([key])=>key.toLowerCase()==='content-type')?.[1]??'';
      if(type.toLowerCase().includes('application/json')){
        return new Response(JSON.stringify(result.data),{status,headers:{'Content-Type':'application/json'}});
      }
      if(typeof result.data!=='string')throw new Error('设备未返回行情原始字节');
      const raw=atob(result.data);
      const bytes=new Uint8Array(raw.length);
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      return new Response(bytes,{status,headers:type?{'Content-Type':type}:undefined});
    }).then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
  });
}

function useNativeMarketSources() {
  if(Capacitor.isNativePlatform()) configureScreenerTransport(nativeMarketRequest);
}

export function nativeScanScreenStocks(facets: ScreenerFacet[], mode: ScreenMode) {
  useNativeMarketSources();
  return screenAShares(facets,undefined,undefined,mode==='balanced'?88_000:240_000,officialTencentBackup,mode,evaluateQualityUniverse);
}

export function nativeInspectScreenStock(code: string) {
  useNativeMarketSources();
  return inspectStockStrategies(code);
}

export function nativeFilterScreenStocks(base: ScreenResult, expression: string) {
  useNativeMarketSources();
  if(!Number.isSafeInteger(base.finish)||Date.now()-base.finish>30*60_000) {
    throw new Error('这份原榜单已过期。请先点「重新筛选」，再核对自定义条件。');
  }
  const query=parseIndicatorQuery(expression);
  return withScreenerDeadline(100_000, signal=>
    filterIndicatorCandidates(base,query,loadIndicatorSeries(base,officialTencentBackup),signal));
}
