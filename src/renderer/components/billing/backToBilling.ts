/**
 * Going from Billing to a note and back. Billing sends its own address along when it opens a note;
 * the note page returns there when it is done and says which visit to point at.
 */
import { useEffect } from 'react';
import type { BillingLane, BillingOverview, BillingStage } from '../../../shared/billingOverview';
import { LANE_NAME, STEPS } from './billingView';

/** The visit Billing should show when it opens. */
export interface Landed {
  noteId?: number | null;
  evalId?: number | null;
  /** Said when the visit has nothing left to do in Billing, like a signed evaluation. */
  done?: string;
  /** Opens the claim window for it straight away. */
  claim?: boolean;
}

/** The Billing address a note was opened from, or null when it was opened from anywhere else. */
export function billingReturn(state: unknown): string | null {
  const to = (state as { returnTo?: unknown } | null)?.returnTo;
  return typeof to === 'string' && (to.startsWith('/billing') || /^\/clients\/\d+\?tab=billing$/.test(to)) ? to : null;
}

/** "Sign" in Billing opens the note down at its signature. "Edit" opens it at the top. */
export function useScrollToSign(state: unknown, ready: boolean): void {
  const wanted = !!(state as { toSign?: boolean } | null)?.toSign;
  useEffect(() => {
    if (!wanted || !ready) return;
    const t = setTimeout(() => document.querySelector('[data-sign-here]')?.scrollIntoView({ block: 'center' }), 150);
    return () => clearTimeout(t);
  }, [wanted, ready]);
}

export const stageTitle = (lane: BillingLane, stage: BillingStage): string => STEPS[lane].find(([k]) => k === stage)?.[1] || '';

/** "Insurance, under Needs claim": where a visit is in Billing right now. Null when it isn't there. */
export function placeOfNote(data: BillingOverview, noteId: number): string | null {
  const i = data.items.find((x) => x.note_id === noteId && x.stage !== 'paid') || data.items.find((x) => x.note_id === noteId);
  return i ? `${LANE_NAME[i.lane]}, under ${stageTitle(i.lane, i.stage)}` : null;
}
