import React, { useEffect, useMemo, useState } from 'react';
import { Play, X } from 'lucide-react';
import type {
  AppLang,
  LiveTestSession,
  SavedStrategy,
  StrategyConfig,
  Timeframe,
} from '../types/trading';
import { LEVERAGE_PRESETS, normalizeLeverage } from '../lib/backtestEngine';
import { DEFAULT_SYMBOLS, TIMEFRAMES } from '../lib/marketApi';
import { getStrategyFingerprint } from '../lib/strategyParser';
import { CustomSelect } from './CustomSelect';
import { t } from '../lib/i18n';

const SYMBOL_OPTIONS = DEFAULT_SYMBOLS.map((s) => ({
  value: s.symbol,
  label: `${s.base}/${s.quote}`,
  hint: s.name,
}));

interface LiveTestModalProps {
  open: boolean;
  onClose: () => void;
  activeStrategy: StrategyConfig;
  savedStrategies: SavedStrategy[];
  defaultSymbol: string;
  defaultTimeframe: Timeframe;
  defaultCapital: number;
  defaultFeePct: number;
  defaultSlippagePct?: number;
  defaultLeverage?: number;
  onCreate: (session: LiveTestSession) => void;
  lang: AppLang;
}

const CAPITAL_PRESETS = [100, 500, 1000, 5000];
const FEE_PRESETS = [0, 0.05, 0.1];

