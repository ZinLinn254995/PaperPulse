interface VercelLikeRequest {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface SymbolMeta {
  symbol: string;
  coinbasePair?: string;
  krakenPair?: string;
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const SUPPORTED_SYMBOLS: SymbolMeta[] = [
  { symbol: 'BTCUSDT', coinbasePair: 'BTC-USD', krakenPair: 'XBTUSD' },
  { symbol: 'ETHUSDT', coinbasePair: 'ETH-USD', krakenPair: 'ETHUSD' },
  { symbol: 'SOLUSDT', coinbasePair: 'SOL-USD', krakenPair: 'SOLUSD' },
  { symbol: 'BNBUSDT' },
  { symbol: 'XRPUSDT', coinbasePair: 'XRP-USD', krakenPair: 'XRPUSD' },
  { symbol: 'DOGEUSDT', coinbasePair: 'DOGE-USD', krakenPair: 'XDGUSD' },
  { symbol: 'ADAUSDT', coinbasePair: 'ADA-USD', krakenPair: 'ADAUSD' },
  { symbol: 'AVAXUSDT', coinbasePair: 'AVAX-USD', krakenPair: 'AVAXUSD' },
  { symbol: 'LINKUSDT', coinbasePair: 'LINK-USD', krakenPair: 'LINKUSD' },
  { symbol: 'SUIUSDT', coinbasePair: 'SUI-USD', krakenPair: 'SUIUSD' },
];

const SYMBOL_MAP = new Map<string, SymbolMeta>(SUPPORTED_SYMBOLS.map((s) => [s.symbol, s]));

const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d']);

const INTERVAL_TO_COINBASE_GRANULARITY: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 21600,
  '1d': 86400,
};

const INTERVAL_TO_KRAKEN: Record<string, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
};

async function fetchJsonWithTimeout(url: string, timeoutMs = 7000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PaperPulse/1.0' },
    });
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromBinanceVision(
  symbol: string,
  interval: string,
  limit: number
): Promise<Candle[]> {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(
    symbol
  )}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
  const raw = (await fetchJsonWithTimeout(url)) as unknown[][];
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Empty klines from Binance Vision');
  return raw.map((row) => ({
    time: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

async function fetchFromKraken(
  meta: SymbolMeta,
  interval: string,
  limit: number
): Promise<Candle[]> {
  if (!meta.krakenPair) throw new Error(`Kraken pair unavailable for ${meta.symbol}`);
  const krakenInterval = INTERVAL_TO_KRAKEN[interval] ?? 15;
  const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(
    meta.krakenPair
  )}&interval=${krakenInterval}`;
  const raw = (await fetchJsonWithTimeout(url)) as {
    error?: string[];
    result?: Record<string, unknown>;
  };
  if (raw.error && raw.error.length > 0) throw new Error(raw.error.join(', '));
  const result = raw.result ?? {};
  const pairKey = Object.keys(result).find((k) => k !== 'last');
  if (!pairKey || !Array.isArray(result[pairKey])) throw new Error('Empty klines from Kraken');
  const rows = result[pairKey] as unknown[][];
  return rows.slice(-limit).map((row) => ({
    time: Number(row[0]) * 1000,
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[6]),
  }));
}

async function fetchFromCoinbase(
  meta: SymbolMeta,
  interval: string,
  limit: number
): Promise<Candle[]> {
  if (!meta.coinbasePair) throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  const granularity = INTERVAL_TO_COINBASE_GRANULARITY[interval] ?? 900;
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
    meta.coinbasePair
  )}/candles?granularity=${granularity}`;
  const raw = (await fetchJsonWithTimeout(url)) as number[][];
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Empty klines from Coinbase');
  return raw
    .slice(0, Math.min(limit, 300))
    .reverse()
    .map((row) => ({
      time: Number(row[0]) * 1000,
      low: Number(row[1]),
      high: Number(row[2]),
      open: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }));
}

function queryValue(val: string | string[] | undefined, fallback: string): string {
  if (Array.isArray(val)) return val[0] ?? fallback;
  return val ?? fallback;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const symbolParam = queryValue(req.query?.symbol, 'BTCUSDT').toUpperCase();
  const intervalParam = queryValue(req.query?.interval, '15m').toLowerCase();
  const limitNum = Math.min(Math.max(Number(queryValue(req.query?.limit, '300')) || 300, 50), 1000);

  const meta = SYMBOL_MAP.get(symbolParam);
  if (!meta) {
    res.status(400).json({ error: 'Unsupported symbol' });
    return;
  }
  if (!ALLOWED_INTERVALS.has(intervalParam)) {
    res.status(400).json({ error: 'Unsupported interval' });
    return;
  }

  try {
    let candles: Candle[];
    let source = 'Binance Public Data';
    try {
      candles = await fetchFromBinanceVision(meta.symbol, intervalParam, limitNum);
    } catch {
      try {
        candles = await fetchFromKraken(meta, intervalParam, limitNum);
        source = 'Kraken Public Data';
      } catch {
        candles = await fetchFromCoinbase(meta, intervalParam, limitNum);
        source = 'Coinbase Public Data';
      }
    }

    const sMaxAge = intervalParam === '1m' ? 3 : 8;
    res.setHeader(
      'Cache-Control',
      `public, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`
    );
    res.status(200).json({
      symbol: meta.symbol,
      interval: intervalParam,
      source,
      candles,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch market data';
    res.status(502).json({ error: `Unable to load cryptocurrency market data: ${message}` });
  }
}
