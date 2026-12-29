import type { AppointmentStatus } from './types';

/**
 * How the visit statuses group together. Use these instead of comparing to 'scheduled' directly.
 *
 * - Scheduled and Confirmed are the same everywhere except their look: a planned visit that is
 *   expected to happen. Confirmed is set by hand, or when the client texts back yes to a reminder.
 * - Tentative is a pencilled-in hold: it keeps its slot on the calendar, but sends no reminder and
 *   never asks for a note or a bill until it is changed to another status.
 */
export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  tentative: 'Tentative',
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  'no-show': 'No Show',
};

/** Scheduled or Confirmed: a visit that is expected to happen and has not been marked yet. */
export const isPlanned = (status: string | null | undefined): boolean => status === 'scheduled' || status === 'confirmed';

export const isTentative = (status: string | null | undefined): boolean => status === 'tentative';

/** Not yet marked attended, cancelled or no-show (Tentative, Scheduled or Confirmed). */
export const isUnmarked = (status: string | null | undefined): boolean => isPlanned(status) || isTentative(status);

/** For SQL: `status IN (${PLANNED_SQL})`. */
export const PLANNED_SQL = "'scheduled', 'confirmed'";
export const UNMARKED_SQL = "'scheduled', 'confirmed', 'tentative'";
