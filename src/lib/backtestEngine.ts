import type {
  BacktestMetrics,
  BacktestResult,
  Candle,
  EquityPoint,
  ExitReason,
  MarketRegimeId,
  StrategyConfig,
  TradeRecord,
} from '../types/trading';
import {
  type IndicatorSeriesMap,
  computeStrategyIndicators,
  evaluateConditionGroup,
} from './indicators';
import { detectMarketRegimes, normalizeAllowedRegimes } from './marketRegime';

export const LEVERAGE_PRESETS = [1, 2, 3, 5, 10, 20, 50] as const;

// Standard tier-1 isolated perpetual futures maintenance margin rate (0.5%)
const ISOLATED_MAINTENANCE_MARGIN_RATE = 0.005;

export function normalizeLeverage(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(100, Math.round(raw)));
}

export function computeIsolatedLiquidationPrice(
  entryPrice: number,
  side: 'long' | 'short',
  leverage: number
): number | undefined {
  if (leverage <= 1 || !Number.isFinite(entryPrice) || entryPrice <= 0) return undefined;
  const mmr = Math.min(ISOLATED_MAINTENANCE_MARGIN_RATE, (1 / leverage) * 0.5);
  const liqDistance = Math.max(0.002, 1 / leverage - mmr);
  return side === 'long' ? entryPrice * (1 - liqDistance) : entryPrice * (1 + liqDistance);
}

export interface BacktestOptions {
  initialCapital: number;
  feePct: number; // e.g., 0.1 means 0.1% per side on position notional
  slippagePct?: number; // e.g., 0.05 means 0.05% adverse fill per side
  leverage?: number; // 1 = Spot/1x, >1 = Isolated Margin Futures
  startIndex?: number; // optional bar index to start trading after indicator warmup
  endIndex?: number; // optional inclusive final bar index (for Train split)
  precomputedSeries?: IndicatorSeriesMap; // reuse strictly causal indicator series across splits
  precomputedRegimes?: MarketRegimeId[]; // reuse strictly causal per-bar regimes across splits
}

interface ActiveSimPosition {
  side: 'long' | 'short';
  entryTime: number;
  entryIndex: number;
  entryPrice: number;
  quantity: number;
  margin: number;
  leverage: number;
  notional: number;
  entryFee: number;
  liquidationPrice?: number;
  peakPrice: number;
}

