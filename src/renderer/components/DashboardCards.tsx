import React, { useState } from 'react';
import { AlertCircle, CheckCircle, Send } from 'lucide-react';
import type { Appointment } from '../../shared/types';
import type { DocAction } from '../utils/documentationData';
import {
  appointmentName, formatTime,
  type DashboardData, type DayVisit, type OpenDoc, type Stage, type WatchItem,
} from '../utils/dashboardData';

/**
 * The dashboard's document cards (design: mockups/dashboard-redesign.html, v3).
 * Every row, tile and chip is one click to open; the ↗ that appears on hover
 * opens the same thing in its own window. All data and rules come from
 * utils/dashboardData.ts.
 */

/** Lists longer than this fold behind "See N more". */
const LIST_CAP = 10;
/** Tiles per board cell before "See N more". */
const CELL_CAP = 4;
/** Catch-up chips shown per visit; the rest fold into "+N". */
const CHIP_CAP = 2;

interface Handlers {
  /** Open a document in this window (or the fax / signature-log pop-up). */
  onRun: (action?: DocAction) => void;
  /** Open a route in its own window. */
  onPop: (route: string) => void;
}

const onEnter = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
};

function Pop({ route, onPop }: { route?: string; onPop: (route: string) => void }) {
  if (!route) return <span />;
  return (
    <button
      type="button"
      className="dash-pop"
      title="Open in its own window"
      aria-label="Open in its own window"
      onClick={(e) => { e.stopPropagation(); onPop(route); }}
    >
      ↗
    </button>
  );
}

