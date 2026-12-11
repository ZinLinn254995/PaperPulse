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
const MAX_RANGE_CANDLES = 5000;
const MAX_KLINE_CACHE_ENTRIES = 200;
const MAX_TICKER_CACHE_ENTRIES = 50;
const klineCache = new Map<
  string,
  { expires: number; candles: Candle[]; source: string; capped: boolean }
>();
const tickerCache = new Map<string, { expires: number; data: TickerData }>();

function pruneCache<T extends { expires: number }>(cache: Map<string, T>, maxEntries: number): void {
  if (cache.size < maxEntries) return;
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (entry.expires <= now) {
      cache.delete(key);
    }
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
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

async function fetchBinanceKlineBatch(
  symbol: string,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<Candle[]> {
  let url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(
    symbol
  )}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
  if (startTime !== undefined) url += `&startTime=${Math.floor(startTime)}`;
  if (endTime !== undefined) url += `&endTime=${Math.floor(endTime)}`;
  const raw = (await fetchJsonWithTimeout(url)) as unknown[][];
  if (!Array.isArray(raw)) {
    throw new Error('Invalid klines from Binance Vision');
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

async function fetchKlinesFromBinanceVision(
  symbol: string,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<{ candles: Candle[]; capped: boolean }> {
  if (startTime === undefined && limit <= 1000) {
    const batch = await fetchBinanceKlineBatch(symbol, interval, limit);
    if (batch.length === 0) throw new Error('Empty klines from Binance Vision');
    return { candles: batch, capped: false };
  }

  const intervalMs = (INTERVAL_TO_SECONDS[interval] ?? 900) * 1000;
  const resolvedEnd = Math.min(Date.now(), endTime ?? Date.now());
  const requestedLimit = Math.min(MAX_RANGE_CANDLES, Math.max(50, limit));

  let effectiveStart: number;
  let capped = false;
  if (startTime !== undefined) {
    const maxSpanMs = MAX_RANGE_CANDLES * intervalMs;
    capped = resolvedEnd - startTime > maxSpanMs;
    effectiveStart = capped ? resolvedEnd - maxSpanMs : startTime;
  } else {
    // Request slight extra buffer (+2 bars) to ensure exact requestedLimit even around open bar boundary
    effectiveStart = resolvedEnd - (requestedLimit + 2) * intervalMs;
  }

  const chunkSpanMs = 1000 * intervalMs;
  const maxChunks = Math.ceil(MAX_RANGE_CANDLES / 1000) + 1;
  const totalChunks = Math.max(
    1,
    Math.min(maxChunks, Math.ceil((resolvedEnd - effectiveStart) / chunkSpanMs))
  );

  // Anchor chunks backward from resolvedEnd so the newest live candles are never dropped
  const chunkPromises: Promise<Candle[]>[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const chunkEnd = resolvedEnd - i * chunkSpanMs;
    const chunkStart = Math.max(effectiveStart, chunkEnd - chunkSpanMs + 1);
    if (chunkEnd < effectiveStart) break;
    chunkPromises.push(fetchBinanceKlineBatch(symbol, interval, 1000, chunkStart, chunkEnd));
  }

  const batches = await Promise.all(chunkPromises);
  const byTime = new Map<number, Candle>();
  for (const batch of batches) {
    for (const c of batch) {
      if (c.time >= effectiveStart && c.time <= resolvedEnd) {
        byTime.set(c.time, c);
      }
    }
  }

  const maxTake = startTime !== undefined ? MAX_RANGE_CANDLES : requestedLimit;
  const merged = Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-maxTake);

  if (merged.length === 0) {
    throw new Error('Empty klines from Binance Vision');
  }
  return { candles: merged, capped };
}

async function fetchKlinesFromKraken(
  meta: SymbolMeta,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<Candle[]> {
  if (!meta.krakenPair) {
    throw new Error(`Kraken pair unavailable for ${meta.symbol}`);
  }
  const krakenInterval = INTERVAL_TO_KRAKEN[interval] ?? 15;
  let url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(
    meta.krakenPair
  )}&interval=${krakenInterval}`;
  if (startTime !== undefined) {
    url += `&since=${Math.floor(startTime / 1000)}`;
  }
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
  let candles = rows.map((row) => ({
    time: Number(row[0]) * 1000,
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[6]),
  }));
  if (startTime !== undefined || endTime !== undefined) {
    const filtered = candles.filter(
      (c) => (startTime === undefined || c.time >= startTime) && (endTime === undefined || c.time <= endTime)
    );
    if (filtered.length > 0) candles = filtered;
  }
  return candles.slice(-(startTime !== undefined ? MAX_RANGE_CANDLES : limit));
}

async function fetchKlinesFromCoinbase(
  meta: SymbolMeta,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<Candle[]> {
  if (!meta.coinbasePair) {
    throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  }
  const granularity = INTERVAL_TO_COINBASE_GRANULARITY[interval] ?? 900;
  let url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
    meta.coinbasePair
  )}/candles?granularity=${granularity}`;
  if (startTime !== undefined && endTime !== undefined) {
    const maxSpanMs = 300 * granularity * 1000;
    const clampedStart = Math.max(startTime, endTime - maxSpanMs);
    url += `&start=${encodeURIComponent(new Date(clampedStart).toISOString())}&end=${encodeURIComponent(
      new Date(endTime).toISOString()
    )}`;
  }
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

  // Historical & recent OHLCV candlesticks (supports limit up to 5,000 bars OR startTime/endTime)
  app.get('/api/market/klines', async (req, res) => {
    const symbolParam = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
    const intervalParam = String(req.query.interval ?? '15m').toLowerCase();
    const limitNum = Math.min(Math.max(Number(req.query.limit ?? 300) || 300, 50), MAX_RANGE_CANDLES);

    const rawStart = req.query.startTime !== undefined ? Number(req.query.startTime) : undefined;
    const rawEnd = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;
    const hasDateRange = rawStart !== undefined && Number.isFinite(rawStart) && rawStart > 0;
    const endTime =
      rawEnd !== undefined && Number.isFinite(rawEnd) && rawEnd > 0
        ? Math.min(Date.now(), rawEnd)
        : Date.now();
    const startTime = hasDateRange ? Math.min(rawStart, endTime - 60_000) : undefined;

    const meta = SYMBOL_MAP.get(symbolParam);
    if (!meta) {
      res.status(400).json({ error: 'Unsupported symbol' });
      return;
    }
    if (!INTERVAL_TO_SECONDS[intervalParam]) {
      res.status(400).json({ error: 'Unsupported interval' });
      return;
    }

    // Bucket range timestamps to 15s for cache hits during rapid switches
    const cacheKey = hasDateRange
      ? `${meta.symbol}_${intervalParam}_${Math.floor((startTime ?? 0) / 15000)}_${Math.floor(endTime / 15000)}`
      : `${meta.symbol}_${intervalParam}_${limitNum}`;

    const cached = klineCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      res.json({
        symbol: meta.symbol,
        interval: intervalParam,
        source: cached.source,
        capped: cached.capped,
        candles: cached.candles,
      });
      return;
    }

    const ttlMs = intervalParam === '1m' ? 3000 : hasDateRange ? 15000 : 8000;

    try {
      let candles: Candle[];
      let capped = false;
      let source = 'Binance Public Data';
      try {
        const fetched = await fetchKlinesFromBinanceVision(
          meta.symbol,
          intervalParam,
          limitNum,
          startTime,
          hasDateRange ? endTime : undefined
        );
        candles = fetched.candles;
        capped = fetched.capped;
      } catch {
        try {
          candles = await fetchKlinesFromKraken(
            meta,
            intervalParam,
            limitNum,
            startTime,
            hasDateRange ? endTime : undefined
          );
          source = 'Kraken Public Data';
        } catch {
          candles = await fetchKlinesFromCoinbase(
            meta,
            intervalParam,
            limitNum,
            startTime,
            hasDateRange ? endTime : undefined
          );
          source = 'Coinbase Public Data';
        }
      }

      pruneCache(klineCache, MAX_KLINE_CACHE_ENTRIES);
      klineCache.set(cacheKey, { expires: Date.now() + ttlMs, candles, source, capped });
      res.json({
        symbol: meta.symbol,
        interval: intervalParam,
        source,
        capped,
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
      pruneCache(tickerCache, MAX_TICKER_CACHE_ENTRIES);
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
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('vite/dist/client/client.mjs')) {
              return code.replace(
                /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
                'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
              );
            }
          },
        },
      ],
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
