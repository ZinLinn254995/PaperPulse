import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Compass,
  Copy,
  Play,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AppLang,
  IndicatorSpec,
  SavedStrategy,
  StrategyConfig,
} from '../types/trading';
import { formatTimestamp } from '../lib/marketApi';
import { formatRegimeGuardShort, normalizeAllowedRegimes } from '../lib/marketRegime';
import { getStrategyFingerprint } from '../lib/strategyParser';
import { t } from '../lib/i18n';

interface SavedStrategiesViewProps {
  lang: AppLang;
  activeStrategy: StrategyConfig;
  savedStrategies: SavedStrategy[];
  onOpenInBacktest: (strategy: StrategyConfig, formattedJson: string) => void;
  onStartLiveTest: (strategy: StrategyConfig, formattedJson: string) => void;
  onSaveStrategy: (strategy: StrategyConfig, formattedJson: string) => void;
  onDeleteSaved: (id: string) => void;
  onOpenPasteDialog: () => void;
  onGoToFinder: () => void;
}

function formatPairLabel(sym: string): string {
  return sym.endsWith('USDT') ? `${sym.slice(0, -4)}/USDT` : sym;
}

function formatIndicatorShort(ind: IndicatorSpec): string {
  switch (ind.type) {
    case 'EMA':
    case 'SMA':
    case 'RSI':
    case 'ATR':
    case 'VOL_SMA':
    case 'DONCHIAN':
      return `${ind.type}(${ind.period ?? 14})`;
    case 'BB':
      return `BB(${ind.period ?? 20},${ind.stdDev ?? 2})`;
    case 'MACD':
      return `MACD(${ind.fast ?? 12},${ind.slow ?? 26},${ind.signal ?? 9})`;
    case 'STOCH':
      return `STOCH(${ind.kPeriod ?? 14},${ind.dPeriod ?? 3})`;
    case 'VWAP':
      return `VWAP(${ind.period ?? 20})`;
  }
}

async function copyTextSafe(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement('textarea');
    el.value = text;
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    document.body.removeChild(el);
  }
}

