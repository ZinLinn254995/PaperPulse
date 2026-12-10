import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type { Timeframe } from '../types/trading';
import {
  type MultiCoinSortBy,
  type MultiCoinStressSummary,
  type StressTestVerdict,
  sortMultiCoinRows,
} from '../lib/multiCoinStressTest';
import { formatCandleDuration, formatPct } from '../lib/marketApi';
import { getRegimeColorClass, renderRegimeIcon } from './RegimeBreakdownPanel';

interface MultiCoinStressPanelProps {
  activeSymbol: string;
  timeframe: Timeframe;
  candleLimit: number;
  summary: MultiCoinStressSummary | null;
  running: boolean;
  completedCount: number;
  totalCoins: number;
  onRunStressTest: (forceRefresh?: boolean) => void;
  onCancelStressTest: () => void;
  onSelectSymbol: (symbol: string) => void;
}

function renderVerdict(verdict: StressTestVerdict) {
  if (verdict === 'robust') {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>Robust Cross-Asset</span>
      </span>
    );
  }
  if (verdict === 'mixed') {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>Mixed Generalization</span>
      </span>
    );
  }
  if (verdict === 'overfit') {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Single-Coin Fit Risk</span>
      </span>
    );
  }
  return (
    <span className="font-semibold text-slate-600 dark:text-slate-300">
      Evaluating Pairs
    </span>
  );
}

