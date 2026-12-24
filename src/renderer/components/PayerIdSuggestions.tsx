/** Under the chart's Payer ID box: matches from the clearinghouse's payer list, to pick instead of type. */
import React, { useEffect, useState } from 'react';
import type { ClearinghousePayer } from '../../shared/types';

interface Props {
  /** The insurance's name, as typed in the chart. */
  payerName: string;
  /** What is in the Payer ID box now. Words here are searched for; a real ID is left alone. */
  payerId: string;
  /** The patient's state, so the insurance for their state comes first. */
  state: string;
  onPick: (payer: ClearinghousePayer) => void;
}

/** A payer ID is short and has no spaces ('01192', 'SB580'). Anything else is someone typing a name. */
const looksLikeId = (text: string) => /^[A-Za-z0-9]{3,10}$/.test(text.trim()) && /\d/.test(text);

export default function PayerIdSuggestions({ payerName, payerId, state, onPick }: Props) {
  const [connected, setConnected] = useState(false);
  const [found, setFound] = useState<ClearinghousePayer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    window.api.clearinghouse.getStatus().then((s: { connected: boolean }) => setConnected(!!s?.connected)).catch(() => setConnected(false));
  }, []);

  const typedName = payerId.trim() && !looksLikeId(payerId) ? payerId.trim() : '';
  const query = typedName || (looksLikeId(payerId) ? '' : payerName.trim());

  useEffect(() => {
    setFound(null);
    setFailed(false);
    if (!connected || query.length < 3) return;
    let live = true;
    setBusy(true);
    // Waits for a pause in typing, so each letter isn't its own lookup.
    const timer = setTimeout(() => {
      window.api.clearinghouse.findPayers(query)
        .then((list: ClearinghousePayer[]) => { if (live) setFound(list || []); })
        .catch(() => { if (live) setFailed(true); })
        .finally(() => { if (live) setBusy(false); });
    }, 450);
    return () => { live = false; clearTimeout(timer); setBusy(false); };
  }, [connected, query]);

  if (!connected) return <p className="text-xs text-[var(--color-text-tertiary)] mt-1">For electronic claims</p>;
  if (looksLikeId(payerId)) return <p className="text-xs text-[var(--color-text-tertiary)] mt-1">For electronic claims</p>;
  if (query.length < 3) return <p className="text-xs text-[var(--color-text-tertiary)] mt-1">Type the insurance’s name to see its Payer ID.</p>;

  const st = state.trim().toUpperCase();
  const ranked = (found || [])
    .filter((p) => p.claims !== 'no')
    .sort((a, b) => Number((b.state || '').toUpperCase() === st) - Number((a.state || '').toUpperCase() === st))
    .slice(0, 6);

  return (
    <div className="mt-1" data-testid="payer-id-suggestions">
      {busy && <p className="text-xs text-[var(--color-text-tertiary)]">Looking up “{query}”…</p>}
      {failed && <p className="text-xs text-[var(--color-text-tertiary)]">Couldn’t reach Claim.MD. Type the Payer ID, or try again.</p>}
      {found && ranked.length === 0 && <p className="text-xs text-[var(--color-text-tertiary)]">No insurance called “{query}” takes electronic claims. Check the spelling.</p>}
      {ranked.length > 0 && (
        <>
          <p className="text-xs text-[var(--color-text-tertiary)]">Pick the one that matches the patient’s card:</p>
          <ul className="mt-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)] max-h-48 overflow-auto">
            {ranked.map((p, n) => (
              <li key={`${p.payerId}-${n}`}>
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-[var(--color-hover)]"
                  onClick={() => onPick(p)}
                >
                  <span className="min-w-0 truncate">{p.payerName}{p.state ? ` (${p.state})` : ''}</span>
                  <span className="flex-shrink-0 font-semibold tabular-nums">
                    {p.payerId}
                    {p.claims === 'enrollment' && <span className="ml-2 font-normal text-xs text-[var(--color-text-tertiary)]">needs sign-up</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
