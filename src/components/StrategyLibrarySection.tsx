import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  Check,
  Copy,
  Trash2,
} from 'lucide-react';
import type {
  AppLang,
  IndicatorSpec,
  SavedStrategy,
  StrategyConfig,
} from '../types/trading';
import { formatConditionHuman, getStrategyFingerprint } from '../lib/strategyParser';
import { formatRegimeGuardFull, normalizeAllowedRegimes } from '../lib/marketRegime';
import { t } from '../lib/i18n';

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
      return 'VWAP';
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

interface StrategyRulesPanelProps {
  lang: AppLang;
  activeStrategy: StrategyConfig;
}

export const StrategyRulesPanel: React.FC<StrategyRulesPanelProps> = ({
  lang,
  activeStrategy,
}) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
      {/* Entry Conditions */}
      <div className="px-4 py-3 space-y-1.5">
        <div className="text-[11px] font-medium text-slate-500">
          {t(lang, 'entryRules')} ({activeStrategy.entry.logic})
        </div>
        <ul className="space-y-1 font-mono text-xs text-slate-800 dark:text-slate-200">
          {activeStrategy.entry.conditions.map((cond, idx) => (
            <li key={idx} className="leading-snug">
              {formatConditionHuman(cond)}
            </li>
          ))}
        </ul>
      </div>

      {/* Exit Conditions */}
      <div className="px-4 py-3 space-y-1.5">
        <div className="text-[11px] font-medium text-slate-500">
          {t(lang, 'exitRules')}
          {activeStrategy.exit ? ` (${activeStrategy.exit.logic})` : ''}
        </div>
        {!activeStrategy.exit || activeStrategy.exit.conditions.length === 0 ? (
          <div className="text-xs font-mono text-slate-500">SL / TP only</div>
        ) : (
          <ul className="space-y-1 font-mono text-xs text-slate-800 dark:text-slate-200">
            {activeStrategy.exit.conditions.map((cond, idx) => (
              <li key={idx} className="leading-snug">
                {formatConditionHuman(cond)}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Risk & Indicators */}
      <div className="px-4 py-3 space-y-1.5">
        <div className="text-[11px] font-medium text-slate-500">
          {t(lang, 'riskRules')} & {t(lang, 'indicators')}
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
          <span>Size {activeStrategy.risk.positionSizePct}%</span>
          {activeStrategy.risk.stopLossPct !== undefined && (
            <span className="text-rose-600 dark:text-rose-400">
              SL {activeStrategy.risk.stopLossPct}%
            </span>
          )}
          {activeStrategy.risk.takeProfitPct !== undefined && (
            <span className="text-emerald-600 dark:text-emerald-400">
              TP {activeStrategy.risk.takeProfitPct}%
            </span>
          )}
          {activeStrategy.risk.trailingStopPct !== undefined && (
            <span className="text-amber-600 dark:text-amber-400">
              TS {activeStrategy.risk.trailingStopPct}%
            </span>
          )}
        </div>
        {activeStrategy.indicators.length > 0 && (
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 leading-snug">
            {activeStrategy.indicators
              .map((ind) => `${ind.id}: ${formatIndicatorShort(ind)}`)
              .join(' · ')}
          </div>
        )}
        {normalizeAllowedRegimes(activeStrategy.allowedRegimes) && (
          <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400 leading-snug">
            Regime Guard: {formatRegimeGuardFull(activeStrategy.allowedRegimes)}
          </div>
        )}
      </div>
    </div>
  );
};

interface SavedStrategiesBarProps {
  lang: AppLang;
  activeStrategy: StrategyConfig;
  savedStrategies: SavedStrategy[];
  onSelectStrategy: (strategy: StrategyConfig, formattedJson: string) => void;
  onSaveStrategy: (strategy: StrategyConfig, formattedJson: string) => void;
  onDeleteSaved: (id: string) => void;
}

export const SavedStrategiesBar: React.FC<SavedStrategiesBarProps> = ({
  lang,
  activeStrategy,
  savedStrategies,
  onSelectStrategy,
  onSaveStrategy,
  onDeleteSaved,
}) => {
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

  const handleCopyJson = async (id: string, rawJson: string) => {
    await copyTextSafe(rawJson);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111824] overflow-hidden">
      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Bookmark className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {t(lang, 'myStrategies')}
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            ({savedStrategies.length})
          </span>
          {savedStrategies.length === 0 && (
            <span className="text-xs text-slate-400 dark:text-slate-500 truncate hidden sm:inline">
              · {t(lang, 'noSavedStrategies')}
            </span>
          )}
        </div>

        {!isActiveSaved && (
          <button
            type="button"
            onClick={() => onSaveStrategy(activeStrategy, activeJson)}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{t(lang, 'saveLibrary')}</span>
          </button>
        )}
      </div>

      {savedStrategies.length > 0 && (
        <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
          {savedStrategies.map((item) => {
            const isCurrent = getStrategyFingerprint(item.config) === activeFingerprint;
            const rawJson = item.rawJson || JSON.stringify(item.config, null, 2);

            return (
              <div
                key={item.id}
                className={`px-4 py-2 flex items-center justify-between gap-3 transition-colors ${
                  isCurrent
                    ? 'bg-blue-500/[0.06] dark:bg-blue-500/10'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectStrategy(item.config, rawJson)}
                  className="flex-1 min-w-0 text-left flex flex-wrap items-center gap-x-2.5 gap-y-0.5 cursor-pointer"
                >
                  <span
                    className={`text-xs font-medium truncate ${
                      isCurrent
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {item.config.name}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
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
                    {formatPairLabel(item.config.symbol || 'BTCUSDT')}
                    {' · '}
                    {item.config.timeframe || '15m'}
                    {item.config.risk.stopLossPct !== undefined
                      ? ` · SL ${item.config.risk.stopLossPct}%`
                      : ''}
                    {item.config.risk.takeProfitPct !== undefined
                      ? ` · TP ${item.config.risk.takeProfitPct}%`
                      : ''}
                  </span>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyJson(item.id, rawJson)}
                    className="inline-flex items-center justify-center h-7 w-7 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Copy JSON"
                    aria-label="Copy JSON"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSaved(item.id)}
                    className="inline-flex items-center justify-center h-7 w-7 rounded-md text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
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
