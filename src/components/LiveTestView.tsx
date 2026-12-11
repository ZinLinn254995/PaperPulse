import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AppLang,
  Candle,
  LiveTestEvaluation,
  LiveTestSession,
  Timeframe,
} from '../types/trading';
import { LEVERAGE_PRESETS, normalizeLeverage } from '../lib/backtestEngine';
import {
  computeRequiredCandleLimit,
  evaluateLiveTestSession,
  formatElapsedDuration,
} from '../lib/liveTestEngine';
import {
  DEFAULT_SYMBOLS,
  TIMEFRAMES,
  fetchMarketKlines,
  fetchMarketTicker,
  formatPct,
  formatPrice,
  formatTimestamp,
  formatUsd,
} from '../lib/marketApi';
import { CandlestickChart } from './CandlestickChart';
import { EquityChart } from './EquityChart';
import { CustomSelect } from './CustomSelect';
import { getRegimeColorClass, renderRegimeIcon } from './RegimeBreakdownPanel';
import {
  detectMarketRegimes,
  formatRegimeGuardShort,
  normalizeAllowedRegimes,
} from '../lib/marketRegime';
import { t } from '../lib/i18n';

const SYMBOL_OPTIONS = DEFAULT_SYMBOLS.map((sym) => ({
  value: sym.symbol,
  label: `${sym.base}/${sym.quote}`,
  hint: sym.name,
}));

const TIMEFRAME_OPTIONS = TIMEFRAMES.map((tf) => ({
  value: tf,
  label: tf,
}));

const LEVERAGE_OPTIONS = LEVERAGE_PRESETS.map((lv) => ({
  value: lv,
  label: `${lv}x`,
  hint: lv === 1 ? 'Spot' : 'Isolated',
}));

interface LiveTestViewProps {
  lang: AppLang;
  isDark: boolean;
  sessions: LiveTestSession[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  onUpdateSession: (id: string, patch: Partial<LiveTestSession>) => void;
  onDeleteSession: (id: string) => void;
  onOpenNewModal: () => void;
  onOpenInBacktest: (session: LiveTestSession) => void;
}

export const LiveTestView: React.FC<LiveTestViewProps> = ({
  lang,
  isDark,
  sessions,
  selectedId,
  onSelectId,
  onUpdateSession,
  onDeleteSession,
  onOpenNewModal,
  onOpenInBacktest,
}) => {
  const [candlesByKey, setCandlesByKey] = useState<Record<string, Candle[]>>({});
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [syncing, setSyncing] = useState<boolean>(false);
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const [resultTab, setResultTab] = useState<'trades' | 'equity'>('trades');
  const [tradeFilter, setTradeFilter] = useState<'all' | 'win' | 'loss'>('all');

  // Dedicated per-session Settings Popover
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [editCap, setEditCap] = useState<string>('100');
  const [editFee, setEditFee] = useState<string>('0.1');
  const [editSlip, setEditSlip] = useState<string>('0.05');
  const [editLev, setEditLev] = useState<number>(1);
  const [editSymbol, setEditSymbol] = useState<string>('BTCUSDT');
  const [editTf, setEditTf] = useState<Timeframe>('15m');
  const settingsRef = useRef<HTMLDivElement>(null);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null,
    [sessions, selectedId]
  );

