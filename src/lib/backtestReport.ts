import type { AppLang, BacktestResult, Candle, StrategyConfig, Timeframe } from '../types/trading';
import { formatPct, formatPrice, formatTimestamp, formatUsd } from './marketApi';
import {
  analyzeRegimePerformance,
  detectMarketRegimes,
  formatRegimeGuardFull,
  normalizeAllowedRegimes,
} from './marketRegime';
import type { MultiCoinStressSummary } from './multiCoinStressTest';

export interface BacktestReportParams {
  strategy: StrategyConfig;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  feePct: number;
  slippagePct?: number;
  leverage?: number;
  result: BacktestResult;
  multiCoinSummary?: MultiCoinStressSummary | null;
  lang: AppLang;
}

export function buildBacktestReportForAi({
  strategy,
  symbol,
  timeframe,
  candles,
  feePct,
  slippagePct = 0.05,
  leverage = 1,
  result,
  multiCoinSummary,
  lang,
}: BacktestReportParams): string {
  const { metrics: m, trades } = result;
  const startStr = candles.length > 0 ? formatTimestamp(candles[0].time) : 'N/A';
  const endStr = candles.length > 0 ? formatTimestamp(candles[candles.length - 1].time) : 'N/A';

  // Count exit reasons
  const exitCounts = new Map<string, number>();
  for (const tr of trades) {
    exitCounts.set(tr.exitReason, (exitCounts.get(tr.exitReason) ?? 0) + 1);
  }
  const exitSummary =
    exitCounts.size > 0
      ? Array.from(exitCounts.entries())
          .map(([reason, count]) => `${reason}: ${count}`)
          .join(' | ')
      : 'None';

  const regimeSnap = detectMarketRegimes(candles);
  const regimePerf = analyzeRegimePerformance(trades, candles, regimeSnap);
  const currentRegimeLine = regimeSnap.current
    ? `Current Market Regime: ${regimeSnap.current.label} (ADX: ${regimeSnap.current.adx.toFixed(
        1
      )}, ATR: ${regimeSnap.current.atrPct.toFixed(2)}% = ${regimeSnap.current.volRatio.toFixed(
        1
      )}x avg)`
    : 'Current Market Regime: Unavailable';
  const regimeRowsBlock = regimePerf.rows
    .map(
      (r) =>
        `- ${r.label} (${r.candleSharePct.toFixed(0)}% of bars): ${r.trades} trades | Win Rate: ${
          r.trades > 0 ? `${r.winRatePct.toFixed(1)}%` : 'N/A'
        } | PF: ${r.trades > 0 ? (r.profitFactor >= 99 ? 'Infinity' : r.profitFactor.toFixed(2)) : 'N/A'} | Net PnL: ${formatUsd(
          r.netPnl,
          true
        )}`
    )
    .join('\n');

  // Include up to 20 most recent trades so the prompt stays concise yet diagnostic
  const sampleTrades = trades.slice(-20);
  const tradesBlock =
    sampleTrades.length > 0
      ? sampleTrades
          .map(
            (tr, idx) =>
              `${idx + 1}. ${formatTimestamp(tr.entryTime)} -> ${formatTimestamp(tr.exitTime)} | Entry: ${formatPrice(
                tr.entryPrice
              )} | Exit: ${formatPrice(tr.exitPrice)} | PnL: ${formatUsd(tr.pnl, true)} (${formatPct(
                tr.pnlPct
              )}) | Reason: ${tr.exitReason}`
          )
          .join('\n')
      : 'No trades were triggered during this period.';

  const askInstruction =
    lang === 'my'
      ? 'Please analyze these backtest results in Myanmar (Burmese), diagnose what caused losses or missed entries (e.g. market regime mismatch, indicator settings, Stop Loss / Take Profit, or filters), and suggest an improved Strategy JSON strictly following the PaperPulse JSON schema.'
      : 'Please analyze these backtest results, diagnose weaknesses (e.g. market regime mismatch, win rate, drawdown, stop-loss/take-profit balance, or entry filters), and output an improved Strategy JSON strictly following the PaperPulse JSON schema.';

  const allowedRegimes = normalizeAllowedRegimes(strategy.allowedRegimes);
  const regimeGuardLine = allowedRegimes
    ? `Active Regime Guard: ${formatRegimeGuardFull(allowedRegimes)} (Blocked ${
        m.blockedByRegime ?? 0
      } entry signals)`
    : 'Active Regime Guard: None (All Regimes Allowed)';

  const testedStrategyJson: StrategyConfig = {
    ...strategy,
    symbol,
    timeframe,
  };

  const multiCoinBlock =
    multiCoinSummary && multiCoinSummary.evaluatedCount > 0
      ? `\n\n--- MULTI-COIN STRESS TEST (${multiCoinSummary.evaluatedCount} Pairs · ${multiCoinSummary.timeframe} · ${multiCoinSummary.candleLimit} bars) ---\nVerdict: ${multiCoinSummary.verdict.toUpperCase()} | Profitable: ${multiCoinSummary.profitableCount}/${multiCoinSummary.evaluatedCount} | OOS 30% Profitable: ${multiCoinSummary.oosProfitableCount}/${multiCoinSummary.evaluatedCount} | Median Return: ${formatPct(
          multiCoinSummary.medianReturnPct
        )} | Avg Return: ${formatPct(multiCoinSummary.avgReturnPct)} | Avg Max DD: -${multiCoinSummary.avgMaxDrawdownPct.toFixed(
          2
        )}%\n${multiCoinSummary.rows
          .filter((r) => r.status === 'ok' && r.metrics)
          .map(
            (r) =>
              `- ${r.base}/${r.quote}: ${formatPct(r.metrics!.netProfitPct)} (OOS 30%: ${
                r.testTrades > 0 ? formatPct(r.testReturnPct) : 'N/A'
              } | WR: ${r.metrics!.winRatePct.toFixed(1)}% | DD: -${r.metrics!.maxDrawdownPct.toFixed(
                1
              )}% | Trades: ${r.metrics!.totalTrades})`
          )
          .join('\n')}`
      : '';

  const effectiveLev = Math.max(1, Math.round(leverage || m.leverage || 1));
  const modeLabel = effectiveLev > 1 ? `${effectiveLev}x Isolated Margin` : '1x (Spot / No Leverage)';
  const liqCount = m.liquidations ?? 0;

  return `=== PAPERPULSE BACKTEST REPORT ===
Strategy: ${strategy.name} (${strategy.side.toUpperCase()})
Market: ${symbol} | Timeframe: ${timeframe} | Period: ${startStr} to ${endStr} (${candles.length} candles)
Initial Capital: ${formatUsd(m.initialCapital)} | Leverage: ${modeLabel} | Fee: ${feePct}% (notional) | Slippage: ${slippagePct}% per side

--- PERFORMANCE SUMMARY ---
Final Equity: ${formatUsd(m.finalEquity)}
Net Profit: ${formatUsd(m.netProfit, true)} (${formatPct(m.netProfitPct)})
Buy & Hold Benchmark: ${formatPct(m.buyAndHoldPct)} (Alpha: ${formatPct(m.netProfitPct - m.buyAndHoldPct)})
Total Trades: ${m.totalTrades} (${m.winningTrades} Wins / ${m.losingTrades} Losses${effectiveLev > 1 ? ` / ${liqCount} Liquidated` : ''})
Win Rate: ${m.winRatePct.toFixed(2)}%
Profit Factor: ${m.profitFactor >= 99 ? 'Infinity' : m.profitFactor.toFixed(2)}
Max Drawdown: -${m.maxDrawdownPct.toFixed(2)}%
Average Win (ROI): +${m.avgWinPct.toFixed(2)}% | Average Loss (ROI): ${m.avgLossPct.toFixed(2)}%
Total Fees Paid: ${formatUsd(m.totalFees)}
Exit Breakdown: ${exitSummary}

--- MARKET REGIME BREAKDOWN ---
${currentRegimeLine}
${regimeGuardLine}
${regimeRowsBlock}${multiCoinBlock}

--- RECENT TRADES (Last ${sampleTrades.length} of ${trades.length}) ---
${tradesBlock}

--- TESTED STRATEGY JSON ---
\`\`\`json
${JSON.stringify(testedStrategyJson, null, 2)}
\`\`\`

${askInstruction}`;
}
