import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Strict allowlist of supported trading symbols to prevent SSRF / invalid upstream calls
interface SymbolMeta {
  symbol: string;
  base: string;
  quote: string;
  name: string;
  coinbasePair?: string;
  krakenPair?: string;
}

const SUPPORTED_SYMBOLS: SymbolMeta[] = [
  { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: 'Bitcoin', coinbasePair: 'BTC-USD', krakenPair: 'XBTUSD' },
  { symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT', name: 'Ethereum', coinbasePair: 'ETH-USD', krakenPair: 'ETHUSD' },
  { symbol: 'SOLUSDT', base: 'SOL', quote: 'USDT', name: 'Solana', coinbasePair: 'SOL-USD', krakenPair: 'SOLUSD' },
  { symbol: 'BNBUSDT', base: 'BNB', quote: 'USDT', name: 'BNB' },
  { symbol: 'XRPUSDT', base: 'XRP', quote: 'USDT', name: 'XRP', coinbasePair: 'XRP-USD', krakenPair: 'XRPUSD' },
  { symbol: 'DOGEUSDT', base: 'DOGE', quote: 'USDT', name: 'Dogecoin', coinbasePair: 'DOGE-USD', krakenPair: 'XDGUSD' },
  { symbol: 'ADAUSDT', base: 'ADA', quote: 'USDT', name: 'Cardano', coinbasePair: 'ADA-USD', krakenPair: 'ADAUSD' },
  { symbol: 'AVAXUSDT', base: 'AVAX', quote: 'USDT', name: 'Avalanche', coinbasePair: 'AVAX-USD', krakenPair: 'AVAXUSD' },
  { symbol: 'LINKUSDT', base: 'LINK', quote: 'USDT', name: 'Chainlink', coinbasePair: 'LINK-USD', krakenPair: 'LINKUSD' },
  { symbol: 'SUIUSDT', base: 'SUI', quote: 'USDT', name: 'Sui', coinbasePair: 'SUI-USD', krakenPair: 'SUIUSD' },
];

const SYMBOL_MAP = new Map<string, SymbolMeta>(SUPPORTED_SYMBOLS.map((s) => [s.symbol, s]));

const INTERVAL_TO_SECONDS: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

const INTERVAL_TO_COINBASE_GRANULARITY: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 21600, // Coinbase supports 6h closest if 4h unavailable, handled via aggregation or Kraken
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

interface Candle {
  time: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface TickerData {
  symbol: string;
  price: number;
  priceChangePct24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  source: string;
  timestamp: number;
}

// Simple short-lived cache to stay well under public API rate limits
const klineCache = new Map<string, { expires: number; candles: Candle[]; source: string }>();
const tickerCache = new Map<string, { expires: number; data: TickerData }>();

async function fetchJsonWithTimeout(url: string, timeoutMs = 7000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PaperPulse/1.0' },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchKlinesFromBinanceVision(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
  const raw = (await fetchJsonWithTimeout(url)) as unknown[][];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Empty klines from Binance Vision');
  }
  return raw.map((row) => ({
    time: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

async function fetchKlinesFromKraken(meta: SymbolMeta, interval: string, limit: number): Promise<Candle[]> {
  if (!meta.krakenPair) {
    throw new Error(`Kraken pair unavailable for ${meta.symbol}`);
  }
  const krakenInterval = INTERVAL_TO_KRAKEN[interval] ?? 15;
  const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(meta.krakenPair)}&interval=${krakenInterval}`;
  const raw = (await fetchJsonWithTimeout(url)) as { error?: string[]; result?: Record<string, unknown> };
  if (raw.error && raw.error.length > 0) {
    throw new Error(raw.error.join(', '));
  }
  const result = raw.result ?? {};
  const pairKey = Object.keys(result).find((k) => k !== 'last');
  if (!pairKey || !Array.isArray(result[pairKey])) {
    throw new Error('Empty klines from Kraken');
  }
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

async function fetchKlinesFromCoinbase(meta: SymbolMeta, interval: string, limit: number): Promise<Candle[]> {
  if (!meta.coinbasePair) {
    throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  }
  const granularity = INTERVAL_TO_COINBASE_GRANULARITY[interval] ?? 900;
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(meta.coinbasePair)}/candles?granularity=${granularity}`;
  const raw = (await fetchJsonWithTimeout(url)) as number[][];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Empty klines from Coinbase');
  }
  // Coinbase returns [time_s, low, high, open, close, volume] newest first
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

async function fetchTickerFromBinanceVision(symbol: string): Promise<TickerData> {
  const url = `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`;
  const raw = (await fetchJsonWithTimeout(url)) as Record<string, string>;
  const price = Number(raw.lastPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Invalid ticker from Binance Vision');
  }
  return {
    symbol,
    price,
    priceChangePct24h: Number(raw.priceChangePercent) || 0,
    high24h: Number(raw.highPrice) || price,
    low24h: Number(raw.lowPrice) || price,
    volume24h: Number(raw.quoteVolume) || 0,
    source: 'Binance Public Data',
    timestamp: Date.now(),
  };
}

async function fetchTickerFromCoinbase(meta: SymbolMeta): Promise<TickerData> {
  if (!meta.coinbasePair) {
    throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  }
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(meta.coinbasePair)}/stats`;
  const raw = (await fetchJsonWithTimeout(url)) as Record<string, string>;
  const price = Number(raw.last);
  const open = Number(raw.open) || price;
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Invalid ticker from Coinbase');
  }
  return {
    symbol: meta.symbol,
    price,
    priceChangePct24h: open > 0 ? ((price - open) / open) * 100 : 0,
    high24h: Number(raw.high) || price,
    low24h: Number(raw.low) || price,
    volume24h: (Number(raw.volume) || 0) * price,
    source: 'Coinbase Public Data',
    timestamp: Date.now(),
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // List curated crypto trading pairs
  app.get('/api/market/symbols', (_req, res) => {
    res.json({
      symbols: SUPPORTED_SYMBOLS.map(({ symbol, base, quote, name }) => ({
        symbol,
        base,
        quote,
        name,
      })),
    });
  });

  // Historical & recent OHLCV candlesticks
  app.get('/api/market/klines', async (req, res) => {
    const symbolParam = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
    const intervalParam = String(req.query.interval ?? '15m').toLowerCase();
    const limitNum = Math.min(Math.max(Number(req.query.limit ?? 300) || 300, 50), 1000);

    const meta = SYMBOL_MAP.get(symbolParam);
    if (!meta) {
      res.status(400).json({ error: 'Unsupported symbol' });
      return;
    }
    if (!INTERVAL_TO_SECONDS[intervalParam]) {
      res.status(400).json({ error: 'Unsupported interval' });
      return;
    }

    const cacheKey = `${meta.symbol}_${intervalParam}_${limitNum}`;
    const cached = klineCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      res.json({
        symbol: meta.symbol,
        interval: intervalParam,
        source: cached.source,
        candles: cached.candles,
      });
      return;
    }

    const ttlMs = intervalParam === '1m' ? 3000 : 8000;

    try {
      let candles: Candle[];
      let source = 'Binance Public Data';
      try {
        candles = await fetchKlinesFromBinanceVision(meta.symbol, intervalParam, limitNum);
      } catch {
        try {
          candles = await fetchKlinesFromKraken(meta, intervalParam, limitNum);
          source = 'Kraken Public Data';
        } catch {
          candles = await fetchKlinesFromCoinbase(meta, intervalParam, limitNum);
          source = 'Coinbase Public Data';
        }
      }

      klineCache.set(cacheKey, { expires: Date.now() + ttlMs, candles, source });
      res.json({
        symbol: meta.symbol,
        interval: intervalParam,
        source,
        candles,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch market data';
      res.status(502).json({ error: `Unable to load cryptocurrency market data: ${message}` });
    }
  });

  // Live 24h ticker + current market price
  app.get('/api/market/ticker', async (req, res) => {
    const symbolParam = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
    const meta = SYMBOL_MAP.get(symbolParam);
    if (!meta) {
      res.status(400).json({ error: 'Unsupported symbol' });
      return;
    }

    const cached = tickerCache.get(meta.symbol);
    if (cached && cached.expires > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      let data: TickerData;
      try {
        data = await fetchTickerFromBinanceVision(meta.symbol);
      } catch {
        data = await fetchTickerFromCoinbase(meta);
      }
      tickerCache.set(meta.symbol, { expires: Date.now() + 1500, data });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch ticker';
      res.status(502).json({ error: `Unable to load live price: ${message}` });
    }
  });

  // Never allow unmatched /api/* routes to fall through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Express JSON error guard for malformed request bodies or unexpected middleware errors
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : 'Unexpected server error';
      res.status(500).json({ error: msg });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PaperPulse server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
