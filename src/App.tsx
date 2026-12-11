import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  ClipboardPaste,
  Code2,
  Compass,
  Copy,
  Eye,
  Moon,
  Play,
  RefreshCw,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {
  AppLang,
  AppView,
  Candle,
  LiveTestSession,
  MarketRegimeId,
  SavedStrategy,
  StrategyConfig,
  Timeframe,
} from './types/trading';
import { buildAiStrategyPrompt, getPresetSavedStrategies } from './lib/strategyPrompt';
import { getStrategyFingerprint, parseAndValidateStrategy } from './lib/strategyParser';
import { LEVERAGE_PRESETS, normalizeLeverage, runBacktest } from './lib/backtestEngine';
import { buildBacktestReportForAi } from './lib/backtestReport';
import {
  DEFAULT_SYMBOLS,
  TIMEFRAMES,
  fetchMarketKlines,
  formatPct,
  formatPrice,
  formatTimestamp,
  formatUsd,
} from './lib/marketApi';
import { CandlestickChart } from './components/CandlestickChart';
import { EquityChart } from './components/EquityChart';
import { PasteStrategyDialog, PromptDialog, ReportDialog } from './components/StrategyDialogs';
import { StrategyFinderView } from './components/StrategyFinderView';
import { StrategyRulesPanel } from './components/StrategyLibrarySection';
import { SavedStrategiesView } from './components/SavedStrategiesView';
import { LiveTestView } from './components/LiveTestView';
import { LiveTestModal } from './components/LiveTestModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { CandleRangeControl } from './components/CandleRangeControl';
import { CustomSelect } from './components/CustomSelect';
import {
  RegimeBreakdownPanel,
  getRegimeColorClass,
  renderRegimeIcon,
} from './components/RegimeBreakdownPanel';
import { MultiCoinStressPanel } from './components/MultiCoinStressPanel';
import {
  analyzeRegimePerformance,
  detectMarketRegimes,
  formatRegimeGuardShort,
  normalizeAllowedRegimes,
} from './lib/marketRegime';
import {
  type MultiCoinRowResult,
  evaluateCoinForStrategy,
  summarizeMultiCoinStress,
} from './lib/multiCoinStressTest';
import { t } from './lib/i18n';

const SYMBOL_OPTIONS = DEFAULT_SYMBOLS.map((s) => ({
  value: s.symbol,
  label: `${s.base}/${s.quote}`,
  hint: s.name,
}));

const LEVERAGE_OPTIONS = LEVERAGE_PRESETS.map((lv) => ({
  value: lv,
  label: `${lv}x`,
  hint: lv === 1 ? 'Spot' : 'Isolated',
}));

const VALID_SYMBOL_SET = new Set(DEFAULT_SYMBOLS.map((s) => s.symbol));
const VALID_TIMEFRAME_SET = new Set<Timeframe>(TIMEFRAMES);

const STORAGE_KEYS = {
  SAVED_STRATEGIES: 'paperpulse_saved_strategies_v1',
  ACTIVE_STRATEGY: 'paperpulse_active_strategy_v1',
  LIVE_TESTS: 'paperpulse_live_tests_v1',
  THEME: 'paperpulse_theme_v1',
};

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode security errors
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

