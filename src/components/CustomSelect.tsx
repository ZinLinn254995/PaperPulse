import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption<T extends string | number = string> {
  value: T;
  label: string;
  hint?: string;
}

interface CustomSelectProps<T extends string | number = string> {
  value: T;
  options: CustomSelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  icon?: React.ReactNode;
  variant?: 'standalone' | 'embedded';
  size?: 'sm' | 'md';
  mono?: boolean;
  align?: 'left' | 'right';
  minMenuWidth?: number;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
  openUpward: boolean;
}

export function CustomSelect<T extends string | number = string>({
  value,
  options,
  onChange,
  ariaLabel,
  icon,
  variant = 'standalone',
  size = 'sm',
  mono = false,
  align = 'left',
  minMenuWidth = 148,
  className = '',
  triggerClassName = '',
  disabled = false,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value]
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 6;
    const margin = 8;
    const estimatedHeight = Math.min(256, options.length * 34 + 10);
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    const width = Math.max(rect.width, minMenuWidth);
    let left = align === 'right' ? rect.right - width : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

    const maxHeight = Math.max(120, Math.min(256, openUpward ? spaceAbove - gap : spaceBelow - gap));
    const top = openUpward ? rect.top - gap : rect.bottom + gap;

    setCoords({
      top,
      left,
      minWidth: width,
      maxHeight,
      openUpward,
    });
  }, [align, minMenuWidth, options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      updatePosition();
    };

    const handleResize = () => updatePosition();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [open, updatePosition]);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : 0);
      }
      return next;
    });
  };

  const handleSelect = (opt: CustomSelectOption<T>) => {
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : 0);
      } else {
        setHighlightedIdx((i) => (i + 1) % options.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : options.length - 1);
      } else {
        setHighlightedIdx((i) => (i - 1 + options.length) % options.length);
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (open) {
        e.preventDefault();
        const opt = options[highlightedIdx >= 0 ? highlightedIdx : selectedIndex];
        if (opt) handleSelect(opt);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleToggle();
      }
    }
  };

  const heightCls = size === 'md' ? 'h-9' : 'h-8';
  const baseTriggerCls =
    variant === 'standalone'
      ? `${heightCls} px-2.5 rounded-md border ${
          open
            ? 'border-blue-500 ring-1 ring-blue-500/25'
            : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
        } bg-slate-50 dark:bg-[#0D131D] text-slate-900 dark:text-slate-100`
      : `h-full px-2.5 ${
          open
            ? 'bg-slate-100/90 dark:bg-slate-800/70'
            : 'hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
        } text-slate-900 dark:text-slate-100`;

  return (
    <div className={`inline-flex ${variant === 'embedded' ? 'h-full' : ''} ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex items-center justify-between gap-2 text-xs transition-colors whitespace-nowrap focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          mono ? 'font-mono font-semibold tabular-nums' : 'font-medium'
        } ${baseTriggerCls} ${triggerClassName}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="text-slate-400 shrink-0 inline-flex items-center">{icon}</span>}
          <span className="truncate">{selectedOption?.label ?? String(value)}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-blue-500' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            data-custom-select-menu="true"
            role="listbox"
            aria-label={ariaLabel}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              minWidth: coords.minWidth,
              maxHeight: coords.maxHeight,
              transform: coords.openUpward ? 'translateY(-100%)' : undefined,
            }}
            className="z-[100] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-[#131C2B] shadow-xl shadow-slate-950/15 dark:shadow-black/50 p-1"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIdx;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => handleSelect(opt)}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs rounded-md text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold'
                      : isHighlighted
                        ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <span
                    className={`truncate ${mono ? 'font-mono tabular-nums' : ''}`}
                  >
                    {opt.label}
                  </span>
                  <span className="inline-flex items-center gap-2 shrink-0">
                    {opt.hint && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isSelected
                            ? 'text-blue-500/80 dark:text-blue-400/80'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {opt.hint}
                      </span>
                    )}
                    <span className="w-3.5 inline-flex items-center justify-center">
                      {isSelected && <Check className="w-3.5 h-3.5 text-blue-500 shrink-0" />}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