export function runBacktest(
  candles: Candle[],
  strategy: StrategyConfig,
  options: BacktestOptions
): BacktestResult {
  const initialCapital = Math.max(10, options.initialCapital);
  const feeRate = Math.max(0, options.feePct) / 100;
  const slipRate = Math.max(0, options.slippagePct ?? 0) / 100;
  const leverage = normalizeLeverage(options.leverage);
  const indicatorSeries =
    options.precomputedSeries ?? computeStrategyIndicators(candles, strategy.indicators);
  const loopStart = Math.max(1, options.startIndex ?? 1);
  const loopEnd = Math.min(candles.length - 1, options.endIndex ?? candles.length - 1);

  if (candles.length < 2 || loopStart > loopEnd) {
    return {
      trades: [],
      equityCurve: [],
      indicatorSeries,
      metrics: {
        initialCapital,
        finalEquity: initialCapital,
        netProfit: 0,
        netProfitPct: 0,
        buyAndHoldPct: 0,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRatePct: 0,
        profitFactor: 0,
        maxDrawdownPct: 0,
        avgWinPct: 0,
        avgLossPct: 0,
        totalFees: 0,
        blockedByRegime: 0,
        leverage,
        liquidations: 0,
      },
    };
  }

  const normalizedAllowed = normalizeAllowedRegimes(strategy.allowedRegimes);
  const allowedRegimeSet = normalizedAllowed ? new Set<MarketRegimeId>(normalizedAllowed) : null;
  const regimeSeries = allowedRegimeSet
    ? (options.precomputedRegimes ?? detectMarketRegimes(candles).regimes)
    : null;

  let cash = initialCapital;
  let position: ActiveSimPosition | null = null;
  let lastExitIndex = -999;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let blockedByRegime = 0;

  const trades: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  const { positionSizePct, stopLossPct, takeProfitPct, trailingStopPct, cooldownCandles = 0 } =
    strategy.risk;

  const closePosition = (
    pos: ActiveSimPosition,
    rawExitPrice: number,
    exitTime: number,
    exitIndex: number,
    reason: ExitReason
  ) => {
    const isLiquidation = reason === 'Liquidated';
    const exitPrice = isLiquidation
      ? rawExitPrice
      : pos.side === 'long'
        ? rawExitPrice * (1 - slipRate)
        : rawExitPrice * (1 + slipRate);
    const exitNotional = pos.quantity * exitPrice;
    const exitFee = exitNotional * feeRate;
    const rawPnl =
      pos.side === 'long'
        ? (exitPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - exitPrice) * pos.quantity;

    // Isolated margin: payout back to cash cannot go negative (loss is capped to allocated margin + entry fee)
    const payout = isLiquidation ? 0 : Math.max(0, pos.margin + rawPnl - exitFee);
    const netPnl = payout - pos.margin - pos.entryFee;
    const pnlPct = isLiquidation ? -100 : pos.margin > 0 ? (netPnl / pos.margin) * 100 : 0;

    cash += payout;
    if (cash < 0) cash = 0;

    const computedSl = stopLossPct
      ? pos.side === 'long'
        ? pos.entryPrice * (1 - stopLossPct / 100)
        : pos.entryPrice * (1 + stopLossPct / 100)
      : undefined;
    const computedTp = takeProfitPct
      ? pos.side === 'long'
        ? pos.entryPrice * (1 + takeProfitPct / 100)
        : pos.entryPrice * (1 - takeProfitPct / 100)
      : undefined;

    trades.push({
      id: `bt-${trades.length + 1}`,
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryPrice: pos.entryPrice,
      exitPrice,
      stopLossPrice: computedSl,
      takeProfitPrice: computedTp,
      liquidationPrice: pos.liquidationPrice,
      quantity: pos.quantity,
      margin: pos.margin,
      leverage: pos.leverage,
      notional: pos.notional,
      fee: pos.entryFee + exitFee,
      pnl: netPnl,
      pnlPct,
      exitReason: reason,
    });

    position = null;
    lastExitIndex = exitIndex;
  };

  for (let i = loopStart; i <= loopEnd; i++) {
    const c = candles[i];

    // 1. Manage existing position (Liquidation / Stop Loss / Trailing Stop / Take Profit / Exit Signal)
    if (position !== null) {
      const pos: ActiveSimPosition = position;
      let exitTriggered: { price: number; reason: ExitReason } | null = null;
      const liqPrice = pos.liquidationPrice ?? null;

      if (pos.side === 'long') {
        if (c.high > pos.peakPrice) pos.peakPrice = c.high;

        const slPrice = stopLossPct ? pos.entryPrice * (1 - stopLossPct / 100) : null;
        const tpPrice = takeProfitPct ? pos.entryPrice * (1 + takeProfitPct / 100) : null;
        const tsPrice = trailingStopPct ? pos.peakPrice * (1 - trailingStopPct / 100) : null;

        // Conservative intrabar ordering: whichever downside trigger is hit first (Liquidation vs Stop Loss)
        if (liqPrice !== null && (slPrice === null || liqPrice >= slPrice) && c.low <= liqPrice) {
          exitTriggered = { price: liqPrice, reason: 'Liquidated' };
        } else if (slPrice !== null && c.low <= slPrice) {
          exitTriggered = { price: slPrice, reason: 'Stop Loss' };
        } else if (tsPrice !== null && c.low <= tsPrice && pos.peakPrice > pos.entryPrice) {
          exitTriggered = { price: tsPrice, reason: 'Trailing Stop' };
        } else if (tpPrice !== null && c.high >= tpPrice) {
          exitTriggered = { price: tpPrice, reason: 'Take Profit' };
        }
      } else {
        // Short position
        if (c.low < pos.peakPrice) pos.peakPrice = c.low;

        const slPrice = stopLossPct ? pos.entryPrice * (1 + stopLossPct / 100) : null;
        const tpPrice = takeProfitPct ? pos.entryPrice * (1 - takeProfitPct / 100) : null;
        const tsPrice = trailingStopPct ? pos.peakPrice * (1 + trailingStopPct / 100) : null;

        if (liqPrice !== null && (slPrice === null || liqPrice <= slPrice) && c.high >= liqPrice) {
          exitTriggered = { price: liqPrice, reason: 'Liquidated' };
        } else if (slPrice !== null && c.high >= slPrice) {
          exitTriggered = { price: slPrice, reason: 'Stop Loss' };
        } else if (tsPrice !== null && c.high >= tsPrice && pos.peakPrice < pos.entryPrice) {
          exitTriggered = { price: tsPrice, reason: 'Trailing Stop' };
        } else if (tpPrice !== null && c.low <= tpPrice) {
          exitTriggered = { price: tpPrice, reason: 'Take Profit' };
        }
      }

      if (!exitTriggered && strategy.exit) {
        const exitEval = evaluateConditionGroup(strategy.exit, candles, indicatorSeries, i);
        if (exitEval.matched) {
          exitTriggered = { price: c.close, reason: 'Signal' };
        }
      }

      if (exitTriggered) {
        closePosition(pos, exitTriggered.price, c.time, i, exitTriggered.reason);
      }
    }

    // 2. Check for new entry if currently flat and cooldown elapsed
    if (position === null && i - lastExitIndex > cooldownCandles && cash > 10) {
      const entryEval = evaluateConditionGroup(strategy.entry, candles, indicatorSeries, i);
      if (entryEval.matched) {
        const barRegime = regimeSeries ? (regimeSeries[i] ?? 'ranging') : null;
        if (allowedRegimeSet && barRegime && !allowedRegimeSet.has(barRegime)) {
          blockedByRegime += 1;
        } else {
          const entryFillPrice =
            strategy.side === 'long' ? c.close * (1 + slipRate) : c.close * (1 - slipRate);
          const allocation = cash * (Math.min(100, Math.max(1, positionSizePct)) / 100);
          // margin + (margin * leverage * feeRate) = allocation
          const margin = allocation / (1 + leverage * feeRate);
          const notional = margin * leverage;
          const entryFee = notional * feeRate;
          const quantity = entryFillPrice > 0 ? notional / entryFillPrice : 0;

          if (quantity > 0 && margin > 1) {
            cash -= margin + entryFee;
            position = {
              side: strategy.side,
              entryTime: c.time,
              entryIndex: i,
              entryPrice: entryFillPrice,
              quantity,
              margin,
              leverage,
              notional,
              entryFee,
              liquidationPrice: computeIsolatedLiquidationPrice(
                entryFillPrice,
                strategy.side,
                leverage
              ),
              peakPrice: entryFillPrice,
            };
          }
        }
      }
    }

    // 3. Mark-to-market equity point (Isolated Margin)
    let equity = cash;
    if (position !== null) {
      const pos: ActiveSimPosition = position;
      const unrealized =
        pos.side === 'long'
          ? (c.close - pos.entryPrice) * pos.quantity
          : (pos.entryPrice - c.close) * pos.quantity;
      equity = cash + Math.max(0, pos.margin + unrealized);
    }

    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    equityCurve.push({
      time: c.time,
      equity,
      drawdownPct: ddPct,
    });
  }

  // Close any open position at the final bar close so metrics reflect realized performance
  if (position !== null) {
    const lastIdx = loopEnd;
    const lastCandle = candles[lastIdx];
    closePosition(position, lastCandle.close, lastCandle.time, lastIdx, 'End of Data');
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1].equity = cash;
    }
  }

  const finalEquity = cash;
  const netProfit = finalEquity - initialCapital;
  const netProfitPct = (netProfit / initialCapital) * 100;
  const bhStartCandle = candles[Math.max(0, loopStart - 1)];
  const bhEndCandle = candles[loopEnd];
  const buyAndHoldPct =
    bhStartCandle && bhEndCandle && bhStartCandle.close > 0
      ? ((bhEndCandle.close - bhStartCandle.close) / bhStartCandle.close) * 100
      : 0;

  const winningTrades = trades.filter((t) => t.pnl > 0);
  const losingTrades = trades.filter((t) => t.pnl <= 0);
  const liquidations = trades.filter((t) => t.exitReason === 'Liquidated').length;
  const grossProfit = winningTrades.reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = Math.abs(losingTrades.reduce((acc, t) => acc + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const winRatePct = trades.length > 0 ? (winningTrades.length / trades.length) * 100 : 0;
  const avgWinPct =
    winningTrades.length > 0
      ? winningTrades.reduce((acc, t) => acc + t.pnlPct, 0) / winningTrades.length
      : 0;
  const avgLossPct =
    losingTrades.length > 0
      ? losingTrades.reduce((acc, t) => acc + t.pnlPct, 0) / losingTrades.length
      : 0;
  const totalFees = trades.reduce((acc, t) => acc + t.fee, 0);

  const metrics: BacktestMetrics = {
    initialCapital,
    finalEquity,
    netProfit,
    netProfitPct,
    buyAndHoldPct,
    totalTrades: trades.length,
    winningTrades: winningTrades.length,
    losingTrades: losingTrades.length,
    winRatePct,
    profitFactor,
    maxDrawdownPct,
    avgWinPct,
    avgLossPct,
    totalFees,
    blockedByRegime,
    leverage,
    liquidations,
  };

  return {
    trades,
    equityCurve,
    metrics,
    indicatorSeries,
  };
}
