import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Maximize, Maximize2, Minimize, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Candle, IndicatorSpec, OpenPosition, TradeRecord } from '../types/trading';
import type { IndicatorSeriesMap } from '../lib/indicators';
import { formatPrice, formatTimestamp, formatUsd } from '../lib/marketApi';
import { CustomSelect } from './CustomSelect';

export interface ChartPositionSetup {
  id?: string;
  side: 'long' | 'short';
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  label?: string;
  quantity?: number;
}

export type TradeVisualStyle = 'band' | 'ribbon' | 'glow' | 'wave';

const STYLE_STORAGE_KEY = 'paperpulse_chart_trade_style_v1';

const STYLE_OPTIONS: { id: TradeVisualStyle; label: string }[] = [
  { id: 'band', label: 'Span' },
  { id: 'ribbon', label: 'Cloud' },
  { id: 'glow', label: 'Glow' },
  { id: 'wave', label: 'Wave' },
];

const STYLE_SELECT_OPTIONS = STYLE_OPTIONS.map((opt) => ({
  value: opt.id,
  label: opt.label,
}));

interface CandlestickChartProps {
  candles: Candle[];
  indicators: IndicatorSpec[];
  indicatorSeries: IndicatorSeriesMap;
  trades?: TradeRecord[];
  openPosition?: OpenPosition | null;
  positionSetup?: ChartPositionSetup | null;
  isDark: boolean;
  height?: number;
}

const OVERLAY_COLORS = ['#3B82F6', '#F59E0B', '#A855F7', '#06B6D4', '#EC4899'];

const GREEN = '#10B981';
const RED = '#EF4444';
const BLUE = '#3B82F6';
const ENTRY_GRAY = '#64748B';

interface OverlayLine {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
  values: (number | null)[];
}

interface TradeVisualItem {
  id: string;
  kind: 'closed' | 'open' | 'setup';
  side: 'long' | 'short';
  entryIdx: number;
  exitIdx: number;
  entryPrice: number;
  exitPrice?: number;
  stopPrice?: number;
  targetPrice?: number;
  pnl?: number;
  pnlPct?: number;
  quantity?: number;
  exitReason?: string;
  label?: string;
}

interface YRange {
  min: number;
  max: number;
}

