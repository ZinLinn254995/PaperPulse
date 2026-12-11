import type {
  BacktestResult,
  Candle,
  ConditionGroup,
  IndicatorSpec,
  MarketRegimeId,
  StrategyConfig,
  Timeframe,
} from '../types/trading';
import { runBacktest } from './backtestEngine';
import { type IndicatorSeriesMap, computeStrategyIndicators } from './indicators';
import {
  ALL_MARKET_REGIMES,
  analyzeRegimePerformance,
  detectMarketRegimes,
  getDefaultRegimesForStyle,
  normalizeAllowedRegimes,
} from './marketRegime';

export type StrategyStyle = 'Trend' | 'Reversion' | 'Breakout' | 'Momentum';
export type FinderRankBy = 'balanced' | 'profit' | 'winrate' | 'drawdown';
export type ValidationStatus = 'verified' | 'caution' | 'overfit';

export interface OutOfSampleValidation {
  status: ValidationStatus;
  trainBars: number;
  testBars: number;
  trainReturnPct: number;
  trainTrades: number;
  trainWinRatePct: number;
  trainDrawdownPct: number;
  testReturnPct: number;
  testTrades: number;
  testWinRatePct: number;
  testDrawdownPct: number;
  testProfitFactor: number;
}

export interface FinderCandidate {
  id: string;
  style: StrategyStyle;
  config: StrategyConfig;
  isNew?: boolean;
  isEvolved?: boolean;
  isSaved?: boolean;
}

export interface FinderRankedResult {
  id: string;
  style: StrategyStyle;
  config: StrategyConfig;
  result: BacktestResult;
  validation: OutOfSampleValidation;
  score: number;
  isNew?: boolean;
  isEvolved?: boolean;
  isSaved?: boolean;
}

/**
 * Generates a curated, diverse universe of valid PaperPulse crypto strategies
 * across Trend, Mean Reversion, Breakout, and Momentum styles (Long & Short).
 */
