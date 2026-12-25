type ScreenerTransport = (url: string, init: RequestInit, signal: AbortSignal) => Promise<Response>;
export const marketRequestMs = 6500;
let nativeTransport: ScreenerTransport | undefined;

// Only the stock-data feeds use this adapter. It never replaces window.fetch.
export function configureScreenerTransport(transport: ScreenerTransport) {
  nativeTransport = transport;
}
export function checkScreenerSignal(signal: AbortSignal) {
  if (signal.aborted) throw new Error('数据请求已停止');
}
export async function withScreenerDeadline<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await run(controller.signal); } finally { clearTimeout(timer); }
}

export async function readMarketSource<T>(url: string, init: RequestInit, signal: AbortSignal, read: (r: Response)=>Promise<T>): Promise<T> {
  checkScreenerSignal(signal);
  const local = new AbortController();
  const stop = () => local.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, marketRequestMs);
  try {
    const res = nativeTransport
      ? await nativeTransport(url, init, local.signal)
      : await fetch(url, { ...init, signal: local.signal });
    checkScreenerSignal(local.signal);
    if (!res.ok) throw new Error('数据源 HTTP ' + res.status);
    return await read(res);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
