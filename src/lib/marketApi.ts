import type {
  Candle,
  SymbolOption,
  TickerData,
  Timeframe,
} from '../types/trading';

export const DEFAULT_SYMBOLS: SymbolOption[] = [
  { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: 'Bitcoin' },
  { symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT', name: 'Ethereum' },
  { symbol: 'SOLUSDT', base: 'SOL', quote: 'USDT', name: 'Solana' },
  { symbol: 'BNBUSDT', base: 'BNB', quote: 'USDT', name: 'BNB' },
  { symbol: 'XRPUSDT', base: 'XRP', quote: 'USDT', name: 'XRP' },
  { symbol: 'DOGEUSDT', base: 'DOGE', quote: 'USDT', name: 'Dogecoin' },
  { symbol: 'ADAUSDT', base: 'ADA', quote: 'USDT', name: 'Cardano' },
  { symbol: 'AVAXUSDT', base: 'AVAX', quote: 'USDT', name: 'Avalanche' },
  { symbol: 'LINKUSDT', base: 'LINK', quote: 'USDT', name: 'Chainlink' },
  { symbol: 'SUIUSDT', base: 'SUI', quote: 'USDT', name: 'Sui' },
];

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const CANDLE_RANGES = [200, 500, 1000, 2000, 5000] as const;

export function formatDurationMs(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000));
  if (totalSeconds === 0) return '0s';

  const YEAR_SEC = 365 * 86_400;
  const MONTH_SEC = 30 * 86_400;
  const DAY_SEC = 86_400;
  const HOUR_SEC = 3_600;
  const MIN_SEC = 60;

  let rem = totalSeconds;
  const years = Math.floor(rem / YEAR_SEC);
  rem %= YEAR_SEC;
  const months = Math.floor(rem / MONTH_SEC);
  rem %= MONTH_SEC;
  const days = Math.floor(rem / DAY_SEC);
  rem %= DAY_SEC;
  const hours = Math.floor(rem / HOUR_SEC);
  rem %= HOUR_SEC;
  const minutes = Math.floor(rem / MIN_SEC);
  rem %= MIN_SEC;
  const seconds = rem;

  const parts: string[] = [];
  if (years > 0) parts.push(`${years}y`);
  if (months > 0) parts.push(`${months}mo`);
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0) parts.push(`${seconds}s`);

  return parts.length > 0 ? parts.join(' ') : '0s';
}

export function formatCandleDuration(candleCount: number, timeframe: Timeframe): string {
  if (!Number.isFinite(candleCount) || candleCount <= 0) return '0s';
  return formatDurationMs(candleCount * getIntervalMs(timeframe));
}

export interface KlinesResponse {
  symbol: string;
  interval: Timeframe;
  source: string;
  capped?: boolean;
  candles: Candle[];
}

async function readJsonSafe<T>(res: Response, label: string): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  let parsed: unknown = null;
  if (trimmed && !trimmed.startsWith('<')) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errMsg =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `${label} HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  if (parsed === null) {
    throw new Error(
      `${label} returned an invalid response (server may be restarting). Please retry.`
    );
  }

  return parsed as T;
}

export async function fetchMarketKlines(
  symbol: string,
  interval: Timeframe,
  limit = 1000,
  signal?: AbortSignal
): Promise<KlinesResponse> {
  const safeLimit = Math.min(5000, Math.max(20, Math.floor(limit)));
  const params = new URLSearchParams({
    symbol,
    interval,
    limit: String(safeLimit),
  });

  const res = await fetch(`/api/market/klines?${params.toString()}`, { signal });
  return readJsonSafe<KlinesResponse>(res, 'Market API');
}

export async function fetchMarketTicker(symbol: string): Promise<TickerData> {
  const res = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(symbol)}`);
  return readJsonSafe<TickerData>(res, 'Ticker API');
}

export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1000) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }
  return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

export function formatUsd(value: number, showSign = false): string {
  if (!Number.isFinite(value)) return '$0.00';
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  const absStr = Math.abs(normalized).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (normalized < 0) return `-$${absStr}`;
  if (showSign && normalized > 0) return `+$${absStr}`;
  return `$${absStr}`;
}

export function formatPct(value: number, showSign = true): string {
  if (!Number.isFinite(value)) return '0.00%';
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  const sign = showSign && normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(2)}%`;
}

export function formatTimestamp(ms: number, includeDate = true): string {
  const d = new Date(ms);
  if (!includeDate) {
    return d.toLocaleTimeString('en-US', {
      hour12: true,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function getIntervalMs(tf: Timeframe): number {
  const map: Record<Timeframe, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '1h': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
  };
  return map[tf];
}
