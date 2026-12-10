import type { Candle, MarketRegimeId, TradeRecord } from '../types/trading';
import { calcATR, calcEMA } from './indicators';

export type { MarketRegimeId };

export const ALL_MARKET_REGIMES: readonly MarketRegimeId[] = [
  'bull_trend',
  'bear_trend',
  'ranging',
  'high_vol',
];

export interface RegimeMetadata {
  id: MarketRegimeId;
  label: string;
  shortLabel: string;
  guidance: string;
}

export const REGIME_META: Record<MarketRegimeId, RegimeMetadata> = {
  bull_trend: {
    id: 'bull_trend',
    label: 'Bull Trend',
    shortLabel: 'Bull',
    guidance: 'Favor Long Trend, Momentum & Pullback setups',
  },
  bear_trend: {
    id: 'bear_trend',
    label: 'Bear Trend',
    shortLabel: 'Bear',
    guidance: 'Favor Short setups; avoid blind Long dip-buying',
  },
  ranging: {
    id: 'ranging',
    label: 'Ranging',
    shortLabel: 'Range',
    guidance: 'Favor Mean Reversion or wait for breakout',
  },
  high_vol: {
    id: 'high_vol',
    label: 'High Volatility',
    shortLabel: 'High Vol',
    guidance: 'Widen Stop Loss / lower size or stay flat',
  },
};

export interface CurrentRegimeInfo {
  regime: MarketRegimeId;
  label: string;
  guidance: string;
  adx: number;
  plusDi: number;
  minusDi: number;
  atrPct: number;
  volRatio: number;
  trendGapPct: number;
}

export interface MarketRegimeSnapshot {
  regimes: MarketRegimeId[];
  counts: Record<MarketRegimeId, number>;
  sharesPct: Record<MarketRegimeId, number>;
  current: CurrentRegimeInfo | null;
}

export interface RegimePerformanceRow {
  regime: MarketRegimeId;
  label: string;
  guidance: string;
  candleCount: number;
  candleSharePct: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  avgPnlPct: number;
  expectancyUsd: number;
  profitFactor: number;
}

export interface RegimePerformanceSummary {
  rows: RegimePerformanceRow[];
  bestRegime: RegimePerformanceRow | null;
  worstRegime: RegimePerformanceRow | null;
}

