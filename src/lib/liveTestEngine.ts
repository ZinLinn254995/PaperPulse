import type {
  Candle,
  EquityPoint,
  ExitReason,
  LiveTestEvaluation,
  LiveTestOpenPosition,
  LiveTestSession,
  TradeRecord,
} from '../types/trading';
import { computeIsolatedLiquidationPrice, normalizeLeverage } from './backtestEngine';
import { computeStrategyIndicators, evaluateConditionGroup } from './indicators';
import { getIntervalMs } from './marketApi';
import { detectMarketRegimes, normalizeAllowedRegimes } from './marketRegime';

interface ActiveLivePos {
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

export function computeRequiredCandleLimit(session: LiveTestSession, now = Date.now()): number {
  const endTime = session.status === 'stopped' && session.stoppedAt ? session.stoppedAt : now;
  const intervalMs = getIntervalMs(session.timeframe);
  const elapsedMs = Math.max(0, endTime - session.startedAt);
  const elapsedBars = Math.ceil(elapsedMs / intervalMs) + 4;
  // 200 warmup bars so EMA200 / RSI / MACD / BB are fully accurate at startedAt
  return Math.min(5000, Math.max(250, elapsedBars + 200));
}

export function formatElapsedDuration(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSec = Math.floor(safe / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) return remMin > 0 ? `${totalHours}h ${remMin}m` : `${totalHours}h`;
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function evaluateLiveTestSession(
  session: LiveTestSession,
  rawCandles: Candle[],
  livePrice?: number,
  now = Date.now()
): LiveTestEvaluation {
  const initialCapital = Math.max(10, session.initialCapital);
  const feeRate = Math.max(0, session.feePct) / 100;
  const slipRate = Math.max(0, session.slippagePct ?? 0.05) / 100;
  const leverage = normalizeLeverage(session.leverage);
  const intervalMs = getIntervalMs(session.timeframe);
  const endTime = session.status === 'stopped' && session.stoppedAt ? session.stoppedAt : now;
  const elapsedMs = Math.max(0, endTime - session.startedAt);

  // Filter candles up to endTime without mutating rawCandles.
  // For stopped sessions, exclude the partially open candle at stoppedAt so historical PnL never drifts
  // as that candle continues forming after the user stopped the session.
  const filteredRaw =
    session.status === 'stopped' && session.stoppedAt
      ? (() => {
          const closedByStop = rawCandles.filter((c) => c.time + intervalMs <= endTime);
          return closedByStop.length >= 2 ? closedByStop : rawCandles.filter((c) => c.time <= endTime);
        })()
      : rawCandles.filter((c) => c.time <= endTime);

  const workingCandles: Candle[] = filteredRaw.map((c) => ({ ...c }));

  // Patch the active forming candle with real-time ticker price while running
  if (
    session.status === 'running' &&
    livePrice !== undefined &&
    Number.isFinite(livePrice) &&
    livePrice > 0 &&
    workingCandles.length > 0
  ) {
    const last = workingCandles[workingCandles.length - 1];
    last.close = livePrice;
    if (livePrice > last.high) last.high = livePrice;
    if (livePrice < last.low) last.low = livePrice;
  }

  const indicatorSeries = computeStrategyIndicators(workingCandles, session.strategy.indicators);

  if (workingCandles.length < 2) {
    const px = livePrice ?? workingCandles[0]?.close ?? 0;
    return {
      sessionId: session.id,
      candles: workingCandles,
      chartCandles: workingCandles,
      chartTrades: [],
      chartIndicatorSeries: indicatorSeries,
      liveStartIndex: 0,
      closedTrades: [],
      openPosition: null,
      equityCurve: [{ time: session.startedAt, equity: initialCapital, drawdownPct: 0 }],
      currentPrice: px,
      cashBalance: initialCapital,
      totalEquity: initialCapital,
      realizedPnl: 0,
      unrealizedPnl: 0,
      netProfit: 0,
      netProfitPct: 0,
      totalTradesOpened: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRatePct: 0,
      maxDrawdownPct: 0,
      totalFees: 0,
      liquidations: 0,
      leverage,
      elapsedMs,
      candlesInWindow: 0,
      blockedByRegime: 0,
      currentRegimeAllowed: true,
    };
  }

  const normalizedAllowed = normalizeAllowedRegimes(session.strategy.allowedRegimes);
  const allowedRegimeSet = normalizedAllowed ? new Set(normalizedAllowed) : null;
  const regimeSnapshot = allowedRegimeSet ? detectMarketRegimes(workingCandles) : null;

  // Find the first candle overlapping or after session.startedAt
  let liveStartIndex = workingCandles.findIndex((c) => c.time + intervalMs > session.startedAt);
  if (liveStartIndex === -1) {
    liveStartIndex = workingCandles.length - 1;
  }
  const evalStart = Math.max(1, liveStartIndex);

  let cash = initialCapital;
  let position: ActiveLivePos | null = null;
  let lastExitIndex = -999;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let blockedByRegime = 0;

  const closedTrades: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [
    {
      time: session.startedAt,
      equity: initialCapital,
      drawdownPct: 0,
    },
  ];

  const { positionSizePct, stopLossPct, takeProfitPct, trailingStopPct, cooldownCandles = 0 } =
    session.strategy.risk;

  const closePosition = (
    pos: ActiveLivePos,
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

    closedTrades.push({
      id: `lt-${session.id}-${closedTrades.length + 1}`,
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime: Math.max(exitTime, pos.entryTime),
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

  for (let i = evalStart; i < workingCandles.length; i++) {
    const c = workingCandles[i];

    // 1. Manage existing open position (Liquidation / SL / Trailing / TP / Exit Signal)
    if (position !== null) {
      const pos: ActiveLivePos = position;
      let exitTriggered: { price: number; reason: ExitReason } | null = null;
      const liqPrice = pos.liquidationPrice ?? null;

      if (pos.side === 'long') {
        if (c.high > pos.peakPrice) pos.peakPrice = c.high;

        const slPrice = stopLossPct ? pos.entryPrice * (1 - stopLossPct / 100) : null;
        const tpPrice = takeProfitPct ? pos.entryPrice * (1 + takeProfitPct / 100) : null;
        const tsPrice = trailingStopPct ? pos.peakPrice * (1 - trailingStopPct / 100) : null;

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

      if (!exitTriggered && session.strategy.exit) {
        const exitEval = evaluateConditionGroup(session.strategy.exit, workingCandles, indicatorSeries, i);
        if (exitEval.matched) {
          exitTriggered = { price: c.close, reason: 'Signal' };
        }
      }

      if (exitTriggered) {
        closePosition(pos, exitTriggered.price, c.time, i, exitTriggered.reason);
      }
    }

    // 2. Check for new entry if flat and cooldown elapsed
    if (position === null && i - lastExitIndex > cooldownCandles && cash > 10) {
      const entryEval = evaluateConditionGroup(session.strategy.entry, workingCandles, indicatorSeries, i);
      if (entryEval.matched) {
        const barRegime = regimeSnapshot ? (regimeSnapshot.regimes[i] ?? 'ranging') : null;
        if (allowedRegimeSet && barRegime && !allowedRegimeSet.has(barRegime)) {
          blockedByRegime += 1;
        } else {
          const entryFillPrice =
            session.strategy.side === 'long' ? c.close * (1 + slipRate) : c.close * (1 - slipRate);
          const allocation = cash * (Math.min(100, Math.max(1, positionSizePct)) / 100);
          const margin = allocation / (1 + leverage * feeRate);
          const notional = margin * leverage;
          const entryFee = notional * feeRate;
          const quantity = entryFillPrice > 0 ? notional / entryFillPrice : 0;

          if (quantity > 0 && margin > 1) {
            cash -= margin + entryFee;
            position = {
              side: session.strategy.side,
              entryTime: Math.max(c.time, session.startedAt),
              entryIndex: i,
              entryPrice: entryFillPrice,
              quantity,
              margin,
              leverage,
              notional,
              entryFee,
              liquidationPrice: computeIsolatedLiquidationPrice(
                entryFillPrice,
                session.strategy.side,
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
      const pos: ActiveLivePos = position;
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
      time: Math.max(c.time, session.startedAt),
      equity,
      drawdownPct: ddPct,
    });
  }

  const lastCandle = workingCandles[workingCandles.length - 1];
  const currentPrice =
    session.status === 'running' && livePrice && livePrice > 0 ? livePrice : lastCandle.close;

  // Build openPosition without force-closing
  let openPosition: LiveTestOpenPosition | null = null;
  let unrealizedPnl = 0;

  if (position !== null) {
    const pos: ActiveLivePos = position;
    const rawUnrealized =
      pos.side === 'long'
        ? (currentPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - currentPrice) * pos.quantity;
    // Net unrealized accounts for entryFee already paid, capped at isolated margin loss
    const positionEquity = Math.max(0, pos.margin + rawUnrealized);
    unrealizedPnl = positionEquity - pos.margin - pos.entryFee;
    const unrealizedPnlPct = pos.margin > 0 ? (unrealizedPnl / pos.margin) * 100 : 0;

    const slPrice = stopLossPct
      ? pos.side === 'long'
        ? pos.entryPrice * (1 - stopLossPct / 100)
        : pos.entryPrice * (1 + stopLossPct / 100)
      : undefined;
    const tpPrice = takeProfitPct
      ? pos.side === 'long'
        ? pos.entryPrice * (1 + takeProfitPct / 100)
        : pos.entryPrice * (1 - takeProfitPct / 100)
      : undefined;
    const tsPrice = trailingStopPct
      ? pos.side === 'long'
        ? pos.peakPrice * (1 - trailingStopPct / 100)
        : pos.peakPrice * (1 + trailingStopPct / 100)
      : undefined;

    openPosition = {
      side: pos.side,
      entryTime: pos.entryTime,
      entryIndex: pos.entryIndex,
      entryPrice: pos.entryPrice,
      currentPrice,
      quantity: pos.quantity,
      margin: pos.margin,
      leverage: pos.leverage,
      notional: pos.notional,
      entryFee: pos.entryFee,
      stopLossPrice: slPrice,
      takeProfitPrice: tpPrice,
      trailingStopPrice: tsPrice,
      liquidationPrice: pos.liquidationPrice,
      unrealizedPnl,
      unrealizedPnlPct,
    };
  }

  const totalEquity =
    position !== null
      ? cash +
        Math.max(
          0,
          (position as ActiveLivePos).margin +
            ((position as ActiveLivePos).side === 'long'
              ? (currentPrice - (position as ActiveLivePos).entryPrice) *
                (position as ActiveLivePos).quantity
              : ((position as ActiveLivePos).entryPrice - currentPrice) *
                (position as ActiveLivePos).quantity)
        )
      : cash;

  const realizedPnl = closedTrades.reduce((acc, tr) => acc + tr.pnl, 0);
  const netProfit = totalEquity - initialCapital;
  const netProfitPct = initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0;
  const winningTrades = closedTrades.filter((tr) => tr.pnl > 0).length;
  const losingTrades = closedTrades.filter((tr) => tr.pnl <= 0).length;
  const liquidations = closedTrades.filter((tr) => tr.exitReason === 'Liquidated').length;
  const winRatePct = closedTrades.length > 0 ? (winningTrades / closedTrades.length) * 100 : 0;
  const totalFees =
    closedTrades.reduce((acc, tr) => acc + tr.fee, 0) + (openPosition ? openPosition.entryFee : 0);

  // Slice chart view cleanly to ~40 lead-in candles + live window
  const chartStart = Math.max(0, liveStartIndex - 40);
  const chartCandles = workingCandles.slice(chartStart);
  const chartIndicatorSeries: Record<string, (number | null)[]> = {};
  for (const [key, series] of Object.entries(indicatorSeries)) {
    chartIndicatorSeries[key] = series.slice(chartStart);
  }
  const chartTrades: TradeRecord[] = closedTrades
    .filter((tr) => tr.entryIndex >= chartStart)
    .map((tr) => ({
      ...tr,
      entryIndex: tr.entryIndex - chartStart,
      exitIndex: tr.exitIndex - chartStart,
    }));

  // Also plot open trade entry/SL/TP box on chart
  if (openPosition && openPosition.entryIndex >= chartStart) {
    chartTrades.push({
      id: `open-${session.id}`,
      side: openPosition.side,
      entryTime: openPosition.entryTime,
      exitTime: lastCandle.time,
      entryIndex: openPosition.entryIndex - chartStart,
      exitIndex: chartCandles.length - 1,
      entryPrice: openPosition.entryPrice,
      exitPrice: currentPrice,
      stopLossPrice: openPosition.stopLossPrice,
      takeProfitPrice: openPosition.takeProfitPrice,
      liquidationPrice: openPosition.liquidationPrice,
      isOpen: true,
      quantity: openPosition.quantity,
      margin: openPosition.margin,
      leverage: openPosition.leverage,
      notional: openPosition.notional,
      fee: openPosition.entryFee,
      pnl: openPosition.unrealizedPnl,
      pnlPct: openPosition.unrealizedPnlPct,
      exitReason: 'End of Data',
    });
  }

  const currentRegimeAllowed =
    !allowedRegimeSet ||
    !regimeSnapshot?.current ||
    allowedRegimeSet.has(regimeSnapshot.current.regime);

  return {
    sessionId: session.id,
    candles: workingCandles,
    chartCandles,
    chartTrades,
    chartIndicatorSeries,
    liveStartIndex: liveStartIndex - chartStart,
    closedTrades,
    openPosition,
    equityCurve,
    currentPrice,
    cashBalance: cash,
    totalEquity,
    realizedPnl,
    unrealizedPnl,
    netProfit,
    netProfitPct,
    totalTradesOpened: closedTrades.length + (openPosition ? 1 : 0),
    winningTrades,
    losingTrades,
    winRatePct,
    maxDrawdownPct,
    totalFees,
    liquidations,
    leverage,
    elapsedMs,
    candlesInWindow: Math.max(0, workingCandles.length - evalStart),
    blockedByRegime,
    currentRegimeAllowed,
  };
}