export const LiveTestModal: React.FC<LiveTestModalProps> = ({
  open,
  onClose,
  activeStrategy,
  savedStrategies,
  defaultSymbol,
  defaultTimeframe,
  defaultCapital,
  defaultFeePct,
  defaultSlippagePct = 0.05,
  defaultLeverage = 1,
  onCreate,
  lang,
}) => {
  const allOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { key: string; config: StrategyConfig }[] = [];
    const activeFp = getStrategyFingerprint(activeStrategy);
    seen.add(activeFp);
    list.push({ key: 'active', config: activeStrategy });

    for (const s of savedStrategies) {
      const fp = getStrategyFingerprint(s.config);
      if (seen.has(fp)) continue;
      seen.add(fp);
      list.push({ key: s.id, config: s.config });
    }
    return list;
  }, [activeStrategy, savedStrategies]);

  const [selectedKey, setSelectedKey] = useState<string>('active');
  const [symbol, setSymbol] = useState<string>(defaultSymbol);
  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe);
  const [capitalInput, setCapitalInput] = useState<string>(String(defaultCapital));
  const [feeInput, setFeeInput] = useState<string>(String(defaultFeePct));
  const [slipInput, setSlipInput] = useState<string>(String(defaultSlippagePct));
  const [leverage, setLeverage] = useState<number>(() => normalizeLeverage(defaultLeverage));

  useEffect(() => {
    if (!open) return;
    setSelectedKey('active');
    setSymbol(activeStrategy.symbol || defaultSymbol);
    setTimeframe(activeStrategy.timeframe || defaultTimeframe);
    setCapitalInput(String(defaultCapital));
    setFeeInput(String(defaultFeePct));
    setSlipInput(String(defaultSlippagePct));
    setLeverage(normalizeLeverage(defaultLeverage));
  }, [
    open,
    activeStrategy,
    defaultSymbol,
    defaultTimeframe,
    defaultCapital,
    defaultFeePct,
    defaultSlippagePct,
    defaultLeverage,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const selectedEntry = useMemo(
    () => allOptions.find((o) => o.key === selectedKey) ?? allOptions[0],
    [allOptions, selectedKey]
  );
  const selectedStrategy = selectedEntry?.config ?? activeStrategy;

  const handleStrategyChange = (key: string) => {
    setSelectedKey(key);
    const found = allOptions.find((o) => o.key === key)?.config;
    if (found?.symbol) setSymbol(found.symbol);
    if (found?.timeframe) setTimeframe(found.timeframe);
  };

  if (!open) return null;

  const parsedCapital = Math.max(10, Number(capitalInput) || 100);
  const parsedFee = Math.max(0, Math.min(2, Number(feeInput) || 0));
  const parsedSlip = Math.max(0, Math.min(1, Number(slipInput) || 0));

  const handleSelectLeverage = (nextLev: number) => {
    const normalized = normalizeLeverage(nextLev);
    if (leverage === 1 && normalized > 1 && Number(feeInput) === 0.1) {
      setFeeInput('0.05');
    } else if (leverage > 1 && normalized === 1 && Number(feeInput) === 0.05) {
      setFeeInput('0.1');
    }
    setLeverage(normalized);
  };

  const handleStart = () => {
    const session: LiveTestSession = {
      id: `live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      strategy: JSON.parse(JSON.stringify(selectedStrategy)) as StrategyConfig,
      symbol,
      timeframe,
      initialCapital: parsedCapital,
      feePct: parsedFee,
      slippagePct: parsedSlip,
      leverage,
      startedAt: Date.now(),
      status: 'running',
    };
    onCreate(session);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111824] shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t(lang, 'newLiveTest')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Strategy */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-500">Strategy</label>
            <CustomSelect
              value={selectedEntry?.key ?? 'active'}
              options={allOptions.map(({ key, config: s }) => ({
                value: key,
                label: s.name,
                hint: [
                  s.side.toUpperCase(),
                  s.risk.stopLossPct !== undefined ? `SL ${s.risk.stopLossPct}%` : null,
                  s.risk.takeProfitPct !== undefined ? `TP ${s.risk.takeProfitPct}%` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
              onChange={handleStrategyChange}
              ariaLabel="Strategy"
              size="md"
              minMenuWidth={320}
              className="w-full"
              triggerClassName="w-full"
            />
            <div className="text-[11px] font-mono tabular-nums text-slate-500 flex flex-wrap gap-x-2.5 gap-y-0.5">
              <span
                className={
                  selectedStrategy.side === 'long'
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : 'text-rose-600 dark:text-rose-400 font-semibold'
                }
              >
                {selectedStrategy.side.toUpperCase()}
              </span>
              <span>Size {selectedStrategy.risk.positionSizePct}%</span>
              {selectedStrategy.risk.stopLossPct !== undefined && (
                <span>SL {selectedStrategy.risk.stopLossPct}%</span>
              )}
              {selectedStrategy.risk.takeProfitPct !== undefined && (
                <span>TP {selectedStrategy.risk.takeProfitPct}%</span>
              )}
            </div>
          </div>

          {/* Pair & Timeframe */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-500">{t(lang, 'pair')}</label>
              <CustomSelect
                value={symbol}
                options={SYMBOL_OPTIONS}
                onChange={setSymbol}
                ariaLabel={t(lang, 'pair')}
                size="md"
                mono
                minMenuWidth={185}
                className="w-full"
                triggerClassName="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-500">
                {t(lang, 'timeframe')}
              </label>
              <div className="grid grid-cols-6 gap-0.5 p-0.5 h-9 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    className={`text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                      timeframe === tf
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Dedicated Capital & Fee */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-500">
                {t(lang, 'capital')} ($)
              </label>
              <input
                type="number"
                min={10}
                step={50}
                value={capitalInput}
                onChange={(e) => setCapitalInput(e.target.value)}
                className="w-full h-9 px-2.5 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-1">
                {CAPITAL_PRESETS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setCapitalInput(String(cap))}
                    className="flex-1 py-1 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {cap >= 1000 ? `$${cap / 1000}k` : `$${cap}`}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-500">
                    {t(lang, 'fee')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.01}
                    value={feeInput}
                    onChange={(e) => setFeeInput(e.target.value)}
                    className="w-full h-9 px-2 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-500">Slip (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={slipInput}
                    onChange={(e) => setSlipInput(e.target.value)}
                    className="w-full h-9 px-2 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1">
                {FEE_PRESETS.map((fee) => (
                  <button
                    key={fee}
                    type="button"
                    onClick={() => setFeeInput(String(fee))}
                    className="flex-1 py-1 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Fee {fee}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Leverage (Isolated Margin) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-medium text-slate-500">Leverage</label>
              <span
                className={`text-[11px] font-mono ${
                  leverage > 1
                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                    : 'text-slate-400'
                }`}
              >
                {leverage > 1 ? `${leverage}x Isolated · Liq active` : '1x · Spot / No leverage'}
              </span>
            </div>
            <div className="grid grid-cols-7 gap-0.5 p-0.5 h-9 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
              {LEVERAGE_PRESETS.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => handleSelectLeverage(lv)}
                  className={`text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer ${
                    leverage === lv
                      ? lv > 1
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 shadow-xs'
                        : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {lv}x
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131D] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {t(lang, 'cancelOrder')}
          </button>
          <button
            type="button"
            onClick={handleStart}
            className="inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {t(lang, 'startLiveTest')}
          </button>
        </div>
      </div>
    </div>
  );
};
