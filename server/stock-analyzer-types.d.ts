declare module '@kamuira/stock-analyzer/scoring.js' {
  const scorer: {
    computeScore(klines: { open: number; high: number; low: number; close: number; volume: number }[]): {
      summary: { totalScore: number; normalizedScore: number; breakdown: string };
      marketState: string;
      indicators: Record<string, { score?: number; signals: string[]; value?: number; values?: Record<string, number> }>;
    }
  };
  export default scorer;
}