export const SavedStrategiesView: React.FC<SavedStrategiesViewProps> = ({
  lang,
  activeStrategy,
  savedStrategies,
  onOpenInBacktest,
  onStartLiveTest,
  onSaveStrategy,
  onDeleteSaved,
  onOpenPasteDialog,
  onGoToFinder,
}) => {
  const [query, setQuery] = useState<string>('');
  const [sideFilter, setSideFilter] = useState<'all' | 'long' | 'short'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeJson = useMemo(
    () => JSON.stringify(activeStrategy, null, 2),
    [activeStrategy]
  );

  const activeFingerprint = useMemo(
    () => getStrategyFingerprint(activeStrategy),
    [activeStrategy]
  );

  const isActiveSaved = useMemo(
    () => savedStrategies.some((s) => getStrategyFingerprint(s.config) === activeFingerprint),
    [savedStrategies, activeFingerprint]
  );

  const filteredStrategies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedStrategies.filter((item) => {
      if (sideFilter !== 'all' && item.config.side !== sideFilter) return false;
      if (!q) return true;
      const hay = `${item.config.name} ${item.config.symbol ?? ''} ${
        item.config.timeframe ?? ''
      } ${item.config.description ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [savedStrategies, query, sideFilter]);

  const handleCopyJson = async (id: string, rawJson: string) => {
    await copyTextSafe(rawJson);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111824] overflow-hidden">
      {/* Row 1: Header & Primary Actions */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Bookmark className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {t(lang, 'myStrategies')}
          </h1>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            ({savedStrategies.length})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isActiveSaved && (
            <button
              type="button"
              onClick={() => onSaveStrategy(activeStrategy, activeJson)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#162032] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={`Save "${activeStrategy.name}" to library`}
            >
              <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Save Active</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenPasteDialog}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
            <span>{t(lang, 'pasteStrategy')}</span>
          </button>
        </div>
      </div>

      {/* Row 2: Search & Side Filter (shown when at least 1 strategy is saved) */}
      {savedStrategies.length > 0 && (
        <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, pair, or timeframe..."
                aria-label="Search saved strategies"
                className="w-full h-8 pl-8 pr-3 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="inline-flex items-center p-0.5 h-8 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800 shrink-0">
              {(['all', 'long', 'short'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSideFilter(s)}
                  className={`px-2.5 h-full text-xs font-medium rounded capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    sideFilter === s
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
            Showing {filteredStrategies.length} of {savedStrategies.length}
          </div>
        </div>
      )}

      {/* Body: Empty State or Saved List */}
      {savedStrategies.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131D] text-slate-400">
            <Bookmark className="w-4 h-4" />
          </div>
          <div className="space-y-1 max-w-sm mx-auto">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'noSavedStrategies')}
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Bookmark strategies from Strategy Finder or Backtest, or paste a Strategy JSON to
              keep your best setups organized here.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onGoToFinder}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>Open Strategy Finder</span>
            </button>
            <button
              type="button"
              onClick={onOpenPasteDialog}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
              <span>{t(lang, 'pasteStrategy')}</span>
            </button>
          </div>
        </div>
      ) : filteredStrategies.length === 0 ? (
        <div className="px-6 py-12 text-center text-xs text-slate-500">
          No saved strategies match your current filter.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
          {filteredStrategies.map((item) => {
            const isCurrent = getStrategyFingerprint(item.config) === activeFingerprint;
            const rawJson = item.rawJson || JSON.stringify(item.config, null, 2);
            const guard = normalizeAllowedRegimes(item.config.allowedRegimes);
            const isCopied = copiedId === item.id;

            return (
              <div
                key={item.id}
                className={`px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors ${
                  isCurrent
                    ? 'bg-blue-500/[0.05] dark:bg-blue-500/10'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                }`}
              >
                {/* Strategy Info */}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    <span
                      className={`text-sm font-semibold truncate ${
                        isCurrent
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.config.name}
                    </span>
                    {isCurrent && (
                      <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        · Active in Backtest
                      </span>
                    )}
                  </div>

                  {/* Primary Metadata Line (Unboxed tabular figures) */}
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500">
                    <span
                      className={
                        item.config.side === 'long'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {item.config.side.toUpperCase()}
                    </span>
                    <span>·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {formatPairLabel(item.config.symbol || 'BTCUSDT')}
                    </span>
                    <span>·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {item.config.timeframe || '15m'}
                    </span>
                    {item.config.risk.stopLossPct !== undefined && (
                      <>
                        <span>·</span>
                        <span>SL {item.config.risk.stopLossPct}%</span>
                      </>
                    )}
                    {item.config.risk.takeProfitPct !== undefined ? (
                      <>
                        <span>·</span>
                        <span>TP {item.config.risk.takeProfitPct}%</span>
                      </>
                    ) : item.config.risk.trailingStopPct !== undefined ? (
                      <>
                        <span>·</span>
                        <span>TS {item.config.risk.trailingStopPct}%</span>
                      </>
                    ) : null}
                    {guard && (
                      <>
                        <span>·</span>
                        <span
                          className="text-blue-600 dark:text-blue-400 font-medium"
                          title="Market Regime Entry Guard"
                        >
                          Guard: {formatRegimeGuardShort(guard)}
                        </span>
                      </>
                    )}
                    {item.updatedAt > 0 && (
                      <>
                        <span>·</span>
                        <span>Saved {formatTimestamp(item.updatedAt)}</span>
                      </>
                    )}
                  </div>

                  {/* Indicators Summary */}
                  {item.config.indicators.length > 0 && (
                    <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                      {item.config.indicators.map(formatIndicatorShort).join(' · ')}
                    </div>
                  )}
                </div>

                {/* Row Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenInBacktest(item.config, rawJson)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600/10 hover:bg-blue-600 text-blue-600 dark:text-blue-400 hover:text-white border border-blue-600/20 hover:border-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t(lang, 'backtestPage')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onStartLiveTest(item.config, rawJson)}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#162032] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-emerald-500 fill-current shrink-0" />
                    <span>{t(lang, 'liveTestPage')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyJson(item.id, rawJson)}
                    className="inline-flex items-center justify-center h-8 w-8 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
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
                    onClick={() => onDeleteSaved(item.id)}
                    className="inline-flex items-center justify-center h-8 w-8 rounded-md border border-slate-300 dark:border-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/40 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    title="Delete"
                    aria-label="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