type DragMode = 'none' | 'pan' | 'scaleY' | 'scaleX';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function loadStoredStyle(): TradeVisualStyle {
  try {
    const val = localStorage.getItem(STYLE_STORAGE_KEY);
    if (val === 'band' || val === 'ribbon' || val === 'glow' || val === 'wave') {
      return val;
    }
  } catch {
    // ignore storage failures
  }
  return 'band';
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  indicators,
  indicatorSeries,
  trades = [],
  openPosition = null,
  positionSetup = null,
  isDark,
  height = 420,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ width: 800, height });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [barsVisible, setBarsVisible] = useState<number>(92);
  const [rightIdx, setRightIdx] = useState<number>(100);
  const [yAuto, setYAuto] = useState<boolean>(true);
  const [manualYRange, setManualYRange] = useState<YRange | null>(null);
  const [showTrades, setShowTrades] = useState<boolean>(true);
  const [visualStyle, setVisualStyle] = useState<TradeVisualStyle>(() => loadStoredStyle());

  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [hoveredTradeId, setHoveredTradeId] = useState<string | null>(null);
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');

  const handleSelectStyle = (next: TradeVisualStyle) => {
    setVisualStyle(next);
    setShowTrades(true);
    try {
      localStorage.setItem(STYLE_STORAGE_KEY, next);
    } catch {
      // ignore storage failures
    }
  };

  const viewStateRef = useRef({
    barsVisible: 92,
    rightIdx: 100,
    yAuto: true,
    yRange: { min: 0, max: 100 } as YRange,
    candlesLen: 0,
    width: 800,
    height,
  });

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startRightIdx: number;
    startBarsVisible: number;
    startYRange: YRange;
    startYAuto: boolean;
    moved: boolean;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startRightIdx: 0,
    startBarsVisible: 92,
    startYRange: { min: 0, max: 100 },
    startYAuto: true,
    moved: false,
  });

  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startMidX: number;
    startMidY: number;
    startBarsVisible: number;
    startRightIdx: number;
    startYRange: YRange;
    startYAuto: boolean;
  }>({
    active: false,
    startDist: 0,
    startMidX: 0,
    startMidY: 0,
    startBarsVisible: 92,
    startRightIdx: 0,
    startYRange: { min: 0, max: 100 },
    startYAuto: true,
  });

  const lastTapRef = useRef<number>(0);

  const PAD_LEFT = 8;
  const PAD_RIGHT = 80;
  const PAD_TOP = 16;
  const PAD_BOTTOM = 28;

  const defaultRightMargin = positionSetup ? 16 : 8;

  const resetView = useCallback(
    (len = candles.length) => {
      const nextBars = Math.min(Math.max(40, len > 0 ? Math.min(92, len + defaultRightMargin) : 92), 140);
      setBarsVisible(nextBars);
      setRightIdx(Math.max(nextBars * 0.5, len - 1 + defaultRightMargin));
      setYAuto(true);
      setManualYRange(null);
      setSelectedTradeId(null);
    },
    [candles.length, defaultRightMargin]
  );

  const datasetKey =
    candles.length > 0
      ? `${candles[0].time}_${candles.length > 1 ? candles[1].time - candles[0].time : 0}`
      : 'empty';

  useEffect(() => {
    if (candles.length === 0) return;
    resetView(candles.length);
  }, [datasetKey, positionSetup?.entryPrice, positionSetup?.stopLossPrice]);

  useEffect(() => {
    setHoverPos(null);
    dragRef.current.mode = 'none';
    pinchRef.current.active = false;
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const el = canvasWrapRef.current ?? containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = isFullscreen ? Math.max(260, Math.floor(rect.height)) : height;
      if (w > 100) {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };
    updateSize();
    const rafId = window.requestAnimationFrame(updateSize);
    const obs = new ResizeObserver(() => updateSize());
    obs.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      window.cancelAnimationFrame(rafId);
      obs.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [height, isFullscreen]);

  const overlayLines = useMemo<OverlayLine[]>(() => {
    const lines: OverlayLine[] = [];
    let colorIdx = 0;

    for (const spec of indicators) {
      if (spec.type === 'EMA' || spec.type === 'SMA' || spec.type === 'VWAP') {
        const values = indicatorSeries[spec.id];
        if (values) {
          lines.push({
            key: spec.id,
            label: `${spec.id} (${spec.type} ${spec.period ?? ''})`,
            color: OVERLAY_COLORS[colorIdx % OVERLAY_COLORS.length],
            values,
          });
          colorIdx++;
        }
      } else if (spec.type === 'BB' || spec.type === 'DONCHIAN') {
        const c = OVERLAY_COLORS[colorIdx % OVERLAY_COLORS.length];
        const up = indicatorSeries[`${spec.id}.upper`];
        const mid = indicatorSeries[`${spec.id}.middle`];
        const lo = indicatorSeries[`${spec.id}.lower`];
        if (up) lines.push({ key: `${spec.id}.upper`, label: `${spec.id}.upper`, color: c, dashed: true, values: up });
        if (mid) lines.push({ key: `${spec.id}.middle`, label: `${spec.id}.mid`, color: c, values: mid });
        if (lo) lines.push({ key: `${spec.id}.lower`, label: `${spec.id}.lower`, color: c, dashed: true, values: lo });
        colorIdx++;
      }
    }
    return lines;
  }, [indicators, indicatorSeries]);

  // Unified list of closed trades, open live trades, and AI analysis setup
  const tradeItems = useMemo<TradeVisualItem[]>(() => {
    if (candles.length === 0) return [];
    const items: TradeVisualItem[] = [];

    const timeToIdx = new Map<number, number>();
    for (let i = 0; i < candles.length; i++) {
      timeToIdx.set(candles[i].time, i);
    }

    const resolveIdx = (explicitIdx: number | undefined, time: number): number => {
      if (explicitIdx !== undefined && explicitIdx >= 0 && explicitIdx < candles.length) {
        return explicitIdx;
      }
      const exact = timeToIdx.get(time);
      if (exact !== undefined) return exact;
      let nearest = candles.length - 1;
      for (let i = 0; i < candles.length; i++) {
        if (candles[i].time >= time) {
          nearest = i;
          break;
        }
      }
      return nearest;
    };

    for (const tr of trades) {
      const entryIdx = resolveIdx(tr.entryIndex, tr.entryTime);
      const rawExitIdx = resolveIdx(tr.exitIndex, tr.exitTime);
      const exitIdx = tr.isOpen
        ? Math.max(candles.length - 1, entryIdx + 1)
        : Math.max(rawExitIdx, entryIdx + 1);

      items.push({
        id: tr.id,
        kind: tr.isOpen ? 'open' : 'closed',
        side: tr.side,
        entryIdx,
        exitIdx,
        entryPrice: tr.entryPrice,
        exitPrice: tr.exitPrice,
        stopPrice: tr.stopLossPrice,
        targetPrice: tr.takeProfitPrice,
        pnl: tr.pnl,
        pnlPct: tr.pnlPct,
        quantity: tr.quantity,
        exitReason: tr.exitReason,
      });
    }

    if (openPosition && !items.some((i) => i.kind === 'open')) {
      const entryIdx = resolveIdx(undefined, openPosition.entryTime);
      const lastPrice = candles[candles.length - 1].close;
      const rawUnrealized =
        openPosition.side === 'long'
          ? (lastPrice - openPosition.entryPrice) * openPosition.quantity
          : (openPosition.entryPrice - lastPrice) * openPosition.quantity;
      const pnl = rawUnrealized - openPosition.entryFee;
      const pnlPct = openPosition.notional > 0 ? (pnl / openPosition.notional) * 100 : 0;

      items.push({
        id: openPosition.id || 'live-open',
        kind: 'open',
        side: openPosition.side,
        entryIdx,
        exitIdx: Math.max(candles.length - 1, entryIdx + 1),
        entryPrice: openPosition.entryPrice,
        exitPrice: lastPrice,
        stopPrice: openPosition.stopLossPrice,
        targetPrice: openPosition.takeProfitPrice,
        pnl,
        pnlPct,
        quantity: openPosition.quantity,
      });
    }

    if (positionSetup) {
      const entryIdx = Math.max(0, candles.length - 4);
      const exitIdx = candles.length - 1 + 12;
      items.push({
        id: positionSetup.id || 'ai-setup',
        kind: 'setup',
        side: positionSetup.side,
        entryIdx,
        exitIdx,
        entryPrice: positionSetup.entryPrice,
        exitPrice: positionSetup.takeProfitPrice,
        stopPrice: positionSetup.stopLossPrice,
        targetPrice: positionSetup.takeProfitPrice,
        label: positionSetup.label || 'AI Setup',
      });
    }

    return items;
  }, [candles, trades, openPosition, positionSetup]);

  const clampBars = useCallback(
    (v: number) => Math.min(Math.max(12, v), Math.max(180, candles.length * 1.45)),
    [candles.length]
  );

  const clampRight = useCallback(
    (r: number, bars: number) => {
      const minR = Math.min(candles.length - 1, Math.max(4, bars * 0.15));
      const maxR = Math.max(candles.length - 1 + bars * 0.85, minR + 5);
      return Math.min(maxR, Math.max(minR, r));
    },
    [candles.length]
  );

  const safeBars = clampBars(barsVisible);
  const safeRight = clampRight(rightIdx, safeBars);
  const leftIdx = safeRight - safeBars;

  const chartW = Math.max(100, size.width - PAD_LEFT - PAD_RIGHT);
  const chartH = Math.max(100, size.height - PAD_TOP - PAD_BOTTOM);

  const indexToX = useCallback(
    (idx: number) => PAD_LEFT + ((idx - leftIdx) / safeBars) * chartW,
    [leftIdx, safeBars, chartW]
  );

  const focusedTradeId = useMemo<string | null>(() => {
    if (!showTrades || tradeItems.length === 0) return null;
    if (hoveredTradeId && tradeItems.some((m) => m.id === hoveredTradeId)) return hoveredTradeId;
    if (selectedTradeId && tradeItems.some((m) => m.id === selectedTradeId)) return selectedTradeId;

    const setupOrOpen = tradeItems.find((m) => m.kind === 'setup' || m.kind === 'open');
    if (setupOrOpen) return setupOrOpen.id;

    for (let i = tradeItems.length - 1; i >= 0; i--) {
      const m = tradeItems[i];
      if (m.exitIdx >= leftIdx && m.entryIdx <= safeRight) {
        return m.id;
      }
    }
    return null;
  }, [showTrades, tradeItems, hoveredTradeId, selectedTradeId, leftIdx, safeRight]);

  const computedYRange = useMemo<YRange>(() => {
    if (!yAuto && manualYRange) return manualYRange;
    if (candles.length === 0) return { min: 0, max: 100 };

    const visStart = Math.max(0, Math.floor(leftIdx));
    const visEnd = Math.min(candles.length - 1, Math.ceil(safeRight));

    let minP = Infinity;
    let maxP = -Infinity;

    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      for (const line of overlayLines) {
        const v = line.values[i];
        if (v !== null && v !== undefined) {
          if (v < minP) minP = v;
          if (v > maxP) maxP = v;
        }
      }
    }

    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) {
      const fallback = candles[candles.length - 1];
      minP = fallback.low;
      maxP = fallback.high;
    }

    // Ensure AI setup levels stay visible in auto-fit
    if (showTrades && positionSetup) {
      minP = Math.min(minP, positionSetup.entryPrice, positionSetup.stopLossPrice, positionSetup.takeProfitPrice);
      maxP = Math.max(maxP, positionSetup.entryPrice, positionSetup.stopLossPrice, positionSetup.takeProfitPrice);
    }

    const span = maxP - minP || maxP * 0.01 || 1;
    return {
      min: minP - span * 0.12,
      max: maxP + span * 0.12,
    };
  }, [yAuto, manualYRange, candles, leftIdx, safeRight, overlayLines, showTrades, positionSetup]);

  viewStateRef.current = {
    barsVisible: safeBars,
    rightIdx: safeRight,
    yAuto,
    yRange: computedYRange,
    candlesLen: candles.length,
    width: size.width,
    height: size.height,
  };

  const priceToY = useCallback(
    (p: number) => {
      const span = computedYRange.max - computedYRange.min || 1;
      return PAD_TOP + ((computedYRange.max - p) / span) * chartH;
    },
    [computedYRange, chartH]
  );

  // Hit-test trades generously depending on active style
  const hitTestTrade = useCallback(
    (x: number, y: number): string | null => {
      if (!showTrades || tradeItems.length === 0) return null;
      for (let i = tradeItems.length - 1; i >= 0; i--) {
        const m = tradeItems[i];
        const x1 = indexToX(m.entryIdx);
        const x2 = indexToX(m.exitIdx);
        const y1 = priceToY(m.entryPrice);
        const y2 = m.exitPrice !== undefined ? priceToY(m.exitPrice) : y1;

        if (visualStyle === 'band') {
          if (x >= Math.min(x1, x2) - 6 && x <= Math.max(x1, x2) + 6 && y >= PAD_TOP && y <= PAD_TOP + chartH) {
            return m.id;
          }
        } else if (visualStyle === 'glow') {
          if (Math.hypot(x - x1, y - y1) < 28 || Math.hypot(x - x2, y - y2) < 28) {
            return m.id;
          }
        } else {
          // ribbon & wave: hit inside bounding box or near endpoints
          const minX = Math.min(x1, x2) - 10;
          const maxX = Math.max(x1, x2) + 10;
          const minY = Math.min(y1, y2) - 24;
          const maxY = Math.max(y1, y2) + 24;
          if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
            return m.id;
          }
        }
      }
      return null;
    },
    [showTrades, tradeItems, visualStyle, indexToX, priceToY, chartH]
  );

  // Native non-passive wheel & touch handlers (Android tablet pinch-to-zoom + 1-finger free pan)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const st = viewStateRef.current;
      const cW = Math.max(100, st.width - PAD_LEFT - PAD_RIGHT);
      const cH = Math.max(100, st.height - PAD_TOP - PAD_BOTTOM);

      if (x > PAD_LEFT + cW) {
        const factor = Math.exp(e.deltaY * 0.0014);
        const span = st.yRange.max - st.yRange.min || 1;
        const anchorRatio = Math.min(1, Math.max(0, (y - PAD_TOP) / cH));
        const anchorPrice = st.yRange.max - anchorRatio * span;
        const nextSpan = Math.max(span * 0.001, span * factor);
        setYAuto(false);
        setManualYRange({
          max: anchorPrice + anchorRatio * nextSpan,
          min: anchorPrice - (1 - anchorRatio) * nextSpan,
        });
        return;
      }

      const ratio = Math.min(1, Math.max(0, (x - PAD_LEFT) / cW));
      const curLeft = st.rightIdx - st.barsVisible;
      const anchorIdx = curLeft + ratio * st.barsVisible;
      const factor = Math.exp(e.deltaY * 0.0015);
      const nextBars = clampBars(st.barsVisible * factor);
      const nextLeft = anchorIdx - ratio * nextBars;
      const nextRight = clampRight(nextLeft + nextBars, nextBars);

      setBarsVisible(nextBars);
      setRightIdx(nextRight);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const st = viewStateRef.current;
      const cW = Math.max(100, st.width - PAD_LEFT - PAD_RIGHT);
      const cH = Math.max(100, st.height - PAD_TOP - PAD_BOTTOM);

      if (e.touches.length === 2) {
        dragRef.current.mode = 'none';
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
        const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
        const midY = (t1.clientY + t2.clientY) / 2 - rect.top;

        pinchRef.current = {
          active: true,
          startDist: dist,
          startMidX: midX,
          startMidY: midY,
          startBarsVisible: st.barsVisible,
          startRightIdx: st.rightIdx,
          startYRange: { ...st.yRange },
          startYAuto: st.yAuto,
        };
        return;
      }

      if (e.touches.length === 1) {
        pinchRef.current.active = false;
        const t = e.touches[0];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;

        let mode: DragMode = 'pan';
        if (x > PAD_LEFT + cW) mode = 'scaleY';
        else if (y > PAD_TOP + cH) mode = 'scaleX';

        dragRef.current = {
          mode,
          startX: t.clientX,
          startY: t.clientY,
          startRightIdx: st.rightIdx,
          startBarsVisible: st.barsVisible,
          startYRange: { ...st.yRange },
          startYAuto: st.yAuto,
          moved: false,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const st = viewStateRef.current;
      const cW = Math.max(100, st.width - PAD_LEFT - PAD_RIGHT);
      const cH = Math.max(100, st.height - PAD_TOP - PAD_BOTTOM);

      if (e.touches.length === 2 && pinchRef.current.active) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
        const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
        const midY = (t1.clientY + t2.clientY) / 2 - rect.top;

        const p = pinchRef.current;
        const scale = p.startDist / dist;
        const nextBars = clampBars(p.startBarsVisible * scale);

        const startRatio = Math.min(1, Math.max(0, (p.startMidX - PAD_LEFT) / cW));
        const anchorIdx = p.startRightIdx - p.startBarsVisible + startRatio * p.startBarsVisible;
        const nowRatio = Math.min(1, Math.max(0, (midX - PAD_LEFT) / cW));
        const nextLeft = anchorIdx - nowRatio * nextBars;
        const nextRight = clampRight(nextLeft + nextBars, nextBars);

        setBarsVisible(nextBars);
        setRightIdx(nextRight);

        const dy = midY - p.startMidY;
        if (!p.startYAuto || Math.abs(dy) > 10) {
          const span = p.startYRange.max - p.startYRange.min || 1;
          const deltaP = (dy / cH) * span;
          setYAuto(false);
          setManualYRange({
            min: p.startYRange.min + deltaP,
            max: p.startYRange.max + deltaP,
          });
        }
        return;
      }

      if (e.touches.length === 1 && dragRef.current.mode !== 'none') {
        const t = e.touches[0];
        const d = dragRef.current;
        const dx = t.clientX - d.startX;
        const dy = t.clientY - d.startY;
        if (Math.hypot(dx, dy) > 4) {
          d.moved = true;
        }

        if (d.mode === 'pan') {
          const nextRight = clampRight(
            d.startRightIdx - (dx / cW) * d.startBarsVisible,
            d.startBarsVisible
          );
          setRightIdx(nextRight);

          if (!d.startYAuto || Math.abs(dy) > 8) {
            const span = d.startYRange.max - d.startYRange.min || 1;
            const deltaP = (dy / cH) * span;
            setYAuto(false);
            setManualYRange({
              min: d.startYRange.min + deltaP,
              max: d.startYRange.max + deltaP,
            });
          }
        } else if (d.mode === 'scaleY') {
          const factor = Math.exp(dy * 0.007);
          const mid = (d.startYRange.min + d.startYRange.max) / 2;
          const half = ((d.startYRange.max - d.startYRange.min) / 2) * factor;
          setYAuto(false);
          setManualYRange({ min: mid - half, max: mid + half });
        } else if (d.mode === 'scaleX') {
          const factor = Math.exp(-dx * 0.007);
          const nextBars = clampBars(d.startBarsVisible * factor);
          setBarsVisible(nextBars);
          setRightIdx(clampRight(d.startRightIdx, nextBars));
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        const d = dragRef.current;
        if (d.mode !== 'none' && !d.moved && !pinchRef.current.active && e.changedTouches.length > 0) {
          const now = Date.now();
          const t = e.changedTouches[0];
          const rect = canvas.getBoundingClientRect();
          const x = t.clientX - rect.left;
          const y = t.clientY - rect.top;

          if (now - lastTapRef.current < 300) {
            if (x > PAD_LEFT + Math.max(100, viewStateRef.current.width - PAD_LEFT - PAD_RIGHT)) {
              setYAuto(true);
              setManualYRange(null);
            } else {
              resetView(viewStateRef.current.candlesLen);
            }
            lastTapRef.current = 0;
          } else {
            lastTapRef.current = now;
            setHoverPos({ x, y });
            const hit = hitTestTrade(x, y);
            setSelectedTradeId((prev) => (hit ? (prev === hit ? null : hit) : null));
          }
        }
        dragRef.current.mode = 'none';
        pinchRef.current.active = false;
      }
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });

    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [clampBars, clampRight, hitTestTrade, resetView]);

  // Draw Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgColor = isDark ? '#131722' : '#FFFFFF';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.07)' : 'rgba(15, 23, 42, 0.06)';
    const axisBorderColor = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.12)';
    const axisTextColor = isDark ? '#94A3B8' : '#64748B';

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, size.width, size.height);

    const stepX = chartW / safeBars;
    const visStart = Math.max(0, Math.floor(leftIdx) - 1);
    const visEnd = Math.min(candles.length - 1, Math.ceil(safeRight) + 1);

    // 1. Grid lines & right price axis ticks
    const gridRows = Math.max(4, Math.min(8, Math.round(chartH / 56)));
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = axisTextColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const ySpan = computedYRange.max - computedYRange.min || 1;
    for (let r = 0; r <= gridRows; r++) {
      const ratio = r / gridRows;
      const y = PAD_TOP + ratio * chartH;
      const priceVal = computedYRange.max - ratio * ySpan;

      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, Math.round(y) + 0.5);
      ctx.lineTo(PAD_LEFT + chartW, Math.round(y) + 0.5);
      ctx.stroke();

      if (r > 0 && r < gridRows) {
        ctx.fillText(formatPrice(priceVal), PAD_LEFT + chartW + 8, y);
      }
    }

    // Time gridlines & labels
    const timeTickCount = Math.min(6, Math.max(3, Math.floor(chartW / 145)));
    const tickStepBars = Math.max(1, Math.round(safeBars / timeTickCount));
    const firstTickIdx = Math.ceil(leftIdx / tickStepBars) * tickStepBars;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let idx = firstTickIdx; idx <= safeRight; idx += tickStepBars) {
      const x = indexToX(idx);
      if (x < PAD_LEFT + 48 || x > PAD_LEFT + chartW - 48) continue;

      ctx.strokeStyle = gridColor;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, PAD_TOP);
      ctx.lineTo(Math.round(x) + 0.5, PAD_TOP + chartH);
      ctx.stroke();

      if (idx >= 0 && idx < candles.length) {
        ctx.fillStyle = axisTextColor;
        ctx.fillText(formatTimestamp(candles[idx].time), x, PAD_TOP + chartH + 8);
      }
    }

    // Axis separator lines
    ctx.strokeStyle = axisBorderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(PAD_LEFT + chartW) + 0.5, 0);
    ctx.lineTo(Math.round(PAD_LEFT + chartW) + 0.5, PAD_TOP + chartH);
    ctx.moveTo(0, Math.round(PAD_TOP + chartH) + 0.5);
    ctx.lineTo(size.width, Math.round(PAD_TOP + chartH) + 0.5);
    ctx.stroke();

    // === CLIPPED PLOT REGION ===
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_LEFT, PAD_TOP, chartW, chartH);
    ctx.clip();

    const visibleTrades = showTrades
      ? tradeItems.filter((m) => m.exitIdx >= leftIdx - 3 && m.entryIdx <= safeRight + 3)
      : [];

    // =========================================================================
    // LAYER A (BEHIND CANDLES): Highlight Areas for Selected Visualization Style
    // =========================================================================

    if (showTrades && visibleTrades.length > 0) {
      for (const m of visibleTrades) {
        const isFocused = m.id === focusedTradeId;
        const x1 = indexToX(m.entryIdx);
        const x2 = Math.max(x1 + 6, indexToX(m.exitIdx));
        const yEntry = priceToY(m.entryPrice);
        const yExit = m.exitPrice !== undefined ? priceToY(m.exitPrice) : yEntry;
        const isWin = m.kind === 'setup' ? true : (m.pnl ?? 0) >= 0;
        const isSetup = m.kind === 'setup';
        const rgb = isSetup ? '59, 130, 246' : isWin ? '16, 185, 129' : '239, 68, 68';
        const hex = isSetup ? BLUE : isWin ? GREEN : RED;

        // 1. Trade Duration Shaded Span (Vertical Background Band)
        if (visualStyle === 'band') {
          const grad = ctx.createLinearGradient(0, PAD_TOP, 0, PAD_TOP + chartH);
          const topAlpha = isFocused ? 0.22 : 0.12;
          const botAlpha = isFocused ? 0.06 : 0.03;
          grad.addColorStop(0, `rgba(${rgb}, ${topAlpha})`);
          grad.addColorStop(1, `rgba(${rgb}, ${botAlpha})`);
          ctx.fillStyle = grad;
          ctx.fillRect(x1, PAD_TOP, x2 - x1, chartH);

          // Crisp 2.5px top indicator bar on the band
          ctx.fillStyle = hex;
          ctx.fillRect(x1, PAD_TOP, x2 - x1, isFocused ? 3 : 2);

          // Subtle vertical left/right boundaries
          ctx.save();
          ctx.strokeStyle = `rgba(${rgb}, ${isFocused ? 0.55 : 0.25})`;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.round(x1) + 0.5, PAD_TOP);
          ctx.lineTo(Math.round(x1) + 0.5, PAD_TOP + chartH);
          ctx.moveTo(Math.round(x2) + 0.5, PAD_TOP);
          ctx.lineTo(Math.round(x2) + 0.5, PAD_TOP + chartH);
          ctx.stroke();
          ctx.restore();
        }

        // 2. PnL Gradient Cloud / Ribbon (Price-to-Price Gradient Area)
        if (visualStyle === 'ribbon') {
          if (isSetup && m.stopPrice !== undefined && m.targetPrice !== undefined) {
            const yStop = priceToY(m.stopPrice);
            const yTarget = priceToY(m.targetPrice);

            // Reward cloud
            const gWin = ctx.createLinearGradient(0, yEntry, 0, yTarget);
            gWin.addColorStop(0, 'rgba(16, 185, 129, 0.05)');
            gWin.addColorStop(1, 'rgba(16, 185, 129, 0.28)');
            ctx.fillStyle = gWin;
            ctx.fillRect(x1, Math.min(yEntry, yTarget), x2 - x1, Math.abs(yTarget - yEntry));

            // Risk cloud
            const gLoss = ctx.createLinearGradient(0, yEntry, 0, yStop);
            gLoss.addColorStop(0, 'rgba(239, 68, 68, 0.05)');
            gLoss.addColorStop(1, 'rgba(239, 68, 68, 0.28)');
            ctx.fillStyle = gLoss;
            ctx.fillRect(x1, Math.min(yEntry, yStop), x2 - x1, Math.abs(yStop - yEntry));
          } else {
            // Intensity scales subtly with |pnlPct|
            const magBoost = Math.min(0.16, Math.abs(m.pnlPct ?? 1) * 0.025);
            const peakAlpha = Math.min(0.45, (isFocused ? 0.28 : 0.18) + magBoost);
            const grad = ctx.createLinearGradient(0, yEntry, 0, yExit);
            grad.addColorStop(0, `rgba(${rgb}, 0.04)`);
            grad.addColorStop(1, `rgba(${rgb}, ${peakAlpha})`);

            const topY = Math.min(yEntry, yExit);
            const h = Math.max(3, Math.abs(yExit - yEntry));
            ctx.fillStyle = grad;
            ctx.fillRect(x1, topY, x2 - x1, h);

            // Crisp glowing exit line & subtle dashed entry baseline
            ctx.save();
            ctx.strokeStyle = hex;
            ctx.lineWidth = isFocused ? 1.8 : 1.2;
            ctx.beginPath();
            ctx.moveTo(x1, Math.round(yExit) + 0.5);
            ctx.lineTo(x2, Math.round(yExit) + 0.5);
            ctx.stroke();

            ctx.strokeStyle = `rgba(${rgb}, ${isFocused ? 0.55 : 0.3})`;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(x1, Math.round(yEntry) + 0.5);
            ctx.lineTo(x2, Math.round(yEntry) + 0.5);
            ctx.stroke();
            ctx.restore();
          }
        }

        // 3. Glow / Spotlight Highlight on Entry & Exit Candles
        if (visualStyle === 'glow') {
          const entryRgb = m.side === 'long' ? '16, 185, 129' : '239, 68, 68';
          const rEntry = isFocused ? 34 : 24;
          const gEntry = ctx.createRadialGradient(x1, yEntry, 2, x1, yEntry, rEntry);
          gEntry.addColorStop(0, `rgba(${entryRgb}, ${isFocused ? 0.45 : 0.32})`);
          gEntry.addColorStop(0.55, `rgba(${entryRgb}, ${isFocused ? 0.18 : 0.1})`);
          gEntry.addColorStop(1, `rgba(${entryRgb}, 0)`);
          ctx.fillStyle = gEntry;
          ctx.beginPath();
          ctx.arc(x1, yEntry, rEntry, 0, Math.PI * 2);
          ctx.fill();

          if (!isSetup && m.exitPrice !== undefined) {
            const rExit = isFocused ? 38 : 26;
            const gExit = ctx.createRadialGradient(x2, yExit, 2, x2, yExit, rExit);
            gExit.addColorStop(0, `rgba(${rgb}, ${isFocused ? 0.5 : 0.35})`);
            gExit.addColorStop(0.55, `rgba(${rgb}, ${isFocused ? 0.2 : 0.12})`);
            gExit.addColorStop(1, `rgba(${rgb}, 0)`);
            ctx.fillStyle = gExit;
            ctx.beginPath();
            ctx.arc(x2, yExit, rExit, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // 4. Curved Profit/Loss Wave Curve (Bezier Arch + Shaded Area Underneath)
        if (visualStyle === 'wave') {
          const dx = x2 - x1;
          const dy = yExit - yEntry;
          // Arch elegantly upward on wins / downward on losses (with clean minimum curvature)
          const archOffset = Math.min(72, Math.max(22, Math.abs(dx) * 0.22));
          const midX = (x1 + x2) / 2;
          const ctrlY = isWin ? Math.min(yEntry, yExit) - archOffset : Math.max(yEntry, yExit) + archOffset;

          // Fill translucent gradient area between Bezier curve and straight entry-exit chord
          const grad = ctx.createLinearGradient(0, ctrlY, 0, isWin ? Math.max(yEntry, yExit) : Math.min(yEntry, yExit));
          grad.addColorStop(0, `rgba(${rgb}, ${isFocused ? 0.32 : 0.2})`);
          grad.addColorStop(1, `rgba(${rgb}, 0.02)`);

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(x1, yEntry);
          ctx.quadraticCurveTo(midX, ctrlY, x2, yExit);
          ctx.lineTo(x2, yEntry);
          ctx.closePath();
          ctx.fill();

          // Draw crisp Bezier curve stroke
          ctx.save();
          ctx.strokeStyle = hex;
          ctx.lineWidth = isFocused ? 2.2 : 1.5;
          ctx.beginPath();
          ctx.moveTo(x1, yEntry);
          ctx.quadraticCurveTo(midX, ctrlY, x2, yExit);
          ctx.stroke();

          // Faint baseline reference from entry
          if (Math.abs(dy) > 2) {
            ctx.strokeStyle = `rgba(${rgb}, ${isFocused ? 0.38 : 0.18})`;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 4]);
            ctx.beginPath();
            ctx.moveTo(x1, Math.round(yEntry) + 0.5);
            ctx.lineTo(x2, Math.round(yEntry) + 0.5);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // =========================================================================
    // LAYER B: Volume, Candlesticks & Overlay Indicators
    // =========================================================================

    let maxVol = 0;
    for (let i = visStart; i <= visEnd; i++) {
      if (candles[i].volume > maxVol) maxVol = candles[i].volume;
    }
    if (maxVol > 0) {
      const volH = chartH * 0.14;
      const volBarW = Math.max(1, stepX * 0.62);
      for (let i = visStart; i <= visEnd; i++) {
        const c = candles[i];
        const h = (c.volume / maxVol) * volH;
        const x = indexToX(i) - volBarW / 2;
        const y = PAD_TOP + chartH - h;
        const bull = c.close >= c.open;
        ctx.fillStyle = bull
          ? isDark
            ? 'rgba(16, 185, 129, 0.15)'
            : 'rgba(16, 185, 129, 0.14)'
          : isDark
            ? 'rgba(239, 68, 68, 0.15)'
            : 'rgba(239, 68, 68, 0.14)';
        ctx.fillRect(x, y, volBarW, h);
      }
    }

    const bodyW = Math.max(1.5, Math.min(18, stepX * 0.68));
    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      const cx = indexToX(i);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);
      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const bull = c.close >= c.open;
      const color = bull ? GREEN : RED;

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, yHigh);
      ctx.lineTo(Math.round(cx) + 0.5, yLow);
      ctx.stroke();

      const top = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, top, bodyW, bodyH);
    }

    for (const line of overlayLines) {
      ctx.save();
      ctx.strokeStyle = line.color;
      ctx.lineWidth = line.dashed ? 1.1 : 1.5;
      if (line.dashed) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      let started = false;
      for (let i = visStart; i <= visEnd; i++) {
        const val = line.values[i];
        if (val === null || val === undefined) {
          started = false;
          continue;
        }
        const x = indexToX(i);
        const y = priceToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // =========================================================================
    // LAYER C (ABOVE CANDLES): Entry/Exit Anchor Dots, Arrows & Compact PnL Tags
    // =========================================================================

    const drawMiniPill = (text: string, cx: number, cy: number, bg: string, border?: string) => {
      ctx.font = '600 10px "JetBrains Mono", monospace';
      const w = ctx.measureText(text).width + 12;
      const h = 18;
      const px = Math.min(PAD_LEFT + chartW - w - 4, Math.max(PAD_LEFT + 4, cx - w / 2));
      const py = Math.min(PAD_TOP + chartH - h - 4, Math.max(PAD_TOP + 4, cy - h / 2));
      ctx.fillStyle = bg;
      drawRoundedRect(ctx, px, py, w, h, 4);
      ctx.fill();
      if (border) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, px + w / 2, py + h / 2 + 0.5);
    };

    if (showTrades && visibleTrades.length > 0) {
      for (const m of visibleTrades) {
        const isFocused = m.id === focusedTradeId;
        const x1 = indexToX(m.entryIdx);
        const x2 = Math.max(x1 + 6, indexToX(m.exitIdx));
        const yEntry = priceToY(m.entryPrice);
        const yExit = m.exitPrice !== undefined ? priceToY(m.exitPrice) : yEntry;
        const isWin = m.kind === 'setup' ? true : (m.pnl ?? 0) >= 0;
        const isSetup = m.kind === 'setup';
        const outcomeColor = isSetup ? BLUE : isWin ? GREEN : RED;
        const sideColor = m.side === 'long' ? GREEN : RED;

        // Subtle dotted link in Glow mode when focused so entry->exit pairing is crystal clear
        if (visualStyle === 'glow' && isFocused && !isSetup) {
          ctx.save();
          ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.45)' : 'rgba(15, 23, 42, 0.35)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x1, yEntry);
          ctx.lineTo(x2, yExit);
          ctx.stroke();
          ctx.restore();
        }

        // Entry dot + small directional triangle
        ctx.fillStyle = sideColor;
        ctx.beginPath();
        ctx.arc(x1, yEntry, isFocused ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isDark ? '#0B111A' : '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Exit dot
        if (!isSetup && m.exitPrice !== undefined) {
          ctx.fillStyle = outcomeColor;
          ctx.beginPath();
          ctx.arc(x2, yExit, isFocused ? 4.5 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = isDark ? '#0B111A' : '#FFFFFF';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        // Compact outcome badge positioned cleanly for each visual style
        const pctVal = m.pnlPct ?? 0;
        const pctStr = `${pctVal >= 0 ? '+' : ''}${pctVal.toFixed(1)}%`;

        if (isSetup) {
          drawMiniPill(
            `${m.side.toUpperCase()} ${formatPrice(m.entryPrice)}`,
            (x1 + x2) / 2,
            yEntry - 12,
            BLUE,
            'rgba(255,255,255,0.65)'
          );
        } else if (visualStyle === 'band') {
          // Place crisp compact badge right below top edge of band
          if (x2 - x1 >= 26 || isFocused) {
            const label = isFocused
              ? `${m.side === 'long' ? 'L' : 'S'} ${formatUsd(m.pnl ?? 0, true)} (${pctStr})`
              : pctStr;
            drawMiniPill(label, (x1 + x2) / 2, PAD_TOP + 15, outcomeColor, isFocused ? 'rgba(255,255,255,0.75)' : undefined);
          }
        } else if (visualStyle === 'ribbon') {
          if (x2 - x1 >= 24 || isFocused) {
            const label = isFocused
              ? `${formatUsd(m.pnl ?? 0, true)} (${pctStr})`
              : pctStr;
            drawMiniPill(label, (x1 + x2) / 2, (yEntry + yExit) / 2, outcomeColor, isFocused ? 'rgba(255,255,255,0.75)' : undefined);
          }
        } else if (visualStyle === 'glow') {
          const exitCandle = candles[Math.min(candles.length - 1, Math.max(0, m.exitIdx))];
          const anchorY = exitCandle
            ? isWin
              ? priceToY(exitCandle.high) - 16
              : priceToY(exitCandle.low) + 16
            : yExit - 16;
          const label = isFocused
            ? `${isWin ? 'WIN' : 'LOSS'} ${formatUsd(m.pnl ?? 0, true)} (${pctStr})`
            : pctStr;
          drawMiniPill(label, x2, anchorY, outcomeColor, isFocused ? 'rgba(255,255,255,0.75)' : undefined);
        } else if (visualStyle === 'wave') {
          const archOffset = Math.min(72, Math.max(22, Math.abs(x2 - x1) * 0.22));
          const midX = (x1 + x2) / 2;
          // Exact quadratic bezier apex at t = 0.5
          const ctrlY = isWin ? Math.min(yEntry, yExit) - archOffset : Math.max(yEntry, yExit) + archOffset;
          const apexY = 0.25 * yEntry + 0.5 * ctrlY + 0.25 * yExit;
          const label = isFocused
            ? `${formatUsd(m.pnl ?? 0, true)} (${pctStr})`
            : pctStr;
          drawMiniPill(
            label,
            midX,
            isWin ? apexY - 12 : apexY + 12,
            outcomeColor,
            isFocused ? 'rgba(255,255,255,0.75)' : undefined
          );
        }
      }
    }

    // Latest price dashed line
    const lastCandle = candles[candles.length - 1];
    if (lastCandle) {
      const yLast = priceToY(lastCandle.close);
      if (yLast >= PAD_TOP && yLast <= PAD_TOP + chartH) {
        const bull = lastCandle.close >= lastCandle.open;
        ctx.save();
        ctx.strokeStyle = bull ? 'rgba(16, 185, 129, 0.65)' : 'rgba(239, 68, 68, 0.65)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, Math.round(yLast) + 0.5);
        ctx.lineTo(PAD_LEFT + chartW, Math.round(yLast) + 0.5);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Crosshair lines inside plot
    let hoverCandleIdx: number | null = null;
    if (
      hoverPos &&
      hoverPos.x >= PAD_LEFT &&
      hoverPos.x <= PAD_LEFT + chartW &&
      hoverPos.y >= PAD_TOP &&
      hoverPos.y <= PAD_TOP + chartH
    ) {
      const rawIdx = leftIdx + ((hoverPos.x - PAD_LEFT) / chartW) * safeBars;
      const snappedIdx = Math.round(rawIdx);
      const hx = indexToX(snappedIdx);
      if (snappedIdx >= 0 && snappedIdx < candles.length) {
        hoverCandleIdx = snappedIdx;
      }

      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.42)' : 'rgba(15, 23, 42, 0.32)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(hx) + 0.5, PAD_TOP);
      ctx.lineTo(Math.round(hx) + 0.5, PAD_TOP + chartH);
      ctx.moveTo(PAD_LEFT, Math.round(hoverPos.y) + 0.5);
      ctx.lineTo(PAD_LEFT + chartW, Math.round(hoverPos.y) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // === END CLIPPED PLOT REGION ===
    ctx.restore();

    // Right Price Axis Tag Helper
    const drawAxisPriceTag = (price: number, bg: string, textColor = '#FFFFFF') => {
      const y = priceToY(price);
      if (y < PAD_TOP - 2 || y > PAD_TOP + chartH + 2) return;
      const tagX = PAD_LEFT + chartW + 2;
      const tagW = PAD_RIGHT - 4;
      const tagH = 19;
      ctx.fillStyle = bg;
      drawRoundedRect(ctx, tagX, y - tagH / 2, tagW, tagH, 3);
      ctx.fill();

      ctx.fillStyle = textColor;
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(price), tagX + 6, y + 0.5);
    };

    // Show focused trade's Entry & Exit (or Setup SL/TP) tags cleanly on Right Axis
    const focusedItem = showTrades
      ? tradeItems.find((t) => t.id === focusedTradeId) ?? null
      : null;

    if (focusedItem) {
      if (focusedItem.kind === 'setup') {
        if (focusedItem.stopPrice !== undefined) drawAxisPriceTag(focusedItem.stopPrice, RED);
        if (focusedItem.targetPrice !== undefined) drawAxisPriceTag(focusedItem.targetPrice, GREEN);
        drawAxisPriceTag(focusedItem.entryPrice, BLUE);
      } else {
        drawAxisPriceTag(focusedItem.entryPrice, ENTRY_GRAY);
        if (focusedItem.exitPrice !== undefined) {
          drawAxisPriceTag(focusedItem.exitPrice, (focusedItem.pnl ?? 0) >= 0 ? GREEN : RED);
        }
      }
    }

    if (lastCandle) {
      const bull = lastCandle.close >= lastCandle.open;
      drawAxisPriceTag(lastCandle.close, bull ? GREEN : RED);
    }

    if (
      hoverPos &&
      hoverPos.x >= PAD_LEFT &&
      hoverPos.x <= PAD_LEFT + chartW &&
      hoverPos.y >= PAD_TOP &&
      hoverPos.y <= PAD_TOP + chartH
    ) {
      const hoverPrice =
        computedYRange.max - ((hoverPos.y - PAD_TOP) / chartH) * (computedYRange.max - computedYRange.min);
      drawAxisPriceTag(hoverPrice, isDark ? '#363A45' : '#1E293B', '#F8FAFC');

      if (hoverCandleIdx !== null) {
        const c = candles[hoverCandleIdx];
        const tsText = formatTimestamp(c.time);
        ctx.font = '600 10.5px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tsText).width + 14;
        const tx = Math.min(
          PAD_LEFT + chartW - tw / 2,
          Math.max(PAD_LEFT + tw / 2, indexToX(hoverCandleIdx))
        );
        const ty = PAD_TOP + chartH + 4;
        ctx.fillStyle = isDark ? '#363A45' : '#1E293B';
        drawRoundedRect(ctx, tx - tw / 2, ty, tw, 20, 3);
        ctx.fill();

        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tsText, tx, ty + 10.5);
      }
    }
  }, [
    candles,
    size,
    leftIdx,
    safeRight,
    safeBars,
    chartW,
    chartH,
    computedYRange,
    overlayLines,
    tradeItems,
    focusedTradeId,
    showTrades,
    visualStyle,
    isDark,
    hoverPos,
    indexToX,
    priceToY,
  ]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    let mode: DragMode = 'pan';
    if (x > PAD_LEFT + chartW) mode = 'scaleY';
    else if (y > PAD_TOP + chartH) mode = 'scaleX';

    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startRightIdx: safeRight,
      startBarsVisible: safeBars,
      startYRange: { ...computedYRange },
      startYAuto: yAuto,
      moved: false,
    };

    setCursorStyle(mode === 'pan' ? 'grabbing' : mode === 'scaleY' ? 'ns-resize' : 'ew-resize');
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const d = dragRef.current;

    if (d.mode !== 'none') {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) > 3) {
        d.moved = true;
      }

      if (d.mode === 'pan') {
        const nextRight = clampRight(
          d.startRightIdx - (dx / chartW) * d.startBarsVisible,
          d.startBarsVisible
        );
        setRightIdx(nextRight);

        if (!d.startYAuto || Math.abs(dy) > 6) {
          const span = d.startYRange.max - d.startYRange.min || 1;
          const deltaP = (dy / chartH) * span;
          setYAuto(false);
          setManualYRange({
            min: d.startYRange.min + deltaP,
            max: d.startYRange.max + deltaP,
          });
        }
      } else if (d.mode === 'scaleY') {
        const factor = Math.exp(dy * 0.006);
        const mid = (d.startYRange.min + d.startYRange.max) / 2;
        const half = ((d.startYRange.max - d.startYRange.min) / 2) * factor;
        setYAuto(false);
        setManualYRange({ min: mid - half, max: mid + half });
      } else if (d.mode === 'scaleX') {
        const factor = Math.exp(-dx * 0.006);
        const nextBars = clampBars(d.startBarsVisible * factor);
        setBarsVisible(nextBars);
        setRightIdx(clampRight(d.startRightIdx, nextBars));
      }
      return;
    }

    if (x > PAD_LEFT + chartW) {
      setCursorStyle('ns-resize');
      setHoverPos(null);
      setHoveredTradeId(null);
    } else if (y > PAD_TOP + chartH) {
      setCursorStyle('ew-resize');
      setHoverPos(null);
      setHoveredTradeId(null);
    } else {
      const hit = hitTestTrade(x, y);
      setHoveredTradeId(hit);
      setCursorStyle(hit ? 'pointer' : 'crosshair');
      setHoverPos({ x, y });
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (d.mode === 'pan' && !d.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = hitTestTrade(x, y);
      setSelectedTradeId((prev) => (hit ? (prev === hit ? null : hit) : null));
    }
    dragRef.current.mode = 'none';
    setCursorStyle('crosshair');
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x > PAD_LEFT + chartW) {
      setYAuto(true);
      setManualYRange(null);
    } else {
      resetView(candles.length);
    }
  };

  const hoverIdx = useMemo(() => {
    if (!hoverPos || candles.length === 0) return null;
    const raw = leftIdx + ((hoverPos.x - PAD_LEFT) / chartW) * safeBars;
    const snapped = Math.round(raw);
    return snapped >= 0 && snapped < candles.length ? snapped : null;
  }, [hoverPos, candles.length, leftIdx, chartW, safeBars]);

  const activeIdx = hoverIdx !== null ? hoverIdx : candles.length - 1;
  const activeCandle = candles[activeIdx];
  const isModifiedView =
    !yAuto ||
    Math.abs(safeRight - (candles.length - 1 + defaultRightMargin)) > 2 ||
    Math.abs(safeBars - 92) > 4;

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 h-[100dvh] w-screen flex flex-col bg-white dark:bg-[#0D131D] select-none'
          : 'w-full select-none'
      }
    >
      {/* Top OHLCV Legend + 4-Mode Highlight Style Switcher + View Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between border-b border-slate-200 dark:border-slate-800/80 text-xs shrink-0">
        {/* OHLCV & Active Indicator Readout Strip */}
        <div className="relative min-w-0 xl:flex-1">
          <div className="flex items-center gap-x-2.5 sm:gap-x-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden whitespace-nowrap pl-3 pr-7 xl:px-3 py-2 font-mono tabular-nums text-[11px] sm:text-xs text-slate-600 dark:text-slate-400">
            {activeCandle ? (
              <>
                <span className="text-slate-500 shrink-0">{formatTimestamp(activeCandle.time)}</span>
                <span className="shrink-0">
                  O{' '}
                  <span className="text-slate-900 dark:text-slate-100">
                    {formatPrice(activeCandle.open)}
                  </span>
                </span>
                <span className="shrink-0">
                  H{' '}
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {formatPrice(activeCandle.high)}
                  </span>
                </span>
                <span className="shrink-0">
                  L{' '}
                  <span className="text-rose-600 dark:text-rose-400">
                    {formatPrice(activeCandle.low)}
                  </span>
                </span>
                <span className="shrink-0">
                  C{' '}
                  <span
                    className={`font-semibold ${
                      activeCandle.close >= activeCandle.open
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatPrice(activeCandle.close)}
                  </span>
                </span>
                {overlayLines.slice(0, 4).map((line) => {
                  const v = line.values[activeIdx];
                  return (
                    <span key={line.key} className="inline-flex items-center gap-1 shrink-0">
                      <span
                        className="inline-block w-2 h-0.5 shrink-0"
                        style={{ backgroundColor: line.color }}
                      />
                      <span>{line.key}</span>
                      <span className="text-slate-900 dark:text-slate-100">{formatPrice(v)}</span>
                    </span>
                  );
                })}
              </>
            ) : (
              <span>Waiting for market candles...</span>
            )}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-white dark:from-[#111824] to-transparent xl:hidden"
          />
        </div>

        {/* Highlight Mode Switcher + Zoom/Auto Controls */}
        <div className="px-3 py-1.5 xl:py-0 xl:pl-2 xl:pr-3 border-t border-slate-200/80 dark:border-slate-800/80 xl:border-t-0 bg-slate-50/70 dark:bg-[#0D131D]/60 xl:bg-transparent flex items-center justify-between xl:justify-end gap-2 shrink-0">
          {tradeItems.length > 0 && (
            <>
              {/* Mobile (< sm): Compact unified Visibility + Style dropdown */}
              <div className="sm:hidden inline-flex items-center h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111824] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => setShowTrades((v) => !v)}
                  className={`h-full w-8 inline-flex items-center justify-center border-r border-slate-200 dark:border-slate-700/80 transition-colors shrink-0 cursor-pointer ${
                    showTrades
                      ? 'text-blue-600 dark:text-blue-400 bg-blue-500/[0.06] dark:bg-blue-500/10'
                      : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                  title={showTrades ? 'Hide highlights' : 'Show highlights'}
                  aria-label={showTrades ? 'Hide highlights' : 'Show highlights'}
                >
                  {showTrades ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
                <CustomSelect
                  value={visualStyle}
                  options={STYLE_SELECT_OPTIONS}
                  onChange={handleSelectStyle}
                  ariaLabel="Trade highlight style"
                  variant="embedded"
                  minMenuWidth={112}
                  triggerClassName={`px-2 gap-1 text-[11px] ${
                    showTrades ? '' : 'opacity-50'
                  }`}
                />
              </div>

              {/* Tablet & Desktop (sm+): Segmented 4-Mode Switcher + Visibility Toggle */}
              <div className="hidden sm:inline-flex items-center p-0.5 h-8 xl:h-7 rounded-md bg-slate-100 dark:bg-[#0D131D] border border-slate-200 dark:border-slate-800 shrink-0">
                {STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectStyle(opt.id)}
                    className={`inline-flex items-center justify-center h-full px-2.5 xl:px-2 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      showTrades && visualStyle === opt.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <div
                  className="h-3.5 w-px bg-slate-200 dark:bg-slate-700/80 mx-0.5 shrink-0"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  onClick={() => setShowTrades((v) => !v)}
                  className={`h-full w-7 xl:w-6 inline-flex items-center justify-center rounded transition-colors shrink-0 cursor-pointer ${
                    showTrades
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                  title={showTrades ? 'Hide highlights' : 'Show highlights'}
                  aria-label={showTrades ? 'Hide highlights' : 'Show highlights'}
                >
                  {showTrades ? (
                    <Eye className="w-3.5 h-3.5 xl:w-3 xl:h-3" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 xl:w-3 xl:h-3" />
                  )}
                </button>
              </div>
            </>
          )}

          {/* Unified View Controls Group (Zoom | Auto | Reset | Fullscreen) */}
          <div className="inline-flex items-center h-8 xl:h-7 rounded-md border border-slate-300 dark:border-slate-700 xl:border-transparent bg-white dark:bg-[#111824] xl:bg-transparent divide-x divide-slate-200 dark:divide-slate-700/80 xl:divide-x-0 xl:gap-0.5 overflow-hidden ml-auto xl:ml-0 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextBars = clampBars(safeBars * 0.78);
                const center = leftIdx + safeBars * 0.5;
                setBarsVisible(nextBars);
                setRightIdx(clampRight(center + nextBars * 0.5, nextBars));
              }}
              className="h-full w-8 xl:w-7 inline-flex items-center justify-center xl:rounded text-slate-600 dark:text-slate-300 xl:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                const nextBars = clampBars(safeBars * 1.28);
                const center = leftIdx + safeBars * 0.5;
                setBarsVisible(nextBars);
                setRightIdx(clampRight(center + nextBars * 0.5, nextBars));
              }}
              className="h-full w-8 xl:w-7 inline-flex items-center justify-center xl:rounded text-slate-600 dark:text-slate-300 xl:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setYAuto(true);
                setManualYRange(null);
              }}
              className={`h-full px-2.5 xl:px-2 inline-flex items-center justify-center gap-1 xl:rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                yAuto
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-500/10'
                  : 'text-slate-600 dark:text-slate-300 xl:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Auto-fit price scale"
            >
              <Maximize2 className="hidden sm:block w-3 h-3 shrink-0" />
              <span>Auto</span>
            </button>

            {isModifiedView && (
              <button
                type="button"
                onClick={() => resetView(candles.length)}
                className="h-full w-8 xl:w-7 inline-flex items-center justify-center xl:rounded text-slate-600 dark:text-slate-300 xl:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title="Reset view"
                aria-label="Reset view"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsFullscreen((f) => !f)}
              className={`h-full inline-flex items-center justify-center gap-1 xl:rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isFullscreen
                  ? 'px-2.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700'
                  : 'w-8 xl:w-7 text-slate-600 dark:text-slate-300 xl:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? (
                <>
                  <Minimize className="w-3.5 h-3.5" />
                  <span>Exit</span>
                </>
              ) : (
                <Maximize className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div
        ref={canvasWrapRef}
        style={isFullscreen ? undefined : { height }}
        className={
          isFullscreen
            ? 'flex-1 min-h-0 w-full relative overflow-hidden'
            : 'w-full relative overflow-hidden'
        }
      >
        <canvas
          ref={canvasRef}
          style={{ width: size.width, height: size.height, cursor: cursorStyle, touchAction: 'none' }}
          className="absolute inset-0 block"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onDoubleClick={handleDoubleClick}
          onMouseLeave={() => {
            dragRef.current.mode = 'none';
            setHoverPos(null);
            setHoveredTradeId(null);
            setCursorStyle('crosshair');
          }}
        />
      </div>
    </div>
  );
};
