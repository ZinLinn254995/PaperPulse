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

const MAX_RANGE_CANDLES = 5000;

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

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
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

async function fetchBinanceBatch(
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
  if (!Array.isArray(raw)) throw new Error('Invalid klines from Binance Vision');
  return raw.map((row) => ({
    time: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

async function fetchFromBinanceVision(
  symbol: string,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<{ candles: Candle[]; capped: boolean }> {
  if (startTime === undefined && limit <= 1000) {
    const batch = await fetchBinanceBatch(symbol, interval, limit);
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
    effectiveStart = resolvedEnd - (requestedLimit + 2) * intervalMs;
  }

  const chunkSpanMs = 1000 * intervalMs;
  const totalChunks = Math.max(
    1,
    Math.min(5, Math.ceil((resolvedEnd - effectiveStart) / chunkSpanMs))
  );

  const chunkPromises: Promise<Candle[]>[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const chunkStart = effectiveStart + i * chunkSpanMs;
    const chunkEnd = Math.min(resolvedEnd, chunkStart + chunkSpanMs - 1);
    if (chunkStart > resolvedEnd) break;
    chunkPromises.push(fetchBinanceBatch(symbol, interval, 1000, chunkStart, chunkEnd));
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

  if (merged.length === 0) throw new Error('Empty klines from Binance Vision');
  return { candles: merged, capped };
}

async function fetchFromKraken(
  meta: SymbolMeta,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<Candle[]> {
  if (!meta.krakenPair) throw new Error(`Kraken pair unavailable for ${meta.symbol}`);
  const krakenInterval = INTERVAL_TO_KRAKEN[interval] ?? 15;
  let url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(
    meta.krakenPair
  )}&interval=${krakenInterval}`;
  if (startTime !== undefined) url += `&since=${Math.floor(startTime / 1000)}`;
  const raw = (await fetchJsonWithTimeout(url)) as {
    error?: string[];
    result?: Record<string, unknown>;
  };
  if (raw.error && raw.error.length > 0) throw new Error(raw.error.join(', '));
  const result = raw.result ?? {};
  const pairKey = Object.keys(result).find((k) => k !== 'last');
  if (!pairKey || !Array.isArray(result[pairKey])) throw new Error('Empty klines from Kraken');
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
      (c) =>
        (startTime === undefined || c.time >= startTime) &&
        (endTime === undefined || c.time <= endTime)
    );
    if (filtered.length > 0) candles = filtered;
  }
  return candles.slice(-(startTime !== undefined ? MAX_RANGE_CANDLES : limit));
}

async function fetchFromCoinbase(
  meta: SymbolMeta,
  interval: string,
  limit: number,
  startTime?: number,
  endTime?: number
): Promise<Candle[]> {
  if (!meta.coinbasePair) throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  const granularity = INTERVAL_TO_COINBASE_GRANULARITY[interval] ?? 900;
  let url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
    meta.coinbasePair
  )}/candles?granularity=${granularity}`;
  if (startTime !== undefined && endTime !== undefined) {
    const maxSpanMs = 300 * granularity * 1000;
    const clampedStart = Math.max(startTime, endTime - maxSpanMs);
    url += `&start=${encodeURIComponent(
      new Date(clampedStart).toISOString()
    )}&end=${encodeURIComponent(new Date(endTime).toISOString())}`;
  }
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
  const limitNum = Math.min(
    Math.max(Number(queryValue(req.query?.limit, '300')) || 300, 50),
    MAX_RANGE_CANDLES
  );

  const rawStartStr = queryValue(req.query?.startTime, '');
  const rawEndStr = queryValue(req.query?.endTime, '');
  const rawStart = rawStartStr ? Number(rawStartStr) : undefined;
  const rawEnd = rawEndStr ? Number(rawEndStr) : undefined;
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

  try {
    let candles: Candle[];
    let capped = false;
    let source = 'Binance Public Data';
    try {
      const fetched = await fetchFromBinanceVision(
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
        candles = await fetchFromKraken(
          meta,
          intervalParam,
          limitNum,
          startTime,
          hasDateRange ? endTime : undefined
        );
        source = 'Kraken Public Data';
      } catch {
        candles = await fetchFromCoinbase(
          meta,
          intervalParam,
          limitNum,
          startTime,
          hasDateRange ? endTime : undefined
        );
        source = 'Coinbase Public Data';
      }
    }

    const sMaxAge = intervalParam === '1m' ? 3 : hasDateRange ? 15 : 8;
    res.setHeader(
      'Cache-Control',
      `public, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`
    );
    res.status(200).json({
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
}
