import type { SavedStrategy, StrategyConfig } from '../types/trading';

export function buildAiStrategyPrompt(responseLang: 'en' | 'my' = 'my'): string {
  const langInstruction =
    responseLang === 'my'
      ? 'Explain your strategy briefly in Myanmar (Burmese), then output ONE valid JSON code block that strictly follows the schema below.'
      : 'Explain your strategy briefly in English, then output ONE valid JSON code block that strictly follows the schema below.';

  return `You are a quantitative cryptocurrency trading strategy designer.
I am using the PaperPulse Crypto Paper Trading App, which backtests strategies written in a strict JSON rule format on real historical crypto data.

${langInstruction}

=== PAPERPULSE STRATEGY JSON SCHEMA ===
Return a single JSON object with these exact keys:
{
  "name": "Short Strategy Name",
  "description": "One-sentence summary of the logic",
  "symbol": "BTCUSDT",        // Optional: BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT, DOGEUSDT, ADAUSDT, AVAXUSDT, LINKUSDT, SUIUSDT
  "timeframe": "15m",         // Optional: "1m", "5m", "15m", "1h", "4h", "1d"
  "side": "long",             // Required: "long" or "short"
  "allowedRegimes": ["bull_trend", "ranging"], // Optional NO-TRADE Guard: subset of "bull_trend", "bear_trend", "ranging", "high_vol" (omit to trade all regimes)
  "indicators": [
    // Define every indicator you reference in entry/exit conditions.
    // Supported types & parameters:
    // 1. EMA:      { "id": "ema_fast", "type": "EMA", "period": 9 }
    // 2. SMA:      { "id": "sma_50",   "type": "SMA", "period": 50 }
    // 3. RSI:      { "id": "rsi_14",   "type": "RSI", "period": 14 }
    // 4. MACD:     { "id": "macd",     "type": "MACD", "fast": 12, "slow": 26, "signal": 9 }
    //              -> Reference outputs as "macd.macd", "macd.signal", "macd.histogram"
    // 5. BB:       { "id": "bb",       "type": "BB", "period": 20, "stdDev": 2 }
    //              -> Reference outputs as "bb.upper", "bb.middle", "bb.lower"
    // 6. ATR:      { "id": "atr_14",   "type": "ATR", "period": 14 }
    // 7. STOCH:    { "id": "stoch",    "type": "STOCH", "kPeriod": 14, "dPeriod": 3 }
    //              -> Reference outputs as "stoch.k", "stoch.d"
    // 8. VWAP:     { "id": "vwap",     "type": "VWAP", "period": 20 }
    // 9. DONCHIAN: { "id": "dc",       "type": "DONCHIAN", "period": 20 }
    //              -> Reference outputs as "dc.upper", "dc.middle", "dc.lower"
    // 10. VOL_SMA: { "id": "vol_avg",  "type": "VOL_SMA", "period": 20 }
  ],
  "entry": {
    "logic": "AND",           // "AND" or "OR"
    "conditions": [
      { "left": "ema_fast", "operator": "crosses_above", "right": "ema_slow" }
    ]
  },
  "exit": {                   // Optional if you rely only on Stop Loss / Take Profit
    "logic": "OR",            // "AND" or "OR"
    "conditions": [
      { "left": "ema_fast", "operator": "crosses_below", "right": "ema_slow" }
    ]
  },
  "risk": {
    "positionSizePct": 95,    // 1 to 100 (% of available paper equity per trade)
    "stopLossPct": 2.0,       // Optional: stop loss percentage (e.g. 2.0 = 2%)
    "takeProfitPct": 5.0,     // Optional: take profit percentage (e.g. 5.0 = 5%)
    "trailingStopPct": 1.5,   // Optional: trailing stop percentage from peak price
    "cooldownCandles": 1      // Optional: candles to wait after exit before re-entering
  }
}

=== OPERANDS & OPERATORS ===
- Built-in price/volume operands (use as strings):
  "close", "open", "high", "low", "volume", "prev_close", "candle_change_pct"
- Numbers (use JSON numbers, not strings): e.g. 30, 70, 0, 1.5
- Indicators: use the exact "id" you declared (or "id.field" for MACD, BB, STOCH, DONCHIAN).
- Allowed operators ONLY:
  ">", "<", ">=", "<=", "==", "crosses_above", "crosses_below"

=== STRICT RULES ===
1. Output strictly valid JSON (no comments, no trailing commas) inside a \`\`\`json code fence.
2. Every indicator referenced in "entry" or "exit" MUST be declared in "indicators".
3. Do NOT invent unsupported indicator types or operators.
4. Keep strategies practical so they generate real signals on crypto timeframes.

=== EXAMPLE VALID STRATEGY ===
\`\`\`json
{
  "name": "EMA 9/21 Trend Pullback",
  "description": "Enters long when EMA 9 crosses above EMA 21 with RSI under 68.",
  "symbol": "BTCUSDT",
  "timeframe": "15m",
  "side": "long",
  "indicators": [
    { "id": "ema_fast", "type": "EMA", "period": 9 },
    { "id": "ema_slow", "type": "EMA", "period": 21 },
    { "id": "rsi_14", "type": "RSI", "period": 14 }
  ],
  "entry": {
    "logic": "AND",
    "conditions": [
      { "left": "ema_fast", "operator": "crosses_above", "right": "ema_slow" },
      { "left": "rsi_14", "operator": "<", "right": 68 }
    ]
  },
  "exit": {
    "logic": "OR",
    "conditions": [
      { "left": "ema_fast", "operator": "crosses_below", "right": "ema_slow" },
      { "left": "rsi_14", "operator": ">", "right": 78 }
    ]
  },
  "risk": {
    "positionSizePct": 95,
    "stopLossPct": 2.0,
    "takeProfitPct": 4.5,
    "cooldownCandles": 1
  }
}
\`\`\`

Confirm you understand these rules and ask me what cryptocurrency trading strategy I want you to write!`;
}

