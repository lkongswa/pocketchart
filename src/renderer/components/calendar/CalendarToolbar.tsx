import React, { useEffect, useRef, useState } from 'react';
import { addDays, addMonths, endOfWeek, format, isSameDay, isSameMonth, isSameWeek, startOfMonth, startOfWeek } from 'date-fns';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { readTypedDate } from '../../../shared/goToDate';

type View = 'day' | 'week' | 'month';

interface CalendarToolbarProps {
  currentView: View;
  onViewChange: (view: View) => void;
  currentDate: Date;
  onNavigate: (direction: 'prev' | 'next' | 'today') => void;
  onGoToDate: (date: Date) => void;
  pickerOpen: boolean;
  onPickerOpenChange: (open: boolean) => void;
}

const WEEK = { weekStartsOn: 1 } as const;
const VIEWS: Array<[View, string, string]> = [['day', 'Day', 'D'], ['week', 'Week', 'W'], ['month', 'Month', 'M']];

/** What the calendar is showing: "Sunday, December 20, 2026" · "December 14 – 20, 2026" · "December 2026". */
function titleFor(view: View, date: Date): string {
  if (view === 'day') return format(date, 'EEEE, MMMM d, yyyy');
  if (view === 'month') return format(date, 'MMMM yyyy');
  const a = startOfWeek(date, WEEK), b = endOfWeek(date, WEEK);
  if (isSameMonth(a, b)) return `${format(a, 'MMMM d')} – ${format(b, 'd, yyyy')}`;
  return `${format(a, a.getFullYear() === b.getFullYear() ? 'MMM d' : 'MMM d, yyyy')} – ${format(b, 'MMM d, yyyy')}`;
}

export default function CalendarToolbar({ currentView, onViewChange, currentDate, onNavigate, onGoToDate, pickerOpen, onPickerOpenChange }: CalendarToolbarProps) {
  const titleRef = useRef<HTMLButtonElement>(null);
  const step = currentView; // the arrows move by whatever is on screen

  return (
    <div className="calnav">
      <button type="button" className="calnav-btn" onClick={() => onNavigate('today')} title="Jump to today (T)">Today</button>
      <div className="flex">
        <button type="button" className="calnav-arrow" onClick={() => onNavigate('prev')} aria-label={`Previous ${step}`} title={`Previous ${step} (←)`}><ChevronLeft size={20} /></button>
        <button type="button" className="calnav-arrow" onClick={() => onNavigate('next')} aria-label={`Next ${step}`} title={`Next ${step} (→)`}><ChevronRight size={20} /></button>
      </div>

      <div className="relative min-w-0">
        <button
          ref={titleRef}
          type="button"
          className="calnav-title"
          onClick={() => onPickerOpenChange(!pickerOpen)}
          aria-haspopup="dialog"
          aria-expanded={pickerOpen}
          title="Go to a date (G)"
        >
          <span aria-live="polite">{titleFor(currentView, currentDate)}</span>
          <ChevronDown size={18} className={pickerOpen ? 'rotate-180' : ''} />
        </button>
        {pickerOpen && (
          <DatePopover
            view={currentView}
            date={currentDate}
            onPick={(d) => { onGoToDate(d); onPickerOpenChange(false); titleRef.current?.focus(); }}
            onClose={(refocus) => { onPickerOpenChange(false); if (refocus) titleRef.current?.focus(); }}
            anchor={titleRef}
          />
        )}
      </div>

      <div className="seg calnav-views" role="group" aria-label="Calendar view">
        {VIEWS.map(([value, label, key]) => (
          <button key={value} type="button" className={currentView === value ? 'on' : ''} aria-pressed={currentView === value} onClick={() => onViewChange(value)} title={`${label} view (${key})`}>{label}</button>
        ))}
      </div>
    </div>
  );
}

