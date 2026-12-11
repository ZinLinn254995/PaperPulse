import React, { useId, useMemo, useState } from 'react';
import type { EquityPoint } from '../types/trading';
import { formatPct, formatTimestamp, formatUsd } from '../lib/marketApi';

interface EquityChartProps {
  points: EquityPoint[];
  initialCapital: number;
  height?: number;
}

export const EquityChart: React.FC<EquityChartProps> = ({
  points,
  initialCapital,
  height = 180,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  const viewBoxW = 720;
  const viewBoxH = height;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 14;

  const { pathD, areaD, baselineY, minEq, maxEq, isPositive } = useMemo(() => {
    if (points.length < 2) {
      return {
        pathD: '',
        areaD: '',
        baselineY: viewBoxH / 2,
        minEq: initialCapital,
        maxEq: initialCapital,
        isPositive: true,
      };
    }

    let minVal = initialCapital;
    let maxVal = initialCapital;
    for (const p of points) {
      if (p.equity < minVal) minVal = p.equity;
      if (p.equity > maxVal) maxVal = p.equity;
    }

    const span = maxVal - minVal || initialCapital * 0.02 || 1;
    const yMin = minVal - span * 0.1;
    const yMax = maxVal + span * 0.1;

    const chartW = viewBoxW - padL - padR;
    const chartH = viewBoxH - padT - padB;
    const toX = (i: number) => padL + (i / (points.length - 1)) * chartW;
    const toY = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * chartH;

    const coords = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.equity).toFixed(1)}`);
    const line = `M ${coords.join(' L ')}`;
    const bottomY = (padT + chartH).toFixed(1);
    const area = `${line} L ${toX(points.length - 1).toFixed(1)},${bottomY} L ${toX(0).toFixed(1)},${bottomY} Z`;

    return {
      pathD: line,
      areaD: area,
      baselineY: toY(initialCapital),
      minEq: yMin,
      maxEq: yMax,
      isPositive: points[points.length - 1].equity >= initialCapital,
    };
  }, [points, initialCapital, viewBoxH]);

  if (points.length < 2) {
    return (
      <div className="h-[180px] flex items-center justify-center text-xs text-slate-500">
        Run a backtest to view equity curve.
      </div>
    );
  }

  const safeHoverIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length ? hoverIdx : null;
  const activePoint = safeHoverIdx !== null ? points[safeHoverIdx] : points[points.length - 1];
  const retPct = initialCapital > 0 ? ((activePoint.equity - initialCapital) / initialCapital) * 100 : 0;
  const strokeColor = isPositive ? '#10B981' : '#EF4444';

  const chartW = viewBoxW - padL - padR;
  const chartH = viewBoxH - padT - padB;
  const activeX =
    safeHoverIdx !== null ? padL + (safeHoverIdx / (points.length - 1)) * chartW : null;
  const activeY =
    safeHoverIdx !== null
      ? padT + ((maxEq - activePoint.equity) / (maxEq - minEq || 1)) * chartH
      : null;

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs font-mono tabular-nums">
        <span className="text-slate-500">{formatTimestamp(activePoint.time)}</span>
        <div className="flex items-center gap-4">
          <span className="text-slate-900 dark:text-slate-100 font-medium">
            {formatUsd(activePoint.equity)}
          </span>
          <span className={retPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
            {formatPct(retPct)}
          </span>
          <span className="text-slate-500">DD {activePoint.drawdownPct.toFixed(2)}%</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${viewBoxW} ${viewBoxH}`}
        className="w-full h-[170px] overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (points.length - 1)));
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Initial capital baseline */}
        <line
          x1={padL}
          y1={baselineY}
          x2={viewBoxW - padR}
          y2={baselineY}
          stroke="currentColor"
          className="text-slate-300 dark:text-slate-700"
          strokeWidth="1"
          strokeDasharray="4 4"
        />

        <path d={areaD} fill={`url(#${gradId})`} />
        <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2" />

        {activeX !== null && activeY !== null && (
          <>
            <line
              x1={activeX}
              y1={padT}
              x2={activeX}
              y2={viewBoxH - padB}
              stroke="currentColor"
              className="text-slate-400 dark:text-slate-600"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle cx={activeX} cy={activeY} r="4" fill={strokeColor} />
          </>
        )}
      </svg>
    </div>
  );
};