export const PRESET_STRATEGIES: StrategyConfig[] = [
  {
    name: 'EMA 9/21 Momentum Cross',
    description: 'Captures short-to-medium trend shifts when EMA 9 crosses above EMA 21 while RSI has room to run.',
    symbol: 'BTCUSDT',
    timeframe: '15m',
    side: 'long',
    indicators: [
      { id: 'ema_9', type: 'EMA', period: 9 },
      { id: 'ema_21', type: 'EMA', period: 21 },
      { id: 'rsi_14', type: 'RSI', period: 14 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'ema_9', operator: 'crosses_above', right: 'ema_21' },
        { left: 'rsi_14', operator: '<', right: 68 },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'ema_9', operator: 'crosses_below', right: 'ema_21' },
        { left: 'rsi_14', operator: '>', right: 78 },
      ],
    },
    risk: {
      positionSizePct: 95,
      stopLossPct: 2.0,
      takeProfitPct: 4.5,
      cooldownCandles: 1,
    },
  },
  {
    name: 'RSI Oversold Reversal',
    description: 'Mean-reversion long entries when RSI recovers back above 32 near the lower Bollinger Band.',
    symbol: 'ETHUSDT',
    timeframe: '15m',
    side: 'long',
    indicators: [
      { id: 'rsi_14', type: 'RSI', period: 14 },
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'rsi_14', operator: 'crosses_above', right: 32 },
        { left: 'close', operator: '<', right: 'bb.middle' },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'rsi_14', operator: '>', right: 66 },
        { left: 'close', operator: '>=', right: 'bb.upper' },
      ],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 2.2,
      takeProfitPct: 3.8,
      cooldownCandles: 2,
    },
  },
  {
    name: 'MACD Histogram Swing',
    description: 'Enters long on positive MACD crossover above the 50 EMA trend filter with a trailing stop.',
    symbol: 'SOLUSDT',
    timeframe: '1h',
    side: 'long',
    indicators: [
      { id: 'macd', type: 'MACD', fast: 12, slow: 26, signal: 9 },
      { id: 'ema_50', type: 'EMA', period: 50 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'macd.macd', operator: 'crosses_above', right: 'macd.signal' },
        { left: 'close', operator: '>', right: 'ema_50' },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'macd.macd', operator: 'crosses_below', right: 'macd.signal' },
      ],
    },
    risk: {
      positionSizePct: 95,
      stopLossPct: 2.5,
      trailingStopPct: 2.0,
      cooldownCandles: 1,
    },
  },
  {
    name: 'Bollinger Squeeze Breakout',
    description: 'Breakout scalper that buys when price breaks above the upper Bollinger Band with above-average volume.',
    symbol: 'BTCUSDT',
    timeframe: '5m',
    side: 'long',
    indicators: [
      { id: 'bb', type: 'BB', period: 20, stdDev: 2 },
      { id: 'vol_avg', type: 'VOL_SMA', period: 20 },
    ],
    entry: {
      logic: 'AND',
      conditions: [
        { left: 'close', operator: 'crosses_above', right: 'bb.upper' },
        { left: 'volume', operator: '>', right: 'vol_avg' },
      ],
    },
    exit: {
      logic: 'OR',
      conditions: [
        { left: 'close', operator: 'crosses_below', right: 'bb.middle' },
      ],
    },
    risk: {
      positionSizePct: 90,
      stopLossPct: 1.5,
      takeProfitPct: 3.5,
      trailingStopPct: 1.2,
      cooldownCandles: 2,
    },
  },
];

export function getPresetSavedStrategies(): SavedStrategy[] {
  return PRESET_STRATEGIES.map((config, idx) => ({
    id: `preset-${idx + 1}`,
    config,
    rawJson: JSON.stringify(config, null, 2),
    updatedAt: 0,
    isPreset: true,
  }));
}
