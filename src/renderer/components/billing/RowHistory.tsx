import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { lastStep, shortDay, when, type BillingRow } from './billingView';

/** The last thing that happened to a row, with its date and time. Click it for everything, first to last. */
export default function RowHistory({ row, today }: { row: BillingRow; today: string }) {
  const [open, setOpen] = useState(false);
  const last = lastStep(row);
  if (!last) return null;
  const visits = row.items.filter((i, n, all) => i.date && all.findIndex((x) => x.date === i.date && x.note_id === i.note_id) === n)
    .sort((a, b) => a.date.localeCompare(b.date));
  const steps = row.first.steps || [];
  return (
    <div className="bv-hist">
      <button type="button" className="bv-when" aria-expanded={open} onClick={() => setOpen(!open)} title="Show the history">
        {last.what} {when(last.at, today)}{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {open && (
        <ol>
          {visits.map((i) => (
            <li key={i.key}>
              <span>{shortDay(i.date)}</span>
              <span>Visit{i.signedAt ? `, note signed ${when(i.signedAt, today)}` : ''}{i.earlyForm ? `, claim form made early ${when(i.earlyForm, today)}` : ''}</span>
            </li>
          ))}
          {steps.map((s, n) => <li key={n}><span>{when(s.at, today)}</span><span>{s.what}</span></li>)}
        </ol>
      )}
    </div>
  );
}
