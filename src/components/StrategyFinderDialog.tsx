import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Compass,
  Copy,
  Dices,
  Loader2,
  X,
} from 'lucide-react';
import type { AppLang, Candle, SavedStrategy, StrategyConfig, Timeframe } from '../types/trading';
import {
  type FinderRankBy,
  type StrategyStyle,
  discoverNewStrategies,
  scanStrategies,
  sortFinderResults,
} from '../lib/strategyFinder';
import {
  DEFAULT_SYMBOLS,
  TIMEFRAMES,
  fetchMarketKlines,
  formatPct,
} from '../lib/marketApi';
import { t } from '../lib/i18n';

interface StrategyFinderDialogProps {
  open: boolean;
  onClose: () => void;
  candles: Candle[];
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  initialCapital: number;
  feePct: number;
  activeStrategyName: string;
  savedStrategies: SavedStrategy[];
  onApply: (strategy: StrategyConfig, formattedJson: string) => void;
  onSave: (strategy: StrategyConfig, formattedJson: string) => void;
  lang: AppLang;
}

const STYLES: ('All' | StrategyStyle)[] = ['All', 'Trend', 'Reversion', 'Breakout', 'Momentum'];

export const StrategyFinderDialog: React.FC<StrategyFinderDialogProps> = ({
  open,
  onClose,
  candles: parentCandles,
  symbol: parentSymbol,
  timeframe: parentTimeframe,
  limit,
  initialCapital,
  feePct,
  activeStrategyName,
  savedStrategies,
  onApply,
  onSave,
  lang,
}) => {
  const [finderSymbol, setFinderSymbol] = useState<string>(parentSymbol);
  const [finderTimeframe, setFinderTimeframe] = useState<Timeframe>(parentTimeframe);
  const [customCandles, setCustomCandles] = useState<Candle[] | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<'discover' | 'existing'>('discover');
  const [discoverSeed, setDiscoverSeed] = useState<number>(() => Date.now() % 1000000);
  const [rankBy, setRankBy] = useState<FinderRankBy>('balanced');
  const [sideFilter, setSideFilter] = useState<'all' | 'long' | 'short'>('all');
  const [styleFilter, setStyleFilter] = useState<'All' | StrategyStyle>('All');
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sync initial symbol & timeframe when dialog opens
  useEffect(() => {
    if (open) {
      setFinderSymbol(parentSymbol);
      setFinderTimeframe(parentTimeframe);
      setCustomCandles(null);
      setError(null);
    }
  }, [open, parentSymbol, parentTimeframe]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const matchesParent = finderSymbol === parentSymbol && finderTimeframe === parentTimeframe;

  const loadFinderCandles = useCallback(
    async (sym: string, tf: Timeframe) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchMarketKlines(sym, tf, limit);
        setCustomCandles(res.candles);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load market candles.');
        setCustomCandles([]);
      } finally {
        setLoading(false);
      }
    },
    [limit]
  );

  useEffect(() => {
    if (!open) return;
    if (matchesParent && parentCandles.length >= 40) {
      setCustomCandles(null);
      setError(null);
      setLoading(false);
      return;
    }
    loadFinderCandles(finderSymbol, finderTimeframe);
  }, [open, finderSymbol, finderTimeframe, matchesParent, parentCandles.length, loadFinderCandles]);

  const activeCandles = matchesParent && customCandles === null ? parentCandles : customCandles ?? [];

  const savedConfigs = useMemo(() => savedStrategies.map((s) => s.config), [savedStrategies]);

  const rawResults = useMemo(() => {
    if (!open || loading || activeCandles.length < 40) return [];
    if (mode === 'discover') {
      return discoverNewStrategies(
        activeCandles,
        finderSymbol,
        finderTimeframe,
        initialCapital,
        feePct,
        discoverSeed
      );
    }
    return scanStrategies(
      activeCandles,
      finderSymbol,
      finderTimeframe,
      initialCapital,
      feePct,
      savedConfigs
    );
  }, [
    open,
    loading,
    mode,
    activeCandles,
    finderSymbol,
    finderTimeframe,
    initialCapital,
    feePct,
    discoverSeed,
    savedConfigs,
  ]);

  const rankedResults = useMemo(() => {
    const filtered = rawResults.filter((item) => {
      if (sideFilter !== 'all' && item.config.side !== sideFilter) return false;
      if (styleFilter !== 'All' && item.style !== styleFilter) return false;
      return true;
    });
    return sortFinderResults(filtered, rankBy);
  }, [rawResults, sideFilter, styleFilter, rankBy]);

  const profitableCount = useMemo(
    () => rankedResults.filter((r) => r.result.metrics.netProfit > 0).length,
    [rankedResults]
  );

  if (!open) return null;

  const handleApplyItem = (config: StrategyConfig) => {
    onApply(config, JSON.stringify(config, null, 2));
    onClose();
  };

  const handleSaveItem = (id: string, config: StrategyConfig) => {
    onSave(config, JSON.stringify(config, null, 2));
    setSavedIds((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setSavedIds((prev) => ({ ...prev, [id]: false }));
    }, 1800);
  };

  const handleCopyJson = async (id: string, config: StrategyConfig) => {
    const json = JSON.stringify(config, null, 2);
    try {
      await navigator.clipboard.writeText(json);
    } catch {
      const el = document.createElement('textarea');
      el.value = json;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
  };

  const handleDiscoverMore = () => {
    setMode('discover');
    setDiscoverSeed((s) => (s + 7919) % 1000000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Strategy Finder"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111824] overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header with Mode Switch, Pair & Timeframe */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-blue-500 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {t(lang, 'strategyFinder')}
              </h3>
            </div>

            {/* Existing vs Discover New */}
            <div className="flex items-center p-0.5 h-8 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMode('discover')}
                className={`px-2.5 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'discover'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {lang === 'my' ? 'အသစ်ရှာမယ်' : 'Discover New'}
              </button>
              <button
                type="button"
                onClick={() => setMode('existing')}
                className={`px-2.5 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'existing'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {lang === 'my' ? 'ရှိပြီးသားများ' : 'Existing'}
              </button>
            </div>

            <select
              value={finderSymbol}
              onChange={(e) => setFinderSymbol(e.target.value)}
              aria-label={t(lang, 'pair')}
              className="h-8 px-2.5 text-xs font-mono font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            >
              {DEFAULT_SYMBOLS.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.base}/{s.quote}
                </option>
              ))}
            </select>

            <div className="flex items-center p-0.5 h-8 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setFinderTimeframe(tf)}
                  className={`px-2 h-full text-xs font-mono font-medium rounded transition-colors cursor-pointer ${
                    finderTimeframe === tf
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter, Ranking & Discover Action Bar */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Rank By */}
            <div className="flex items-center p-0.5 rounded-md bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(
                [
                  ['balanced', 'Balanced'],
                  ['profit', 'Profit'],
                  ['winrate', 'Win Rate'],
                  ['drawdown', 'Low DD'],
                ] as [FinderRankBy, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRankBy(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    rankBy === key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Side */}
            <div className="flex items-center p-0.5 rounded-md bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(['all', 'long', 'short'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSideFilter(s)}
                  className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors cursor-pointer ${
                    sideFilter === s
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            {/* Style */}
            <select
              value={styleFilter}
              onChange={(e) => setStyleFilter(e.target.value as 'All' | StrategyStyle)}
              className="h-7 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
            >
              {STYLES.map((st) => (
                <option key={st} value={st}>
                  {st === 'All' ? 'All Styles' : st}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {loading
                ? 'Scanning...'
                : `${rawResults.length} tested · ${profitableCount} profitable`}
            </span>

            {mode === 'discover' && (
              <button
                type="button"
                onClick={handleDiscoverMore}
                disabled={loading}
                className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
                {lang === 'my' ? 'အသစ်ထပ်ရှာမယ်' : 'Generate New'}
              </button>
            )}
          </div>
        </div>

        {/* Ranked Results Body */}
        <div className="flex-1 overflow-y-auto">
          {error ? (
            <div className="p-8 flex flex-col items-center justify-center gap-3 text-xs text-rose-600 dark:text-rose-400">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => loadFinderCandles(finderSymbol, finderTimeframe)}
                className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
              <span>
                Scanning {finderSymbol} ({finderTimeframe})...
              </span>
            </div>
          ) : rankedResults.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No strategies triggered enough trades on this window. Try clicking Generate New or changing timeframe.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-[#0F1622] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5 w-10">#</th>
                    <th className="text-left font-medium px-3 py-2.5">Strategy</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Return</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Win Rate</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">PF</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Max DD</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Trades</th>
                    <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {rankedResults.slice(0, 18).map((item, idx) => {
                    const m = item.result.metrics;
                    const isCurrent =
                      activeStrategyName === item.config.name && matchesParent;
                    const isSaved = Boolean(savedIds[item.id]);
                    const isCopied = copiedId === item.id;

                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors ${
                          isCurrent
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {item.config.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {item.config.side.toUpperCase()} · {item.style}
                            {item.isSaved ? ' · Saved' : item.isEvolved ? ' · Evolved' : item.isNew ? ' · New' : ''}
                            {' · '}SL {item.config.risk.stopLossPct ?? '—'}%
                            {item.config.risk.takeProfitPct
                              ? ` · TP ${item.config.risk.takeProfitPct}%`
                              : item.config.risk.trailingStopPct
                                ? ` · Trail ${item.config.risk.trailingStopPct}%`
                                : ''}
                          </div>
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                            m.netProfitPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatPct(m.netProfitPct)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {m.winRatePct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {m.profitFactor >= 99 ? '∞' : m.profitFactor.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                          -{m.maxDrawdownPct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {m.totalTrades}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyJson(item.id, item.config)}
                              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              title="Copy JSON"
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveItem(item.id, item.config)}
                              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              title={t(lang, 'saveLibrary')}
                            >
                              {isSaved ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <BookmarkPlus className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApplyItem(item.config)}
                              className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                            >
                              {t(lang, 'applyStrategy')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
