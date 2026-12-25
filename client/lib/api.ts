import { Capacitor } from '@capacitor/core';
import {
  Candle,
  ChartInterval,
  DashboardSnapshot,
  GeneratedBundle,
  HoldingPeriod,
  StockQuote,
  StockSearchItem,
  TournamentOverview,
  TunnelStatus
} from '../../shared/types';
import {
  nativeFetchDashboard,
  nativeFetchTournament,
  nativeGenerateStrategies,
  nativeGetCandles,
  nativeGetQuotes,
  nativeSearchStocks
} from './standaloneEngine';

export function isStandaloneNative(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() ||
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'file:'
    );
  } catch {
    return false;
  }
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function fetchDashboard(): Promise<DashboardSnapshot> {
  if (isStandaloneNative()) return nativeFetchDashboard();
  return jsonFetch<DashboardSnapshot>('/api/dashboard');
}

export async function searchStocks(q: string): Promise<StockSearchItem[]> {
  if (isStandaloneNative()) return nativeSearchStocks(q);
  const res = await jsonFetch<{ items: StockSearchItem[] }>(
    `/api/search?q=${encodeURIComponent(q)}`
  );
  return res.items;
}

export async function fetchCandles(
  code: string,
  interval: ChartInterval
): Promise<{ code: string; interval: ChartInterval; quote: StockQuote | null; candles: Candle[] }> {
  if (isStandaloneNative()) {
    const [quotes, candles] = await Promise.all([
      nativeGetQuotes([code]),
      nativeGetCandles(code, interval, 160)
    ]);
    return { code, interval, quote: quotes[0] ?? null, candles };
  }
  return jsonFetch(`/api/candles?code=${encodeURIComponent(code)}&interval=${interval}`);
}

export function generateStrategies(code: string): Promise<GeneratedBundle> {
  if (isStandaloneNative()) return nativeGenerateStrategies(code);
  return jsonFetch<GeneratedBundle>('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });
}

export function fetchTournament(): Promise<TournamentOverview> {
  if (isStandaloneNative()) return nativeFetchTournament();
  return jsonFetch<TournamentOverview>('/api/tournament');
}

export async function advanceMonthRound(
  period: HoldingPeriod
): Promise<{ ok: boolean; overview: TournamentOverview }> {
  if (isStandaloneNative()) {
    return { ok: true, overview: await nativeFetchTournament() };
  }
  return jsonFetch('/api/tournament/advance-month', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ period })
  });
}

export async function resetTournament(): Promise<{ ok: boolean; overview: TournamentOverview }> {
  if (isStandaloneNative()) {
    return { ok: true, overview: await nativeFetchTournament() };
  }
  return jsonFetch('/api/tournament/reset', { method: 'POST' });
}

export async function startTunnel(): Promise<TunnelStatus> {
  if (isStandaloneNative()) {
    return { active: false, starting: false, publicUrl: null, localUrl: '手机直连模式', lanUrls: [], error: null };
  }
  return jsonFetch<TunnelStatus>('/api/tunnel/start', { method: 'POST' });
}

export async function stopTunnel(): Promise<TunnelStatus> {
  if (isStandaloneNative()) {
    return { active: false, starting: false, publicUrl: null, localUrl: '手机直连模式', lanUrls: [], error: null };
  }
  return jsonFetch<TunnelStatus>('/api/tunnel/stop', { method: 'POST' });
}
