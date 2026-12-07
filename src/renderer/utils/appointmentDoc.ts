import type { NavigateFunction } from 'react-router-dom';
import type { Appointment } from '../../shared/types';

/**
 * One place that decides which document an appointment opens — eval, re-eval,
 * daily note, or contractor note — so the dashboard, calendar and client chart
 * can't drift apart (the dashboard used to always open a SOAP note).
 */

const isActive = (a: Appointment) => a.status !== 'cancelled' && a.status !== 'no-show';

async function hasNoDocumentation(clientId: number): Promise<boolean> {
  const [evals, notes] = await Promise.all([
    window.api.evaluations.listByClient(clientId),
    window.api.notes.listByClient(clientId),
  ]);
  return evals.length === 0 && notes.length === 0;
}

/**
 * Booking-time check: is this client brand new to the practice — no evals, no
 * notes, and nothing on the calendar yet? If so their next appointment is the
 * initial evaluation. Any lookup failure answers "no" (falls back to a visit).
 */
export async function isNewToPractice(clientId: number): Promise<boolean> {
  try {
    if (!(await hasNoDocumentation(clientId))) return false;
    const appts: Appointment[] = await window.api.appointments.list({ clientId });
    return !appts.some(isActive);
  } catch {
    return false;
  }
}

/**
 * Open-time check for an appointment booked as a plain visit: it is really the
 * first visit (→ initial eval) when the chart has no evals and no notes, this is
 * the client's earliest appointment, and no other appointment is already the eval.
 */
export async function isFirstVisit(appt: Appointment): Promise<boolean> {
  if (!appt.client_id || appt.entity_id) return false;
  if ((appt.session_type || 'visit') !== 'visit') return false;
  if (appt.evaluation_id || appt.note_id) return false;
  try {
    if (!(await hasNoDocumentation(appt.client_id))) return false;
    const appts: Appointment[] = (await window.api.appointments.list({ clientId: appt.client_id })).filter(isActive);
    if (appts.some((a) => a.id !== appt.id && a.session_type === 'eval')) return false;
    // appointments:list is ordered by date then time, so [0] is the earliest.
    return appts.length === 0 || appts[0].id === appt.id;
  } catch {
    return false;
  }
}

/** Most recent discharge in a list of notes ('' = never discharged). An eval only
 *  counts as "on file" for the current episode of care, i.e. dated after that. */
const lastDischargeDate = (notes: Array<{ note_type?: string | null; date_of_service?: string | null }>): string =>
  notes.filter((n) => n.note_type === 'discharge').map((n) => n.date_of_service || '').sort().pop() || '';

/**
 * An appointment labelled "eval" isn't proof the eval is still owed: recurring
 * series booked before follow-ups were typed as visits, and copy/pasted eval
 * appointments, all carry the label. These two answer "was the evaluation for
 * this episode already done on an EARLIER day?" — if so the appointment is an
 * ordinary session. (Same-day evals are left alone: that is the eval visit.)
 * Any lookup failure answers "no", so the appointment's own label still wins.
 */
export async function clientEvalOnFile(clientId: number, beforeDate: string): Promise<boolean> {
  try {
    const [evals, notes] = await Promise.all([
      window.api.evaluations.listByClient(clientId),
      window.api.notes.listByClient(clientId),
    ]);
    const since = lastDischargeDate(notes);
    return evals.some((e: { eval_date?: string }) => !!e.eval_date && e.eval_date < beforeDate && e.eval_date >= since);
  } catch {
    return false;
  }
}

/** Contract patients keep their eval as a contract NOTE (note_type 'evaluation'),
 *  not in the evaluations table — so they need their own lookup. */
export async function contractEvalOnFile(contractorPatientId: number, beforeDate: string): Promise<boolean> {
  try {
    const notes: Array<{ note_type?: string | null; date_of_service?: string | null }> =
      await window.api.contractorNotes.list(contractorPatientId);
    const since = lastDischargeDate(notes);
    return notes.some((n) => n.note_type === 'evaluation' && !!n.date_of_service
      && n.date_of_service < beforeDate && n.date_of_service >= since);
  } catch {
    return false;
  }
}

/** Navigate to the right document for an appointment. */
export async function openAppointmentDoc(appt: Appointment, navigate: NavigateFunction): Promise<void> {
  // Contractor appointments → ContractorNotePage
  if (appt.entity_id) {
    navigate(appt.note_id
      ? `/contractor-note/${appt.note_id}?appointmentId=${appt.id}`
      : `/contractor-note/new?appointmentId=${appt.id}`);
    return;
  }
  if (!appt.client_id) return; // chartless consult — nothing to document against

  // An eval is already linked → go straight to it.
  if (appt.evaluation_id) {
    navigate(`/clients/${appt.client_id}/eval/${appt.evaluation_id}`);
    return;
  }
  if (appt.status === 'completed' && appt.note_id) {
    navigate(`/clients/${appt.client_id}/note/${appt.note_id}`);
    return;
  }

  let sessionType = appt.session_type || 'visit';
  if (sessionType === 'visit' && (await isFirstVisit(appt))) {
    sessionType = 'eval';
    // Record it on the appointment too, so the calendar label and the
    // documentation queue treat it as the evaluation from here on.
    try { await window.api.appointments.update(appt.id, { session_type: 'eval' }); } catch { /* still open the eval */ }
  } else if (sessionType === 'eval' && (await clientEvalOnFile(appt.client_id, appt.scheduled_date))) {
    // Labelled eval, but the evaluation is already on file from an earlier day →
    // this is a regular session. Fix the label too so the calendar and the
    // documentation queue stop asking for an eval. (Re-evals are 'recert'.)
    sessionType = 'visit';
    try { await window.api.appointments.update(appt.id, { session_type: 'visit' }); } catch { /* still open the note */ }
  }

  if (sessionType === 'eval' || sessionType === 'recert') {
    navigate(`/clients/${appt.client_id}/eval/new?type=${sessionType === 'recert' ? 'reassessment' : 'initial'}`, {
      state: { appointmentId: appt.id, appointmentDate: appt.scheduled_date },
    });
    return;
  }
  if (appt.status === 'completed' || appt.status === 'scheduled') {
    navigate(`/clients/${appt.client_id}/note/new`, {
      state: {
        appointmentId: appt.id,
        appointmentDate: appt.scheduled_date,
        appointmentTime: appt.scheduled_time,
        appointmentDuration: appt.duration_minutes,
      },
    });
  }
}
