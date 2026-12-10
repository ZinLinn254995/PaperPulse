import React from 'react';
import {
  Activity,
  Ban,
  Check,
  Minus,
  RotateCcw,
  Shield,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { BacktestMetrics, MarketRegimeId } from '../types/trading';
import {
  ALL_MARKET_REGIMES,
  type CurrentRegimeInfo,
  type RegimePerformanceSummary,
  normalizeAllowedRegimes,
} from '../lib/marketRegime';
import { formatPct, formatUsd } from '../lib/marketApi';

interface RegimeBreakdownPanelProps {
  current: CurrentRegimeInfo | null;
  analysis: RegimePerformanceSummary;
  baselineAnalysis?: RegimePerformanceSummary;
  allowedRegimes?: MarketRegimeId[];
  onAllowedRegimesChange?: (next: MarketRegimeId[] | undefined) => void;
  filteredMetrics?: BacktestMetrics;
  baselineMetrics?: BacktestMetrics;
}

export function getRegimeColorClass(regime: MarketRegimeId): string {
  switch (regime) {
    case 'bull_trend':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'bear_trend':
      return 'text-rose-600 dark:text-rose-400';
    case 'high_vol':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-slate-700 dark:text-slate-300';
  }
}

export function renderRegimeIcon(regime: MarketRegimeId, className = 'w-3.5 h-3.5 shrink-0') {
  switch (regime) {
    case 'bull_trend':
      return <TrendingUp className={className} />;
    case 'bear_trend':
      return <TrendingDown className={className} />;
    case 'high_vol':
      return <Activity className={className} />;
    default:
      return <Minus className={className} />;
  }
}

export const RegimeBreakdownPanel: React.FC<RegimeBreakdownPanelProps> = ({
  current,
  analysis,
  baselineAnalysis,
  allowedRegimes,
  onAllowedRegimesChange,
  filteredMetrics,
  baselineMetrics,
}) => {
  if (!current) {
    return (
      <div className="p-6 text-center text-xs text-slate-500">
        Load at least 30 candles to detect market regimes and break down trade performance.
      </div>
    );
  }

  const normalizedAllowed = normalizeAllowedRegimes(allowedRegimes);
  const isFiltered = Boolean(normalizedAllowed);
  const allowedSet = new Set<MarketRegimeId>(normalizedAllowed ?? ALL_MARKET_REGIMES);
  const canEdit = Boolean(onAllowedRegimesChange);
  const currentAllowed = allowedSet.has(current.regime);

  const baselineByRegime = new Map(
    (baselineAnalysis ?? analysis).rows.map((r) => [r.regime, r])
  );

  const losingBaselineRegimes = (baselineAnalysis ?? analysis).rows.filter(
    (r) => r.trades > 0 && r.netPnl < 0
  );

  const handleToggleRegime = (regimeId: MarketRegimeId) => {
    if (!onAllowedRegimesChange) return;
    const nextSet = new Set(allowedSet);
    if (nextSet.has(regimeId)) {
      if (nextSet.size <= 1) return; // Keep at least one regime enabled
      nextSet.delete(regimeId);
    } else {
      nextSet.add(regimeId);
    }
    onAllowedRegimesChange(normalizeAllowedRegimes(Array.from(nextSet)));
  };

  const handleAutoFilterLosing = () => {
    if (!onAllowedRegimesChange) return;
    const sourceRows = (baselineAnalysis ?? analysis).rows;
    const losingIds = new Set(
      sourceRows.filter((r) => r.trades > 0 && r.netPnl < 0).map((r) => r.regime)
    );
    if (losingIds.size === 0) return;

    const kept = ALL_MARKET_REGIMES.filter((id) => !losingIds.has(id));
    if (kept.length > 0) {
      onAllowedRegimesChange(normalizeAllowedRegimes(kept));
      return;
    }
    // Fallback if every regime was negative: keep the least-losing active regime
    const bestRow = [...sourceRows].sort((a, b) => b.netPnl - a.netPnl)[0];
    if (bestRow) {
      onAllowedRegimesChange(normalizeAllowedRegimes([bestRow.regime]));
    }
  };

  const handleAllowAll = () => {
    if (!onAllowedRegimesChange) return;
    onAllowedRegimesChange(undefined);
  };

  const totalTrades = analysis.rows.reduce((acc, r) => acc + r.trades, 0);
  const returnDeltaPct =
    filteredMetrics && baselineMetrics
      ? filteredMetrics.netProfitPct - baselineMetrics.netProfitPct
      : 0;
  const ddImprovementPct =
    filteredMetrics && baselineMetrics
      ? baselineMetrics.maxDrawdownPct - filteredMetrics.maxDrawdownPct
      : 0;
  const blockedSignals = filteredMetrics?.blockedByRegime ?? 0;

  return (
    <div>
      {/* Current Market Condition & Quick Guard Controls */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-slate-500 font-medium">Current Market</span>
          <span
            className={`inline-flex items-center gap-1.5 font-semibold ${getRegimeColorClass(
              current.regime
            )}`}
          >
            {renderRegimeIcon(current.regime)}
            <span>{current.label}</span>
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            ADX {current.adx.toFixed(1)}
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            ATR {current.atrPct.toFixed(2)}% ({current.volRatio.toFixed(1)}x avg)
          </span>
        </div>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleAutoFilterLosing}
              disabled={losingBaselineRegimes.length === 0}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold rounded-md border border-blue-600/30 bg-blue-600/10 hover:bg-blue-600 text-blue-600 dark:text-blue-400 hover:text-white disabled:opacity-40 disabled:hover:bg-blue-600/10 disabled:hover:text-blue-600 dark:disabled:hover:text-blue-400 transition-colors whitespace-nowrap cursor-pointer"
              title={
                losingBaselineRegimes.length > 0
                  ? 'Automatically skip regimes with negative net PnL'
                  : 'No losing regimes detected in baseline'
              }
            >
              <Shield className="w-3 h-3 shrink-0" />
              <span>Auto-Filter Losing</span>
            </button>

            {isFiltered && (
              <button
                type="button"
                onClick={handleAllowAll}
                className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>Allow All</span>
              </button>
            )}
          </div>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {current.guidance}
          </span>
        )}
      </div>

      {/* Before vs. After Regime Guard Impact Strip */}
      {isFiltered && filteredMetrics && baselineMetrics && (
        <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-blue-50/50 dark:bg-blue-950/20 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-sans font-semibold text-blue-600 dark:text-blue-400">
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span>Regime Guard ({allowedSet.size}/4)</span>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Blocked <strong className="text-slate-900 dark:text-slate-100">{blockedSignals}</strong>{' '}
              {blockedSignals === 1 ? 'signal' : 'signals'}
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Return{' '}
              <span className="text-slate-500">{formatPct(baselineMetrics.netProfitPct)}</span>
              {' → '}
              <strong
                className={
                  filteredMetrics.netProfitPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                {formatPct(filteredMetrics.netProfitPct)}
              </strong>{' '}
              <span
                className={
                  returnDeltaPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                ({formatPct(returnDeltaPct)})
              </span>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>
              Max DD{' '}
              <span className="text-slate-500">-{baselineMetrics.maxDrawdownPct.toFixed(1)}%</span>
              {' → '}
              <strong
                className={
                  ddImprovementPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                -{filteredMetrics.maxDrawdownPct.toFixed(1)}%
              </strong>
            </span>
          </div>

          <span
            className={`font-sans font-medium ${
              currentAllowed
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {currentAllowed ? 'Current market allowed' : 'Current market blocked (NO TRADE)'}
          </span>
        </div>
      )}

      {/* Regime Performance Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-[#0D131D] text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="text-left font-medium px-4 py-2 whitespace-nowrap">Market Regime</th>
              {canEdit && (
                <th className="text-left font-medium px-3 py-2 whitespace-nowrap">Entry Guard</th>
              )}
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Window</th>
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Trades</th>
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Win Rate</th>
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">PF</th>
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Expectancy</th>
              <th className="text-right font-medium px-4 py-2 whitespace-nowrap">Net PnL</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
            {analysis.rows.map((row) => {
              const isAllowed = allowedSet.has(row.regime);
              const isLastEnabled = isAllowed && allowedSet.size <= 1;
              const baseRow = baselineByRegime.get(row.regime);
              const displayRow = isAllowed ? row : (baseRow ?? row);
              const hasTrades = displayRow.trades > 0;

              return (
                <tr
                  key={row.regime}
                  className={`transition-colors ${
                    isAllowed
                      ? 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                      : 'bg-slate-50/40 dark:bg-[#0D131D]/40 opacity-60 hover:opacity-85'
                  }`}
                >
                  <td className="px-4 py-2.5 font-sans">
                    <div
                      className={`inline-flex items-center gap-1.5 font-medium ${getRegimeColorClass(
                        row.regime
                      )}`}
                    >
                      {renderRegimeIcon(row.regime)}
                      <span>{row.label}</span>
                    </div>
                  </td>

                  {canEdit && (
                    <td className="px-3 py-2 font-sans whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleRegime(row.regime)}
                        disabled={isLastEnabled}
                        title={
                          isLastEnabled
                            ? 'At least one regime must remain active'
                            : isAllowed
                              ? `Click to skip new entries during ${row.label}`
                              : `Click to allow new entries during ${row.label}`
                        }
                        className={`inline-flex items-center gap-1 h-6 px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isAllowed
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20'
                            : 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20'
                        }`}
                      >
                        {isAllowed ? (
                          <>
                            <Check className="w-3 h-3 shrink-0" />
                            <span>Trade</span>
                          </>
                        ) : (
                          <>
                            <Ban className="w-3 h-3 shrink-0" />
                            <span>Skip</span>
                          </>
                        )}
                      </button>
                    </td>
                  )}

                  <td className="px-3 py-2.5 text-right text-slate-500 whitespace-nowrap">
                    {row.candleSharePct.toFixed(0)}%{' '}
                    <span className="text-slate-400 dark:text-slate-600">
                      ({row.candleCount})
                    </span>
                  </td>

                  <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {!isAllowed ? (
                      <span
                        className="text-slate-400 dark:text-slate-500"
                        title="Baseline trades skipped by Regime Guard"
                      >
                        0{hasTrades ? ` (was ${displayRow.trades})` : ''}
                      </span>
                    ) : hasTrades ? (
                      <>
                        {displayRow.trades}{' '}
                        <span className="text-slate-400 dark:text-slate-500">
                          ({displayRow.wins}W/{displayRow.losses}L)
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400 dark:text-slate-600">0</span>
                    )}
                  </td>

                  <td className="px-3 py-2.5 text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {hasTrades ? (
                      <span className={!isAllowed ? 'line-through text-slate-400 dark:text-slate-500' : ''}>
                        {displayRow.winRatePct.toFixed(1)}%
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>

                  <td className="px-3 py-2.5 text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {!hasTrades ? (
                      '—'
                    ) : (
                      <span className={!isAllowed ? 'line-through text-slate-400 dark:text-slate-500' : ''}>
                        {displayRow.profitFactor >= 99 ? '∞' : displayRow.profitFactor.toFixed(2)}
                      </span>
                    )}
                  </td>

                  <td
                    className={`px-3 py-2.5 text-right whitespace-nowrap ${
                      !hasTrades
                        ? 'text-slate-400 dark:text-slate-600'
                        : !isAllowed
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : displayRow.expectancyUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {hasTrades ? (
                      <>
                        {formatUsd(displayRow.expectancyUsd, true)}{' '}
                        <span className="opacity-75">({formatPct(displayRow.avgPnlPct)})</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>

                  <td
                    className={`px-4 py-2.5 text-right font-semibold whitespace-nowrap ${
                      !hasTrades
                        ? 'text-slate-400 dark:text-slate-600 font-normal'
                        : !isAllowed
                          ? 'line-through font-normal text-slate-400 dark:text-slate-500'
                          : displayRow.netPnl >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {hasTrades ? formatUsd(displayRow.netPnl, true) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Diagnostic Takeaway Footer */}
      {totalTrades > 0 && analysis.bestRegime && analysis.worstRegime && (
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0D131D]/40 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Best Regime:{' '}
              <strong className={getRegimeColorClass(analysis.bestRegime.regime)}>
                {analysis.bestRegime.label}
              </strong>{' '}
              ({formatUsd(analysis.bestRegime.netPnl, true)} across {analysis.bestRegime.trades}{' '}
              {analysis.bestRegime.trades === 1 ? 'trade' : 'trades'})
            </span>
            {analysis.worstRegime.regime !== analysis.bestRegime.regime && (
              <>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                  ·
                </span>
                <span>
                  Weakest Regime:{' '}
                  <strong className={getRegimeColorClass(analysis.worstRegime.regime)}>
                    {analysis.worstRegime.label}
                  </strong>{' '}
                  ({formatUsd(analysis.worstRegime.netPnl, true)} across{' '}
                  {analysis.worstRegime.trades}{' '}
                  {analysis.worstRegime.trades === 1 ? 'trade' : 'trades'})
                </span>
              </>
            )}
          </div>

          <span className="font-sans text-slate-500 dark:text-slate-400">{current.guidance}</span>
        </div>
      )}
    </div>
  );
};
