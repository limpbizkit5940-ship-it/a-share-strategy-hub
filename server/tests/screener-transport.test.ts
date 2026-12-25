import assert from 'node:assert/strict';
import test from 'node:test';
import { checkScreenerSignal, configureScreenerTransport, readMarketSource, withScreenerDeadline } from '../../shared/screener-transport.js';

test('stock data transport preserves GB18030 provider bytes and propagates a local deadline',async()=>{
  const bytes=new Uint8Array([0xb9,0xf3,0xd6,0xdd,0xc3,0xa9,0xcc,0xa8]); // 贵州茅台
  const started:string[]=[];
  configureScreenerTransport(async (url, _init, signal)=>{
    checkScreenerSignal(signal);
    started.push(url);
    if(url.endsWith('busy'))return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true}));
    return new Response(bytes);
  });
  const code=await readMarketSource('https://qt.gtimg.cn/q=sh600519',{},new AbortController().signal,
    async r=>new TextDecoder('gb18030').decode(await r.arrayBuffer()));
  assert.equal(code,'贵州茅台');
  await assert.rejects(withScreenerDeadline(10,signal=>readMarketSource('https://qt.gtimg.cn/busy',{},signal,r=>r.text())),/stopped/);
  const closed=new AbortController();closed.abort();
  await assert.rejects(readMarketSource('https://qt.gtimg.cn/not-called',{},closed.signal,r=>r.text()),/停止/);
  assert.equal(started.length,2);
});
