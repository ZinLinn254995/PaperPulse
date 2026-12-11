import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BookmarkPlus,
  Check,
  Copy,
  Dices,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type {
  AppLang,
  Candle,
  SavedStrategy,
  StrategyConfig,
  Timeframe,
} from '../types/trading';
import { getStrategyFingerprint } from '../lib/strategyParser';
import {
  type FinderRankBy,
  type StrategyStyle,
  type ValidationStatus,
  discoverNewStrategies,
  sortFinderResults,
} from '../lib/strategyFinder';
import {
  DEFAULT_SYMBOLS,
  TIMEFRAMES,
  fetchMarketKlines,
  formatCandleDuration,
  formatPct,
  formatTimestamp,
} from '../lib/marketApi';
import { CandleRangeControl } from './CandleRangeControl';
import { CustomSelect } from './CustomSelect';
import { getRegimeColorClass, renderRegimeIcon } from './RegimeBreakdownPanel';
import {
  detectMarketRegimes,
  doesStrategyFitRegime,
  formatRegimeGuardShort,
  normalizeAllowedRegimes,
} from '../lib/marketRegime';
import { t } from '../lib/i18n';

interface StrategyFinderViewProps {
  lang: AppLang;
  defaultSymbol: string;
  defaultTimeframe: Timeframe;
  defaultCandleLimit: number;
  initialCapital: number;
  feePct: number;
  onFeePctChange: (feePct: number) => void;
  slippagePct: number;
  onSlippagePctChange: (slippagePct: number) => void;
  onApplyAndBacktest: (
    strategy: StrategyConfig,
    formattedJson: string,
    limit?: number
  ) => void;
  savedStrategies: SavedStrategy[];
  onSaveStrategy: (strategy: StrategyConfig, formattedJson: string) => void;
}

const STYLES: ('All' | StrategyStyle)[] = ['All', 'Trend', 'Reversion', 'Breakout', 'Momentum'];

const SYMBOL_OPTIONS = DEFAULT_SYMBOLS.map((s) => ({
  value: s.symbol,
  label: `${s.base}/${s.quote}`,
  hint: s.name,
}));

const SIDE_OPTIONS: { value: 'all' | 'long' | 'short'; label: string }[] = [
  { value: 'all', label: 'All Sides' },
  { value: 'long', label: 'Long' },
  { value: 'short', label: 'Short' },
];

const STYLE_OPTIONS = STYLES.map((st) => ({
  value: st,
  label: st === 'All' ? 'All Styles' : st,
}));

function formatPairLabel(sym: string): string {
  return sym.endsWith('USDT') ? `${sym.slice(0, -4)}/USDT` : sym;
}

function cleanStrategyDisplayName(name: string): string {
  return name.replace(/\s*\[Evolved\]\s*$/i, '').trim();
}

function renderValidationBadge(status: ValidationStatus) {
  if (status === 'verified') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
        title="Profitable on both 70% Train and unseen 30% Out-of-Sample Test candles"
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>Verified</span>
      </span>
    );
  }
  if (status === 'overfit') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap"
        title="Profitable on 70% Train candles, but failed on unseen 30% Test candles"
      >
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>Overfit</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap"
      title="Mixed Train/Test performance or low Out-of-Sample trade count"
    >
      <AlertTriangle className="w-3 h-3 shrink-0" />
      <span>Caution</span>
    </span>
  );
}

