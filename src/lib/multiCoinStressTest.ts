import type {
  BacktestMetrics,
  Candle,
  StrategyConfig,
  SymbolOption,
  Timeframe,
} from '../types/trading';
import { runBacktest } from './backtestEngine';
import { computeStrategyIndicators } from './indicators';
import { type CurrentRegimeInfo, detectMarketRegimes } from './marketRegime';

export type MultiCoinSortBy = 'return' | 'oos' | 'pf' | 'drawdown';
export type StressTestVerdict = 'robust' | 'mixed' | 'overfit' | 'insufficient';

export interface MultiCoinRowResult {
  symbol: string;
  base: string;
  quote: string;
  name: string;
  status: 'ok' | 'error';
  error?: string;
  candleCount: number;
  metrics?: BacktestMetrics;
  alphaPct: number;
  testReturnPct: number;
  testTrades: number;
  currentRegime: CurrentRegimeInfo | null;
}

export interface MultiCoinStressSummary {
  timeframe: Timeframe;
  candleLimit: number;
  rows: MultiCoinRowResult[];
  evaluatedCount: number;
  profitableCount: number;
  oosProfitableCount: number;
  beatBuyHoldCount: number;
  avgReturnPct: number;
  medianReturnPct: number;
  avgWinRatePct: number;
  avgMaxDrawdownPct: number;
  worstDrawdownPct: number;
  verdict: StressTestVerdict;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function evaluateCoinForStrategy(
  coin: SymbolOption,
  candles: Candle[],
  strategy: StrategyConfig,
  options: {
    initialCapital: number;
    feePct: number;
    slippagePct: number;
    leverage?: number;
  }
): MultiCoinRowResult {
  if (candles.length < 40) {
    return {
      symbol: coin.symbol,
      base: coin.base,
      quote: coin.quote,
      name: coin.name,
      status: 'error',
      error: `Only ${candles.length} candles available`,
      candleCount: candles.length,
      alphaPct: 0,
      testReturnPct: 0,
      testTrades: 0,
      currentRegime: null,
    };
  }

  const perCoinStrategy: StrategyConfig = {
    ...strategy,
    symbol: coin.symbol,
  };

  const precomputedSeries = computeStrategyIndicators(candles, perCoinStrategy.indicators);
  const regimeSnap = detectMarketRegimes(candles);
  const precomputedRegimes = regimeSnap.regimes;

  const fullResult = runBacktest(candles, perCoinStrategy, {
    initialCapital: options.initialCapital,
    feePct: options.feePct,
    slippagePct: options.slippagePct,
    leverage: options.leverage,
    precomputedSeries,
    precomputedRegimes,
  });

  const splitIndex = Math.max(20, Math.floor(candles.length * 0.7));
  const testResult = runBacktest(candles, perCoinStrategy, {
    initialCapital: options.initialCapital,
    feePct: options.feePct,
    slippagePct: options.slippagePct,
    leverage: options.leverage,
    startIndex: splitIndex,
    precomputedSeries,
    precomputedRegimes,
  });

  const m = fullResult.metrics;
  return {
    symbol: coin.symbol,
    base: coin.base,
    quote: coin.quote,
    name: coin.name,
    status: 'ok',
    candleCount: candles.length,
    metrics: m,
    alphaPct: m.netProfitPct - m.buyAndHoldPct,
    testReturnPct: testResult.metrics.netProfitPct,
    testTrades: testResult.metrics.totalTrades,
    currentRegime: regimeSnap.current,
  };
}

export function summarizeMultiCoinStress(
  rows: MultiCoinRowResult[],
  timeframe: Timeframe,
  candleLimit: number
): MultiCoinStressSummary {
  const okRows = rows.filter((r) => r.status === 'ok' && r.metrics);
  const evaluatedCount = okRows.length;

  if (evaluatedCount === 0) {
    return {
      timeframe,
      candleLimit,
      rows,
      evaluatedCount: 0,
      profitableCount: 0,
      oosProfitableCount: 0,
      beatBuyHoldCount: 0,
      avgReturnPct: 0,
      medianReturnPct: 0,
      avgWinRatePct: 0,
      avgMaxDrawdownPct: 0,
      worstDrawdownPct: 0,
      verdict: 'insufficient',
    };
  }

  const returns = okRows.map((r) => r.metrics!.netProfitPct);
  const profitableCount = okRows.filter(
    (r) => r.metrics!.totalTrades > 0 && r.metrics!.netProfit > 0
  ).length;
  const oosProfitableCount = okRows.filter(
    (r) => r.testTrades > 0 && r.testReturnPct > 0
  ).length;
  const beatBuyHoldCount = okRows.filter((r) => r.alphaPct > 0).length;

  const avgReturnPct = returns.reduce((acc, v) => acc + v, 0) / evaluatedCount;
  const medianReturnPct = medianOf(returns);
  const tradedRows = okRows.filter((r) => r.metrics!.totalTrades > 0);
  const avgWinRatePct =
    tradedRows.length > 0
      ? tradedRows.reduce((acc, r) => acc + r.metrics!.winRatePct, 0) / tradedRows.length
      : 0;
  const avgMaxDrawdownPct =
    okRows.reduce((acc, r) => acc + r.metrics!.maxDrawdownPct, 0) / evaluatedCount;
  const worstDrawdownPct = Math.max(...okRows.map((r) => r.metrics!.maxDrawdownPct));

  const profitableShare = profitableCount / evaluatedCount;
  let verdict: StressTestVerdict = 'overfit';
  if (evaluatedCount < 3) {
    verdict = 'insufficient';
  } else if (profitableShare >= 0.7 && medianReturnPct > 0) {
    verdict = 'robust';
  } else if (profitableShare >= 0.4) {
    verdict = 'mixed';
  } else {
    verdict = 'overfit';
  }

  return {
    timeframe,
    candleLimit,
    rows,
    evaluatedCount,
    profitableCount,
    oosProfitableCount,
    beatBuyHoldCount,
    avgReturnPct,
    medianReturnPct,
    avgWinRatePct,
    avgMaxDrawdownPct,
    worstDrawdownPct,
    verdict,
  };
}

export function sortMultiCoinRows(
  rows: MultiCoinRowResult[],
  sortBy: MultiCoinSortBy
): MultiCoinRowResult[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
    if (!a.metrics || !b.metrics) return 0;

    switch (sortBy) {
      case 'oos':
        if (b.testReturnPct !== a.testReturnPct) return b.testReturnPct - a.testReturnPct;
        return b.metrics.netProfitPct - a.metrics.netProfitPct;
      case 'pf':
        if (b.metrics.profitFactor !== a.metrics.profitFactor) {
          return b.metrics.profitFactor - a.metrics.profitFactor;
        }
        return b.metrics.netProfitPct - a.metrics.netProfitPct;
      case 'drawdown': {
        const aProf = a.metrics.netProfit > 0 ? 1 : 0;
        const bProf = b.metrics.netProfit > 0 ? 1 : 0;
        if (bProf !== aProf) return bProf - aProf;
        return a.metrics.maxDrawdownPct - b.metrics.maxDrawdownPct;
      }
      default:
        return b.metrics.netProfitPct - a.metrics.netProfitPct;
    }
  });
  return copy;
}