function dayLabel(date: string, today: string): string {
  const d = new Date(date + 'T00:00:00');
  const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const diff = Math.round((d.getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
  return diff === 1 ? `Tomorrow · ${label}` : label;
}

// Per-appointment reminder control: click to send, click again to resend. Coloured by
// status (faint = none yet, slate = sent, green = confirmed, amber = failed) — same as
// the calendar. Contract visits have no client to remind, so they show the status only.
function ReminderIndicator({ appt, onSend }: { appt: Appointment; onSend: (a: Appointment) => void }) {
  const status = appt.reminder_status;
  if (appt.client_id) {
    const color = status === 'confirmed' ? 'text-emerald-500'
      : status === 'failed' ? 'text-amber-500'
      : status === 'sent' ? 'text-slate-400'
      : 'text-slate-300';
    const title = !status || status === 'none' ? 'Send appointment reminder'
      : status === 'confirmed' ? 'Confirmed by client — click to resend'
      : status === 'failed' ? 'Reminder failed — click to resend'
      : 'Reminder sent — click to resend';
    return (
      <button
        type="button"
        className={`w-6 h-6 flex items-center justify-center rounded hover:bg-teal-50 transition-colors flex-shrink-0 ${color} hover:text-teal-600`}
        title={title}
        aria-label={title}
        onClick={(e) => { e.stopPropagation(); onSend(appt); }}
      >
        <Send size={14} />
      </button>
    );
  }
  const passive = status === 'confirmed' ? { icon: <CheckCircle size={15} className="text-emerald-500" />, title: 'Reminder confirmed by client' }
    : status === 'sent' ? { icon: <Send size={13} className="text-slate-400" />, title: 'Reminder sent' }
    : status === 'failed' ? { icon: <AlertCircle size={15} className="text-amber-500" />, title: 'Reminder failed to send' }
    : null;
  return <span className="w-6 flex items-center justify-center flex-shrink-0" title={passive?.title}>{passive?.icon}</span>;
}

// ── My day ──

interface MyDayProps extends Handlers {
  data: DashboardData;
  onCalendar: (date: string) => void;
  onDocumentation: () => void;
  onSendReminder: (appt: Appointment) => void;
}

function VisitRow({ v, onRun, onPop, onCalendar, onDocumentation }: { v: DayVisit } & Omit<MyDayProps, 'data' | 'onSendReminder'>) {
  const open = () => (v.action ? onRun(v.action) : onCalendar(v.appt.scheduled_date));
  const extra = v.chips.length - CHIP_CAP;
  return (
    <div
      role="button"
      tabIndex={0}
      className={`dash-dgrid dash-visit ${v.stage === 'done' ? 'isdone' : ''} ${v.stage === 'off' ? 'isoff' : ''} ${v.now ? 'now' : ''}`}
      title={v.title}
      onClick={open}
      onKeyDown={onEnter(open)}
    >
      <span className="time">{v.time}</span>
      <span className="who" title={v.sub ? `${v.name} · ${v.sub}` : undefined}>{v.name}{v.sub ? <small> · {v.sub}</small> : null}</span>
      <span className={`dash-kind k-${v.kind}`}>{v.kindLabel}</span>
      <span className={`dash-st ${v.stage}`}>{v.stage === 'done' ? '✓ ' : ''}{v.label}</span>
      <span className="dash-owes">
        {v.chips.length === 0 && <span className="nil">—</span>}
        {v.chips.slice(0, CHIP_CAP).map((c) => (
          <button
            key={c.key}
            type="button"
            className={`dash-owe ${c.stage} ${c.bad ? 'bad' : ''}`}
            title={c.title}
            onClick={(e) => { e.stopPropagation(); onRun(c.action); }}
          >
            {c.short}
          </button>
        ))}
        {extra > 0 && (
          <button
            type="button"
            className="dash-owe plus"
            title={v.chips.slice(CHIP_CAP).map((c) => c.title).join('\n')}
            onClick={(e) => { e.stopPropagation(); onDocumentation(); }}
          >
            +{extra}
          </button>
        )}
      </span>
      <Pop route={v.route} onPop={onPop} />
    </div>
  );
}

export function MyDayCard({ data, onRun, onPop, onCalendar, onDocumentation, onSendReminder }: MyDayProps) {
  const { visits, upcoming, today } = data;
  const live = visits.filter((v) => v.stage !== 'off').length;
  // With nothing on today, the next days are the useful part — start them open.
  const [showNext, setShowNext] = useState<boolean | null>(null);
  const nextOpen = showNext ?? visits.length === 0;
  const next = upcoming[0];

  let shown = 0;
  const nextDays = upcoming.filter((g) => { const ok = shown < LIST_CAP; shown += g.appts.length; return ok; });
  const laterCount = upcoming.reduce((n, g) => n + g.appts.length, 0) - nextDays.reduce((n, g) => n + g.appts.length, 0);

  return (
    <div className="card dash-card" data-dash="my-day">
      <div className="dash-ch">
        <h2>My day</h2>
        <span className="dash-ct">{live} visit{live === 1 ? '' : 's'}</span>
        {live > 0 && <span className="sub">{data.documented} documented · {data.toGo} to go</span>}
        <button type="button" className="link" onClick={() => onCalendar(today)}>Calendar →</button>
      </div>

      {visits.length === 0 ? (
        <div className="dash-empty">No visits today.</div>
      ) : (
        <>
          <div className="dash-dgrid dash-dhead"><span>Time</span><span>Client</span><span>Visit</span><span>Today</span><span>Catch up</span><span /></div>
          {visits.map((v) => (
            <VisitRow key={v.key} v={v} onRun={onRun} onPop={onPop} onCalendar={onCalendar} onDocumentation={onDocumentation} />
          ))}
        </>
      )}

      {next && (
        <div className="dash-foot">
          Next: {dayLabel(next.date, today)} · {next.appts.length} visit{next.appts.length === 1 ? '' : 's'}
          <button type="button" aria-expanded={nextOpen} onClick={() => setShowNext(!nextOpen)}>{nextOpen ? 'Hide ‹' : 'Show ›'}</button>
        </div>
      )}
      {next && nextOpen && (
        <div data-dash="upcoming">
          {nextDays.map((g) => (
            <React.Fragment key={g.date}>
              <div className="dash-day">{dayLabel(g.date, today)} · {g.appts.length}</div>
              {g.appts.map((a) => {
                const kind = a.session_type === 'eval' ? 'eval' : a.session_type === 'recert' ? 'recert' : 'tx';
                const go = () => onCalendar(a.scheduled_date);
                return (
                  <div key={a.id} role="button" tabIndex={0} className="dash-ugrid" title="Open the calendar on this day" onClick={go} onKeyDown={onEnter(go)}>
                    <span className="time">{formatTime(a.scheduled_time)}</span>
                    <span className="who">{appointmentName(a)}{a.entity_id != null && a.entity_name ? <small> · {a.entity_name}</small> : null}{a.status === 'tentative' ? <small> · tentative</small> : a.status === 'confirmed' ? <small> · confirmed</small> : null}</span>
                    <span className={`dash-kind k-${kind}`}>{kind === 'eval' ? 'Evaluation' : kind === 'recert' ? 'Recert' : 'Treatment'}</span>
                    <ReminderIndicator appt={a} onSend={onSendReminder} />
                  </div>
                );
              })}
            </React.Fragment>
          ))}
          {laterCount > 0 && (
            <button type="button" className="dash-more wide" onClick={() => onCalendar(next.date)}>
              {laterCount} more on the calendar →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── To do board ──

const STAGES: Array<{ key: Stage; label: string }> = [
  { key: 'new', label: 'Not started' },
  { key: 'draft', label: 'Draft · finish' },
  { key: 'sign', label: 'Ready to sign' },
];

function Tile({ doc, onRun, onPop }: { doc: OpenDoc } & Handlers) {
  const open = () => onRun(doc.action);
  return (
    <div
      role="button"
      tabIndex={0}
      className={`dash-tile ${doc.stage} ${doc.bad ? 'bad' : ''}`}
      title={doc.title}
      onClick={open}
      onKeyDown={onEnter(open)}
    >
      <b>{doc.name}</b>
      <span>{doc.when}{doc.bad && doc.age ? ` · ${doc.age.replace('overdue', 'over')}` : ''}</span>
      <Pop route={doc.route} onPop={onPop} />
    </div>
  );
}

function MdRow({ doc, onRun }: { doc: OpenDoc; onRun: Handlers['onRun'] }) {
  const open = () => onRun(doc.action);
  return (
    <div role="button" tabIndex={0} className="dash-row" title={doc.stage === 'fax' ? 'Open the fax form' : 'Open the signature log: mark it received, or fax again'} onClick={open} onKeyDown={onEnter(open)}>
      <span className={`dash-st ${doc.stage}`}>{doc.stage === 'fax' ? 'Fax to MD' : 'Waiting'}</span>
      <span className="who">{doc.name}</span>
      <span className="what">{doc.type === 'recert' ? 'Recert' : 'Eval'} · {doc.when}</span>
      <span className={`age ${doc.bad ? 'bad' : ''}`}>{doc.age}</span>
    </div>
  );
}

export function TodoBoardCard({ data, onRun, onPop, onDocumentation }: { data: DashboardData; onDocumentation: () => void } & Handlers) {
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const expand = (key: string) => setOpened((prev) => new Set(prev).add(key));
  const toFax = data.md.filter((d) => d.stage === 'fax').length;
  const waiting = data.md.length - toFax;
  const mdShown = opened.has('md') ? data.md : data.md.slice(0, LIST_CAP);

  return (
    <div className="card dash-card" data-dash="todo">
      <div className="dash-ch">
        <h2>To do</h2>
        {data.late > 0 && <span className="dash-ct bad">{data.late} late</span>}
        <span className="dash-ct">{data.total}</span>
        {data.total === 0 && <span className="sub">all caught up</span>}
        <button type="button" className="link" onClick={onDocumentation}>Documentation →</button>
      </div>

      <div className="dash-board">
        <div className="bh" />
        {STAGES.map((s) => <div key={s.key} className={`bh ${s.key}`}>{s.label}</div>)}
        {data.board.map((row) => (
          <React.Fragment key={row.type}>
            <div className={`bt r-${row.type}`}>
              {row.label}
              <small>{row.total}{row.late > 0 ? <b>{row.late} late</b> : null}</small>
            </div>
            {STAGES.map((s) => {
              const docs = row.cells[s.key];
              const cellKey = `${row.type}-${s.key}`;
              const shown = opened.has(cellKey) ? docs : docs.slice(0, CELL_CAP);
              return (
                <div key={s.key} data-cell={cellKey}>
                  {docs.length === 0 && <div className="nil">—</div>}
                  {shown.map((d) => <Tile key={d.key} doc={d} onRun={onRun} onPop={onPop} />)}
                  {docs.length > shown.length && (
                    <button type="button" className="dash-more" onClick={() => expand(cellKey)}>See {docs.length - shown.length} more</button>
                  )}
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>

      {data.md.length > 0 && (
        <>
          <div className="dash-sec">
            <h3>MD signatures</h3>
            <span className="dash-ct">{data.md.length}</span>
            <div className="tally">
              {toFax > 0 && <span className="fax">{toFax} to fax</span>}
              {waiting > 0 && <span className="wait">{waiting} waiting</span>}
            </div>
          </div>
          {mdShown.map((d) => <MdRow key={d.key} doc={d} onRun={onRun} />)}
          {data.md.length > mdShown.length && (
            <button type="button" className="dash-more wide" onClick={() => expand('md')}>See {data.md.length - mdShown.length} more</button>
          )}
        </>
      )}
    </div>
  );
}

// ── Running out ──

export function RunningOutCard({ items, onGo }: { items: WatchItem[]; onGo: (to: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, LIST_CAP);
  return (
    <div className="card dash-card" data-dash="running-out">
      <div className="dash-ch">
        <h2>Running out</h2>
        <span className="dash-ct">{items.length}</span>
        <span className="sub">authorizations · MD orders · charts</span>
      </div>
      {items.length === 0 && <div className="dash-empty">Nothing is running out.</div>}
      {shown.map((i) => {
        const go = () => onGo(i.to);
        return (
          <div key={i.key} role="button" tabIndex={0} className="dash-row" onClick={go} onKeyDown={onEnter(go)}>
            <span className={`dash-type ty-${i.kind}`}>{i.label}</span>
            <span className="who">{i.name}</span>
            <span className={`what ${i.bad ? 'bad' : ''}`}>{i.what}</span>
            <span className="dash-go">{i.go}</span>
          </div>
        );
      })}
      {items.length > shown.length && (
        <button type="button" className="dash-more wide" onClick={() => setAll(true)}>See {items.length - shown.length} more</button>
      )}
    </div>
  );
}
