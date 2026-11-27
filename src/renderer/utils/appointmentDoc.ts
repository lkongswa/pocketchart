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
