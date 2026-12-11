import type {
  Candle,
  ConditionGroup,
  ConditionTrace,
  IndicatorSpec,
  Operand,
} from '../types/trading';

export type IndicatorSeriesMap = Record<string, (number | null)[]>;

function getSourceSeries(candles: Candle[], source: IndicatorSpec['source'] = 'close'): number[] {
  switch (source) {
    case 'open':
      return candles.map((c) => c.open);
    case 'high':
      return candles.map((c) => c.high);
    case 'low':
      return candles.map((c) => c.low);
    case 'hl2':
      return candles.map((c) => (c.high + c.low) / 2);
    case 'hlc3':
      return candles.map((c) => (c.high + c.low + c.close) / 3);
    default:
      return candles.map((c) => c.close);
  }
}

export function calcSMA(values: number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < p) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= p) sum -= values[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function calcEMA(values: number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < p) return out;

  let seed = 0;
  for (let i = 0; i < p; i++) seed += values[i];
  let ema = seed / p;
  out[p - 1] = ema;

  const k = 2 / (p + 1);
  for (let i = p; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcRSI(values: number[], period = 14): (number | null)[] {
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length <= p) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;
  out[p] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcMACD(values: number[], fast = 12, slow = 26, signalPeriod = 9) {
  const f = Math.max(1, Math.round(fast));
  const s = Math.max(f + 1, Math.round(slow));
  const sig = Math.max(1, Math.round(signalPeriod));
  const fastEma = calcEMA(values, f);
  const slowEma = calcEMA(values, s);
  const macdLine: (number | null)[] = values.map((_, i) =>
    fastEma[i] !== null && slowEma[i] !== null ? fastEma[i]! - slowEma[i]! : null
  );

  // Compute EMA over valid macd values
  const signalLine: (number | null)[] = new Array(values.length).fill(null);
  const validStart = macdLine.findIndex((v) => v !== null);
  if (validStart !== -1 && values.length - validStart >= sig) {
    const macdSlice = macdLine.slice(validStart).map((v) => v ?? 0);
    const sigSlice = calcEMA(macdSlice, sig);
    for (let i = 0; i < sigSlice.length; i++) {
      signalLine[validStart + i] = sigSlice[i];
    }
  }

  const histogram: (number | null)[] = values.map((_, i) =>
    macdLine[i] !== null && signalLine[i] !== null ? macdLine[i]! - signalLine[i]! : null
  );

  return { macd: macdLine, signal: signalLine, histogram };
}

export function calcBollingerBands(values: number[], period = 20, stdDevMult = 2) {
  const p = Math.max(1, Math.round(period));
  const middle = calcSMA(values, p);
  const upper: (number | null)[] = new Array(values.length).fill(null);
  const lower: (number | null)[] = new Array(values.length).fill(null);

  for (let i = p - 1; i < values.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const d = values[j] - mean;
      sqSum += d * d;
    }
    const std = Math.sqrt(sqSum / p);
    upper[i] = mean + stdDevMult * std;
    lower[i] = mean - stdDevMult * std;
  }

  return { upper, middle, lower };
}

export function calcATR(candles: Candle[], period = 14): (number | null)[] {
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= p) return out;

  const tr: number[] = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });

  let sum = 0;
  for (let i = 1; i <= p; i++) sum += tr[i];
  let atr = sum / p;
  out[p] = atr;

  for (let i = p + 1; i < candles.length; i++) {
    atr = (atr * (p - 1) + tr[i]) / p;
    out[i] = atr;
  }
  return out;
}

export function calcStochastic(candles: Candle[], kPeriod = 14, dPeriod = 3) {
  const kp = Math.max(1, Math.round(kPeriod));
  const dp = Math.max(1, Math.round(dPeriod));
  const kLine: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = kp - 1; i < candles.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - kp + 1; j <= i; j++) {
      if (candles[j].high > highest) highest = candles[j].high;
      if (candles[j].low < lowest) lowest = candles[j].low;
    }
    const range = highest - lowest;
    kLine[i] = range === 0 ? 50 : ((candles[i].close - lowest) / range) * 100;
  }

  const dLine: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = kp - 1 + dp - 1; i < candles.length; i++) {
    let sum = 0;
    let valid = true;
    for (let j = i - dp + 1; j <= i; j++) {
      if (kLine[j] === null) {
        valid = false;
        break;
      }
      sum += kLine[j]!;
    }
    if (valid) dLine[i] = sum / dp;
  }

  return { k: kLine, d: dLine };
}

export function calcRollingVWAP(candles: Candle[], period = 20): (number | null)[] {
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = p - 1; i < candles.length; i++) {
    let tpVolSum = 0;
    let volSum = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const tp = (candles[j].high + candles[j].low + candles[j].close) / 3;
      tpVolSum += tp * candles[j].volume;
      volSum += candles[j].volume;
    }
    out[i] = volSum > 0 ? tpVolSum / volSum : candles[i].close;
  }
  return out;
}

