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

const SUPPORTED_SYMBOLS: SymbolMeta[] = [
  { symbol: 'BTCUSDT', coinbasePair: 'BTC-USD' },
  { symbol: 'ETHUSDT', coinbasePair: 'ETH-USD' },
  { symbol: 'SOLUSDT', coinbasePair: 'SOL-USD' },
  { symbol: 'BNBUSDT' },
  { symbol: 'XRPUSDT', coinbasePair: 'XRP-USD' },
  { symbol: 'DOGEUSDT', coinbasePair: 'DOGE-USD' },
  { symbol: 'ADAUSDT', coinbasePair: 'ADA-USD' },
  { symbol: 'AVAXUSDT', coinbasePair: 'AVAX-USD' },
  { symbol: 'LINKUSDT', coinbasePair: 'LINK-USD' },
  { symbol: 'SUIUSDT', coinbasePair: 'SUI-USD' },
];

const SYMBOL_MAP = new Map<string, SymbolMeta>(SUPPORTED_SYMBOLS.map((s) => [s.symbol, s]));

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

async function fetchTickerFromBinanceVision(symbol: string): Promise<TickerData> {
  const url = `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(
    symbol
  )}`;
  const raw = (await fetchJsonWithTimeout(url)) as Record<string, string>;
  const price = Number(raw.lastPrice);
  if (!Number.isFinite(price) || price <= 0) throw new Error('Invalid ticker from Binance Vision');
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
  if (!meta.coinbasePair) throw new Error(`Coinbase pair unavailable for ${meta.symbol}`);
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
    meta.coinbasePair
  )}/stats`;
  const raw = (await fetchJsonWithTimeout(url)) as Record<string, string>;
  const price = Number(raw.last);
  const open = Number(raw.open) || price;
  if (!Number.isFinite(price) || price <= 0) throw new Error('Invalid ticker from Coinbase');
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

function queryValue(val: string | string[] | undefined, fallback: string): string {
  if (Array.isArray(val)) return val[0] ?? fallback;
  return val ?? fallback;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const symbolParam = queryValue(req.query?.symbol, 'BTCUSDT').toUpperCase();
  const meta = SYMBOL_MAP.get(symbolParam);
  if (!meta) {
    res.status(400).json({ error: 'Unsupported symbol' });
    return;
  }

  try {
    let data: TickerData;
    try {
      data = await fetchTickerFromBinanceVision(meta.symbol);
    } catch {
      data = await fetchTickerFromCoinbase(meta);
    }
    res.setHeader('Cache-Control', 'public, s-maxage=1, stale-while-revalidate=3');
    res.status(200).json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch ticker';
    res.status(502).json({ error: `Unable to load live price: ${message}` });
  }
}