export default function App() {
  const presets = useMemo(() => getPresetSavedStrategies(), []);

  const [view, setView] = useState<AppView>('finder');

  const lang: AppLang = 'en';

  const [isDark, setIsDark] = useState<boolean>(() => {
    const stored = safeStorageGet(STORAGE_KEYS.THEME);
    return stored ? stored === 'dark' : true;
  });

  const [savedStrategies, setSavedStrategies] = useState<SavedStrategy[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SAVED_STRATEGIES);
      return raw ? (JSON.parse(raw) as SavedStrategy[]) : [];
    } catch {
      return [];
    }
  });

  const [activeStrategy, setActiveStrategy] = useState<StrategyConfig>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_STRATEGY);
      return raw ? (JSON.parse(raw) as StrategyConfig) : presets[0].config;
    } catch {
      return presets[0].config;
    }
  });

  const [liveTests, setLiveTests] = useState<LiveTestSession[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LIVE_TESTS);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as LiveTestSession[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [selectedLiveTestId, setSelectedLiveTestId] = useState<string | null>(
    () => liveTests[0]?.id ?? null
  );

  const [editorRawJson, setEditorRawJson] = useState<string>(() =>
    JSON.stringify(activeStrategy, null, 2)
  );

  // Market & Backtest controls
  const [symbol, setSymbol] = useState<string>(() =>
    activeStrategy.symbol && VALID_SYMBOL_SET.has(activeStrategy.symbol)
      ? activeStrategy.symbol
      : 'BTCUSDT'
  );
  const [timeframe, setTimeframe] = useState<Timeframe>(() =>
    activeStrategy.timeframe && VALID_TIMEFRAME_SET.has(activeStrategy.timeframe)
      ? activeStrategy.timeframe
      : '15m'
  );
  const [candleLimit, setCandleLimit] = useState<number>(1000);
  const [initialCapital, setInitialCapital] = useState<number>(100);
  const [feePct, setFeePct] = useState<number>(0.1);
  const [slippagePct, setSlippagePct] = useState<number>(0.05);
  const [leverage, setLeverage] = useState<number>(1);
  const [tradeFilter, setTradeFilter] = useState<'all' | 'win' | 'loss'>('all');
  const [resultTab, setResultTab] = useState<'trades' | 'equity' | 'regime' | 'multicoin' | 'rules'>('trades');

  const [candleBundle, setCandleBundle] = useState<{
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    candles: Candle[];
  }>({ symbol: '', timeframe: '15m', limit: 0, candles: [] });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Multi-Coin Stress Test cache keyed by `${timeframe}:${candleLimit}`
  const [stressCache, setStressCache] = useState<{
    key: string;
    candlesBySymbol: Record<string, Candle[]>;
    errorsBySymbol: Record<string, string>;
  }>({ key: '', candlesBySymbol: {}, errorsBySymbol: {} });
  const [stressRunning, setStressRunning] = useState<boolean>(false);
  const [stressCompleted, setStressCompleted] = useState<number>(0);

  // Clean popovers & dialogs
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [promptDialogOpen, setPromptDialogOpen] = useState(false);
  const [pasteDialogOpen, setPasteDialogOpen] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [liveTestModalOpen, setLiveTestModalOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [copiedStrategyJson, setCopiedStrategyJson] = useState(false);

  // Local text drafts for inline simulation inputs so editing never jumps mid-keystroke
  const [capitalInput, setCapitalInput] = useState<string>(() => String(initialCapital));
  const [feeInput, setFeeInput] = useState<string>(() => String(feePct));
  const [slipInput, setSlipInput] = useState<string>(() => String(slippagePct));

  useEffect(() => {
    setCapitalInput((prev) => (Number(prev) === initialCapital ? prev : String(initialCapital)));
  }, [initialCapital]);

  useEffect(() => {
    setFeeInput((prev) => (Number(prev) === feePct ? prev : String(feePct)));
  }, [feePct]);

  useEffect(() => {
    setSlipInput((prev) => (Number(prev) === slippagePct ? prev : String(slippagePct)));
  }, [slippagePct]);

  const aiMenuRef = useRef<HTMLDivElement>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const historyRequestIdRef = useRef<number>(0);
  const stressAbortRef = useRef<AbortController | null>(null);
  const stressRunIdRef = useRef<number>(0);

  // Close AI Workflow popover on outside click or Escape
  useEffect(() => {
    if (!aiMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (aiMenuRef.current && !aiMenuRef.current.contains(e.target as Node)) {
        setAiMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAiMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [aiMenuOpen]);

  // Sync theme & storage
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    safeStorageSet(STORAGE_KEYS.THEME, isDark ? 'dark' : 'light');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#0B111A' : '#FFFFFF');
    }
  }, [isDark]);

  useEffect(() => {
    safeStorageSet(STORAGE_KEYS.SAVED_STRATEGIES, JSON.stringify(savedStrategies));
  }, [savedStrategies]);

  useEffect(() => {
    safeStorageSet(STORAGE_KEYS.ACTIVE_STRATEGY, JSON.stringify(activeStrategy));
  }, [activeStrategy]);

  useEffect(() => {
    safeStorageSet(STORAGE_KEYS.LIVE_TESTS, JSON.stringify(liveTests));
  }, [liveTests]);

  // Fetch historical candles for Backtest view with cancellation & stale-response protection
  const loadHistory = useCallback(async () => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const reqId = ++historyRequestIdRef.current;

    setLoading(true);
    setError(null);
    try {
      const res = await fetchMarketKlines(symbol, timeframe, candleLimit, controller.signal);
      if (reqId !== historyRequestIdRef.current) return;
      if (res.symbol !== symbol || res.interval !== timeframe) return;
      setCandleBundle({
        symbol,
        timeframe,
        limit: candleLimit,
        candles: res.candles,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== historyRequestIdRef.current) return;
      setCandleBundle({ symbol: '', timeframe, limit: 0, candles: [] });
      setError(err instanceof Error ? err.message : 'Unable to load cryptocurrency market data.');
    } finally {
      if (reqId === historyRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [symbol, timeframe, candleLimit]);

  useEffect(() => {
    loadHistory();
    return () => {
      historyAbortRef.current?.abort();
    };
  }, [loadHistory]);

  // Only use candles that strictly match the active symbol, timeframe, and candle range
  const isCandlesSynced =
    candleBundle.symbol === symbol &&
    candleBundle.timeframe === timeframe &&
    candleBundle.limit === candleLimit &&
    candleBundle.candles.length > 0;
  const candles = isCandlesSynced ? candleBundle.candles : [];

  // Myanmar-reply default AI prompt
  const promptText = useMemo(() => buildAiStrategyPrompt('my'), []);
  const validation = useMemo(() => parseAndValidateStrategy(editorRawJson), [editorRawJson]);

  const regimeSnapshot = useMemo(() => detectMarketRegimes(candles), [candles]);

  const activeAllowedRegimes = useMemo(
    () => normalizeAllowedRegimes(activeStrategy.allowedRegimes),
    [activeStrategy.allowedRegimes]
  );

  const result = useMemo(
    () =>
      runBacktest(candles, activeStrategy, {
        initialCapital,
        feePct,
        slippagePct,
        leverage,
        precomputedRegimes: regimeSnapshot.regimes,
      }),
    [candles, activeStrategy, initialCapital, feePct, slippagePct, leverage, regimeSnapshot.regimes]
  );

  // Unfiltered baseline (reused when activeStrategy has no Regime Guard)
  const baselineResult = useMemo(() => {
    if (!activeAllowedRegimes) return result;
    const unfilteredStrategy: StrategyConfig = {
      ...activeStrategy,
      allowedRegimes: undefined,
    };
    return runBacktest(candles, unfilteredStrategy, {
      initialCapital,
      feePct,
      slippagePct,
      leverage,
      precomputedRegimes: regimeSnapshot.regimes,
    });
  }, [
    activeAllowedRegimes,
    result,
    candles,
    activeStrategy,
    initialCapital,
    feePct,
    slippagePct,
    leverage,
    regimeSnapshot.regimes,
  ]);

  const regimeAnalysis = useMemo(
    () => analyzeRegimePerformance(result.trades, candles, regimeSnapshot),
    [result.trades, candles, regimeSnapshot]
  );

  const baselineRegimeAnalysis = useMemo(
    () =>
      activeAllowedRegimes
        ? analyzeRegimePerformance(baselineResult.trades, candles, regimeSnapshot)
        : regimeAnalysis,
    [activeAllowedRegimes, baselineResult.trades, candles, regimeSnapshot, regimeAnalysis]
  );

  const stressWindowKey = `${timeframe}:${candleLimit}`;

  // Abort any in-flight multi-coin fetch if timeframe or candleLimit changes
  useEffect(() => {
    stressAbortRef.current?.abort();
    stressRunIdRef.current += 1;
    setStressRunning(false);
    setStressCompleted(0);
  }, [stressWindowKey]);

  const handleCancelStressTest = useCallback(() => {
    stressAbortRef.current?.abort();
    stressRunIdRef.current += 1;
    setStressRunning(false);
  }, []);

  const handleRunStressTest = useCallback(
    async (forceRefresh = false) => {
      stressAbortRef.current?.abort();
      const controller = new AbortController();
      stressAbortRef.current = controller;
      const runId = ++stressRunIdRef.current;

      const targetKey = `${timeframe}:${candleLimit}`;
      const existingCandles =
        !forceRefresh && stressCache.key === targetKey ? { ...stressCache.candlesBySymbol } : {};
      const existingErrors =
        !forceRefresh && stressCache.key === targetKey ? { ...stressCache.errorsBySymbol } : {};

      // Reuse already-loaded active pair candles when fresh & synced
      if (
        !forceRefresh &&
        isCandlesSynced &&
        candleBundle.candles.length > 0 &&
        !existingCandles[symbol]
      ) {
        existingCandles[symbol] = candleBundle.candles;
      }

      const initialDone = DEFAULT_SYMBOLS.filter((s) => Boolean(existingCandles[s.symbol])).length;
      setStressCache({
        key: targetKey,
        candlesBySymbol: existingCandles,
        errorsBySymbol: existingErrors,
      });
      setStressCompleted(initialDone);

      const queue = DEFAULT_SYMBOLS.filter((s) => !existingCandles[s.symbol]);
      if (queue.length === 0) {
        setStressRunning(false);
        return;
      }

      setStressRunning(true);
      let cursor = 0;
      let done = initialDone;

      const worker = async () => {
        while (cursor < queue.length) {
          if (controller.signal.aborted || runId !== stressRunIdRef.current) return;
          const coin = queue[cursor++];
          try {
            const res = await fetchMarketKlines(
              coin.symbol,
              timeframe,
              candleLimit,
              controller.signal
            );
            if (controller.signal.aborted || runId !== stressRunIdRef.current) return;
            done += 1;
            setStressCompleted(done);
            setStressCache((prev) => {
              if (prev.key !== targetKey) return prev;
              const nextErrors = { ...prev.errorsBySymbol };
              delete nextErrors[coin.symbol];
              return {
                key: targetKey,
                candlesBySymbol: {
                  ...prev.candlesBySymbol,
                  [coin.symbol]: res.candles,
                },
                errorsBySymbol: nextErrors,
              };
            });
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (controller.signal.aborted || runId !== stressRunIdRef.current) return;
            done += 1;
            setStressCompleted(done);
            const msg = err instanceof Error ? err.message : 'Failed to load candles';
            setStressCache((prev) => {
              if (prev.key !== targetKey) return prev;
              return {
                key: targetKey,
                candlesBySymbol: prev.candlesBySymbol,
                errorsBySymbol: {
                  ...prev.errorsBySymbol,
                  [coin.symbol]: msg,
                },
              };
            });
          }
        }
      };

      const concurrency = Math.min(4, queue.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (runId === stressRunIdRef.current) {
        setStressRunning(false);
      }
    },
    [timeframe, candleLimit, stressCache, isCandlesSynced, candleBundle.candles, symbol]
  );

  // Reactively re-evaluate all cached coins whenever strategy, Regime Guard, or costs change
  const multiCoinSummary = useMemo(() => {
    if (stressCache.key !== stressWindowKey) return null;
    const loadedSymbols = Object.keys(stressCache.candlesBySymbol);
    const errorSymbols = Object.keys(stressCache.errorsBySymbol);
    if (loadedSymbols.length === 0 && errorSymbols.length === 0) return null;

    const rows: MultiCoinRowResult[] = [];
    for (const coin of DEFAULT_SYMBOLS) {
      const coinCandles = stressCache.candlesBySymbol[coin.symbol];
      if (coinCandles) {
        rows.push(
          evaluateCoinForStrategy(coin, coinCandles, activeStrategy, {
            initialCapital,
            feePct,
            slippagePct,
            leverage,
          })
        );
      } else if (stressCache.errorsBySymbol[coin.symbol]) {
        rows.push({
          symbol: coin.symbol,
          base: coin.base,
          quote: coin.quote,
          name: coin.name,
          status: 'error',
          error: stressCache.errorsBySymbol[coin.symbol],
          candleCount: 0,
          alphaPct: 0,
          testReturnPct: 0,
          testTrades: 0,
          currentRegime: null,
        });
      }
    }

    return summarizeMultiCoinStress(rows, timeframe, candleLimit);
  }, [
    stressCache,
    stressWindowKey,
    activeStrategy,
    initialCapital,
    feePct,
    slippagePct,
    leverage,
    timeframe,
    candleLimit,
  ]);

  const aiReportText = useMemo(
    () =>
      buildBacktestReportForAi({
        strategy: activeStrategy,
        symbol,
        timeframe,
        candles,
        feePct,
        slippagePct,
        leverage,
        result,
        multiCoinSummary,
        lang: 'my',
      }),
    [
      activeStrategy,
      symbol,
      timeframe,
      candles,
      feePct,
      slippagePct,
      leverage,
      result,
      multiCoinSummary,
    ]
  );

  const filteredTrades = useMemo(() => {
    const rev = [...result.trades].reverse();
    if (tradeFilter === 'win') return rev.filter((tr) => tr.pnl > 0);
    if (tradeFilter === 'loss') return rev.filter((tr) => tr.pnl <= 0);
    return rev;
  }, [result.trades, tradeFilter]);

  const runningLiveCount = useMemo(
    () => liveTests.filter((s) => s.status === 'running').length,
    [liveTests]
  );

  const handleApplyStrategy = (nextStrategy: StrategyConfig, formattedJson: string) => {
    setActiveStrategy(nextStrategy);
    setEditorRawJson(formattedJson);
    if (nextStrategy.symbol) setSymbol(nextStrategy.symbol);
    if (nextStrategy.timeframe) setTimeframe(nextStrategy.timeframe);
  };

  const handleAllowedRegimesChange = (nextRegimes: MarketRegimeId[] | undefined) => {
    const normalized = normalizeAllowedRegimes(nextRegimes);
    const nextStrategy: StrategyConfig = { ...activeStrategy };
    if (normalized) {
      nextStrategy.allowedRegimes = normalized;
    } else {
      delete nextStrategy.allowedRegimes;
    }
    setActiveStrategy(nextStrategy);
    setEditorRawJson(JSON.stringify(nextStrategy, null, 2));
  };

  const handleSaveToLibrary = (strategy: StrategyConfig, formattedJson: string) => {
    const incomingFp = getStrategyFingerprint(strategy);
    setSavedStrategies((prev) => {
      const existingIdx = prev.findIndex((s) => getStrategyFingerprint(s.config) === incomingFp);
      const entry: SavedStrategy = {
        id:
          existingIdx >= 0
            ? prev[existingIdx].id
            : `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        config: strategy,
        rawJson: formattedJson,
        updatedAt: Date.now(),
      };
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = entry;
        return copy;
      }
      return [entry, ...prev];
    });
  };

  const handleDeleteSaved = (id: string) => {
    setSavedStrategies((prev) => prev.filter((item) => item.id !== id));
  };

  const handleApplyAndBacktest = (
    nextStrategy: StrategyConfig,
    formattedJson: string,
    nextLimit?: number
  ) => {
    handleApplyStrategy(nextStrategy, formattedJson);
    if (nextLimit) setCandleLimit(nextLimit);
    setView('backtest');
  };

  const isActiveSaved = useMemo(() => {
    const activeFp = getStrategyFingerprint(activeStrategy);
    return savedStrategies.some((s) => getStrategyFingerprint(s.config) === activeFp);
  }, [savedStrategies, activeStrategy]);

  const handleCopyPrompt = async () => {
    await copyTextSafe(promptText);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleCopyReport = async () => {
    if (loading || !isCandlesSynced) return;
    await copyTextSafe(aiReportText);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
  };

  const handleCopyActiveStrategyJson = async () => {
    await copyTextSafe(JSON.stringify(activeStrategy, null, 2));
    setCopiedStrategyJson(true);
    setTimeout(() => setCopiedStrategyJson(false), 1800);
  };

  const openPasteDialog = (clearFirst: boolean) => {
    setEditorRawJson(clearFirst ? '' : JSON.stringify(activeStrategy, null, 2));
    setPasteDialogOpen(true);
  };

  const handleCreateLiveTest = (session: LiveTestSession) => {
    setLiveTests((prev) => [session, ...prev]);
    setSelectedLiveTestId(session.id);
    setView('live');
  };

  const handleUpdateLiveTest = (id: string, patch: Partial<LiveTestSession>) => {
    setLiveTests((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleDeleteLiveTest = (id: string) => {
    setLiveTests((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (selectedLiveTestId === id) {
        setSelectedLiveTestId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleLeverageChange = (nextLev: number) => {
    const normalized = normalizeLeverage(nextLev);
    setLeverage((prev) => {
      if (prev === 1 && normalized > 1 && feePct === 0.1) {
        setFeePct(0.05);
      } else if (prev > 1 && normalized === 1 && feePct === 0.05) {
        setFeePct(0.1);
      }
      return normalized;
    });
  };

  const handleOpenLiveSessionInBacktest = (session: LiveTestSession) => {
    const nextStrategy: StrategyConfig = {
      ...session.strategy,
      symbol: session.symbol,
      timeframe: session.timeframe,
    };
    const formattedJson = JSON.stringify(nextStrategy, null, 2);
    setActiveStrategy(nextStrategy);
    setEditorRawJson(formattedJson);
    setSymbol(session.symbol);
    setTimeframe(session.timeframe);
    setInitialCapital(session.initialCapital);
    setFeePct(session.feePct);
    setSlippagePct(session.slippagePct ?? 0.05);
    setLeverage(normalizeLeverage(session.leverage));
    setView('backtest');
  };

  const m = result.metrics;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B111A] text-slate-900 dark:text-slate-100">
      {/* Sticky Always-Visible Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0F1622]/95 backdrop-blur-md shrink-0">
        <div className="w-full max-w-[1320px] mx-auto px-4 sm:px-6 h-12 md:h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-5 min-w-0 h-full">
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
              PaperPulse
            </span>

            {/* Desktop Inline Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-1 h-full"
            >
              {(
                [
                  { id: 'finder', label: t(lang, 'strategyFinder'), icon: Compass },
                  { id: 'backtest', label: t(lang, 'backtestPage'), icon: BarChart3 },
                  { id: 'live', label: t(lang, 'liveTestPage'), icon: Activity },
                  { id: 'saved', label: t(lang, 'savedPage'), icon: Bookmark },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = view === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setView(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative h-full inline-flex items-center gap-2 px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                    {id === 'live' && runningLiveCount > 0 && (
                      <span className="text-[11px] font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        ({runningLiveCount})
                      </span>
                    )}
                    {id === 'saved' && savedStrategies.length > 0 && (
                      <span className="text-[11px] font-mono font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                        ({savedStrategies.length})
                      </span>
                    )}
                    {active && (
                      <span
                        className="absolute inset-x-2 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400 rounded-t-full"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Always-Visible Tab Row */}
        <nav
          aria-label="Primary navigation"
          className="md:hidden grid grid-cols-4 border-t border-slate-200/80 dark:border-slate-800/80 h-10"
        >
          {(
            [
              { id: 'finder', label: t(lang, 'findStrategy'), icon: Compass },
              { id: 'backtest', label: t(lang, 'backtestPage'), icon: BarChart3 },
              { id: 'live', label: t(lang, 'liveTestPage'), icon: Activity },
              { id: 'saved', label: t(lang, 'savedPage'), icon: Bookmark },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = view === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-current={active ? 'page' : undefined}
                className={`relative inline-flex items-center justify-center gap-1 px-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'text-blue-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{label}</span>
                {id === 'live' && runningLiveCount > 0 && (
                  <span className="text-[10px] font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {runningLiveCount}
                  </span>
                )}
                {id === 'saved' && savedStrategies.length > 0 && (
                  <span className="text-[10px] font-mono font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                    {savedStrategies.length}
                  </span>
                )}
                {active && (
                  <span
                    className="absolute inset-x-2 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400 rounded-t-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-5">
        <div className={view === 'finder' ? 'block' : 'hidden'}>
          <StrategyFinderView
            lang={lang}
            defaultSymbol={symbol}
            defaultTimeframe={timeframe}
            defaultCandleLimit={candleLimit}
            initialCapital={initialCapital}
            feePct={feePct}
            onFeePctChange={setFeePct}
            slippagePct={slippagePct}
            onSlippagePctChange={setSlippagePct}
            onApplyAndBacktest={handleApplyAndBacktest}
            savedStrategies={savedStrategies}
            onSaveStrategy={handleSaveToLibrary}
          />
        </div>

        {view === 'live' ? (
          <LiveTestView
            lang={lang}
            isDark={isDark}
            sessions={liveTests}
            selectedId={selectedLiveTestId}
            onSelectId={setSelectedLiveTestId}
            onUpdateSession={handleUpdateLiveTest}
            onDeleteSession={handleDeleteLiveTest}
            onOpenNewModal={() => setLiveTestModalOpen(true)}
            onOpenInBacktest={handleOpenLiveSessionInBacktest}
          />
        ) : view === 'saved' ? (
          <SavedStrategiesView
            lang={lang}
            activeStrategy={activeStrategy}
            savedStrategies={savedStrategies}
            onOpenInBacktest={(strategy, formattedJson) =>
              handleApplyAndBacktest(strategy, formattedJson)
            }
            onStartLiveTest={(strategy, formattedJson) => {
              handleApplyStrategy(strategy, formattedJson);
              setLiveTestModalOpen(true);
            }}
            onSaveStrategy={handleSaveToLibrary}
            onDeleteSaved={handleDeleteSaved}
            onOpenPasteDialog={() => openPasteDialog(true)}
            onGoToFinder={() => setView('finder')}
          />
        ) : view === 'backtest' ? (
          <div className="space-y-3">
            {/* UNIFIED BACKTEST WORKBENCH */}
            <section className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111824] overflow-hidden">
              {/* Row 1: Active Strategy Identity & Consolidated Actions */}
              <div
                ref={aiMenuRef}
                className="relative px-3.5 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words sm:truncate">
                    {activeStrategy.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs font-mono text-slate-500 tabular-nums">
                    <span
                      className={
                        activeStrategy.side === 'long'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {activeStrategy.side.toUpperCase()}
                    </span>
                    {activeStrategy.risk.stopLossPct !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>SL {activeStrategy.risk.stopLossPct}%</span>
                      </>
                    )}
                    {activeStrategy.risk.takeProfitPct !== undefined ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>TP {activeStrategy.risk.takeProfitPct}%</span>
                      </>
                    ) : activeStrategy.risk.trailingStopPct !== undefined ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>TS {activeStrategy.risk.trailingStopPct}%</span>
                      </>
                    ) : null}
                    {activeAllowedRegimes && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className="text-blue-600 dark:text-blue-400 font-medium"
                          title="Active Market Regime Entry Guard"
                        >
                          Guard: {formatRegimeGuardShort(activeAllowedRegimes)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Consolidated Action Bar: Save + AI Workflow + Primary Live Test */}
                <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAiMenuOpen(false);
                      handleSaveToLibrary(activeStrategy, JSON.stringify(activeStrategy, null, 2));
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 h-9 w-9 sm:h-8 sm:w-auto sm:px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActiveSaved
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#162032] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={isActiveSaved ? t(lang, 'savedLabel') : t(lang, 'saveLibrary')}
                    aria-label={isActiveSaved ? t(lang, 'savedLabel') : t(lang, 'saveLibrary')}
                  >
                    {isActiveSaved ? (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden sm:inline">
                      {isActiveSaved ? t(lang, 'savedLabel') : 'Save'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAiMenuOpen((o) => !o)}
                    aria-expanded={aiMenuOpen}
                    aria-haspopup="dialog"
                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      aiMenuOpen
                        ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#162032] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>AI Workflow</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
                        aiMenuOpen ? 'rotate-180 text-blue-500' : ''
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAiMenuOpen(false);
                      setLiveTestModalOpen(true);
                    }}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current shrink-0" />
                    <span>{t(lang, 'liveTestPage')}</span>
                  </button>
                </div>

                {/* Unified 3-Step External AI Workflow Popover */}
                {aiMenuOpen && (
                  <div
                    role="dialog"
                    aria-label="External AI Workflow"
                    className="absolute top-full left-3.5 right-3.5 sm:left-auto sm:right-4 mt-1.5 sm:w-[360px] z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C2B] shadow-2xl shadow-slate-950/20 dark:shadow-black/60 overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D131D]/70">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        External AI Workflow
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Build, import & refine strategies with ChatGPT, Claude, or Gemini
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {/* Step 1: Prompt */}
                      <div className="p-3.5 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                            1
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Generate with AI
                            </div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                              Copy schema prompt so your AI outputs ready-to-run strategy JSON
                            </div>
                          </div>
                        </div>
                        <div className="pl-7 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleCopyPrompt}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {copiedPrompt ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span>{copiedPrompt ? t(lang, 'copied') : t(lang, 'copyPrompt')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAiMenuOpen(false);
                              setPromptDialogOpen(true);
                            }}
                            className="inline-flex items-center justify-center gap-1 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            title={t(lang, 'viewPrompt')}
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>View</span>
                          </button>
                        </div>
                      </div>

                      {/* Step 2: Import JSON */}
                      <div className="p-3.5 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-blue-600/10 text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                            2
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Import Strategy JSON
                            </div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                              Paste JSON from your AI to test on live historical candles
                            </div>
                          </div>
                        </div>
                        <div className="pl-7">
                          <button
                            type="button"
                            onClick={() => {
                              setAiMenuOpen(false);
                              openPasteDialog(true);
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(lang, 'pasteStrategy')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Step 3: Export Backtest Report */}
                      <div className="p-3.5 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                            3
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Optimize with Report
                            </div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                              Copy backtest metrics, regime & multi-coin results to ask AI for improvements
                            </div>
                          </div>
                        </div>
                        <div className="pl-7 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleCopyReport}
                            disabled={loading || !isCandlesSynced}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {copiedReport ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span>
                              {copiedReport
                                ? t(lang, 'copiedBacktestResult')
                                : t(lang, 'copyBacktestResult')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAiMenuOpen(false);
                              setReportDialogOpen(true);
                            }}
                            disabled={loading || !isCandlesSynced}
                            className="inline-flex items-center justify-center gap-1 h-8 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            title={t(lang, 'previewAiReport')}
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>View</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Row 2: Pure Market & Simulation Controls (Consistent with Strategy Finder) */}
              <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">
                <div className="flex flex-col md:flex-row md:items-center gap-2 min-w-0 w-full xl:w-auto">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 w-full md:flex-1 xl:w-auto xl:flex-initial">
                    <CustomSelect
                      value={symbol}
                      options={SYMBOL_OPTIONS}
                      onChange={setSymbol}
                      ariaLabel={t(lang, 'pair')}
                      mono
                      minMenuWidth={185}
                      className="shrink-0"
                      triggerClassName="h-9 lg:h-8 px-2 sm:px-2.5 gap-1 sm:gap-2 text-[11px] sm:text-xs"
                    />

                    <div className="grid grid-cols-6 xl:inline-flex items-center p-0.5 h-9 lg:h-8 flex-1 xl:flex-initial min-w-0 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
                      {TIMEFRAMES.map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          onClick={() => setTimeframe(tf)}
                          className={`inline-flex items-center justify-center px-0.5 sm:px-1 xl:px-2 h-full text-[11px] sm:text-xs font-mono font-medium rounded transition-colors whitespace-nowrap min-w-0 cursor-pointer ${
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

                  <CandleRangeControl
                    value={candleLimit}
                    timeframe={timeframe}
                    onChange={setCandleLimit}
                    fullWidthMobile
                  />
                </div>

                {/* Inline Simulation Parameters (Leverage + Capital | Fee | Slip + Refresh) */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2 w-full xl:w-auto shrink-0">
                  <CustomSelect
                    value={leverage}
                    options={LEVERAGE_OPTIONS}
                    onChange={handleLeverageChange}
                    ariaLabel="Leverage"
                    mono
                    minMenuWidth={136}
                    className="order-2 sm:order-1 flex-1 sm:flex-initial shrink-0"
                    triggerClassName={`h-9 lg:h-8 w-full sm:w-auto px-2.5 sm:px-2 gap-1.5 text-xs font-semibold ${
                      leverage > 1
                        ? 'border-amber-500/50 bg-amber-500/5 text-amber-600 dark:text-amber-400'
                        : ''
                    }`}
                  />

                  <div className="order-1 sm:order-2 grid grid-cols-3 xl:inline-flex w-full sm:w-auto sm:flex-1 xl:flex-initial items-center h-9 lg:h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] overflow-hidden focus-within:border-blue-500 divide-x divide-slate-200 dark:divide-slate-700/80 xl:divide-x-0">
                    <label
                      className="flex xl:inline-flex items-center justify-between xl:justify-start gap-1 h-full px-1.5 sm:px-2.5 text-xs cursor-text min-w-0"
                      title="Initial simulation capital ($)"
                    >
                      <span className="text-[11px] font-medium text-slate-500 select-none shrink-0">
                        <span className="sm:hidden xl:inline">Cap</span>
                        <span className="hidden sm:inline xl:hidden">Capital</span>
                      </span>
                      <span className="inline-flex items-center gap-0.5 shrink-0">
                        <span className="text-[11px] font-mono text-slate-400 select-none">$</span>
                        <input
                          type="number"
                          min={10}
                          step={50}
                          value={capitalInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setCapitalInput(raw);
                            if (raw.trim() === '') return;
                            const val = Number(raw);
                            if (Number.isFinite(val) && val >= 10) {
                              setInitialCapital(val);
                            }
                          }}
                          onBlur={() => {
                            const val = Number(capitalInput);
                            const clamped =
                              Number.isFinite(val) && val >= 10 ? val : Math.max(10, initialCapital);
                            setInitialCapital(clamped);
                            setCapitalInput(String(clamped));
                          }}
                          aria-label="Initial capital ($)"
                          className="w-10 sm:w-14 xl:w-12 bg-transparent text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      </span>
                    </label>

                    <div
                      className="hidden xl:block h-4 w-px bg-slate-200 dark:bg-slate-700/80 shrink-0"
                      aria-hidden="true"
                    />

                    <label
                      className="flex xl:inline-flex items-center justify-between xl:justify-start gap-1 h-full px-1.5 sm:px-2.5 text-xs cursor-text min-w-0"
                      title="Trading fee per side on position notional (%)"
                    >
                      <span className="text-[11px] font-medium text-slate-500 select-none shrink-0">
                        Fee
                      </span>
                      <span className="inline-flex items-center gap-0.5 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={2}
                          step={0.05}
                          value={feeInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setFeeInput(raw);
                            if (raw.trim() === '') return;
                            const val = Number(raw);
                            if (Number.isFinite(val)) {
                              setFeePct(Math.max(0, Math.min(2, val)));
                            }
                          }}
                          onBlur={() => {
                            const val = Number(feeInput);
                            const clamped = Number.isFinite(val)
                              ? Math.max(0, Math.min(2, val))
                              : 0;
                            setFeePct(clamped);
                            setFeeInput(String(clamped));
                          }}
                          aria-label={t(lang, 'fee')}
                          className="w-9 sm:w-10 xl:w-9 bg-transparent text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <span className="text-[11px] font-mono text-slate-400 select-none">%</span>
                      </span>
                    </label>

                    <div
                      className="hidden xl:block h-4 w-px bg-slate-200 dark:bg-slate-700/80 shrink-0"
                      aria-hidden="true"
                    />

                    <label
                      className="flex xl:inline-flex items-center justify-between xl:justify-start gap-1 h-full px-1.5 sm:px-2.5 text-xs cursor-text min-w-0"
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
                              setSlippagePct(Math.max(0, Math.min(1, val)));
                            }
                          }}
                          onBlur={() => {
                            const val = Number(slipInput);
                            const clamped = Number.isFinite(val)
                              ? Math.max(0, Math.min(1, val))
                              : 0;
                            setSlippagePct(clamped);
                            setSlipInput(String(clamped));
                          }}
                          aria-label="Slippage (%)"
                          className="w-9 sm:w-10 xl:w-9 bg-transparent text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <span className="text-[11px] font-mono text-slate-400 select-none">%</span>
                      </span>
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={loadHistory}
                    disabled={loading}
                    className="order-3 inline-flex items-center justify-center gap-1.5 h-9 lg:h-8 px-3 sm:px-2.5 xl:w-8 xl:px-0 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] xl:bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    title="Refresh market candles"
                    aria-label="Refresh market candles"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
                    <span className="xl:hidden">Refresh</span>
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={loadHistory}
                    className="px-2.5 py-1 text-xs font-medium rounded bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Clean 4-Column KPI Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
                <div className="px-4 py-3">
                  <div className="text-xs text-slate-500">{t(lang, 'netProfit')}</div>
                  <div
                    className={`text-base font-mono font-semibold tabular-nums mt-0.5 ${
                      m.netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatUsd(m.netProfit, true)}
                    <span className="text-xs font-normal ml-1.5 opacity-85">
                      ({formatPct(m.netProfitPct)})
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    B&H {formatPct(m.buyAndHoldPct)}
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-xs text-slate-500">{t(lang, 'winRate')}</div>
                  <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {m.winRatePct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    {m.winningTrades}W / {m.losingTrades}L · {m.totalTrades} trades
                    {(m.liquidations ?? 0) > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        {' '}
                        · {m.liquidations} Liq
                      </span>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-xs text-slate-500">{t(lang, 'profitFactor')}</div>
                  <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {m.profitFactor >= 99 ? '∞' : m.profitFactor.toFixed(2)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    Avg +{m.avgWinPct.toFixed(1)}% / {m.avgLossPct.toFixed(1)}%
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-xs text-slate-500">{t(lang, 'maxDrawdown')}</div>
                  <div className="text-base font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                    -{m.maxDrawdownPct.toFixed(2)}%
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    Equity {formatUsd(m.finalEquity)}
                    {leverage > 1 && (
                      <span className="text-amber-600 dark:text-amber-400 font-medium">
                        {' '}
                        · {leverage}x Iso
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Candlestick Chart */}
              <div className="border-b border-slate-200 dark:border-slate-800">
                {loading || !isCandlesSynced ? (
                  <div className="h-[420px] flex items-center justify-center text-xs text-slate-500 font-mono">
                    Loading {symbol} {timeframe} ({candleLimit.toLocaleString()} bars)...
                  </div>
                ) : (
                  <CandlestickChart
                    candles={candles}
                    indicators={activeStrategy.indicators}
                    indicatorSeries={result.indicatorSeries}
                    trades={result.trades}
                    isDark={isDark}
                    height={420}
                  />
                )}
              </div>

              {/* Tabbed Footer: Trade Ledger | Equity Curve | Regime | Multi-Coin | Rules */}
              <div>
                <div className="border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between">
                  <div className="relative min-w-0">
                    <div
                      role="tablist"
                      aria-label="Backtest detail views"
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
                          ({result.trades.length})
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
                      <button
                        type="button"
                        role="tab"
                        aria-selected={resultTab === 'regime'}
                        onClick={() => setResultTab('regime')}
                        className={`inline-flex items-center shrink-0 h-11 lg:h-10 px-2.5 lg:px-0 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer active:bg-slate-100/70 dark:active:bg-slate-800/50 lg:active:bg-transparent ${
                          resultTab === 'regime'
                            ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <span>{t(lang, 'regimeAnalysis')}</span>
                        {activeAllowedRegimes && (
                          <span className="ml-1 font-mono tabular-nums text-[11px] text-blue-600 dark:text-blue-400">
                            ({activeAllowedRegimes.length}/4)
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={resultTab === 'multicoin'}
                        onClick={() => setResultTab('multicoin')}
                        className={`inline-flex items-center shrink-0 h-11 lg:h-10 px-2.5 lg:px-0 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer active:bg-slate-100/70 dark:active:bg-slate-800/50 lg:active:bg-transparent ${
                          resultTab === 'multicoin'
                            ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <span>{t(lang, 'multiCoinStress')}</span>
                        {multiCoinSummary && multiCoinSummary.evaluatedCount > 0 && (
                          <span
                            className={`ml-1 font-mono tabular-nums text-[11px] ${
                              multiCoinSummary.verdict === 'robust'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : multiCoinSummary.verdict === 'mixed'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            ({multiCoinSummary.profitableCount}/{multiCoinSummary.evaluatedCount})
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={resultTab === 'rules'}
                        onClick={() => setResultTab('rules')}
                        className={`inline-flex items-center shrink-0 h-11 lg:h-10 px-2.5 lg:px-0 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer active:bg-slate-100/70 dark:active:bg-slate-800/50 lg:active:bg-transparent ${
                          resultTab === 'rules'
                            ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {t(lang, 'strategyRules')}
                      </button>
                    </div>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute right-0 top-0 bottom-px z-20 w-7 bg-gradient-to-l from-white dark:from-[#111824] to-transparent lg:hidden"
                    />
                  </div>

                  {resultTab !== 'trades' &&
                    resultTab !== 'rules' &&
                    resultTab !== 'multicoin' &&
                    regimeSnapshot.current && (
                      <div className="px-3.5 py-2 lg:px-0 lg:pr-4 lg:py-0 border-t border-slate-200/80 dark:border-slate-800/80 lg:border-t-0 bg-slate-50/60 dark:bg-[#0D131D]/50 lg:bg-transparent shrink-0">
                        <button
                          type="button"
                          onClick={() => setResultTab('regime')}
                          className="w-full lg:w-auto flex items-center justify-between lg:justify-end gap-2 text-xs lg:text-[11px] font-mono tabular-nums text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                          title={regimeSnapshot.current.guidance}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <span className="shrink-0">Now:</span>
                            <span
                              className={`inline-flex items-center gap-1 font-semibold truncate ${getRegimeColorClass(
                                regimeSnapshot.current.regime
                              )}`}
                            >
                              {renderRegimeIcon(regimeSnapshot.current.regime, 'w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0')}
                              <span className="truncate">{regimeSnapshot.current.label}</span>
                            </span>
                          </span>
                          <span className="text-slate-400 dark:text-slate-500 shrink-0">
                            <span className="hidden lg:inline">· </span>
                            ADX {regimeSnapshot.current.adx.toFixed(1)}
                          </span>
                        </button>
                      </div>
                    )}

                  {resultTab === 'trades' && (
                    <div className="px-3.5 py-2 lg:px-0 lg:pr-4 lg:py-0 border-t border-slate-200/80 dark:border-slate-800/80 lg:border-t-0 bg-slate-50/60 dark:bg-[#0D131D]/50 lg:bg-transparent shrink-0">
                      <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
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
                    </div>
                  )}

                  {resultTab === 'rules' && (
                    <div className="px-3.5 py-2 lg:px-0 lg:pr-4 lg:py-0 border-t border-slate-200/80 dark:border-slate-800/80 lg:border-t-0 bg-slate-50/60 dark:bg-[#0D131D]/50 lg:bg-transparent shrink-0">
                      <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center gap-2 lg:gap-1.5">
                        <button
                          type="button"
                          onClick={handleCopyActiveStrategyJson}
                          className="inline-flex items-center justify-center gap-1.5 lg:gap-1 h-9 lg:h-7 px-3 lg:px-2 text-xs lg:text-[11px] font-medium rounded-md lg:rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] lg:bg-transparent text-slate-700 dark:text-slate-200 lg:text-slate-600 lg:dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {copiedStrategyJson ? (
                            <Check className="w-3.5 h-3.5 lg:w-3 lg:h-3 text-emerald-500 shrink-0" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                          )}
                          <span>{copiedStrategyJson ? t(lang, 'copied') : 'Copy JSON'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openPasteDialog(false)}
                          className="inline-flex items-center justify-center gap-1.5 lg:gap-1 h-9 lg:h-7 px-3 lg:px-2 text-xs lg:text-[11px] font-medium rounded-md lg:rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] lg:bg-transparent text-slate-700 dark:text-slate-200 lg:text-slate-600 lg:dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Code2 className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                          <span>{t(lang, 'editJson')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {resultTab === 'trades' ? (
                  filteredTrades.length === 0 ? (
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
                            <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                              Entry
                            </th>
                            <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                              Exit
                            </th>
                            {leverage > 1 && (
                              <th className="text-right font-medium px-4 py-2 whitespace-nowrap hidden md:table-cell">
                                Liq Price
                              </th>
                            )}
                            <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                              {leverage > 1 ? 'PnL (ROI)' : 'PnL'}
                            </th>
                            <th className="text-left font-medium px-4 py-2 whitespace-nowrap">
                              Reason
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                          {filteredTrades.map((tr) => (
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
                              {leverage > 1 && (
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
                ) : resultTab === 'equity' ? (
                  <div className="p-4">
                    <EquityChart
                      points={result.equityCurve}
                      initialCapital={initialCapital}
                      height={175}
                    />
                  </div>
                ) : resultTab === 'regime' ? (
                  <RegimeBreakdownPanel
                    current={regimeSnapshot.current}
                    analysis={regimeAnalysis}
                    baselineAnalysis={baselineRegimeAnalysis}
                    allowedRegimes={activeAllowedRegimes}
                    onAllowedRegimesChange={handleAllowedRegimesChange}
                    filteredMetrics={result.metrics}
                    baselineMetrics={baselineResult.metrics}
                  />
                ) : resultTab === 'multicoin' ? (
                  <MultiCoinStressPanel
                    activeSymbol={symbol}
                    timeframe={timeframe}
                    candleLimit={candleLimit}
                    summary={multiCoinSummary}
                    running={stressRunning}
                    completedCount={stressCompleted}
                    totalCoins={DEFAULT_SYMBOLS.length}
                    onRunStressTest={handleRunStressTest}
                    onCancelStressTest={handleCancelStressTest}
                    onSelectSymbol={(nextSym) => setSymbol(nextSym)}
                  />
                ) : (
                  <StrategyRulesPanel lang={lang} activeStrategy={activeStrategy} />
                )}
              </div>
            </section>
          </div>
        ) : null}
      </main>

      {/* Dialogs */}
      <PromptDialog
        open={promptDialogOpen}
        onClose={() => setPromptDialogOpen(false)}
        promptText={promptText}
        copiedPrompt={copiedPrompt}
        onCopyPrompt={handleCopyPrompt}
        lang={lang}
      />

      <PasteStrategyDialog
        open={pasteDialogOpen}
        onClose={() => setPasteDialogOpen(false)}
        rawJson={editorRawJson}
        onRawJsonChange={setEditorRawJson}
        validation={validation}
        onApply={handleApplyStrategy}
        onSave={handleSaveToLibrary}
        lang={lang}
      />

      <ReportDialog
        open={reportDialogOpen}
        onClose={() => setReportDialogOpen(false)}
        reportText={aiReportText}
        copiedReport={copiedReport}
        onCopyReport={handleCopyReport}
        lang={lang}
      />

      <LiveTestModal
        open={liveTestModalOpen}
        onClose={() => setLiveTestModalOpen(false)}
        activeStrategy={activeStrategy}
        savedStrategies={savedStrategies}
        defaultSymbol={symbol}
        defaultTimeframe={timeframe}
        defaultCapital={initialCapital}
        defaultFeePct={feePct}
        defaultSlippagePct={slippagePct}
        defaultLeverage={leverage}
        onCreate={handleCreateLiveTest}
        lang={lang}
      />
      <OfflineIndicator />
    </div>
  );
}