  useEffect(() => {
    if (!selectedSession) return;
    setEditCap(String(selectedSession.initialCapital));
    setEditFee(String(selectedSession.feePct));
    setEditSlip(String(selectedSession.slippagePct ?? 0.05));
    setEditLev(normalizeLeverage(selectedSession.leverage));
    setEditSymbol(selectedSession.symbol);
    setEditTf(selectedSession.timeframe);
    setSettingsOpen(false);
  }, [selectedSession?.id]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-custom-select-menu]')) return;
      if (settingsRef.current && !settingsRef.current.contains(target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [settingsOpen]);

  // Unique (symbol, timeframe) fetch requests with max required candle limit
  const fetchPlan = useMemo(() => {
    const byKey = new Map<string, { symbol: string; timeframe: Timeframe; limit: number }>();
    const runningSymbols = new Set<string>();
    const allSymbols = new Set<string>();

    for (const s of sessions) {
      allSymbols.add(s.symbol);
      if (s.status === 'running') runningSymbols.add(s.symbol);
      const key = `${s.symbol}_${s.timeframe}`;
      const needed = computeRequiredCandleLimit(s, Date.now());
      const existing = byKey.get(key);
      if (!existing || needed > existing.limit) {
        byKey.set(key, { symbol: s.symbol, timeframe: s.timeframe, limit: needed });
      }
    }

    return {
      klineJobs: Array.from(byKey.entries()).map(([key, val]) => ({ key, ...val })),
      runningSymbols: Array.from(runningSymbols).sort(),
      allSymbols: Array.from(allSymbols).sort(),
    };
  }, [sessions]);

  const planSignature = useMemo(
    () => fetchPlan.klineJobs.map((j) => `${j.key}:${j.limit}`).sort().join('|'),
    [fetchPlan.klineJobs]
  );

  const runningSymbolsSignature = fetchPlan.runningSymbols.join(',');

  const syncData = useCallback(
    async (includeKlines: boolean) => {
      if (fetchPlan.klineJobs.length === 0) return;
      setSyncing(true);
      try {
        const symsToTick = includeKlines ? fetchPlan.allSymbols : fetchPlan.runningSymbols;
        if (symsToTick.length > 0) {
          const tickerPairs = await Promise.all(
            symsToTick.map(async (sym) => {
              try {
                const tk = await fetchMarketTicker(sym);
                return [sym, tk.price] as const;
              } catch {
                return null;
              }
            })
          );
          const nextPrices: Record<string, number> = {};
          for (const item of tickerPairs) {
            if (item) nextPrices[item[0]] = item[1];
          }
          if (Object.keys(nextPrices).length > 0) {
            setLivePrices((prev) => ({ ...prev, ...nextPrices }));
          }
        }

        if (includeKlines) {
          const klineResults = await Promise.all(
            fetchPlan.klineJobs.map(async (job) => {
              try {
                const res = await fetchMarketKlines(job.symbol, job.timeframe, job.limit);
                return [job.key, res.candles] as const;
              } catch {
                return null;
              }
            })
          );
          const nextCandles: Record<string, Candle[]> = {};
          for (const item of klineResults) {
            if (item) nextCandles[item[0]] = item[1];
          }
          if (Object.keys(nextCandles).length > 0) {
            setCandlesByKey((prev) => ({ ...prev, ...nextCandles }));
          }
        }
        setNowTs(Date.now());
      } finally {
        setSyncing(false);
      }
    },
    [fetchPlan]
  );

  // Sync full klines + tickers when sessions change
  useEffect(() => {
    if (!planSignature) return;
    syncData(true);
  }, [planSignature, syncData]);

  // Live 5s price polling + 30s candle refresh while any test is running
  useEffect(() => {
    if (!runningSymbolsSignature) return;
    let tickCount = 0;
    const timer = window.setInterval(() => {
      tickCount += 1;
      syncData(tickCount % 6 === 0);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [runningSymbolsSignature, syncData]);

  // Evaluate every session deterministically from startedAt -> now/stoppedAt
  const evaluations = useMemo(() => {
    const map: Record<string, LiveTestEvaluation> = {};
    for (const s of sessions) {
      const key = `${s.symbol}_${s.timeframe}`;
      const candles = candlesByKey[key] ?? [];
      map[s.id] = evaluateLiveTestSession(s, candles, livePrices[s.symbol], nowTs);
    }
    return map;
  }, [sessions, candlesByKey, livePrices, nowTs]);

  const selectedEval = selectedSession ? evaluations[selectedSession.id] ?? null : null;

  const currentRegime = useMemo(() => {
    if (!selectedEval || selectedEval.candles.length < 25) return null;
    return detectMarketRegimes(selectedEval.candles).current;
  }, [selectedEval]);

  const filteredClosedTrades = useMemo(() => {
    if (!selectedEval) return [];
    const rev = [...selectedEval.closedTrades].reverse();
    if (tradeFilter === 'win') return rev.filter((tr) => tr.pnl > 0);
    if (tradeFilter === 'loss') return rev.filter((tr) => tr.pnl <= 0);
    return rev;
  }, [selectedEval, tradeFilter]);

  const runningCount = useMemo(
    () => sessions.filter((s) => s.status === 'running').length,
    [sessions]
  );

  const handleSaveSettings = () => {
    if (!selectedSession) return;
    const nextCap = Math.max(10, Number(editCap) || 100);
    const nextFee = Math.max(0, Math.min(2, Number(editFee) || 0));
    const nextSlip = Math.max(0, Math.min(1, Number(editSlip) || 0));
    onUpdateSession(selectedSession.id, {
      initialCapital: nextCap,
      feePct: nextFee,
      slippagePct: nextSlip,
      leverage: normalizeLeverage(editLev),
      symbol: editSymbol,
      timeframe: editTf,
    });
    setSettingsOpen(false);
  };

  const handleToggleRun = (session: LiveTestSession) => {
    if (session.status === 'running') {
      onUpdateSession(session.id, { status: 'stopped', stoppedAt: Date.now() });
    } else {
      onUpdateSession(session.id, { status: 'running', stoppedAt: undefined });
    }
  };

  const handleRestart = (session: LiveTestSession) => {
    onUpdateSession(session.id, {
      startedAt: Date.now(),
      stoppedAt: undefined,
      status: 'running',
    });
    setNowTs(Date.now());
  };

  if (sessions.length === 0) {
    return (
      <section className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111824] p-12 text-center space-y-4">
        <div className="text-sm font-medium text-slate-500">No live tests yet.</div>
        <button
          type="button"
          onClick={onOpenNewModal}
          className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          {t(lang, 'startLiveTest')}
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-mono tabular-nums text-slate-500">
          {runningCount} {t(lang, 'running')} · {sessions.length} Total
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => syncData(true)}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {t(lang, 'syncPrices')}
          </button>

          <button
            type="button"
            onClick={onOpenNewModal}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {t(lang, 'newLiveTest')}
          </button>
        </div>
      </div>

      {/* Live Test Sessions Selector Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {sessions.map((s) => {
          const ev = evaluations[s.id];
          const isSelected = selectedSession?.id === s.id;
          const netProfit = ev?.netProfit ?? 0;
          const netProfitPct = ev?.netProfitPct ?? 0;
          const totalOpened = ev?.totalTradesOpened ?? 0;
          const hasOpen = Boolean(ev?.openPosition);
          const elapsedStr = formatElapsedDuration(
            ev?.elapsedMs ?? (s.status === 'stopped' && s.stoppedAt ? s.stoppedAt - s.startedAt : nowTs - s.startedAt)
          );

          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectId(s.id)}
              className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer bg-white dark:bg-[#111824] space-y-2 ${
                isSelected
                  ? 'border-blue-500 ring-1 ring-blue-500/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {s.strategy.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                    {s.symbol.replace('USDT', '/USDT')} · {s.timeframe} ·{' '}
                    <span
                      className={
                        s.strategy.side === 'long'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {s.strategy.side.toUpperCase()}
                    </span>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold shrink-0 ${
                    s.status === 'running'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      s.status === 'running' ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {s.status === 'running' ? t(lang, 'running') : t(lang, 'stopped')}
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                <span>
                  {formatTimestamp(s.startedAt)} · {elapsedStr}
                </span>
                <span>
                  {s.initialCapital >= 1000
                    ? `$${(s.initialCapital / 1000).toFixed(s.initialCapital % 1000 === 0 ? 0 : 1)}k`
                    : `$${s.initialCapital}`}
                  {normalizeLeverage(s.leverage) > 1 && (
                    <span className="text-amber-600 dark:text-amber-400 font-semibold">
                      {' '}
                      · {normalizeLeverage(s.leverage)}x
                    </span>
                  )}{' '}
                  · {s.feePct}%
                </span>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-slate-600 dark:text-slate-400">
                  {totalOpened} {totalOpened === 1 ? 'trade' : 'trades'}
                  {hasOpen && (
                    <span className="ml-1.5 text-blue-600 dark:text-blue-400 font-semibold">
                      (1 Open)
                    </span>
                  )}
                </span>

                <span
                  className={`font-semibold ${
                    netProfit >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatUsd(netProfit, true)}{' '}
                  <span className="font-normal opacity-80">({formatPct(netProfitPct)})</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Session Detail Panel */}
      {selectedSession && selectedEval && (
        <section className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111824] overflow-hidden">
          {/* Header & Dedicated Per-Test Controls */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedSession.strategy.name}
                </h2>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {selectedSession.symbol.replace('USDT', '/USDT')} · {selectedSession.timeframe} ·{' '}
                  {selectedSession.strategy.side.toUpperCase()}
                  {normalizeAllowedRegimes(selectedSession.strategy.allowedRegimes) && (
                    <span className="text-blue-600 dark:text-blue-400 font-medium">
                      {` · Guard: ${formatRegimeGuardShort(
                        selectedSession.strategy.allowedRegimes
                      )}`}
                    </span>
                  )}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>
                  {t(lang, 'startedAt')}: {formatTimestamp(selectedSession.startedAt)}
                </span>
                <span>
                  {t(lang, 'elapsed')}: {formatElapsedDuration(selectedEval.elapsedMs)}
                </span>
                <span>
                  Live: {formatPrice(selectedEval.currentPrice)}
                </span>
                {selectedEval.blockedByRegime > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    Guarded: {selectedEval.blockedByRegime} skipped
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Open Strategy in Backtest */}
              <button
                type="button"
                onClick={() => onOpenInBacktest(selectedSession)}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600/10 hover:bg-blue-600 text-blue-600 dark:text-blue-400 hover:text-white border border-blue-600/20 hover:border-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>{t(lang, 'backtestPage')}</span>
              </button>

              {/* Dedicated Session Settings Popover */}
              <div className="relative" ref={settingsRef}>
                <button
                  type="button"
                  onClick={() => setSettingsOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-mono text-slate-600 dark:text-slate-300 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {formatUsd(selectedSession.initialCapital)}
                    {selectedEval.leverage > 1 && (
                      <span className="text-amber-600 dark:text-amber-400 font-semibold">
                        {' '}
                        · {selectedEval.leverage}x
                      </span>
                    )}{' '}
                    · {selectedSession.feePct}%
                  </span>
                </button>

                {settingsOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C2B] shadow-xl p-3.5 space-y-3 z-30">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          {t(lang, 'capital')} ($)
                        </label>
                        <input
                          type="number"
                          min={10}
                          step={50}
                          value={editCap}
                          onChange={(e) => setEditCap(e.target.value)}
                          className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          Lev
                        </label>
                        <CustomSelect
                          value={editLev}
                          options={LEVERAGE_OPTIONS}
                          onChange={setEditLev}
                          ariaLabel="Leverage"
                          mono
                          minMenuWidth={128}
                          align="right"
                          className="w-full"
                          triggerClassName="w-full"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          {t(lang, 'fee')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={2}
                          step={0.01}
                          value={editFee}
                          onChange={(e) => setEditFee(e.target.value)}
                          className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          Slip (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.01}
                          value={editSlip}
                          onChange={(e) => setEditSlip(e.target.value)}
                          className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          {t(lang, 'pair')}
                        </label>
                        <CustomSelect
                          value={editSymbol}
                          options={SYMBOL_OPTIONS}
                          onChange={setEditSymbol}
                          ariaLabel={t(lang, 'pair')}
                          mono
                          minMenuWidth={185}
                          className="w-full"
                          triggerClassName="w-full"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          {t(lang, 'timeframe')}
                        </label>
                        <CustomSelect
                          value={editTf}
                          options={TIMEFRAME_OPTIONS}
                          onChange={setEditTf}
                          ariaLabel={t(lang, 'timeframe')}
                          mono
                          minMenuWidth={110}
                          align="right"
                          className="w-full"
                          triggerClassName="w-full"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveSettings}
                      className="w-full h-8 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                    >
                      {t(lang, 'applyStrategy')}
                    </button>
                  </div>
                )}
              </div>

              {/* Stop / Resume */}
              <button
                type="button"
                onClick={() => handleToggleRun(selectedSession)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedSession.status === 'running'
                    ? 'border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                    : 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                }`}
              >
                {selectedSession.status === 'running' ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    {t(lang, 'stopTest')}
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 fill-current" />
                    {t(lang, 'resumeTest')}
                  </>
                )}
              </button>

              {/* Restart */}
              <button
                type="button"
                onClick={() => handleRestart(selectedSession)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                title={t(lang, 'restartTest')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t(lang, 'restartTest')}</span>
              </button>

              {/* Delete */}
              <button
                type="button"
                onClick={() => onDeleteSession(selectedSession.id)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 text-slate-400 hover:text-rose-500 hover:border-rose-500/40 transition-colors cursor-pointer"
                title="Delete"
                aria-label="Delete"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 4-Column KPI Row */}
          <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
            <div className="px-4 py-3">
              <div className="text-xs text-slate-500">{t(lang, 'netProfit')}</div>
              <div
                className={`text-base font-mono font-semibold tabular-nums mt-0.5 ${
                  selectedEval.netProfit >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatUsd(selectedEval.netProfit, true)}
                <span className="text-xs font-normal ml-1.5 opacity-85">
                  ({formatPct(selectedEval.netProfitPct)})
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                Equity {formatUsd(selectedEval.totalEquity)}
              </div>
            </div>

            <div className="px-4 py-3">
              <div className="text-xs text-slate-500">{t(lang, 'tradesOpened')}</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {selectedEval.totalTradesOpened}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {selectedEval.openPosition ? '1 Open' : '0 Open'} · {selectedEval.closedTrades.length}{' '}
                Closed
              </div>
            </div>

            <div className="px-4 py-3">
              <div className="text-xs text-slate-500">{t(lang, 'winRate')}</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {selectedEval.winRatePct.toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {selectedEval.winningTrades}W / {selectedEval.losingTrades}L
                {selectedEval.liquidations > 0 && (
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    {' '}
                    · {selectedEval.liquidations} Liq
                  </span>
                )}{' '}
                · Realized {formatUsd(selectedEval.realizedPnl, true)}
              </div>
            </div>

            <div className="px-4 py-3">
              <div className="text-xs text-slate-500">{t(lang, 'maxDrawdown')}</div>
              <div className="text-base font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                -{selectedEval.maxDrawdownPct.toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                Fee {formatUsd(selectedEval.totalFees)} ({selectedSession.feePct}%)
                {selectedEval.leverage > 1 && (
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {' '}
                    · {selectedEval.leverage}x Iso
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Active Open Position Bar (shown only when a trade is currently open) */}
          {selectedEval.openPosition && (
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/60 dark:bg-blue-950/20 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  OPEN {selectedEval.openPosition.side.toUpperCase()}
                  {selectedEval.openPosition.leverage > 1
                    ? ` ${selectedEval.openPosition.leverage}x`
                    : ''}
                </span>
                <span className="text-slate-500">
                  {formatTimestamp(selectedEval.openPosition.entryTime)}
                </span>
                <span className="text-slate-800 dark:text-slate-200">
                  Entry {formatPrice(selectedEval.openPosition.entryPrice)}
                </span>
                <span className="text-slate-800 dark:text-slate-200">
                  Live {formatPrice(selectedEval.openPosition.currentPrice)}
                </span>
                {selectedEval.openPosition.stopLossPrice !== undefined && (
                  <span className="text-rose-500">
                    SL {formatPrice(selectedEval.openPosition.stopLossPrice)}
                  </span>
                )}
                {selectedEval.openPosition.takeProfitPrice !== undefined && (
                  <span className="text-emerald-500">
                    TP {formatPrice(selectedEval.openPosition.takeProfitPrice)}
                  </span>
                )}
                {selectedEval.openPosition.liquidationPrice !== undefined && (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    Liq {formatPrice(selectedEval.openPosition.liquidationPrice)}
                  </span>
                )}
                <span className="text-slate-500">
                  Size {formatUsd(selectedEval.openPosition.notional)}
                </span>
              </div>

              <div
                className={`font-semibold ${
                  selectedEval.openPosition.unrealizedPnl >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatUsd(selectedEval.openPosition.unrealizedPnl, true)}{' '}
                <span className="font-normal opacity-80">
                  ({formatPct(selectedEval.openPosition.unrealizedPnlPct)})
                </span>
              </div>
            </div>
          )}

          {/* Live Window Candlestick Chart */}
          <div className="border-b border-slate-200 dark:border-slate-800">
            {selectedEval.chartCandles.length === 0 ? (
              <div className="h-[380px] flex items-center justify-center text-xs text-slate-500">
                Loading {selectedSession.symbol} {selectedSession.timeframe}...
              </div>
            ) : (
              <CandlestickChart
                candles={selectedEval.chartCandles}
                indicators={selectedSession.strategy.indicators}
                indicatorSeries={selectedEval.chartIndicatorSeries}
                trades={selectedEval.chartTrades}
                isDark={isDark}
                height={380}
              />
            )}
          </div>

          {/* Tabbed Footer: Trades | Equity Curve (Consistent with Backtest Workbench) */}
          <div>
            <div className="border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between">
              <div className="relative min-w-0">
                <div
                  role="tablist"
                  aria-label="Live test detail views"
                  className="relative z-10 flex items-center gap-1 lg:gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pl-2 pr-6 lg:px-4 -mb-px"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={resultTab === 'trades'}
                    onClick={() => setResultTab('trades')}
                    className={`inline-flex items-center shrink-0 h-11 lg:h-10 px-2.5 lg:px-0 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer active:bg-slate-100/70 dark:active:bg-slate-800/50 lg:active:bg-transparent ${
                      resultTab === 'trades'
                        ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>{t(lang, 'tradeHistory')}</span>
                    <span className="ml-1 font-mono tabular-nums text-[11px] opacity-80">
                      ({selectedEval.totalTradesOpened})
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={resultTab === 'equity'}
                    onClick={() => setResultTab('equity')}
                    className={`inline-flex items-center shrink-0 h-11 lg:h-10 px-2.5 lg:px-0 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer active:bg-slate-100/70 dark:active:bg-slate-800/50 lg:active:bg-transparent ${
                      resultTab === 'equity'
                        ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {t(lang, 'equityCurve')}
                  </button>
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-0 top-0 bottom-px z-20 w-7 bg-gradient-to-l from-white dark:from-[#111824] to-transparent lg:hidden"
                />
              </div>

              {(currentRegime || resultTab === 'trades') && (
                <div className="px-3.5 py-2 lg:px-0 lg:pr-4 lg:py-0 border-t border-slate-200/80 dark:border-slate-800/80 lg:border-t-0 bg-slate-50/60 dark:bg-[#0D131D]/50 lg:bg-transparent flex flex-col sm:flex-row sm:items-center sm:justify-between lg:justify-end gap-2 lg:gap-3 shrink-0">
                  {currentRegime && (
                    <div
                      className="flex items-center justify-between sm:justify-start gap-2 text-xs lg:text-[11px] font-mono tabular-nums text-slate-500 min-w-0"
                      title={currentRegime.guidance}
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="shrink-0">Now:</span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold truncate ${getRegimeColorClass(
                            currentRegime.regime
                          )}`}
                        >
                          {renderRegimeIcon(
                            currentRegime.regime,
                            'w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0'
                          )}
                          <span className="truncate">{currentRegime.label}</span>
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500 shrink-0">
                        <span className="hidden sm:inline" aria-hidden="true">
                          ·
                        </span>
                        <span>ADX {currentRegime.adx.toFixed(1)}</span>
                        {normalizeAllowedRegimes(selectedSession.strategy.allowedRegimes) && (
                          <span
                            className={`font-sans font-medium ${
                              selectedEval.currentRegimeAllowed
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            · {selectedEval.currentRegimeAllowed ? 'Allowed' : 'NO TRADE'}
                          </span>
                        )}
                      </span>
                    </div>
                  )}

                  {resultTab === 'trades' && (
                    <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800 shrink-0">
                      {(['all', 'win', 'loss'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTradeFilter(f)}
                          className={`h-8 lg:h-6 px-3 lg:px-2 text-xs lg:text-[11px] font-medium rounded capitalize transition-colors whitespace-nowrap cursor-pointer ${
                            tradeFilter === f
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {resultTab === 'trades' ? (
              selectedEval.totalTradesOpened === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {t(lang, 'noTradesYet')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0D131D] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left font-medium px-4 py-2 whitespace-nowrap">
                          Entry Time
                        </th>
                        <th className="text-left font-medium px-4 py-2 whitespace-nowrap hidden sm:table-cell">
                          Exit Time
                        </th>
                        <th className="text-right font-medium px-4 py-2 whitespace-nowrap">Entry</th>
                        <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                          Exit / Live
                        </th>
                        {selectedEval.leverage > 1 && (
                          <th className="text-right font-medium px-4 py-2 whitespace-nowrap hidden md:table-cell">
                            Liq Price
                          </th>
                        )}
                        <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                          {selectedEval.leverage > 1 ? 'PnL (ROI)' : 'PnL'}
                        </th>
                        <th className="text-left font-medium px-4 py-2 whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                      {selectedEval.openPosition &&
                        (tradeFilter === 'all' ||
                          (tradeFilter === 'win' && selectedEval.openPosition.unrealizedPnl > 0) ||
                          (tradeFilter === 'loss' && selectedEval.openPosition.unrealizedPnl <= 0)) && (
                          <tr className="bg-blue-50/40 dark:bg-blue-950/20">
                            <td className="px-4 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {formatTimestamp(selectedEval.openPosition.entryTime)}
                            </td>
                            <td className="px-4 py-2 text-blue-600 dark:text-blue-400 whitespace-nowrap hidden sm:table-cell">
                              LIVE
                            </td>
                            <td className="px-4 py-2 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatPrice(selectedEval.openPosition.entryPrice)}
                            </td>
                            <td className="px-4 py-2 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatPrice(selectedEval.openPosition.currentPrice)}
                            </td>
                            {selectedEval.leverage > 1 && (
                              <td className="px-4 py-2 text-right text-amber-600 dark:text-amber-400 whitespace-nowrap hidden md:table-cell">
                                {selectedEval.openPosition.liquidationPrice !== undefined
                                  ? formatPrice(selectedEval.openPosition.liquidationPrice)
                                  : '—'}
                              </td>
                            )}
                            <td
                              className={`px-4 py-2 text-right font-semibold whitespace-nowrap ${
                                selectedEval.openPosition.unrealizedPnl >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {formatUsd(selectedEval.openPosition.unrealizedPnl, true)}{' '}
                              <span className="font-normal opacity-80">
                                ({formatPct(selectedEval.openPosition.unrealizedPnlPct)})
                              </span>
                            </td>
                            <td className="px-4 py-2 text-left font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                              OPEN
                            </td>
                          </tr>
                        )}

                      {filteredClosedTrades.map((tr) => (
                        <tr
                          key={tr.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-2 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatTimestamp(tr.entryTime)}
                          </td>
                          <td className="px-4 py-2 text-slate-600 dark:text-slate-400 whitespace-nowrap hidden sm:table-cell">
                            {formatTimestamp(tr.exitTime)}
                          </td>
                          <td className="px-4 py-2 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {formatPrice(tr.entryPrice)}
                          </td>
                          <td className="px-4 py-2 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {formatPrice(tr.exitPrice)}
                          </td>
                          {selectedEval.leverage > 1 && (
                            <td className="px-4 py-2 text-right text-amber-600/90 dark:text-amber-400/90 whitespace-nowrap hidden md:table-cell">
                              {tr.liquidationPrice !== undefined
                                ? formatPrice(tr.liquidationPrice)
                                : '—'}
                            </td>
                          )}
                          <td
                            className={`px-4 py-2 text-right font-medium whitespace-nowrap ${
                              tr.pnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatUsd(tr.pnl, true)}{' '}
                            <span className="opacity-75">({formatPct(tr.pnlPct)})</span>
                          </td>
                          <td
                            className={`px-4 py-2 text-left font-sans whitespace-nowrap ${
                              tr.exitReason === 'Liquidated'
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : 'text-slate-500'
                            }`}
                          >
                            {tr.exitReason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <div className="p-4">
                <EquityChart
                  points={selectedEval.equityCurve}
                  initialCapital={selectedSession.initialCapital}
                  height={175}
                />
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