export const StrategyFinderView: React.FC<StrategyFinderViewProps> = ({
  lang,
  defaultSymbol,
  defaultTimeframe,
  defaultCandleLimit,
  initialCapital,
  feePct,
  onFeePctChange,
  slippagePct,
  onSlippagePctChange,
  onApplyAndBacktest,
  savedStrategies,
  onSaveStrategy,
}) => {
  const [discoverSymbol, setDiscoverSymbol] = useState<string>(defaultSymbol);
  const [discoverTimeframe, setDiscoverTimeframe] = useState<Timeframe>(defaultTimeframe);
  const [discoverLimit, setDiscoverLimit] = useState<number>(defaultCandleLimit);
  const [feeInput, setFeeInput] = useState<string>(String(feePct));
  const [slipInput, setSlipInput] = useState<string>(String(slippagePct));
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFeeInput((prev) => {
      const parsed = Number(prev);
      return Number.isFinite(parsed) && parsed === feePct ? prev : String(feePct);
    });
  }, [feePct]);

  useEffect(() => {
    setSlipInput((prev) => {
      const parsed = Number(prev);
      return Number.isFinite(parsed) && parsed === slippagePct ? prev : String(slippagePct);
    });
  }, [slippagePct]);

  const [discoverSeed, setDiscoverSeed] = useState<number>(() => Date.now() % 1000000);
  const [rankBy, setRankBy] = useState<FinderRankBy>('balanced');
  const [sideFilter, setSideFilter] = useState<'all' | 'long' | 'short'>('all');
  const [styleFilter, setStyleFilter] = useState<'All' | StrategyStyle>('All');
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<number>(0);

  const loadCandles = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    setLoading(true);
    setError(null);
    setCandles([]);
    try {
      const res = await fetchMarketKlines(
        discoverSymbol,
        discoverTimeframe,
        discoverLimit,
        controller.signal
      );
      if (reqId !== requestIdRef.current) return;
      if (res.symbol !== discoverSymbol || res.interval !== discoverTimeframe) return;
      setCandles(res.candles);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load market candles.');
      setCandles([]);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [discoverSymbol, discoverTimeframe, discoverLimit]);

  useEffect(() => {
    loadCandles();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadCandles]);

  const rawResults = useMemo(() => {
    if (loading || candles.length < 40) return [];
    return discoverNewStrategies(
      candles,
      discoverSymbol,
      discoverTimeframe,
      initialCapital,
      feePct,
      discoverSeed,
      slippagePct
    );
  }, [
    loading,
    candles,
    discoverSymbol,
    discoverTimeframe,
    initialCapital,
    feePct,
    discoverSeed,
    slippagePct,
  ]);

  const rankedResults = useMemo(() => {
    const filtered = rawResults.filter((item) => {
      if (sideFilter !== 'all' && item.config.side !== sideFilter) return false;
      if (styleFilter !== 'All' && item.style !== styleFilter) return false;
      return true;
    });
    return sortFinderResults(filtered, rankBy);
  }, [rawResults, sideFilter, styleFilter, rankBy]);

  const verifiedCount = useMemo(
    () => rankedResults.filter((r) => r.validation.status === 'verified').length,
    [rankedResults]
  );

  const profitableCount = useMemo(
    () => rankedResults.filter((r) => r.result.metrics.netProfit > 0).length,
    [rankedResults]
  );

  const regimeSnapshot = useMemo(() => detectMarketRegimes(candles), [candles]);

  const rangeDateSpan = useMemo(() => {
    if (candles.length < 2) return null;
    return `${formatTimestamp(candles[0].time)} – ${formatTimestamp(candles[candles.length - 1].time)}`;
  }, [candles]);

  const savedFingerprints = useMemo(
    () => new Set(savedStrategies.map((s) => getStrategyFingerprint(s.config))),
    [savedStrategies]
  );

  const handleSaveItem = (id: string, config: StrategyConfig) => {
    onSaveStrategy(config, JSON.stringify(config, null, 2));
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

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111824] overflow-hidden">
      {/* Row 1: Pair, Timeframe, Candle Range & Generate New */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="flex flex-col md:flex-row md:items-center gap-2 min-w-0 w-full lg:w-auto">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 w-full md:flex-1 lg:w-auto lg:flex-initial">
            <CustomSelect
              value={discoverSymbol}
              options={SYMBOL_OPTIONS}
              onChange={setDiscoverSymbol}
              ariaLabel={t(lang, 'pair')}
              mono
              minMenuWidth={185}
              className="shrink-0"
              triggerClassName="h-9 lg:h-8 px-2 sm:px-2.5 gap-1 sm:gap-2 text-[11px] sm:text-xs"
            />

            <div className="grid grid-cols-6 lg:inline-flex items-center p-0.5 h-9 lg:h-8 flex-1 lg:flex-initial min-w-0 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setDiscoverTimeframe(tf)}
                  className={`inline-flex items-center justify-center px-0.5 sm:px-1 lg:px-2 h-full text-[11px] sm:text-xs font-mono font-medium rounded transition-colors whitespace-nowrap min-w-0 cursor-pointer ${
                    discoverTimeframe === tf
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          {/* Candle Range & Live Calculated Duration */}
          <CandleRangeControl
            value={discoverLimit}
            timeframe={discoverTimeframe}
            onChange={setDiscoverLimit}
            fullWidthMobile
          />
        </div>

        <button
          type="button"
          onClick={() => setDiscoverSeed((s) => (s + 7919) % 1000000)}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 h-9 lg:h-8 px-3.5 w-full lg:w-auto text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Dices className="w-3.5 h-3.5 shrink-0" />
          <span>{t(lang, 'generateNew')}</span>
        </button>
      </div>

      {/* Row 2: Ranking, Filters, Execution Costs & Validation Summary */}
      <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
          {/* Primary Rank Switcher */}
          <div className="grid grid-cols-4 sm:inline-flex items-center p-0.5 h-9 sm:h-8 w-full sm:w-auto rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800 shrink-0">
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
                className={`inline-flex items-center justify-center px-1 sm:px-2.5 h-full text-[11px] sm:text-xs font-medium rounded transition-colors whitespace-nowrap min-w-0 cursor-pointer ${
                  rankBy === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Unified Side & Style Filter */}
          <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center h-9 sm:h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] overflow-hidden focus-within:border-blue-500 transition-colors divide-x divide-slate-200 dark:divide-slate-700/80 sm:divide-x-0 shrink-0">
            <CustomSelect
              value={sideFilter}
              options={SIDE_OPTIONS}
              onChange={setSideFilter}
              ariaLabel="Direction filter"
              variant="embedded"
              minMenuWidth={132}
              className="w-full sm:w-auto min-w-0"
              triggerClassName="w-full sm:w-auto px-3 sm:px-2.5"
            />

            <div
              className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700/80 shrink-0"
              aria-hidden="true"
            />

            <CustomSelect
              value={styleFilter}
              options={STYLE_OPTIONS}
              onChange={setStyleFilter}
              ariaLabel="Strategy style filter"
              variant="embedded"
              minMenuWidth={145}
              className="w-full sm:w-auto min-w-0"
              triggerClassName="w-full sm:w-auto px-3 sm:px-2.5"
            />
          </div>

          {/* Unified Fee & Slippage Control */}
          <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center h-9 sm:h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] overflow-hidden focus-within:border-blue-500 transition-colors divide-x divide-slate-200 dark:divide-slate-700/80 sm:divide-x-0 shrink-0">
            <label
              className="flex sm:inline-flex items-center justify-between sm:justify-start gap-1.5 sm:gap-1 h-full px-3 sm:px-2.5 text-xs cursor-text min-w-0"
              title="Trading fee per side (%)"
            >
              <span className="text-[11px] font-medium text-slate-500 select-none shrink-0">
                Fee
              </span>
              <span className="inline-flex items-center gap-0.5 shrink-0">
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.01}
                  value={feeInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setFeeInput(raw);
                    if (raw.trim() === '') return;
                    const val = Number(raw);
                    if (Number.isFinite(val)) {
                      onFeePctChange(Math.max(0, Math.min(2, val)));
                    }
                  }}
                  onBlur={() => {
                    const val = Number(feeInput);
                    const clamped = Number.isFinite(val) ? Math.max(0, Math.min(2, val)) : 0;
                    onFeePctChange(clamped);
                    setFeeInput(String(clamped));
                  }}
                  aria-label={t(lang, 'fee')}
                  className="w-10 sm:w-9 bg-transparent text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="text-[11px] font-mono text-slate-400 select-none">%</span>
              </span>
            </label>

            <div
              className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700/80 shrink-0"
              aria-hidden="true"
            />

            <label
              className="flex sm:inline-flex items-center justify-between sm:justify-start gap-1.5 sm:gap-1 h-full px-3 sm:px-2.5 text-xs cursor-text min-w-0"
              title="Estimated execution slippage per side (%)"
            >
              <span className="text-[11px] font-medium text-slate-500 select-none shrink-0">
                Slip
              </span>
              <span className="inline-flex items-center gap-0.5 shrink-0">
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={slipInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSlipInput(raw);
                    if (raw.trim() === '') return;
                    const val = Number(raw);
                    if (Number.isFinite(val)) {
                      onSlippagePctChange(Math.max(0, Math.min(1, val)));
                    }
                  }}
                  onBlur={() => {
                    const val = Number(slipInput);
                    const clamped = Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : 0;
                    onSlippagePctChange(clamped);
                    setSlipInput(String(clamped));
                  }}
                  aria-label="Slippage (%)"
                  className="w-10 bg-transparent text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="text-[11px] font-mono text-slate-400 select-none">%</span>
              </span>
            </label>
          </div>
        </div>

        {/* Compact Validation & Live Market Regime Summary */}
        <div
          className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 lg:pt-0 lg:border-t-0 flex flex-wrap items-center justify-between lg:justify-end gap-x-2 gap-y-1 text-[11px] font-mono text-slate-500 tabular-nums shrink-0"
          title={
            rangeDateSpan && regimeSnapshot.current
              ? `${candles.length.toLocaleString()} bars · ${formatCandleDuration(
                  candles.length,
                  discoverTimeframe
                )} (${rangeDateSpan}) · ${regimeSnapshot.current.guidance}`
              : undefined
          }
        >
          {loading ? (
            <span>Scanning...</span>
          ) : (
            <>
              {regimeSnapshot.current && (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold truncate ${getRegimeColorClass(
                      regimeSnapshot.current.regime
                    )}`}
                  >
                    {renderRegimeIcon(regimeSnapshot.current.regime, 'w-3 h-3 shrink-0')}
                    <span className="truncate">{regimeSnapshot.current.label}</span>
                  </span>
                  <span className="text-slate-400 dark:text-slate-600 shrink-0">
                    ADX {regimeSnapshot.current.adx.toFixed(0)}
                  </span>
                </span>
              )}
              {regimeSnapshot.current && (
                <span
                  className="hidden lg:inline text-slate-300 dark:text-slate-700"
                  aria-hidden="true"
                >
                  ·
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {verifiedCount} verified
                </span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                  ·
                </span>
                <span>
                  {profitableCount}/{rawResults.length} profitable
                </span>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Results Content */}
      {error ? (
        <div className="p-10 flex flex-col items-center justify-center gap-3 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadCandles}
            className="h-8 px-4 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium whitespace-nowrap cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="p-14 flex items-center justify-center gap-2.5 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
          <span>
            Scanning & validating {formatPairLabel(discoverSymbol)} ({discoverTimeframe} ·{' '}
            {discoverLimit.toLocaleString()} bars ·{' '}
            {formatCandleDuration(discoverLimit, discoverTimeframe)}, 70/30 OOS)...
          </span>
        </div>
      ) : candles.length < 40 ? (
        <div className="p-12 text-center space-y-3">
          <div className="text-xs text-slate-500">
            Not enough historical candles available for {formatPairLabel(discoverSymbol)} on{' '}
            {discoverTimeframe} ({candles.length} loaded, minimum 40 required).
          </div>
        </div>
      ) : rankedResults.length === 0 ? (
        <div className="p-12 text-center space-y-3">
          <div className="text-xs text-slate-500">No matching strategies found.</div>
          <button
            type="button"
            onClick={() => setDiscoverSeed((s) => (s + 7919) % 1000000)}
            className="inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap cursor-pointer"
          >
            <Dices className="w-3.5 h-3.5" />
            <span>{t(lang, 'generateNew')}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Structured List (Zero Horizontal Clipping) */}
          <div className="lg:hidden divide-y divide-slate-200 dark:divide-slate-800/80">
            {rankedResults.slice(0, 20).map((item, idx) => {
              const m = item.result.metrics;
              const v = item.validation;
              const isSaved =
                Boolean(savedIds[item.id]) || savedFingerprints.has(getStrategyFingerprint(item.config));
              const isCopied = copiedId === item.id;

              return (
                <div
                  key={item.id}
                  className="px-3.5 sm:px-4 py-3.5 sm:py-2.5 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-y-2.5 sm:gap-y-2 sm:gap-x-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/25 transition-colors"
                >
                  {/* Header: Rank + Full Strategy Title + Validation Status */}
                  <div className="min-w-0 space-y-1 sm:space-y-0.5 sm:col-start-1 sm:row-start-1">
                    <div className="flex items-start sm:items-center justify-between sm:justify-start gap-2.5 sm:gap-2">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="text-[11px] font-mono font-medium text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                          #{idx + 1}
                        </span>
                        <span className="text-[13px] sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words sm:truncate">
                          {cleanStrategyDisplayName(item.config.name)}
                        </span>
                      </div>
                      <div className="shrink-0 pt-0.5 sm:pt-0">
                        {renderValidationBadge(v.status)}
                      </div>
                    </div>

                    {/* Full-Width Metadata Line */}
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono text-slate-500 tabular-nums leading-snug">
                      <span
                        className={
                          item.config.side === 'long'
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-rose-600 dark:text-rose-400 font-semibold'
                        }
                      >
                        {item.config.side.toUpperCase()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.style}</span>
                      {item.isEvolved && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400">Evolved</span>
                        </>
                      )}
                      {regimeSnapshot.current &&
                        doesStrategyFitRegime(
                          item.style,
                          item.config.side,
                          regimeSnapshot.current.regime
                        ) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={getRegimeColorClass(regimeSnapshot.current.regime)}
                              title={`Fits current ${regimeSnapshot.current.label} market condition`}
                            >
                              Fits Now
                            </span>
                          </>
                        )}
                      {normalizeAllowedRegimes(item.config.allowedRegimes) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className="text-blue-600 dark:text-blue-400"
                            title="Market Regime Entry Guard"
                          >
                            Guard: {formatRegimeGuardShort(item.config.allowedRegimes)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{m.totalTrades} trades</span>
                      <span aria-hidden="true">·</span>
                      <span>SL {item.config.risk.stopLossPct ?? '—'}%</span>
                      {item.config.risk.takeProfitPct ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>TP {item.config.risk.takeProfitPct}%</span>
                        </>
                      ) : item.config.risk.trailingStopPct ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Trail {item.config.risk.trailingStopPct}%</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Full-Width 6 Aligned Metrics (3x2 mobile, 6x1 compact tablet) */}
                  <div className="sm:col-span-2 sm:row-start-2 grid grid-cols-3 sm:grid-cols-6 gap-x-3 gap-y-2 sm:gap-y-0 px-3 py-2.5 sm:py-1.5 rounded-lg sm:rounded-md bg-slate-50 dark:bg-[#0D131D]/80 border border-slate-200/70 dark:border-slate-800/80">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">Full Return</div>
                      <div
                        className={`text-xs font-mono font-semibold tabular-nums mt-0.5 ${
                          m.netProfitPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatPct(m.netProfitPct)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">Train 70%</div>
                      <div
                        className={`text-xs font-mono font-medium tabular-nums mt-0.5 ${
                          v.trainReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatPct(v.trainReturnPct)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">Test 30%</div>
                      <div
                        className={`text-xs font-mono font-semibold tabular-nums mt-0.5 ${
                          v.testTrades === 0
                            ? 'text-slate-400 dark:text-slate-500'
                            : v.testReturnPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {v.testTrades === 0 ? '0 tr' : formatPct(v.testReturnPct)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">Win Rate</div>
                      <div className="text-xs font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                        {m.winRatePct.toFixed(1)}%
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">PF</div>
                      <div className="text-xs font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                        {m.profitFactor >= 99 ? '∞' : m.profitFactor.toFixed(2)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 truncate">Max DD</div>
                      <div className="text-xs font-mono font-medium tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                        -{m.maxDrawdownPct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  {/* Action Controls: Full-width bottom row on Mobile, inline top-right header on Tablet */}
                  <div className="sm:col-start-2 sm:row-start-1 sm:self-center flex items-center gap-2 sm:gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onApplyAndBacktest(
                          item.config,
                          JSON.stringify(item.config, null, 2),
                          discoverLimit
                        )
                      }
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-9 sm:h-7 px-3.5 sm:px-2.5 text-xs sm:text-[11px] font-semibold rounded-md bg-blue-600/10 hover:bg-blue-600 text-blue-600 dark:text-blue-400 hover:text-white border border-blue-600/20 hover:border-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BarChart3 className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                      <span>{t(lang, 'backtestPage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveItem(item.id, item.config)}
                      className="inline-flex items-center justify-center gap-1.5 sm:gap-1 h-9 sm:h-7 px-3 sm:px-2 text-xs sm:text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      title={t(lang, 'saveLibrary')}
                      aria-label={t(lang, 'saveLibrary')}
                    >
                      {isSaved ? (
                        <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-emerald-500 shrink-0" />
                      ) : (
                        <BookmarkPlus className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                      )}
                      <span>{isSaved ? 'Saved' : 'Save'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyJson(item.id, item.config)}
                      className="h-9 w-9 sm:h-7 sm:w-7 inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                      title="Copy JSON"
                      aria-label="Copy JSON"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View (lg+) */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-[#0F1622] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5 w-10">#</th>
                  <th className="text-left font-medium px-3 py-2.5">Strategy</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Return</th>
                  <th
                    className="text-right font-medium px-3 py-2.5 whitespace-nowrap"
                    title="Out-of-Sample performance on unseen final 30% candles"
                  >
                    Test 30%
                  </th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Win Rate</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">PF</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Max DD</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Trades</th>
                  <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {rankedResults.slice(0, 20).map((item, idx) => {
                  const m = item.result.metrics;
                  const v = item.validation;
                  const isSaved =
                    Boolean(savedIds[item.id]) || savedFingerprints.has(getStrategyFingerprint(item.config));
                  const isCopied = copiedId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {cleanStrategyDisplayName(item.config.name)}
                          </span>
                          {renderValidationBadge(v.status)}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                          <span
                            className={
                              item.config.side === 'long'
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : 'text-rose-600 dark:text-rose-400 font-semibold'
                            }
                          >
                            {item.config.side.toUpperCase()}
                          </span>
                          {' · '}
                          {item.style}
                          {item.isEvolved ? ' · Evolved' : ''}
                          {regimeSnapshot.current &&
                          doesStrategyFitRegime(
                            item.style,
                            item.config.side,
                            regimeSnapshot.current.regime
                          ) ? (
                            <span
                              className={`font-medium ${getRegimeColorClass(
                                regimeSnapshot.current.regime
                              )}`}
                              title={`Fits current ${regimeSnapshot.current.label} market condition`}
                            >
                              {' · Fits Now'}
                            </span>
                          ) : null}
                          {normalizeAllowedRegimes(item.config.allowedRegimes) ? (
                            <span
                              className="text-blue-600 dark:text-blue-400 font-medium"
                              title="Market Regime Entry Guard"
                            >
                              {` · Guard: ${formatRegimeGuardShort(item.config.allowedRegimes)}`}
                            </span>
                          ) : null}
                          {' · '}SL {item.config.risk.stopLossPct ?? '—'}%
                          {item.config.risk.takeProfitPct
                            ? ` · TP ${item.config.risk.takeProfitPct}%`
                            : item.config.risk.trailingStopPct
                              ? ` · Trail ${item.config.risk.trailingStopPct}%`
                              : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            m.netProfitPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatPct(m.netProfitPct)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          70%: {formatPct(v.trainReturnPct)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            v.testTrades === 0
                              ? 'text-slate-400 dark:text-slate-500'
                              : v.testReturnPct >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {v.testTrades === 0 ? '—' : formatPct(v.testReturnPct)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {v.testTrades} {v.testTrades === 1 ? 'trade' : 'trades'}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {m.winRatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {m.profitFactor >= 99 ? '∞' : m.profitFactor.toFixed(2)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                        -{m.maxDrawdownPct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {m.totalTrades}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyJson(item.id, item.config)}
                            className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            title="Copy JSON"
                            aria-label="Copy JSON"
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
                            className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            title={t(lang, 'saveLibrary')}
                            aria-label={t(lang, 'saveLibrary')}
                          >
                            {isSaved ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <BookmarkPlus className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onApplyAndBacktest(
                                item.config,
                                JSON.stringify(item.config, null, 2),
                                discoverLimit
                              )
                            }
                            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600/10 hover:bg-blue-600 text-blue-600 dark:text-blue-400 hover:text-white border border-blue-600/20 hover:border-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(lang, 'backtestPage')}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
