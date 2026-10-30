import React, { useRef, useEffect } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';

interface PriceInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called after a stepper press ends (so callers that save on blur can save) */
  onCommit?: () => void;
  onBlur?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  step?: number;
  placeholder?: string;
  className?: string;
  /** 'cell' = borderless table cell (default); 'field' = regular form input */
  variant?: 'cell' | 'field';
}

/**
 * Dollar input with ▲▼ buttons: click moves by `step` ($5), holding repeats and speeds up.
 * Typed values keep their cents; arrow keys also move by `step`.
 */
export default function PriceInput({
  value, onChange, onCommit, onBlur, onKeyDown, step = 5, placeholder = '0.00', className = '', variant = 'cell',
}: PriceInputProps) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  const bump = (dir: 1 | -1) => {
    const cur = parseFloat(valueRef.current) || 0;
    const next = Math.max(0, Math.round((cur + dir * step) * 100) / 100);
    const str = String(next);
    valueRef.current = str;
    onChangeRef.current(str);
  };

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (held.current) {
      held.current = false;
      // let React apply the last change before the caller saves
      setTimeout(() => onCommitRef.current?.(), 0);
    }
  };

  const start = (dir: 1 | -1) => (e: React.PointerEvent) => {
    e.preventDefault();
    held.current = true;
    bump(dir);
    const began = Date.now();
    const tick = () => {
      bump(dir);
      const t = Date.now() - began;
      timer.current = setTimeout(tick, t > 2000 ? 30 : t > 1000 ? 70 : 140);
    };
    timer.current = setTimeout(tick, 400);
  };

  useEffect(() => stop, []);

  const btn = 'flex-1 flex items-center justify-center px-1 text-[var(--color-text-tertiary)] hover:text-teal-600 hover:bg-teal-50 select-none';

  return (
    <div className={`relative flex items-stretch ${className}`}>
      <span className={`absolute ${variant === 'field' ? 'left-3' : 'left-2'} top-1/2 -translate-y-1/2 text-sm text-[var(--color-text-tertiary)] pointer-events-none`}>$</span>
      <input
        type="number"
        min={0}
        step={step}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            bump(e.key === 'ArrowUp' ? 1 : -1);
            return;
          }
          onKeyDown?.(e);
        }}
        className={`${variant === 'field'
          ? 'input pl-7 pr-9'
          : 'w-full min-w-0 bg-transparent rounded pl-5 pr-7 py-1 text-sm text-right font-medium border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none'
        } [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
      />
      <div className={`absolute flex flex-col rounded overflow-hidden ${variant === 'field' ? 'right-1 top-1 bottom-1 w-6' : 'right-0.5 top-0.5 bottom-0.5 w-5'}`}>
        <button type="button" tabIndex={-1} title={`+$${step} (hold to speed up)`} className={btn}
          onPointerDown={start(1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}>
          <ChevronUp size={11} />
        </button>
        <button type="button" tabIndex={-1} title={`−$${step} (hold to speed up)`} className={btn}
          onPointerDown={start(-1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}>
          <ChevronDown size={11} />
        </button>
      </div>
    </div>
  );
}