export const MultiCoinStressPanel: React.FC<MultiCoinStressPanelProps> = ({
  activeSymbol,
  timeframe,
  candleLimit,
  summary,
  running,
  completedCount,
  totalCoins,
  onRunStressTest,
  onCancelStressTest,
  onSelectSymbol,
}) => {
  const [sortBy, setSortBy] = useState<MultiCoinSortBy>('return');

  const sortedRows = useMemo(
    () => (summary ? sortMultiCoinRows(summary.rows, sortBy) : []),
    [summary, sortBy]
  );

  // Empty state before user triggers Multi-Coin Stress Test
  if (!summary && !running) {
    return (
      <div className="px-4 py-8 text-center space-y-3">
        <div className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131D] text-blue-600 dark:text-blue-400">
          <Layers className="w-4 h-4" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Multi-Coin Stress Test ({totalCoins} Pairs)
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Run this exact strategy on all {totalCoins} crypto pairs ({timeframe} ·{' '}
            {candleLimit.toLocaleString()} bars · {formatCandleDuration(candleLimit, timeframe)}) to
            verify whether the edge holds across different markets or only fits{' '}
            {activeSymbol.replace('USDT', '/USDT')}.
          </p>
        </div>
        <div>
          <button
            type="button"
            onClick={() => onRunStressTest(false)}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current shrink-0" />
            <span>Run {totalCoins}-Coin Stress Test</span>
          </button>
        </div>
      </div>
    );
  }

  const progressPct = totalCoins > 0 ? Math.min(100, (completedCount / totalCoins) * 100) : 0;

  return (
    <div>
      {/* Top Verdict & Controls Strip */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {running ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="font-mono tabular-nums">
                Testing {completedCount}/{totalCoins} pairs ({timeframe} ·{' '}
                {candleLimit.toLocaleString()} bars)...
              </span>
            </span>
          ) : summary ? (
            <>
              {renderVerdict(summary.verdict)}
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                <strong>
                  {summary.profitableCount}/{summary.evaluatedCount}
                </strong>{' '}
                profitable
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Median{' '}
                <strong
                  className={
                    summary.medianReturnPct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {formatPct(summary.medianReturnPct)}
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                OOS 30%:{' '}
                <strong>
                  {summary.oosProfitableCount}/{summary.evaluatedCount}
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Avg DD{' '}
                <strong className="text-rose-600 dark:text-rose-400">
                  -{summary.avgMaxDrawdownPct.toFixed(1)}%
                </strong>
              </span>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sort Switcher */}
          <div className="inline-flex items-center p-0.5 h-7 rounded bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
            {(
              [
                ['return', 'Return'],
                ['oos', 'Test 30%'],
                ['pf', 'PF'],
                ['drawdown', 'Low DD'],
              ] as [MultiCoinSortBy, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                className={`px-2 h-full text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  sortBy === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {running ? (
            <button
              type="button"
              onClick={onCancelStressTest}
              className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium rounded-md border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current shrink-0" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onRunStressTest(true)}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              title="Re-fetch fresh candles for all 10 pairs and re-run stress test"
            >
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {/* Subtle Progress Hairline while loading */}
      {running && (
        <div className="h-0.5 w-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-blue-600 dark:bg-blue-400 transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {/* Results Table */}
      {sortedRows.length > 0 && (
        <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 dark:bg-[#0D131D] text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left font-medium px-4 py-2 whitespace-nowrap">Pair</th>
                <th className="text-left font-medium px-3 py-2 whitespace-nowrap">Regime</th>
                <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Return</th>
                <th
                  className="text-right font-medium px-3 py-2 whitespace-nowrap"
                  title="Strategy return minus Buy & Hold return over the same window"
                >
                  vs B&H
                </th>
                <th
                  className="text-right font-medium px-3 py-2 whitespace-nowrap"
                  title="Out-of-Sample return on unseen final 30% bars"
                >
                  Test 30%
                </th>
                <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Win Rate</th>
                <th className="text-right font-medium px-3 py-2 whitespace-nowrap">PF</th>
                <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Max DD</th>
                <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Trades</th>
                <th className="text-right font-medium px-4 py-2 whitespace-nowrap">Chart</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
              {sortedRows.map((row) => {
                const isActive = row.symbol === activeSymbol;
                const m = row.metrics;

                if (row.status === 'error' || !m) {
                  return (
                    <tr key={row.symbol} className="text-slate-500">
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {row.base}/{row.quote}
                      </td>
                      <td colSpan={9} className="px-3 py-2.5 font-sans text-rose-500 text-xs">
                        {row.error || 'Unable to load candles'}
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr
                    key={row.symbol}
                    className={`transition-colors ${
                      isActive
                        ? 'bg-blue-500/[0.06] dark:bg-blue-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                    }`}
                  >
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.base}/{row.quote}
                      </span>
                      {isActive && (
                        <span className="ml-1.5 font-sans text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          · Active
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 font-sans whitespace-nowrap">
                      {row.currentRegime ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium ${getRegimeColorClass(
                            row.currentRegime.regime
                          )}`}
                        >
                          {renderRegimeIcon(row.currentRegime.regime, 'w-3 h-3 shrink-0')}
                          <span>{row.currentRegime.label}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td
                      className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${
                        m.totalTrades === 0
                          ? 'text-slate-400 dark:text-slate-500 font-normal'
                          : m.netProfitPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {m.totalTrades === 0 ? '0 tr' : formatPct(m.netProfitPct)}
                    </td>

                    <td
                      className={`px-3 py-2.5 text-right whitespace-nowrap ${
                        row.alphaPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatPct(row.alphaPct)}
                    </td>

                    <td
                      className={`px-3 py-2.5 text-right font-medium whitespace-nowrap ${
                        row.testTrades === 0
                          ? 'text-slate-400 dark:text-slate-500 font-normal'
                          : row.testReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {row.testTrades === 0 ? '—' : formatPct(row.testReturnPct)}
                    </td>

                    <td className="px-3 py-2.5 text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {m.totalTrades > 0 ? `${m.winRatePct.toFixed(1)}%` : '—'}
                    </td>

                    <td className="px-3 py-2.5 text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {m.totalTrades === 0
                        ? '—'
                        : m.profitFactor >= 99
                          ? '∞'
                          : m.profitFactor.toFixed(2)}
                    </td>

                    <td className="px-3 py-2.5 text-right text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      -{m.maxDrawdownPct.toFixed(1)}%
                    </td>

                    <td className="px-3 py-2.5 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {m.totalTrades}
                    </td>

                    <td className="px-4 py-2 text-right font-sans whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(row.symbol)}
                        disabled={isActive}
                        className="inline-flex items-center gap-1 h-6 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-default transition-colors cursor-pointer"
                      >
                        <span>{isActive ? 'Loaded' : 'Inspect'}</span>
                        {!isActive && <ArrowUpRight className="w-3 h-3 shrink-0" />}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Compact Cross-Asset Footer Summary */}
      {summary && summary.evaluatedCount > 0 && (
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0D131D]/40 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Avg Return:{' '}
              <strong
                className={
                  summary.avgReturnPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                {formatPct(summary.avgReturnPct)}
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Beat B&H:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {summary.beatBuyHoldCount}/{summary.evaluatedCount}
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Avg Win Rate:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {summary.avgWinRatePct.toFixed(1)}%
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Worst DD:{' '}
              <strong className="text-rose-600 dark:text-rose-400">
                -{summary.worstDrawdownPct.toFixed(1)}%
              </strong>
            </span>
          </div>

          <span className="font-sans text-slate-500 dark:text-slate-400">
            Updates live when you change Strategy or Regime Guard
          </span>
        </div>
      )}
    </div>
  );
};