export function buildCandidateStrategies(symbol: string, timeframe: Timeframe): FinderCandidate[] {
  const list: FinderCandidate[] = [];
  let seq = 1;
  const push = (style: StrategyStyle, config: StrategyConfig) => {
    list.push({ id: `cand-${seq++}`, style, config });
  };

  // 1. Trend: EMA Crossovers (Long & Short) with different speeds & risk profiles
  const emaPairs: [number, number, number, number][] = [
    [5, 13, 1.5, 3.5],
    [8, 21, 2.0, 4.5],
    [9, 21, 1.8, 4.0],
    [12, 26, 2.2, 5.0],
    [20, 50, 2.8, 6.5],
  ];

  for (const [fast, slow, sl, tp] of emaPairs) {
    push('Trend', {
      name: `EMA ${fast}/${slow} Long Cross`,
      symbol,
      timeframe,
      side: 'long',
      indicators: [
        { id: 'ema_fast', type: 'EMA', period: fast },
        { id: 'ema_slow', type: 'EMA', period: slow },
        { id: 'rsi_14', type: 'RSI', period: 14 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'ema_fast', operator: 'crosses_above', right: 'ema_slow' },
          { left: 'rsi_14', operator: '<', right: 70 },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'ema_fast', operator: 'crosses_below', right: 'ema_slow' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: sl,
        takeProfitPct: tp,
        cooldownCandles: 1,
      },
    });

    push('Trend', {
      name: `EMA ${fast}/${slow} Long Trail`,
      symbol,
      timeframe,
      side: 'long',
      indicators: [
        { id: 'ema_fast', type: 'EMA', period: fast },
        { id: 'ema_slow', type: 'EMA', period: slow },
      ],
      entry: {
        logic: 'AND',
        conditions: [{ left: 'ema_fast', operator: 'crosses_above', right: 'ema_slow' }],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'ema_fast', operator: 'crosses_below', right: 'ema_slow' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: sl,
        trailingStopPct: Number((sl * 0.9).toFixed(1)),
        cooldownCandles: 1,
      },
    });

    push('Trend', {
      name: `EMA ${fast}/${slow} Short Cross`,
      symbol,
      timeframe,
      side: 'short',
      indicators: [
        { id: 'ema_fast', type: 'EMA', period: fast },
        { id: 'ema_slow', type: 'EMA', period: slow },
        { id: 'rsi_14', type: 'RSI', period: 14 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'ema_fast', operator: 'crosses_below', right: 'ema_slow' },
          { left: 'rsi_14', operator: '>', right: 30 },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'ema_fast', operator: 'crosses_above', right: 'ema_slow' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: sl,
        takeProfitPct: tp,
        cooldownCandles: 1,
      },
    });
  }

  // 2. Mean Reversion: RSI & Bollinger Band & Stochastic bounces (Long & Short)
  const rsiLevels: [number, number, number, number][] = [
    [28, 62, 1.8, 3.2],
    [32, 66, 2.0, 3.8],
    [36, 70, 2.2, 4.2],
  ];

  for (const [entryLvl, exitLvl, sl, tp] of rsiLevels) {
    push('Reversion', {
      name: `RSI(${entryLvl}) BB Bounce Long`,
      symbol,
      timeframe,
      side: 'long',
      indicators: [
        { id: 'rsi_14', type: 'RSI', period: 14 },
        { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'rsi_14', operator: 'crosses_above', right: entryLvl },
          { left: 'close', operator: '<', right: 'bb.middle' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [
          { left: 'rsi_14', operator: '>', right: exitLvl },
          { left: 'close', operator: '>=', right: 'bb.upper' },
        ],
      },
      risk: {
        positionSizePct: 90,
        stopLossPct: sl,
        takeProfitPct: tp,
        cooldownCandles: 1,
      },
    });

    const shortLvl = 100 - entryLvl;
    const shortExit = 100 - exitLvl;
    push('Reversion', {
      name: `RSI(${shortLvl}) BB Fade Short`,
      symbol,
      timeframe,
      side: 'short',
      indicators: [
        { id: 'rsi_14', type: 'RSI', period: 14 },
        { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'rsi_14', operator: 'crosses_below', right: shortLvl },
          { left: 'close', operator: '>', right: 'bb.middle' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [
          { left: 'rsi_14', operator: '<', right: shortExit },
          { left: 'close', operator: '<=', right: 'bb.lower' },
        ],
      },
      risk: {
        positionSizePct: 90,
        stopLossPct: sl,
        takeProfitPct: tp,
        cooldownCandles: 1,
      },
    });
  }

  push('Reversion', {
    name: 'Stochastic Oversold Cross Long',
    symbol,
    timeframe,
    side: 'long',
    indicators: [
      { id: 'stoch', type: 'STOCH', kPeriod: 14, dPeriod: 3 },
      { id: 'ema_50', type: 'EMA', period: 50 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'stoch.k', operator: 'crosses_above', right: 'stoch.d' },
        { left: 'stoch.k', operator: '<', right: 28 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'stoch.k', operator: 'crosses_below', right: 'stoch.d' },
        { left: 'stoch.k', operator: '>', right: 78 },
      ],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 2.0,
      takeProfitPct: 4.0,
      cooldownCandles: 1,
    },
  });

  push('Reversion', {
    name: 'Stochastic Overbought Short',
    symbol,
    timeframe,
    side: 'short',
    indicators: [{ id: 'stoch', type: 'STOCH', kPeriod: 14, dPeriod: 3 }],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'stoch.k', operator: 'crosses_below', right: 'stoch.d' },
        { left: 'stoch.k', operator: '>', right: 72 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'stoch.k', operator: 'crosses_above', right: 'stoch.d' },
        { left: 'stoch.k', operator: '<', right: 22 },
      ],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 2.0,
      takeProfitPct: 4.0,
      cooldownCandles: 1,
    },
  });

  push('Reversion', {
    name: 'BB Lower Reclaim Long',
    symbol,
    timeframe,
    side: 'long',
    indicators: [
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      { id: 'rsi_14', type: 'RSI', period: 14 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_above', right: 'bb.lower' },
        { left: 'rsi_14', operator: '<', right: 45 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: '>=', right: 'bb.middle' }],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 1.8,
      takeProfitPct: 3.5,
      cooldownCandles: 1,
    },
  });

  push('Reversion', {
    name: 'BB Upper Reject Short',
    symbol,
    timeframe,
    side: 'short',
    indicators: [
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      { id: 'rsi_14', type: 'RSI', period: 14 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_below', right: 'bb.upper' },
        { left: 'rsi_14', operator: '>', right: 55 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: '<=', right: 'bb.middle' }],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 1.8,
      takeProfitPct: 3.5,
      cooldownCandles: 1,
    },
  });

  // 3. Breakout: Donchian & Bollinger Breakouts + Volume
  const donchianPeriods = [14, 20, 30];
  for (const period of donchianPeriods) {
    push('Breakout', {
      name: `Donchian(${period}) Breakout Long`,
      symbol,
      timeframe,
      side: 'long',
      indicators: [
        { id: 'dc', type: 'DONCHIAN', period },
        { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'close', operator: '>=', right: 'dc.upper' },
          { left: 'volume', operator: '>', right: 'vol_avg' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'close', operator: 'crosses_below', right: 'dc.middle' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: 2.0,
        trailingStopPct: 1.8,
        cooldownCandles: 2,
      },
    });

    push('Breakout', {
      name: `Donchian(${period}) Breakdown Short`,
      symbol,
      timeframe,
      side: 'short',
      indicators: [
        { id: 'dc', type: 'DONCHIAN', period },
        { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'close', operator: '<=', right: 'dc.lower' },
          { left: 'volume', operator: '>', right: 'vol_avg' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'close', operator: 'crosses_above', right: 'dc.middle' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: 2.0,
        trailingStopPct: 1.8,
        cooldownCandles: 2,
      },
    });
  }

  push('Breakout', {
    name: 'BB Squeeze Volume Breakout Long',
    symbol,
    timeframe,
    side: 'long',
    indicators: [
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_above', right: 'bb.upper' },
        { left: 'volume', operator: '>', right: 'vol_avg' },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: 'crosses_below', right: 'bb.middle' }],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 1.5,
      takeProfitPct: 3.8,
      trailingStopPct: 1.4,
      cooldownCandles: 2,
    },
  });

  push('Breakout', {
    name: 'BB Breakdown Volume Short',
    symbol,
    timeframe,
    side: 'short',
    indicators: [
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_below', right: 'bb.lower' },
        { left: 'volume', operator: '>', right: 'vol_avg' },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: 'crosses_above', right: 'bb.middle' }],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 1.5,
      takeProfitPct: 3.8,
      trailingStopPct: 1.4,
      cooldownCandles: 2,
    },
  });

  // 4. Momentum: MACD + VWAP + EMA Trend Filter
  const macdConfigs: [string, number, number, number][] = [
    ['Standard', 12, 26, 9],
    ['Fast', 8, 17, 9],
  ];

  for (const [label, fast, slow, signal] of macdConfigs) {
    push('Momentum', {
      name: `MACD ${label} Trend Long`,
      symbol,
      timeframe,
      side: 'long',
      indicators: [
        { id: 'macd', type: 'MACD', fast, slow, signal },
        { id: 'ema_50', type: 'EMA', period: 50 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'macd.macd', operator: 'crosses_above', right: 'macd.signal' },
          { left: 'close', operator: '>', right: 'ema_50' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'macd.macd', operator: 'crosses_below', right: 'macd.signal' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: 2.2,
        trailingStopPct: 1.8,
        cooldownCandles: 1,
      },
    });

    push('Momentum', {
      name: `MACD ${label} Trend Short`,
      symbol,
      timeframe,
      side: 'short',
      indicators: [
        { id: 'macd', type: 'MACD', fast, slow, signal },
        { id: 'ema_50', type: 'EMA', period: 50 },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          { left: 'macd.macd', operator: 'crosses_below', right: 'macd.signal' },
          { left: 'close', operator: '<', right: 'ema_50' },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [{ left: 'macd.macd', operator: 'crosses_above', right: 'macd.signal' }],
      },
      risk: {
        positionSizePct: 95,
        stopLossPct: 2.2,
        trailingStopPct: 1.8,
        cooldownCandles: 1,
      },
    });
  }

  push('Momentum', {
    name: 'VWAP Cross + RSI Momentum Long',
    symbol,
    timeframe,
    side: 'long',
    indicators: [
      { id: 'vwap', type: 'VWAP', period: 20 },
      { id: 'rsi_14', type: 'RSI', period: 14 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_above', right: 'vwap' },
        { left: 'rsi_14', operator: '>', right: 50 },
        { left: 'rsi_14', operator: '<', right: 72 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: 'crosses_below', right: 'vwap' }],
    },
    risk: {
      positionSizePct: 95,
      stopLossPct: 1.8,
      takeProfitPct: 4.0,
      cooldownCandles: 1,
    },
  });

  push('Momentum', {
    name: 'VWAP Breakdown + RSI Short',
    symbol,
    timeframe,
    side: 'short',
    indicators: [
      { id: 'vwap', type: 'VWAP', period: 20 },
      { id: 'rsi_14', type: 'RSI', period: 14 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_below', right: 'vwap' },
        { left: 'rsi_14', operator: '<', right: 50 },
        { left: 'rsi_14', operator: '>', right: 28 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [{ left: 'close', operator: 'crosses_above', right: 'vwap' }],
    },
    risk: {
      positionSizePct: 95,
      stopLossPct: 1.8,
      takeProfitPct: 4.0,
      cooldownCandles: 1,
    },
  });

  return list;
}

function computeBalancedScore(r: BacktestResult): number {
  const m = r.metrics;
  if (m.totalTrades < 2) return -999;
  const cappedPf = Math.min(5, m.profitFactor);
  return m.netProfitPct * 1.4 + cappedPf * 4.5 + m.winRatePct * 0.15 - m.maxDrawdownPct * 0.9;
}

function computeSingleWindowScore(r: BacktestResult): number {
  const m = r.metrics;
  if (m.totalTrades < 1) return -50;
  const cappedPf = Math.min(5, m.profitFactor);
  return m.netProfitPct * 1.3 + cappedPf * 4.0 + m.winRatePct * 0.12 - m.maxDrawdownPct * 0.9;
}

interface OosSlices {
  splitIndex: number;
  trainBars: number;
  testBars: number;
}

function prepareOosSlices(candles: Candle[]): OosSlices {
  const splitIndex = Math.max(20, Math.floor(candles.length * 0.7));
  return {
    splitIndex,
    trainBars: splitIndex,
    testBars: Math.max(0, candles.length - splitIndex),
  };
}

function classifyValidation(
  trainResult: BacktestResult,
  testResult: BacktestResult,
  testBars: number
): ValidationStatus {
  const tm = trainResult.metrics;
  const om = testResult.metrics;
  const minTestTrades = testBars >= 80 ? 2 : 1;

  const drawdownStable = om.maxDrawdownPct <= Math.max(15, tm.maxDrawdownPct * 2.0);

  if (
    tm.netProfitPct > 0 &&
    om.netProfitPct > 0 &&
    om.totalTrades >= minTestTrades &&
    drawdownStable
  ) {
    return 'verified';
  }

  // Classic overfitting: profitable on in-sample train data, loses or stops trading on unseen test data
  if ((tm.netProfitPct > 0 && om.netProfitPct <= 0) || (tm.netProfitPct > 0.5 && om.totalTrades === 0)) {
    return 'overfit';
  }

  return 'caution';
}

function computeRobustScore(
  fullResult: BacktestResult,
  trainResult: BacktestResult,
  testResult: BacktestResult,
  status: ValidationStatus
): number {
  const fm = fullResult.metrics;
  if (fm.totalTrades < 2) return -999;

  const trainScore = computeSingleWindowScore(trainResult);
  const testScore = computeSingleWindowScore(testResult);
  const fullScore = computeBalancedScore(fullResult);
  const tradeConfidenceBonus = Math.min(8, fm.totalTrades * 0.35);

  let score = testScore * 0.55 + trainScore * 0.3 + fullScore * 0.15 + tradeConfidenceBonus;

  if (status === 'verified') {
    score += 18;
  } else if (status === 'caution') {
    score -= 6;
  } else {
    score -= 35;
    if (testResult.metrics.netProfitPct < 0) {
      score += testResult.metrics.netProfitPct * 1.5;
    }
  }

  return score;
}

function buildOosValidation(
  trainResult: BacktestResult,
  testResult: BacktestResult,
  slices: OosSlices
): OutOfSampleValidation {
  const tm = trainResult.metrics;
  const om = testResult.metrics;
  const status = classifyValidation(trainResult, testResult, slices.testBars);
  return {
    status,
    trainBars: slices.trainBars,
    testBars: slices.testBars,
    trainReturnPct: tm.netProfitPct,
    trainTrades: tm.totalTrades,
    trainWinRatePct: tm.winRatePct,
    trainDrawdownPct: tm.maxDrawdownPct,
    testReturnPct: om.netProfitPct,
    testTrades: om.totalTrades,
    testWinRatePct: om.winRatePct,
    testDrawdownPct: om.maxDrawdownPct,
    testProfitFactor: om.profitFactor,
  };
}

export function scanStrategies(
  candles: Candle[],
  symbol: string,
  timeframe: Timeframe,
  initialCapital: number,
  feePct: number,
  savedConfigs: StrategyConfig[] = [],
  slippagePct = 0.05
): FinderRankedResult[] {
  if (candles.length < 40) return [];
  const candidates = buildCandidateStrategies(symbol, timeframe);
  const slices = prepareOosSlices(candles);
  const precomputedRegimes = detectMarketRegimes(candles).regimes;

  const savedCandidates: FinderCandidate[] = savedConfigs.map((cfg, idx) => ({
    id: `saved-${idx}`,
    style: 'Trend',
    config: { ...cfg, symbol, timeframe },
    isSaved: true,
  }));

  return [...savedCandidates, ...candidates].map((cand) => {
    const precomputedSeries = computeStrategyIndicators(candles, cand.config.indicators);
    const trainResult = runBacktest(candles, cand.config, {
      initialCapital,
      feePct,
      slippagePct,
      startIndex: 1,
      endIndex: slices.splitIndex - 1,
      precomputedSeries,
      precomputedRegimes,
    });
    const testResult = runBacktest(candles, cand.config, {
      initialCapital,
      feePct,
      slippagePct,
      startIndex: slices.splitIndex,
      precomputedSeries,
      precomputedRegimes,
    });
    const result = runBacktest(candles, cand.config, {
      initialCapital,
      feePct,
      slippagePct,
      precomputedSeries,
      precomputedRegimes,
    });
    const validation = buildOosValidation(trainResult, testResult, slices);

    return {
      id: cand.id,
      style: cand.style,
      config: cand.config,
      result,
      validation,
      score: computeRobustScore(result, trainResult, testResult, validation.status),
      isSaved: cand.isSaved,
    };
  });
}

// =========================================================================
// NEW STRATEGY DISCOVERY & EVOLUTIONARY GENERATOR
// =========================================================================

function createRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function randFloat(rng: () => number, min: number, max: number, step = 0.2): number {
  const steps = Math.max(1, Math.round((max - min) / step));
  return Number((min + Math.floor(rng() * (steps + 1)) * step).toFixed(1));
}

function synthesizeRandomStrategy(
  rng: () => number,
  symbol: string,
  timeframe: Timeframe,
  idNum: number
): FinderCandidate {
  const side: 'long' | 'short' = rng() < 0.55 ? 'long' : 'short';
  const sideTag = side === 'long' ? 'Long' : 'Short';
  const blueprint = Math.floor(rng() * 6);

  const sl = randFloat(rng, 0.8, 4.0, 0.2);
  const useTrailing = rng() < 0.45;
  const tp = randFloat(rng, Math.max(sl * 1.3, 1.8), 8.5, 0.3);
  const trailing = randFloat(rng, 0.8, 3.2, 0.2);
  const cooldown = pick(rng, [0, 1, 2]);
  const posSize = pick(rng, [90, 95]);

  const risk: StrategyConfig['risk'] = {
    positionSizePct: posSize,
    stopLossPct: sl,
    ...(useTrailing ? { trailingStopPct: trailing } : { takeProfitPct: tp }),
    ...(cooldown > 0 ? { cooldownCandles: cooldown } : {}),
  };

  // Blueprint 0: Dual MA (EMA/SMA) + Optional Trend/RSI/Volume Filter
  if (blueprint === 0) {
    const maType = pick(rng, ['EMA', 'SMA'] as const);
    const fast = pick(rng, [4, 5, 6, 7, 8, 9, 10, 12, 14]);
    const slow = pick(rng, [16, 18, 20, 21, 24, 26, 30, 34, 40, 50].filter((x) => x > fast + 3));
    const filterKind = pick(rng, ['rsi', 'vwap', 'vol', 'trend_ema'] as const);

    const indicators: IndicatorSpec[] = [
      { id: 'ma_fast', type: maType, period: fast },
      { id: 'ma_slow', type: maType, period: slow },
    ];
    const entryConds: ConditionGroup['conditions'] = [
      {
        left: 'ma_fast',
        operator: side === 'long' ? 'crosses_above' : 'crosses_below',
        right: 'ma_slow',
      },
    ];

    let filterLabel = '';
    if (filterKind === 'rsi') {
      const rsiP = pick(rng, [7, 10, 14]);
      const thresh = side === 'long' ? pick(rng, [55, 62, 68, 74]) : pick(rng, [45, 38, 32, 26]);
      indicators.push({ id: 'rsi', type: 'RSI', period: rsiP });
      entryConds.push({ left: 'rsi', operator: side === 'long' ? '<' : '>', right: thresh });
      filterLabel = `+ RSI(${rsiP})`;
    } else if (filterKind === 'vwap') {
      const vp = pick(rng, [14, 20, 30]);
      indicators.push({ id: 'vwap', type: 'VWAP', period: vp });
      entryConds.push({ left: 'close', operator: side === 'long' ? '>' : '<', right: 'vwap' });
      filterLabel = `+ VWAP(${vp})`;
    } else if (filterKind === 'vol') {
      const vp = pick(rng, [14, 20]);
      indicators.push({ id: 'vol_avg', type: 'VOL_SMA', period: vp });
      entryConds.push({ left: 'volume', operator: '>', right: 'vol_avg' });
      filterLabel = '+ Vol';
    } else {
      const tpEma = pick(rng, [50, 80, 100]);
      indicators.push({ id: 'ema_trend', type: 'EMA', period: tpEma });
      entryConds.push({ left: 'close', operator: side === 'long' ? '>' : '<', right: 'ema_trend' });
      filterLabel = `+ EMA(${tpEma})`;
    }

    return {
      id: `disc-${idNum}`,
      style: 'Trend',
      isNew: true,
      config: {
        name: `${maType}(${fast}/${slow}) ${filterLabel} ${sideTag}`,
        symbol,
        timeframe,
        side,
        indicators,
        entry: { logic: 'AND', conditions: entryConds },
        exit: {
          logic: 'OR',
          conditions: [
            {
              left: 'ma_fast',
              operator: side === 'long' ? 'crosses_below' : 'crosses_above',
              right: 'ma_slow',
            },
          ],
        },
        risk,
      },
    };
  }

  // Blueprint 1: RSI Pullback + Bollinger / EMA Filter
  if (blueprint === 1) {
    const rsiP = pick(rng, [7, 9, 12, 14, 18]);
    const entryRsi =
      side === 'long' ? pick(rng, [24, 28, 32, 35, 38, 42]) : pick(rng, [76, 72, 68, 65, 62, 58]);
    const exitRsi =
      side === 'long' ? pick(rng, [58, 64, 68, 72, 76]) : pick(rng, [42, 36, 32, 28, 24]);
    const bbP = pick(rng, [15, 20, 25]);
    const bbDev = pick(rng, [1.8, 2.0, 2.2, 2.5]);
    const useTrend = rng() < 0.45;
    const trendP = pick(rng, [50, 80]);

    const indicators: IndicatorSpec[] = [
      { id: 'rsi', type: 'RSI', period: rsiP },
      { id: 'bb', type: 'BB', period: bbP, stdDev: bbDev },
      ...(useTrend ? [{ id: 'ema_t', type: 'EMA' as const, period: trendP }] : []),
    ];

    const entryConds: ConditionGroup['conditions'] = [
      { left: 'rsi', operator: side === 'long' ? 'crosses_above' : 'crosses_below', right: entryRsi },
      { left: 'close', operator: side === 'long' ? '<' : '>', right: 'bb.middle' },
      ...(useTrend
        ? [{ left: 'close', operator: (side === 'long' ? '>' : '<') as '>' | '<', right: 'ema_t' }]
        : []),
    ];

    return {
      id: `disc-${idNum}`,
      style: 'Reversion',
      isNew: true,
      config: {
        name: `RSI(${rsiP}:${entryRsi}) + BB(${bbP})${useTrend ? ` + EMA${trendP}` : ''} ${sideTag}`,
        symbol,
        timeframe,
        side,
        indicators,
        entry: { logic: 'AND', conditions: entryConds },
        exit: {
          logic: 'OR',
          conditions: [
            { left: 'rsi', operator: side === 'long' ? '>' : '<', right: exitRsi },
            { left: 'close', operator: side === 'long' ? '>=' : '<=', right: side === 'long' ? 'bb.upper' : 'bb.lower' },
          ],
        },
        risk,
      },
    };
  }

  // Blueprint 2: MACD Custom + EMA/VWAP/RSI Filter
  if (blueprint === 2) {
    const fast = pick(rng, [6, 8, 10, 12]);
    const slow = pick(rng, [17, 21, 24, 26, 30]);
    const sig = pick(rng, [5, 7, 9]);
    const filter = pick(rng, ['ema', 'vwap', 'hist_zero'] as const);
    const indicators: IndicatorSpec[] = [{ id: 'macd', type: 'MACD', fast, slow, signal: sig }];

    const entryConds: ConditionGroup['conditions'] = [
      {
        left: 'macd.macd',
        operator: side === 'long' ? 'crosses_above' : 'crosses_below',
        right: 'macd.signal',
      },
    ];

    let label = '';
    if (filter === 'ema') {
      const ep = pick(rng, [34, 50, 80]);
      indicators.push({ id: 'ema_f', type: 'EMA', period: ep });
      entryConds.push({ left: 'close', operator: side === 'long' ? '>' : '<', right: 'ema_f' });
      label = `+ EMA(${ep})`;
    } else if (filter === 'vwap') {
      const vp = pick(rng, [15, 20, 30]);
      indicators.push({ id: 'vwap', type: 'VWAP', period: vp });
      entryConds.push({ left: 'close', operator: side === 'long' ? '>' : '<', right: 'vwap' });
      label = `+ VWAP(${vp})`;
    } else {
      entryConds.push({ left: 'macd.macd', operator: side === 'long' ? '<' : '>', right: 0 });
      label = 'Zero-Zone';
    }

    return {
      id: `disc-${idNum}`,
      style: 'Momentum',
      isNew: true,
      config: {
        name: `MACD(${fast}/${slow}/${sig}) ${label} ${sideTag}`,
        symbol,
        timeframe,
        side,
        indicators,
        entry: { logic: 'AND', conditions: entryConds },
        exit: {
          logic: 'OR',
          conditions: [
            {
              left: 'macd.macd',
              operator: side === 'long' ? 'crosses_below' : 'crosses_above',
              right: 'macd.signal',
            },
          ],
        },
        risk,
      },
    };
  }

  // Blueprint 3: Stochastic Cross + Trend or BB
  if (blueprint === 3) {
    const kP = pick(rng, [9, 12, 14, 18]);
    const dP = pick(rng, [3, 4, 5]);
    const zone = side === 'long' ? pick(rng, [22, 28, 35, 42]) : pick(rng, [78, 72, 65, 58]);
    const exitZone = side === 'long' ? pick(rng, [72, 78, 84]) : pick(rng, [28, 22, 16]);
    const useEma = rng() < 0.5;
    const ep = pick(rng, [34, 50]);

    const indicators: IndicatorSpec[] = [
      { id: 'stoch', type: 'STOCH', kPeriod: kP, dPeriod: dP },
      ...(useEma ? [{ id: 'ema_f', type: 'EMA' as const, period: ep }] : []),
    ];

    const entryConds: ConditionGroup['conditions'] = [
      {
        left: 'stoch.k',
        operator: side === 'long' ? 'crosses_above' : 'crosses_below',
        right: 'stoch.d',
      },
      { left: 'stoch.k', operator: side === 'long' ? '<' : '>', right: zone },
      ...(useEma
        ? [{ left: 'close', operator: (side === 'long' ? '>' : '<') as '>' | '<', right: 'ema_f' }]
        : []),
    ];

    return {
      id: `disc-${idNum}`,
      style: 'Reversion',
      isNew: true,
      config: {
        name: `Stoch(${kP},${dP})@${zone}${useEma ? ` + EMA${ep}` : ''} ${sideTag}`,
        symbol,
        timeframe,
        side,
        indicators,
        entry: { logic: 'AND', conditions: entryConds },
        exit: {
          logic: 'OR',
          conditions: [
            { left: 'stoch.k', operator: side === 'long' ? '>' : '<', right: exitZone },
            {
              left: 'stoch.k',
              operator: side === 'long' ? 'crosses_below' : 'crosses_above',
              right: 'stoch.d',
            },
          ],
        },
        risk,
      },
    };
  }

  // Blueprint 4: Donchian or Bollinger Breakout + Volume / RSI Confirmation
  if (blueprint === 4) {
    const useDonchian = rng() < 0.55;
    const period = pick(rng, [10, 14, 18, 20, 25, 30]);
    const useVol = rng() < 0.65;
    const rsiP = 14;

    if (useDonchian) {
      const indicators: IndicatorSpec[] = [
        { id: 'dc', type: 'DONCHIAN', period },
        ...(useVol
          ? [{ id: 'vol_avg', type: 'VOL_SMA' as const, period: 20 }]
          : [{ id: 'rsi', type: 'RSI' as const, period: rsiP }]),
      ];

      return {
        id: `disc-${idNum}`,
        style: 'Breakout',
        isNew: true,
        config: {
          name: `Donchian(${period}) ${useVol ? '+ Vol' : '+ RSI'} ${sideTag}`,
          symbol,
          timeframe,
          side,
          indicators,
          entry: {
            logic: 'AND',
            conditions: [
              {
                left: 'close',
                operator: side === 'long' ? '>=' : '<=',
                right: side === 'long' ? 'dc.upper' : 'dc.lower',
              },
              useVol
                ? { left: 'volume', operator: '>', right: 'vol_avg' }
                : { left: 'rsi', operator: side === 'long' ? '>' : '<', right: side === 'long' ? 54 : 46 },
            ],
          },
          exit: {
            logic: 'OR',
            conditions: [
              {
                left: 'close',
                operator: side === 'long' ? 'crosses_below' : 'crosses_above',
                right: 'dc.middle',
              },
            ],
          },
          risk,
        },
      };
    }

    const stdDev = pick(rng, [1.6, 1.8, 2.0, 2.2]);
    const indicators: IndicatorSpec[] = [
      { id: 'bb', type: 'BB', period, stdDev },
      { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
    ];
    return {
      id: `disc-${idNum}`,
      style: 'Breakout',
      isNew: true,
      config: {
        name: `BB(${period},${stdDev}) Vol Breakout ${sideTag}`,
        symbol,
        timeframe,
        side,
        indicators,
        entry: {
          logic: 'AND',
          conditions: [
            {
              left: 'close',
              operator: side === 'long' ? 'crosses_above' : 'crosses_below',
              right: side === 'long' ? 'bb.upper' : 'bb.lower',
            },
            { left: 'volume', operator: '>', right: 'vol_avg' },
          ],
        },
        exit: {
          logic: 'OR',
          conditions: [
            {
              left: 'close',
              operator: side === 'long' ? 'crosses_below' : 'crosses_above',
              right: 'bb.middle',
            },
          ],
        },
        risk,
      },
    };
  }

  // Blueprint 5: VWAP + EMA + RSI Triple Momentum
  const vwapP = pick(rng, [12, 16, 20, 26, 34]);
  const emaP = pick(rng, [12, 21, 34, 50]);
  const rsiP = pick(rng, [10, 14]);
  const rsiMin = side === 'long' ? pick(rng, [45, 50, 54]) : pick(rng, [55, 50, 46]);
  return {
    id: `disc-${idNum}`,
    style: 'Momentum',
    isNew: true,
    config: {
      name: `VWAP(${vwapP}) + EMA(${emaP}) + RSI ${sideTag}`,
      symbol,
      timeframe,
      side,
      indicators: [
        { id: 'vwap', type: 'VWAP', period: vwapP },
        { id: 'ema', type: 'EMA', period: emaP },
        { id: 'rsi', type: 'RSI', period: rsiP },
      ],
      entry: {
        logic: 'AND',
        conditions: [
          {
            left: 'close',
            operator: side === 'long' ? 'crosses_above' : 'crosses_below',
            right: 'vwap',
          },
          { left: 'close', operator: side === 'long' ? '>' : '<', right: 'ema' },
          { left: 'rsi', operator: side === 'long' ? '>' : '<', right: rsiMin },
        ],
      },
      exit: {
        logic: 'OR',
        conditions: [
          {
            left: 'close',
            operator: side === 'long' ? 'crosses_below' : 'crosses_above',
            right: 'vwap',
          },
        ],
      },
      risk,
    },
  };
}

function maybeAttachRegimeGuard(
  rng: () => number,
  cand: FinderCandidate
): FinderCandidate {
  // ~35% of Gen-1 candidates include a causal style-matched Market Regime Guard
  if (rng() >= 0.35) return cand;
  const defaultGuard = getDefaultRegimesForStyle(cand.style, cand.config.side);
  const strictSingle = rng() < 0.35 ? [defaultGuard[0]] : defaultGuard;
  const allowedRegimes = normalizeAllowedRegimes(strictSingle);
  if (!allowedRegimes) return cand;
  return {
    ...cand,
    config: {
      ...cand.config,
      allowedRegimes,
    },
  };
}

function syncEvolvedStrategyName(baseName: string, indicators: IndicatorSpec[]): string {
  const byId = new Map(indicators.map((ind) => [ind.id, ind]));
  let name = baseName;

  const maFast = byId.get('ma_fast') ?? byId.get('ema_fast');
  const maSlow = byId.get('ma_slow') ?? byId.get('ema_slow');
  if (maFast?.period !== undefined && maSlow?.period !== undefined) {
    name = name
      .replace(/(EMA|SMA)\(\d+\/\d+\)/, `$1(${maFast.period}/${maSlow.period})`)
      .replace(/EMA\s+\d+\/\d+/, `EMA ${maFast.period}/${maSlow.period}`);
  }

  const macd = byId.get('macd');
  if (macd?.fast !== undefined && macd?.slow !== undefined && macd?.signal !== undefined) {
    name = name.replace(/MACD\(\d+\/\d+\/\d+\)/, `MACD(${macd.fast}/${macd.slow}/${macd.signal})`);
  }

  const vwap = byId.get('vwap');
  if (vwap?.period !== undefined) {
    name = name.replace(/VWAP\(\d+\)/, `VWAP(${vwap.period})`);
  }

  const bb = byId.get('bb');
  if (bb?.period !== undefined) {
    name = name.replace(/BB\(\d+([,)])/, `BB(${bb.period}$1`);
  }

  const dc = byId.get('dc');
  if (dc?.period !== undefined) {
    name = name.replace(/Donchian\(\d+\)/, `Donchian(${dc.period})`);
  }

  const rsi = byId.get('rsi');
  if (rsi?.period !== undefined) {
    name = name.replace(/RSI\(\d+:/, `RSI(${rsi.period}:`);
  }

  const singleEma = byId.get('ema_trend') ?? byId.get('ema_t') ?? byId.get('ema_f') ?? byId.get('ema');
  if (singleEma?.period !== undefined) {
    name = name
      .replace(/EMA\(\d+\)(?!\/)/, `EMA(${singleEma.period})`)
      .replace(/EMA\d+(?!\/)/, `EMA${singleEma.period}`);
  }

  return name;
}

/**
 * Mutates a winning strategy's indicator periods, risk parameters, and optional Train-only Regime Guard.
 */
function mutateWinner(
  rng: () => number,
  parent: FinderRankedResult,
  idNum: number,
  trainSuggestedRegimes?: MarketRegimeId[]
): FinderCandidate {
  const clone: StrategyConfig = JSON.parse(JSON.stringify(parent.config));

  // Slightly nudge indicator periods
  clone.indicators = clone.indicators.map((ind) => {
    const next = { ...ind };
    const delta = pick(rng, [-3, -2, -1, 0, 1, 2, 3]);
    if (next.period !== undefined) {
      next.period = Math.max(4, Math.min(120, next.period + delta));
    }
    if (next.fast !== undefined && next.slow !== undefined) {
      next.fast = Math.max(4, Math.min(20, next.fast + pick(rng, [-2, -1, 0, 1, 2])));
      next.slow = Math.max(next.fast + 4, Math.min(45, next.slow + pick(rng, [-3, -1, 0, 1, 3])));
    }
    return next;
  });

  // Preserve fast < slow ordering for dual-MA strategies after mutation
  const fastMa = clone.indicators.find((i) => i.id === 'ma_fast' || i.id === 'ema_fast');
  const slowMa = clone.indicators.find((i) => i.id === 'ma_slow' || i.id === 'ema_slow');
  if (fastMa?.period !== undefined && slowMa?.period !== undefined && slowMa.period <= fastMa.period + 2) {
    slowMa.period = Math.min(120, fastMa.period + 4);
  }

  // Slightly tune SL / TP / Trailing Stop
  if (clone.risk.stopLossPct !== undefined) {
    clone.risk.stopLossPct = Number(
      Math.max(0.6, Math.min(5.0, clone.risk.stopLossPct + pick(rng, [-0.4, -0.2, 0, 0.2, 0.4]))).toFixed(1)
    );
  }
  if (clone.risk.takeProfitPct !== undefined) {
    clone.risk.takeProfitPct = Number(
      Math.max(1.2, Math.min(10.0, clone.risk.takeProfitPct + pick(rng, [-0.6, -0.3, 0, 0.3, 0.6]))).toFixed(1)
    );
  }
  if (clone.risk.trailingStopPct !== undefined) {
    clone.risk.trailingStopPct = Number(
      Math.max(0.6, Math.min(4.5, clone.risk.trailingStopPct + pick(rng, [-0.3, -0.1, 0, 0.2, 0.3]))).toFixed(1)
    );
  }

  // Strictly Train-only Regime Guard mutation (zero leakage from unseen Test 30%)
  if (trainSuggestedRegimes && trainSuggestedRegimes.length > 0 && rng() < 0.5) {
    clone.allowedRegimes = trainSuggestedRegimes;
  }

  const rawBaseName = clone.name.replace(/\s*\[Evolved.*\]$/, '');
  const syncedBaseName = syncEvolvedStrategyName(rawBaseName, clone.indicators);
  clone.name = `${syncedBaseName} [Evolved]`;

  return {
    id: `evo-${idNum}`,
    style: parent.style,
    config: clone,
    isNew: true,
    isEvolved: true,
  };
}

/**
 * Generates and evolves brand-new strategies using strict 70/30 Out-of-Sample validation:
 * - Generation 1 & 2 parent selection optimize strictly on the first 70% (Train) candles.
 * - Every strategy is then evaluated on the unseen final 30% (Test) candles with slippage & fee
 *   to detect overfitting and prioritize robust strategies that generalize.
 */
export function discoverNewStrategies(
  candles: Candle[],
  symbol: string,
  timeframe: Timeframe,
  initialCapital: number,
  feePct: number,
  seed: number,
  slippagePct = 0.05
): FinderRankedResult[] {
  if (candles.length < 40) return [];
  const rng = createRng(seed);
  const seen = new Set<string>();
  const slices = prepareOosSlices(candles);
  const regimeSnapshot = detectMarketRegimes(candles);
  const precomputedRegimes = regimeSnapshot.regimes;

  interface Gen1Entry {
    cand: FinderCandidate;
    precomputedSeries: IndicatorSeriesMap;
    trainResult: BacktestResult;
    trainScore: number;
  }

  const gen1Entries: Gen1Entry[] = [];
  const allTrainEntries: Gen1Entry[] = [];

  const registerOnTrain = (cand: FinderCandidate, isGen1: boolean) => {
    const sig = JSON.stringify({
      side: cand.config.side,
      allowedRegimes: cand.config.allowedRegimes ?? null,
      indicators: cand.config.indicators,
      entry: cand.config.entry,
      exit: cand.config.exit,
      risk: cand.config.risk,
    });
    if (seen.has(sig)) return;
    seen.add(sig);

    const precomputedSeries = computeStrategyIndicators(candles, cand.config.indicators);
    const trainResult = runBacktest(candles, cand.config, {
      initialCapital,
      feePct,
      slippagePct,
      startIndex: 1,
      endIndex: slices.splitIndex - 1,
      precomputedSeries,
      precomputedRegimes,
    });
    const entry: Gen1Entry = {
      cand,
      precomputedSeries,
      trainResult,
      trainScore: computeSingleWindowScore(trainResult),
    };
    if (isGen1) gen1Entries.push(entry);
    allTrainEntries.push(entry);
  };

  // Generation 1: 85 freshly synthesized multi-indicator strategies evaluated ONLY on Train (70%)
  for (let i = 1; i <= 85; i++) {
    const baseCand = synthesizeRandomStrategy(rng, symbol, timeframe, seed + i);
    registerOnTrain(maybeAttachRegimeGuard(rng, baseCand), true);
  }

  // Generation 2: Evolve the Top 8 Train performers into 32 mutated offspring (zero leakage from Test 30%)
  const topGen1Parents = [...gen1Entries]
    .filter((e) => e.trainResult.metrics.totalTrades >= 1)
    .sort((a, b) => b.trainScore - a.trainScore)
    .slice(0, 8);

  let evoSeq = 1;
  for (const parent of topGen1Parents) {
    // Derive strictly Train-only losing-regime filter (using ONLY Train 70% trades)
    const trainRegimePerf = analyzeRegimePerformance(
      parent.trainResult.trades,
      candles,
      regimeSnapshot
    );
    const trainLosing = new Set(
      trainRegimePerf.rows.filter((r) => r.trades > 0 && r.netPnl < 0).map((r) => r.regime)
    );
    const trainSuggestedRegimes =
      trainLosing.size > 0
        ? normalizeAllowedRegimes(ALL_MARKET_REGIMES.filter((id) => !trainLosing.has(id)))
        : undefined;

    const dummyParentRanked: FinderRankedResult = {
      id: parent.cand.id,
      style: parent.cand.style,
      config: parent.cand.config,
      result: parent.trainResult,
      validation: {
        status: 'caution',
        trainBars: slices.trainBars,
        testBars: slices.testBars,
        trainReturnPct: 0,
        trainTrades: 0,
        trainWinRatePct: 0,
        trainDrawdownPct: 0,
        testReturnPct: 0,
        testTrades: 0,
        testWinRatePct: 0,
        testDrawdownPct: 0,
        testProfitFactor: 0,
      },
      score: parent.trainScore,
    };
    for (let k = 0; k < 4; k++) {
      registerOnTrain(
        mutateWinner(rng, dummyParentRanked, seed + 1000 + evoSeq++, trainSuggestedRegimes),
        false
      );
    }
  }

  // Final Out-of-Sample validation on unseen 30% Test slice + Full window metrics
  const evaluated: FinderRankedResult[] = allTrainEntries.map(
    ({ cand, precomputedSeries, trainResult }) => {
      const testResult = runBacktest(candles, cand.config, {
        initialCapital,
        feePct,
        slippagePct,
        startIndex: slices.splitIndex,
        precomputedSeries,
        precomputedRegimes,
      });
      const result = runBacktest(candles, cand.config, {
        initialCapital,
        feePct,
        slippagePct,
        precomputedSeries,
        precomputedRegimes,
      });
      const validation = buildOosValidation(trainResult, testResult, slices);

      return {
        id: cand.id,
        style: cand.style,
        config: cand.config,
        result,
        validation,
        score: computeRobustScore(result, trainResult, testResult, validation.status),
        isNew: cand.isNew,
        isEvolved: cand.isEvolved,
      };
    }
  );

  return evaluated;
}

export function sortFinderResults(
  items: FinderRankedResult[],
  rankBy: FinderRankBy
): FinderRankedResult[] {
  const withTrades = items.filter((it) => it.result.metrics.totalTrades >= 2);
  const sorted = [...withTrades];

  sorted.sort((a, b) => {
    const ma = a.result.metrics;
    const mb = b.result.metrics;
    switch (rankBy) {
      case 'profit':
        return mb.netProfitPct - ma.netProfitPct;
      case 'winrate':
        if (mb.winRatePct !== ma.winRatePct) return mb.winRatePct - ma.winRatePct;
        return mb.netProfitPct - ma.netProfitPct;
      case 'drawdown': {
        const aProf = ma.netProfitPct > 0 ? 1 : 0;
        const bProf = mb.netProfitPct > 0 ? 1 : 0;
        if (bProf !== aProf) return bProf - aProf;
        return ma.maxDrawdownPct - mb.maxDrawdownPct;
      }
      default:
        return b.score - a.score;
    }
  });

  return sorted;
}
