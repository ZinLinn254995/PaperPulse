import type { AppLang, BacktestResult, Candle, StrategyConfig, Timeframe } from '../types/trading';
import { formatPct, formatPrice, formatTimestamp, formatUsd } from './marketApi';

export interface BacktestReportParams {
  strategy: StrategyConfig;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  feePct: number;
  slippagePct?: number;
  result: BacktestResult;
  lang: AppLang;
}

export function buildBacktestReportForAi({
  strategy,
  symbol,
  timeframe,
  candles,
  feePct,
  slippagePct = 0.05,
  result,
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
      ? 'Please analyze these backtest results in Myanmar (Burmese), diagnose what caused losses or missed entries (e.g. indicator settings, Stop Loss / Take Profit, or filters), and suggest an improved Strategy JSON strictly following the PaperPulse JSON schema.'
      : 'Please analyze these backtest results, diagnose weaknesses (e.g. win rate, drawdown, stop-loss/take-profit balance, or entry filters), and output an improved Strategy JSON strictly following the PaperPulse JSON schema.';

  const testedStrategyJson: StrategyConfig = {
    ...strategy,
    symbol,
    timeframe,
  };

  return `=== PAPERPULSE BACKTEST REPORT ===
Strategy: ${strategy.name} (${strategy.side.toUpperCase()})
Market: ${symbol} | Timeframe: ${timeframe} | Period: ${startStr} to ${endStr} (${candles.length} candles)
Initial Capital: ${formatUsd(m.initialCapital)} | Fee: ${feePct}% | Slippage: ${slippagePct}% per side

--- PERFORMANCE SUMMARY ---
Final Equity: ${formatUsd(m.finalEquity)}
Net Profit: ${formatUsd(m.netProfit, true)} (${formatPct(m.netProfitPct)})
Buy & Hold Benchmark: ${formatPct(m.buyAndHoldPct)} (Alpha: ${formatPct(m.netProfitPct - m.buyAndHoldPct)})
Total Trades: ${m.totalTrades} (${m.winningTrades} Wins / ${m.losingTrades} Losses)
Win Rate: ${m.winRatePct.toFixed(2)}%
Profit Factor: ${m.profitFactor >= 99 ? 'Infinity' : m.profitFactor.toFixed(2)}
Max Drawdown: -${m.maxDrawdownPct.toFixed(2)}%
Average Win: +${m.avgWinPct.toFixed(2)}% | Average Loss: ${m.avgLossPct.toFixed(2)}%
Total Fees Paid: ${formatUsd(m.totalFees)}
Exit Breakdown: ${exitSummary}

--- RECENT TRADES (Last ${sampleTrades.length} of ${trades.length}) ---
${tradesBlock}

--- TESTED STRATEGY JSON ---
\`\`\`json
${JSON.stringify(testedStrategyJson, null, 2)}
\`\`\`

${askInstruction}`;
}
