import React, { useMemo } from 'react';
import { CandlestickChart, Clock } from 'lucide-react';
import type { Timeframe } from '../types/trading';
import { CANDLE_RANGES, formatCandleDuration } from '../lib/marketApi';
import { CustomSelect } from './CustomSelect';

interface CandleRangeControlProps {
  value: number;
  timeframe: Timeframe;
  onChange: (limit: number) => void;
}

export const CandleRangeControl: React.FC<CandleRangeControlProps> = ({
  value,
  timeframe,
  onChange,
}) => {
  const durationLabel = formatCandleDuration(value, timeframe);

  const options = useMemo(
    () =>
      CANDLE_RANGES.map((count) => ({
        value: count,
        label: `${count.toLocaleString()} bars`,
        hint: formatCandleDuration(count, timeframe),
      })),
    [timeframe]
  );

  return (
    <div
      className="inline-flex items-center h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131D] overflow-hidden focus-within:border-blue-500 transition-colors shrink-0"
      title={`${value.toLocaleString()} candles × ${timeframe} = ${durationLabel}`}
    >
      <CustomSelect
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel="Candle Range"
        variant="embedded"
        mono
        minMenuWidth={210}
        icon={<CandlestickChart className="w-3.5 h-3.5" />}
      />

      <div className="h-4 w-px bg-slate-200 dark:bg-slate-700/80 shrink-0" aria-hidden="true" />

      <div className="inline-flex items-center gap-1 px-2.5 h-full bg-slate-100/80 dark:bg-slate-900/70 text-[11px] font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap select-none">
        <Clock className="w-3 h-3 text-slate-400 shrink-0" />
        <span>{durationLabel}</span>
      </div>
    </div>
  );
};