export function calcDonchian(candles: Candle[], period = 20) {
  const p = Math.max(1, Math.round(period));
  const upper: (number | null)[] = new Array(candles.length).fill(null);
  const lower: (number | null)[] = new Array(candles.length).fill(null);
  const middle: (number | null)[] = new Array(candles.length).fill(null);

  // Strictly causal breakout channel: high/low of the prior `p` completed bars [i - p .. i - 1]
  for (let i = p; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - p; j < i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    upper[i] = hi;
    lower[i] = lo;
    middle[i] = (hi + lo) / 2;
  }
  return { upper, middle, lower };
}

export function computeStrategyIndicators(
  candles: Candle[],
  specs: IndicatorSpec[]
): IndicatorSeriesMap {
  const series: IndicatorSeriesMap = {};

  for (const spec of specs) {
    const src = getSourceSeries(candles, spec.source);
    switch (spec.type) {
      case 'EMA':
        series[spec.id] = calcEMA(src, spec.period ?? 14);
        break;
      case 'SMA':
        series[spec.id] = calcSMA(src, spec.period ?? 20);
        break;
      case 'RSI':
        series[spec.id] = calcRSI(src, spec.period ?? 14);
        break;
      case 'MACD': {
        const m = calcMACD(src, spec.fast ?? 12, spec.slow ?? 26, spec.signal ?? 9);
        series[`${spec.id}.macd`] = m.macd;
        series[`${spec.id}.signal`] = m.signal;
        series[`${spec.id}.histogram`] = m.histogram;
        break;
      }
      case 'BB': {
        const b = calcBollingerBands(src, spec.period ?? 20, spec.stdDev ?? 2);
        series[`${spec.id}.upper`] = b.upper;
        series[`${spec.id}.middle`] = b.middle;
        series[`${spec.id}.lower`] = b.lower;
        break;
      }
      case 'ATR':
        series[spec.id] = calcATR(candles, spec.period ?? 14);
        break;
      case 'STOCH': {
        const s = calcStochastic(candles, spec.kPeriod ?? 14, spec.dPeriod ?? 3);
        series[`${spec.id}.k`] = s.k;
        series[`${spec.id}.d`] = s.d;
        break;
      }
      case 'VWAP':
        series[spec.id] = calcRollingVWAP(candles, spec.period ?? 20);
        break;
      case 'DONCHIAN': {
        const d = calcDonchian(candles, spec.period ?? 20);
        series[`${spec.id}.upper`] = d.upper;
        series[`${spec.id}.middle`] = d.middle;
        series[`${spec.id}.lower`] = d.lower;
        break;
      }
      case 'VOL_SMA':
        series[spec.id] = calcSMA(
          candles.map((c) => c.volume),
          spec.period ?? 20
        );
        break;
    }
  }

  return series;
}

export function resolveOperandValue(
  operand: Operand,
  candles: Candle[],
  series: IndicatorSeriesMap,
  index: number
): number | null {
  if (index < 0 || index >= candles.length) return null;
  if (typeof operand === 'number') return operand;

  const c = candles[index];
  switch (operand) {
    case 'close':
      return c.close;
    case 'open':
      return c.open;
    case 'high':
      return c.high;
    case 'low':
      return c.low;
    case 'volume':
      return c.volume;
    case 'prev_close':
      return index > 0 ? candles[index - 1].close : null;
    case 'candle_change_pct':
      return c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0;
    default: {
      const arr = series[operand];
      if (!arr) return null;
      return arr[index] ?? null;
    }
  }
}

export function evaluateConditionGroup(
  group: ConditionGroup | undefined,
  candles: Candle[],
  series: IndicatorSeriesMap,
  index: number
): { matched: boolean; traces: ConditionTrace[] } {
  if (!group || group.conditions.length === 0) {
    return { matched: false, traces: [] };
  }

  const traces: ConditionTrace[] = group.conditions.map((cond) => {
    const leftVal = resolveOperandValue(cond.left, candles, series, index);
    const rightVal = resolveOperandValue(cond.right, candles, series, index);

    let passed = false;
    if (leftVal !== null && rightVal !== null) {
      switch (cond.operator) {
        case '>':
          passed = leftVal > rightVal;
          break;
        case '<':
          passed = leftVal < rightVal;
          break;
        case '>=':
          passed = leftVal >= rightVal;
          break;
        case '<=':
          passed = leftVal <= rightVal;
          break;
        case '==':
          passed = Math.abs(leftVal - rightVal) < 1e-8;
          break;
        case 'crosses_above': {
          const prevL = resolveOperandValue(cond.left, candles, series, index - 1);
          const prevR = resolveOperandValue(cond.right, candles, series, index - 1);
          passed = prevL !== null && prevR !== null && prevL <= prevR && leftVal > rightVal;
          break;
        }
        case 'crosses_below': {
          const prevL = resolveOperandValue(cond.left, candles, series, index - 1);
          const prevR = resolveOperandValue(cond.right, candles, series, index - 1);
          passed = prevL !== null && prevR !== null && prevL >= prevR && leftVal < rightVal;
          break;
        }
      }
    }

    return {
      label: `${cond.left} ${cond.operator.replace('_', ' ')} ${cond.right}`,
      leftValue: leftVal,
      rightValue: rightVal,
      operator: cond.operator,
      passed,
    };
  });

  const matched =
    group.logic === 'AND' ? traces.every((t) => t.passed) : traces.some((t) => t.passed);

  return { matched, traces };
}