function calcCausalADX(candles: Candle[], period = 14) {
  const n = candles.length;
  const adx: (number | null)[] = new Array(n).fill(null);
  const plusDi: (number | null)[] = new Array(n).fill(null);
  const minusDi: (number | null)[] = new Array(n).fill(null);

  if (n <= period * 2) return { adx, plusDi, minusDi };

  const tr: number[] = new Array(n).fill(0);
  const dmPlus: number[] = new Array(n).fill(0);
  const dmMinus: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    dmPlus[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    dmMinus[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlus += dmPlus[i];
    smoothMinus += dmMinus[i];
  }

  const dxValues: number[] = [];
  const recordDi = (idx: number) => {
    const pdi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const mdi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    plusDi[idx] = pdi;
    minusDi[idx] = mdi;
    const sum = pdi + mdi;
    const dx = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;
    dxValues.push(dx);
    return dx;
  };

  recordDi(period);

  let currentAdx: number | null = null;
  for (let i = period + 1; i < n; i++) {
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlus = smoothPlus - smoothPlus / period + dmPlus[i];
    smoothMinus = smoothMinus - smoothMinus / period + dmMinus[i];

    const dx = recordDi(i);
    if (dxValues.length === period) {
      currentAdx = dxValues.reduce((acc, v) => acc + v, 0) / period;
      adx[i] = currentAdx;
    } else if (dxValues.length > period && currentAdx !== null) {
      currentAdx = (currentAdx * (period - 1) + dx) / period;
      adx[i] = currentAdx;
    }
  }

  return { adx, plusDi, minusDi };
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Strictly causal per-candle Market Regime detector.
 * Every bar i is classified using ONLY candles [0 .. i] (zero look-ahead).
 */
export function detectMarketRegimes(candles: Candle[]): MarketRegimeSnapshot {
  const n = candles.length;
  const counts: Record<MarketRegimeId, number> = {
    bull_trend: 0,
    bear_trend: 0,
    ranging: 0,
    high_vol: 0,
  };
  const sharesPct: Record<MarketRegimeId, number> = {
    bull_trend: 0,
    bear_trend: 0,
    ranging: 0,
    high_vol: 0,
  };

  if (n === 0) {
    return { regimes: [], counts, sharesPct, current: null };
  }

  const closes = candles.map((c) => c.close);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const atr14 = calcATR(candles, 14);
  const { adx, plusDi, minusDi } = calcCausalADX(candles, 14);

  const atrPctSeries: (number | null)[] = candles.map((c, i) =>
    atr14[i] !== null && c.close > 0 ? (atr14[i]! / c.close) * 100 : null
  );

  const regimes: MarketRegimeId[] = new Array(n).fill('ranging');
  let latestMetrics: CurrentRegimeInfo | null = null;

  for (let i = 0; i < n; i++) {
    const close = candles[i].close;
    const e20 = ema20[i];
    const e50 = ema50[i] ?? ema20[i];
    const adxVal = adx[i] ?? 18;
    const pdi = plusDi[i] ?? 20;
    const mdi = minusDi[i] ?? 20;
    const atrPct = atrPctSeries[i] ?? (close > 0 ? ((candles[i].high - candles[i].low) / close) * 100 : 0);

    // Strictly causal rolling 60-bar baseline ATR%
    const winStart = Math.max(0, i - 59);
    const windowAtr: number[] = [];
    for (let j = winStart; j <= i; j++) {
      if (atrPctSeries[j] !== null) windowAtr.push(atrPctSeries[j]!);
    }
    const baselineAtr = medianOf(windowAtr);
    const volRatio = baselineAtr > 0 ? atrPct / baselineAtr : 1;

    const candleRangePct = close > 0 ? ((candles[i].high - candles[i].low) / close) * 100 : 0;
    const isHighVol =
      windowAtr.length >= 15 &&
      ((volRatio >= 1.65 && atrPct >= 0.35) || (baselineAtr > 0 && candleRangePct >= baselineAtr * 3.0 && atrPct >= 0.4));

    const trendRef = e50 ?? close;
    const fastRef = e20 ?? close;
    const trendGapPct = trendRef > 0 ? ((close - trendRef) / trendRef) * 100 : 0;

    let regime: MarketRegimeId = 'ranging';
    if (isHighVol) {
      regime = 'high_vol';
    } else if (adxVal >= 22) {
      if (close >= trendRef && (fastRef >= trendRef || pdi >= mdi)) {
        regime = 'bull_trend';
      } else if (close <= trendRef && (fastRef <= trendRef || mdi >= pdi)) {
        regime = 'bear_trend';
      } else {
        regime = pdi >= mdi ? 'bull_trend' : 'bear_trend';
      }
    } else if (Math.abs(trendGapPct) >= 1.4 && adxVal >= 17) {
      regime = trendGapPct > 0 ? 'bull_trend' : 'bear_trend';
    } else {
      regime = 'ranging';
    }

    regimes[i] = regime;
    counts[regime]++;

    if (i === n - 1) {
      const meta = REGIME_META[regime];
      latestMetrics = {
        regime,
        label: meta.label,
        guidance: meta.guidance,
        adx: Number.isFinite(adxVal) ? adxVal : 0,
        plusDi: Number.isFinite(pdi) ? pdi : 0,
        minusDi: Number.isFinite(mdi) ? mdi : 0,
        atrPct: Number.isFinite(atrPct) ? atrPct : 0,
        volRatio: Number.isFinite(volRatio) ? volRatio : 1,
        trendGapPct: Number.isFinite(trendGapPct) ? trendGapPct : 0,
      };
    }
  }

  for (const key of Object.keys(counts) as MarketRegimeId[]) {
    sharesPct[key] = n > 0 ? (counts[key] / n) * 100 : 0;
  }

  return {
    regimes,
    counts,
    sharesPct,
    current: latestMetrics,
  };
}

const REGIME_ORDER: MarketRegimeId[] = ['bull_trend', 'bear_trend', 'ranging', 'high_vol'];

export function analyzeRegimePerformance(
  trades: TradeRecord[],
  candles: Candle[],
  snapshot?: MarketRegimeSnapshot
): RegimePerformanceSummary {
  const snap = snapshot ?? detectMarketRegimes(candles);
  const buckets = new Map<MarketRegimeId, TradeRecord[]>();
  for (const id of REGIME_ORDER) buckets.set(id, []);

  for (const tr of trades) {
    const idx = Math.max(0, Math.min(snap.regimes.length - 1, tr.entryIndex));
    const regimeId = snap.regimes[idx] ?? 'ranging';
    buckets.get(regimeId)!.push(tr);
  }

  const rows: RegimePerformanceRow[] = REGIME_ORDER.map((id) => {
    const list = buckets.get(id) ?? [];
    const wins = list.filter((t) => t.pnl > 0);
    const losses = list.filter((t) => t.pnl <= 0);
    const netPnl = list.reduce((acc, t) => acc + t.pnl, 0);
    const grossProfit = wins.reduce((acc, t) => acc + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.pnl, 0));
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
    const avgPnlPct = list.length > 0 ? list.reduce((acc, t) => acc + t.pnlPct, 0) / list.length : 0;
    const expectancyUsd = list.length > 0 ? netPnl / list.length : 0;
    const meta = REGIME_META[id];

    return {
      regime: id,
      label: meta.label,
      guidance: meta.guidance,
      candleCount: snap.counts[id],
      candleSharePct: snap.sharesPct[id],
      trades: list.length,
      wins: wins.length,
      losses: losses.length,
      winRatePct: list.length > 0 ? (wins.length / list.length) * 100 : 0,
      netPnl,
      avgPnlPct,
      expectancyUsd,
      profitFactor,
    };
  });

  const activeRows = rows.filter((r) => r.trades > 0);
  const bestRegime =
    activeRows.length > 0
      ? [...activeRows].sort((a, b) => b.netPnl - a.netPnl)[0]
      : null;
  const worstRegime =
    activeRows.length > 0
      ? [...activeRows].sort((a, b) => a.netPnl - b.netPnl)[0]
      : null;

  return { rows, bestRegime, worstRegime };
}

export function doesStrategyFitRegime(
  style: 'Trend' | 'Reversion' | 'Breakout' | 'Momentum',
  side: 'long' | 'short',
  regime: MarketRegimeId
): boolean {
  if (regime === 'bull_trend') {
    return side === 'long' && (style === 'Trend' || style === 'Momentum' || style === 'Breakout');
  }
  if (regime === 'bear_trend') {
    return side === 'short' && (style === 'Trend' || style === 'Momentum' || style === 'Breakout');
  }
  if (regime === 'ranging') {
    return style === 'Reversion';
  }
  return style === 'Breakout';
}

export function normalizeAllowedRegimes(
  regimes?: MarketRegimeId[]
): MarketRegimeId[] | undefined {
  if (!regimes || regimes.length === 0) return undefined;
  const set = new Set<MarketRegimeId>();
  for (const r of regimes) {
    if (ALL_MARKET_REGIMES.includes(r)) {
      set.add(r);
    }
  }
  if (set.size === 0 || set.size === ALL_MARKET_REGIMES.length) {
    return undefined;
  }
  return ALL_MARKET_REGIMES.filter((id) => set.has(id));
}

export function formatRegimeGuardShort(regimes?: MarketRegimeId[]): string {
  const normalized = normalizeAllowedRegimes(regimes);
  if (!normalized) return 'All Regimes';
  return normalized.map((id) => REGIME_META[id].shortLabel).join(', ');
}

export function formatRegimeGuardFull(regimes?: MarketRegimeId[]): string {
  const normalized = normalizeAllowedRegimes(regimes);
  if (!normalized) return 'All Regimes (Unfiltered)';
  return normalized.map((id) => REGIME_META[id].label).join(', ');
}

export function getDefaultRegimesForStyle(
  style: 'Trend' | 'Reversion' | 'Breakout' | 'Momentum',
  side: 'long' | 'short'
): MarketRegimeId[] {
  if (style === 'Reversion') {
    return side === 'long' ? ['ranging', 'bull_trend'] : ['ranging', 'bear_trend'];
  }
  if (style === 'Breakout') {
    return side === 'long' ? ['bull_trend', 'high_vol'] : ['bear_trend', 'high_vol'];
  }
  // Trend & Momentum
  return side === 'long' ? ['bull_trend', 'ranging'] : ['bear_trend', 'ranging'];
}