/** Type a date, or click one. The month name opens the twelve months, for longer jumps. */
function DatePopover({ view, date, onPick, onClose, anchor }: {
  view: View;
  date: Date;
  onPick: (d: Date) => void;
  onClose: (refocus: boolean) => void;
  anchor: React.RefObject<HTMLButtonElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(date); // the day the keyboard is on; its month is the one shown
  const [months, setMonths] = useState(view === 'month');
  const [typed, setTyped] = useState('');
  const [bad, setBad] = useState(false);
  const moveFocus = useRef(false);
  const today = new Date();

  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  });

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    box.current?.querySelector<HTMLButtonElement>('.calpick-grid [tabindex="0"]')?.focus();
  }, [focus, months]);

  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const d = readTypedDate(typed);
    if (d) onPick(d); else setBad(true);
  };

  const gridKey = (e: React.KeyboardEvent) => {
    const by = (n: number) => (months ? addMonths(focus, n) : addDays(focus, n));
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => by(-1),
      ArrowRight: () => by(1),
      ArrowUp: () => by(months ? -3 : -7),
      ArrowDown: () => by(months ? 3 : 7),
      Home: () => (months ? addMonths(focus, -focus.getMonth()) : startOfWeek(focus, WEEK)),
      End: () => (months ? addMonths(focus, 11 - focus.getMonth()) : endOfWeek(focus, WEEK)),
      PageUp: () => addMonths(focus, months || e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, months || e.shiftKey ? 12 : 1),
    };
    if (!moves[e.key]) return;
    e.preventDefault();
    moveFocus.current = true;
    setFocus(moves[e.key]());
  };

  const pickMonth = (m: number) => {
    const d = addMonths(focus, m - focus.getMonth());
    if (view === 'month') { onPick(d); return; }
    moveFocus.current = true;
    setFocus(d);
    setMonths(false);
  };

  const first = startOfWeek(startOfMonth(focus), WEEK);
  const unit = months ? 'year' : 'month';
  const shown = (d: Date) => (view === 'day' ? isSameDay(d, date) : view === 'week' ? isSameWeek(d, date, WEEK) : isSameMonth(d, date));

  return (
    <div
      ref={box}
      className="calpick"
      role="dialog"
      aria-label="Go to a date"
      // keep the calendar's own one-key shortcuts out of it
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(true); } }}
    >
      <form onSubmit={go} className="calpick-type">
        <input
          autoFocus
          className="input"
          value={typed}
          onChange={(e) => { setTyped(e.target.value); setBad(false); }}
          placeholder="Type a date, like 3/14"
          aria-label="Type a date"
          aria-invalid={bad}
        />
        <button type="submit" className="btn-primary" disabled={!typed.trim()}>Go</button>
      </form>
      {bad && <p className="calpick-bad" role="alert">That isn't a date. Try 3/14 or 3/14/2027.</p>}

      <div className="calpick-head">
        <button type="button" className="calnav-arrow" onClick={() => setFocus(addMonths(focus, months ? -12 : -1))} aria-label={`Previous ${unit}`}><ChevronLeft size={18} /></button>
        <button type="button" className="calpick-month" onClick={() => setMonths(!months)} aria-expanded={months} title={months ? 'Back to days' : 'Pick a month'}>
          {format(focus, months ? 'yyyy' : 'MMMM yyyy')} <ChevronDown size={15} className={months ? 'rotate-180' : ''} />
        </button>
        <button type="button" className="calnav-arrow" onClick={() => setFocus(addMonths(focus, months ? 12 : 1))} aria-label={`Next ${unit}`}><ChevronRight size={18} /></button>
      </div>

      {months ? (
        <div className="calpick-grid months" onKeyDown={gridKey}>
          {Array.from({ length: 12 }, (_, m) => {
            const d = new Date(focus.getFullYear(), m, 1);
            return (
              <button
                key={m}
                type="button"
                tabIndex={m === focus.getMonth() ? 0 : -1}
                className={`${isSameMonth(d, date) ? 'on' : ''} ${isSameMonth(d, today) ? 'today' : ''}`}
                aria-label={format(d, 'MMMM yyyy')}
                onClick={() => pickMonth(m)}
              >{format(d, 'MMM')}</button>
            );
          })}
        </div>
      ) : (
        <div className="calpick-grid" onKeyDown={gridKey}>
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} aria-hidden="true">{d}</span>)}
          {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((d) => (
            <button
              key={+d}
              type="button"
              tabIndex={isSameDay(d, focus) ? 0 : -1}
              className={`${isSameMonth(d, focus) ? '' : 'out'} ${shown(d) ? (view === 'week' ? 'wk' : 'on') : ''} ${isSameDay(d, today) ? 'today' : ''}`}
              aria-label={format(d, 'EEEE, MMMM d, yyyy')}
              aria-current={isSameDay(d, today) ? 'date' : undefined}
              onClick={() => onPick(d)}
            >{d.getDate()}</button>
          ))}
        </div>
      )}
    </div>
  );
}
