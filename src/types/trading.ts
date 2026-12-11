export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface SymbolOption {
  symbol: string;
  base: string;
  quote: string;
  name: string;
}

export interface Candle {
  time: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TickerData {
  symbol: string;
  price: number;
  priceChangePct24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  source: string;
  timestamp: number;
}

export type IndicatorType =
  | 'EMA'
  | 'SMA'
  | 'RSI'
  | 'MACD'
  | 'BB'
  | 'ATR'
  | 'STOCH'
  | 'VWAP'
  | 'DONCHIAN'
  | 'VOL_SMA';

export interface IndicatorSpec {
  id: string;
  type: IndicatorType;
  period?: number;
  fast?: number;
  slow?: number;
  signal?: number;
  stdDev?: number;
  kPeriod?: number;
  dPeriod?: number;
  source?: 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3';
}

export type ComparisonOperator =
  | '>'
  | '<'
  | '>='
  | '<='
  | '=='
  | 'crosses_above'
  | 'crosses_below';

export type Operand = string | number;

export interface StrategyCondition {
  left: Operand;
  operator: ComparisonOperator;
  right: Operand;
}

export interface ConditionGroup {
  logic: 'AND' | 'OR';
  conditions: StrategyCondition[];
}

export interface RiskSettings {
  positionSizePct: number; // 1 to 100
  stopLossPct?: number; // e.g. 2.5 means 2.5%
  takeProfitPct?: number; // e.g. 5.0 means 5.0%
  trailingStopPct?: number; // e.g. 1.5 means 1.5%
  cooldownCandles?: number; // bars to wait after closing a position
}

export type MarketRegimeId = 'bull_trend' | 'bear_trend' | 'ranging' | 'high_vol';

export interface StrategyConfig {
  name: string;
  description?: string;
  symbol?: string;
  timeframe?: Timeframe;
  side: 'long' | 'short';
  allowedRegimes?: MarketRegimeId[];
  indicators: IndicatorSpec[];
  entry: ConditionGroup;
  exit?: ConditionGroup;
  risk: RiskSettings;
}

export interface SavedStrategy {
  id: string;
  config: StrategyConfig;
  rawJson: string;
  updatedAt: number;
  isPreset?: boolean;
}

export type ExitReason =
  | 'Signal'
  | 'Stop Loss'
  | 'Take Profit'
  | 'Trailing Stop'
  | 'Liquidated'
  | 'End of Data'
  | 'Manual Close';

export interface TradeRecord {
  id: string;
  side: 'long' | 'short';
  entryTime: number;
  exitTime: number;
  entryIndex: number;
  exitIndex: number;
  entryPrice: number;
  exitPrice: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  liquidationPrice?: number;
  isOpen?: boolean;
  quantity: number;
  margin?: number;
  leverage?: number;
  notional: number;
  fee: number;
  pnl: number;
  pnlPct: number;
  exitReason: ExitReason;
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  netProfitPct: number;
  buyAndHoldPct: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  avgWinPct: number;
  avgLossPct: number;
  totalFees: number;
  blockedByRegime?: number;
  leverage?: number;
  liquidations?: number;
}

export interface BacktestResult {
  trades: TradeRecord[];
  equityCurve: EquityPoint[];
  metrics: BacktestMetrics;
  indicatorSeries: Record<string, (number | null)[]>;
}

export interface ConditionTrace {
  label: string;
  leftValue: number | null;
  rightValue: number | null;
  operator: ComparisonOperator;
  passed: boolean;
}

export interface OpenPosition {
  id: string;
  side: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  quantity: number;
  notional: number;
  entryFee: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  peakPrice: number; // highest price for long, lowest for short
}

export interface LiveLogEntry {
  id: string;
  time: number;
  type: 'info' | 'entry' | 'exit' | 'risk';
  message: string;
}

export interface LivePaperState {
  isRunning: boolean;
  evalMode: 'tick' | 'candle_close';
  initialCapital: number;
  cashBalance: number;
  feePct: number;
  openPosition: OpenPosition | null;
  trades: TradeRecord[];
  logs: LiveLogEntry[];
  lastProcessedCandleTime: number | null;
  cooldownUntilCandleTime: number | null;
  startedAt: number | null;
}

export type LiveTestStatus = 'running' | 'stopped';

export interface LiveTestSession {
  id: string;
  strategy: StrategyConfig;
  symbol: string;
  timeframe: Timeframe;
  initialCapital: number;
  feePct: number;
  slippagePct?: number;
  leverage?: number;
  startedAt: number;
  stoppedAt?: number;
  status: LiveTestStatus;
}

export interface LiveTestOpenPosition {
  side: 'long' | 'short';
  entryTime: number;
  entryIndex: number;
  entryPrice: number;
  currentPrice: number;
  quantity: number;
  margin: number;
  leverage: number;
  notional: number;
  entryFee: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  trailingStopPrice?: number;
  liquidationPrice?: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export interface LiveTestEvaluation {
  sessionId: string;
  candles: Candle[];
  chartCandles: Candle[];
  chartTrades: TradeRecord[];
  chartIndicatorSeries: Record<string, (number | null)[]>;
  liveStartIndex: number;
  closedTrades: TradeRecord[];
  openPosition: LiveTestOpenPosition | null;
  equityCurve: EquityPoint[];
  currentPrice: number;
  cashBalance: number;
  totalEquity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  netProfit: number;
  netProfitPct: number;
  totalTradesOpened: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  maxDrawdownPct: number;
  totalFees: number;
  liquidations: number;
  leverage: number;
  elapsedMs: number;
  candlesInWindow: number;
  blockedByRegime: number;
  currentRegimeAllowed: boolean;
}

export type AppView = 'backtest' | 'finder' | 'live' | 'saved';
export type AppLang = 'en' | 'my';
