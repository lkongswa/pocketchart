// Fax Utilities — Provider-agnostic helpers for fax number normalization and smart matching.
// Extracted from srfax.ts — these functions work identically regardless of which fax provider is active.

import Database from 'better-sqlite3';

// ── Fax number normalization ──

export function normalizeFaxNumber(fax: string): string {
  // Strip everything except digits
  const digits = fax.replace(/\D/g, '');
  // Remove leading country code
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

// ── Naming a received fax ──

/** What we faxed out and were waiting to get back (a fax_log row joined to its eval / note). */
export interface AwaitedFax {
  eval_id?: number | null;
  note_id?: number | null;
  eval_type?: string | null;
  eval_date?: string | null;
  note_type?: string | null;
  note_date?: string | null;
  sent_label?: string | null;
  abn_included?: number | null;
}

/** YYYY-MM-DD in local time, so an evening fax isn't dated tomorrow. Falls back to today. */
function localDay(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = s ? new Date(/^\d{4}-\d{2}-\d{2} /.test(s) ? s.replace(' ', 'T') : s) : new Date();
  const d = isNaN(parsed.getTime()) ? new Date() : parsed;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * File name for a received fax, from what it answers: "Signed recertification 2026-12-11
 * (received 2026-12-17).pdf". Without a linked send, the category it was filed under names it.
 */
export function receivedFaxName(args: {
  awaited?: AwaitedFax | null;
  category?: string;
  faxNumber?: string;
  receivedAt?: string | null;
}): string {
  const { awaited: a, category } = args;
  let what = '';
  let about = '';
  if (a?.eval_id) {
    what = a.eval_type === 'reassessment' ? 'Signed recertification'
      : a.eval_type === 'discharge' ? 'Signed discharge evaluation'
      : 'Signed plan of care';
    about = a.eval_date || '';
  } else if (a?.note_id) {
    what = a.note_type === 'progress_report' ? 'Signed progress report'
      : a.note_type === 'recertification' ? 'Signed recertification'
      : a.note_type === 'discharge' ? 'Signed discharge summary'
      : 'Signed treatment note';
    about = a.note_date || '';
  } else if (a && (a.sent_label || a.abn_included)) {
    what = a.abn_included
      ? (String(a.sent_label || '').startsWith('Intake') ? 'Signed intake packet and ABN' : 'Signed Medicare ABN')
      : 'Signed intake packet';
  } else {
    const byCategory: Record<string, string> = {
      signed_poc: 'Signed plan of care',
      recertification: 'Recertification',
      physician_order: 'Physician order',
      prior_authorization: 'Prior authorization',
      intake_form: 'Intake form',
      discharge_summary: 'Discharge summary',
    };
    what = byCategory[category || ''] || `Fax from ${normalizeFaxNumber(args.faxNumber || '') || 'unknown number'}`;
  }
  return `${what}${about ? ` ${localDay(about)}` : ''} (received ${localDay(args.receivedAt)}).pdf`;
}

// ── Smart client matching ──

export type MatchConfidence = 'exact' | 'name' | 'partial' | 'unmatched' | 'ambiguous';

/**
 * 4-tier smart matching: attempts to match an inbound fax caller ID to a client.
 * 1. Exact match on client.referring_fax
 * 2. Match via physicians table (fax_number → linked clients)
 * 3. Partial match on last 7 digits of phone numbers
 * 4. No match
 */
export function matchFaxToClient(
  callerFaxNumber: string,
  db: Database.Database
): { clientId: number | null; confidence: MatchConfidence } {
  const normalized = normalizeFaxNumber(callerFaxNumber);
  if (!normalized) return { clientId: null, confidence: 'unmatched' };

  // Tier 1: Exact match on client's referring_fax
  const clients = db.prepare(
    "SELECT id, referring_fax FROM clients WHERE deleted_at IS NULL AND referring_fax != ''"
  ).all() as Array<{ id: number; referring_fax: string }>;

  for (const client of clients) {
    if (normalizeFaxNumber(client.referring_fax) === normalized) {
      return { clientId: client.id, confidence: 'exact' };
    }
  }

  // Tier 2: Match via physicians table
  const physicians = db.prepare(
    "SELECT id, fax_number FROM physicians WHERE deleted_at IS NULL AND fax_number != ''"
  ).all() as Array<{ id: number; fax_number: string }>;

  for (const physician of physicians) {
    if (normalizeFaxNumber(physician.fax_number) === normalized) {
      // Find client(s) linked to this physician — handle same MD for multiple clients
      const linkedClients = db.prepare(
        'SELECT id FROM clients WHERE deleted_at IS NULL AND referring_physician_id = ?'
      ).all(physician.id) as Array<{ id: number }>;
      if (linkedClients.length === 1) {
        return { clientId: linkedClients[0].id, confidence: 'name' };
      } else if (linkedClients.length > 1) {
        return { clientId: null, confidence: 'ambiguous' };
      }
    }
  }

  // Tier 3: Partial match on last 7 digits of phone numbers
  const last7 = normalized.slice(-7);
  if (last7.length === 7) {
    const phoneClients = db.prepare(
      "SELECT id, phone FROM clients WHERE deleted_at IS NULL AND phone != ''"
    ).all() as Array<{ id: number; phone: string }>;

    for (const client of phoneClients) {
      const clientDigits = normalizeFaxNumber(client.phone);
      if (clientDigits.slice(-7) === last7) {
        return { clientId: client.id, confidence: 'partial' };
      }
    }
  }

  // Tier 4: No match
  return { clientId: null, confidence: 'unmatched' };
}
