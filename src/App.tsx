import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Code2,
  Compass,
  Copy,
  Eye,
  Menu,
  Moon,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppLang,
  AppView,
  Candle,
  LiveTestSession,
  SavedStrategy,
  StrategyConfig,
  Timeframe,
} from './types/trading';
import { buildAiStrategyPrompt, getPresetSavedStrategies } from './lib/strategyPrompt';
import { parseAndValidateStrategy } from './lib/strategyParser';
import { runBacktest } from './lib/backtestEngine';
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
import { SavedStrategiesBar, StrategyRulesPanel } from './components/StrategyLibrarySection';
import { LiveTestView } from './components/LiveTestView';
import { LiveTestModal } from './components/LiveTestModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { t } from './lib/i18n';

const STORAGE_KEYS = {
  SAVED_STRATEGIES: 'paperpulse_saved_strategies_v1',
  ACTIVE_STRATEGY: 'paperpulse_active_strategy_v1',
  LIVE_TESTS: 'paperpulse_live_tests_v1',
  THEME: 'paperpulse_theme_v1',
};

const HISTORY_LIMITS = [100, 200, 500, 1000];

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
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  const lang: AppLang = 'en';

  const [isDark, setIsDark] = useState<boolean>(() => {
    const stored = localStorage.getItem(STORAGE_KEYS.THEME);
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
  const [symbol, setSymbol] = useState<string>(activeStrategy.symbol || 'BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>(activeStrategy.timeframe || '15m');
  const [limit, setLimit] = useState<number>(500);
  const [initialCapital, setInitialCapital] = useState<number>(100);
  const [feePct, setFeePct] = useState<number>(0.1);
  const [slippagePct, setSlippagePct] = useState<number>(0.05);
  const [tradeFilter, setTradeFilter] = useState<'all' | 'win' | 'loss'>('all');
  const [resultTab, setResultTab] = useState<'trades' | 'equity' | 'rules'>('trades');

  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Clean popovers & dialogs
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptDialogOpen, setPromptDialogOpen] = useState(false);
  const [pasteDialogOpen, setPasteDialogOpen] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [liveTestModalOpen, setLiveTestModalOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [copiedStrategyJson, setCopiedStrategyJson] = useState(false);

  const settingsRef = useRef<HTMLDivElement>(null);

  // Close settings popover on outside click
  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [settingsOpen]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // Sync theme & storage
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(STORAGE_KEYS.THEME, isDark ? 'dark' : 'light');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#0B111A' : '#FFFFFF');
    }
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.SAVED_STRATEGIES, JSON.stringify(savedStrategies));
  }, [savedStrategies]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_STRATEGY, JSON.stringify(activeStrategy));
  }, [activeStrategy]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LIVE_TESTS, JSON.stringify(liveTests));
  }, [liveTests]);

  // Fetch historical candles for Backtest view
  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchMarketKlines(symbol, timeframe, limit);
      setCandles(res.candles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cryptocurrency market data.');
    } finally {
      setLoading(false);
    }
  }, [symbol, timeframe, limit]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Myanmar-reply default AI prompt
  const promptText = useMemo(() => buildAiStrategyPrompt('my'), []);
  const validation = useMemo(() => parseAndValidateStrategy(editorRawJson), [editorRawJson]);

  const result = useMemo(
    () => runBacktest(candles, activeStrategy, { initialCapital, feePct, slippagePct }),
    [candles, activeStrategy, initialCapital, feePct, slippagePct]
  );

  const aiReportText = useMemo(
    () =>
      buildBacktestReportForAi({
        strategy: activeStrategy,
        symbol,
        timeframe,
        candles,
        feePct,
        slippagePct,
        result,
        lang: 'my',
      }),
    [activeStrategy, symbol, timeframe, candles, feePct, slippagePct, result]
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

  const handleSaveToLibrary = (strategy: StrategyConfig, formattedJson: string) => {
    setSavedStrategies((prev) => {
      const existingIdx = prev.findIndex(
        (s) => s.config.name.toLowerCase() === strategy.name.toLowerCase()
      );
      const entry: SavedStrategy = {
        id: existingIdx >= 0 ? prev[existingIdx].id : `user-${Date.now()}`,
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
    candleLimit?: number
  ) => {
    handleApplyStrategy(nextStrategy, formattedJson);
    if (candleLimit) setLimit(candleLimit);
    setView('backtest');
  };

  const isActiveSaved = useMemo(
    () =>
      savedStrategies.some(
        (s) => s.config.name.toLowerCase() === activeStrategy.name.toLowerCase()
      ),
    [savedStrategies, activeStrategy.name]
  );

  const handleCopyPrompt = async () => {
    await copyTextSafe(promptText);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleCopyReport = async () => {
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
    setView('backtest');
  };

  const m = result.metrics;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B111A] text-slate-900 dark:text-slate-100">
      {/* Clean Header: Drawer Menu + Brand on Left, Strategy Actions on Right */}
      <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0F1622] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Open menu"
          >
            <Menu className="w-4 h-4" />
          </button>

          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            PaperPulse
          </span>

          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
            /
          </span>

          <span className="text-xs font-medium text-slate-500 hidden sm:inline whitespace-nowrap">
            {view === 'backtest'
              ? t(lang, 'backtestPage')
              : view === 'finder'
                ? t(lang, 'strategyFinder')
                : t(lang, 'liveTestPage')}
          </span>
        </div>

        {/* Clean Action Controls */}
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
      </header>

      {/* Slide-Over Navigation Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/60"
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-64 max-w-[80vw] h-full bg-white dark:bg-[#0F1622] border-r border-slate-200 dark:border-slate-800 flex flex-col"
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-base font-bold tracking-tight">PaperPulse</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 p-3 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setView('finder');
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                  view === 'finder'
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Compass className="w-4 h-4" />
                  {t(lang, 'strategyFinder')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('backtest');
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                  view === 'backtest'
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <BarChart3 className="w-4 h-4" />
                  {t(lang, 'backtestPage')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('live');
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                  view === 'live'
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Activity className="w-4 h-4" />
                  {t(lang, 'liveTestPage')}
                </span>
                {runningLiveCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {runningLiveCount}
                  </span>
                )}
              </button>

            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-5 space-y-6">
        {view === 'finder' ? (
          <StrategyFinderView
            lang={lang}
            defaultSymbol={symbol}
            defaultTimeframe={timeframe}
            limit={limit}
            initialCapital={initialCapital}
            feePct={feePct}
            onFeePctChange={setFeePct}
            slippagePct={slippagePct}
            onSlippagePctChange={setSlippagePct}
            onApplyAndBacktest={handleApplyAndBacktest}
            onSaveStrategy={handleSaveToLibrary}
          />
        ) : view === 'live' ? (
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
        ) : (
          <div className="space-y-3">
            {/* UNIFIED BACKTEST WORKBENCH */}
            <section className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111824] overflow-hidden">
              {/* Row 1: Active Strategy Identity & Primary Actions */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {activeStrategy.name}
                      </span>
                      <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        <span
                          className={
                            activeStrategy.side === 'long'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-rose-600 dark:text-rose-400 font-semibold'
                          }
                        >
                          {activeStrategy.side.toUpperCase()}
                        </span>
                        {activeStrategy.risk.stopLossPct !== undefined
                          ? ` · SL ${activeStrategy.risk.stopLossPct}%`
                          : ''}
                        {activeStrategy.risk.takeProfitPct !== undefined
                          ? ` · TP ${activeStrategy.risk.takeProfitPct}%`
                          : activeStrategy.risk.trailingStopPct !== undefined
                            ? ` · TS ${activeStrategy.risk.trailingStopPct}%`
                            : ''}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleSaveToLibrary(activeStrategy, JSON.stringify(activeStrategy, null, 2))
                    }
                    className={`inline-flex items-center justify-center h-7 w-7 rounded-md border transition-colors shrink-0 cursor-pointer ${
                      isActiveSaved
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={isActiveSaved ? t(lang, 'savedLabel') : t(lang, 'saveLibrary')}
                    aria-label={isActiveSaved ? t(lang, 'savedLabel') : t(lang, 'saveLibrary')}
                  >
                    {isActiveSaved ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <BookmarkPlus className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {/* Split Copy AI Prompt | View Prompt */}
                  <div className="inline-flex items-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] overflow-hidden shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyPrompt}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedPrompt ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      )}
                      <span>{copiedPrompt ? t(lang, 'copied') : t(lang, 'copyPrompt')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPromptDialogOpen(true)}
                      className="h-8 px-2 border-l border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title={t(lang, 'viewPrompt')}
                      aria-label={t(lang, 'viewPrompt')}
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Primary CTA: Paste Strategy */}
                  <button
                    type="button"
                    onClick={() => openPasteDialog(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
                    <span>{t(lang, 'pasteStrategy')}</span>
                  </button>

                  {/* Outlined Live Test */}
                  <button
                    type="button"
                    onClick={() => setLiveTestModalOpen(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#162032] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-emerald-500 fill-current shrink-0" />
                    <span>{t(lang, 'liveTestPage')}</span>
                  </button>
                </div>
              </div>

              {/* Row 2: Compact Market & Backtest Controls */}
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131D]/60 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value)}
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
                        onClick={() => setTimeframe(tf)}
                        className={`px-2.5 h-full text-xs font-mono font-medium rounded transition-colors cursor-pointer ${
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

                <div className="flex items-center gap-2">
                  {/* Settings Popover */}
                  <div className="relative" ref={settingsRef}>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen((o) => !o)}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-mono text-slate-600 dark:text-slate-300 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                      <span className="hidden sm:inline">
                        {initialCapital >= 1000
                          ? `$${(initialCapital / 1000).toFixed(initialCapital % 1000 === 0 ? 0 : 1)}k`
                          : `$${initialCapital}`}{' '}
                        · {limit}
                      </span>
                    </button>

                    {settingsOpen && (
                      <div className="absolute right-0 mt-2 w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C2B] shadow-xl p-3.5 space-y-3 z-30">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500">
                            {t(lang, 'candles')}
                          </label>
                          <div className="grid grid-cols-4 gap-1">
                            {HISTORY_LIMITS.map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setLimit(n)}
                                className={`py-1.5 text-xs font-mono rounded border transition-colors cursor-pointer ${
                                  limit === n
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500 whitespace-nowrap">
                              Capital ($)
                            </label>
                            <input
                              type="number"
                              min={10}
                              step={50}
                              value={initialCapital}
                              onChange={(e) =>
                                setInitialCapital(Math.max(10, Number(e.target.value) || 100))
                              }
                              className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500 whitespace-nowrap">
                              {t(lang, 'fee')}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={2}
                              step={0.05}
                              value={feePct}
                              onChange={(e) =>
                                setFeePct(Math.max(0, Math.min(2, Number(e.target.value) || 0)))
                              }
                              className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500 whitespace-nowrap">
                              Slip (%)
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step={0.01}
                              value={slippagePct}
                              onChange={(e) =>
                                setSlippagePct(
                                  Math.max(0, Math.min(1, Number(e.target.value) || 0))
                                )
                              }
                              className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            loadHistory();
                            setSettingsOpen(false);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 h-8 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Split Copy Backtest Result Control */}
                  <div className="inline-flex items-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] overflow-hidden">
                    <button
                      type="button"
                      onClick={handleCopyReport}
                      disabled={candles.length === 0}
                      className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {copiedReport ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      )}
                      {copiedReport ? t(lang, 'copiedBacktestResult') : t(lang, 'copyBacktestResult')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportDialogOpen(true)}
                      disabled={candles.length === 0}
                      className="h-8 px-2.5 border-l border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                      title={t(lang, 'previewAiReport')}
                      aria-label={t(lang, 'previewAiReport')}
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  </div>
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
                  </div>
                </div>
              </div>

              {/* Candlestick Chart */}
              <div className="border-b border-slate-200 dark:border-slate-800">
                {loading && candles.length === 0 ? (
                  <div className="h-[420px] flex items-center justify-center text-xs text-slate-500">
                    Loading {symbol} {timeframe} candles...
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

              {/* Tabbed Footer: Trade Ledger | Equity Curve | Rules */}
              <div>
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setResultTab('trades')}
                      className={`text-xs font-semibold pb-0.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                        resultTab === 'trades'
                          ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {t(lang, 'tradeHistory')} ({result.trades.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setResultTab('equity')}
                      className={`text-xs font-semibold pb-0.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                        resultTab === 'equity'
                          ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {t(lang, 'equityCurve')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResultTab('rules')}
                      className={`text-xs font-semibold pb-0.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                        resultTab === 'rules'
                          ? 'border-blue-500 text-slate-900 dark:text-slate-100'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {t(lang, 'strategyRules')}
                    </button>
                  </div>

                  {resultTab === 'trades' && (
                    <div className="flex items-center gap-0.5 p-0.5 rounded bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800">
                      {(['all', 'win', 'loss'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTradeFilter(f)}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded capitalize transition-colors cursor-pointer ${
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

                  {resultTab === 'rules' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyActiveStrategyJson}
                        className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {copiedStrategyJson ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedStrategyJson ? t(lang, 'copied') : 'Copy JSON'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openPasteDialog(false)}
                        className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Code2 className="w-3 h-3" />
                        <span>{t(lang, 'editJson')}</span>
                      </button>
                    </div>
                  )}
                </div>

                {resultTab === 'trades' ? (
                  filteredTrades.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {t(lang, 'noTradesYet')}
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-[#0D131D] text-slate-500 border-b border-slate-200 dark:border-slate-800">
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
                            <th className="text-right font-medium px-4 py-2 whitespace-nowrap">
                              PnL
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
                              <td className="px-4 py-2 text-left font-sans text-slate-500 whitespace-nowrap">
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
                ) : (
                  <StrategyRulesPanel lang={lang} activeStrategy={activeStrategy} />
                )}
              </div>
            </section>

            {/* Compact Saved Strategies Library */}
            <SavedStrategiesBar
              lang={lang}
              activeStrategy={activeStrategy}
              savedStrategies={savedStrategies}
              onSelectStrategy={handleApplyStrategy}
              onSaveStrategy={handleSaveToLibrary}
              onDeleteSaved={handleDeleteSaved}
            />
          </div>
        )}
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
        onCreate={handleCreateLiveTest}
        lang={lang}
      />
      <OfflineIndicator />
    </div>
  );
}
