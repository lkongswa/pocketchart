/**
 * Extra time blocks on a note — for split visits (e.g. a double session with a break).
 *
 * The first block always lives in notes.time_in / notes.time_out (so every existing
 * consumer keeps working). Any additional blocks are stored as JSON in
 * notes.extra_time_segments: [{ "time_in": "HH:MM", "time_out": "HH:MM" }, ...].
 * Total documented minutes = sum of every block, so breaks are excluded.
 */

import { calculateTreatmentMinutes } from './eightMinuteRule';

export interface TimeSegment {
  time_in: string;
  time_out: string;
}

/** Parse the raw DB column. Tolerates null/blank/garbage → []. */
export function parseTimeSegments(raw: string | null | undefined): TimeSegment[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((s: any) => ({
      time_in: String(s?.time_in ?? ''),
      time_out: String(s?.time_out ?? ''),
    }));
  } catch {
    return [];
  }
}

/** Serialize for the DB; drops fully-empty rows so a stray "+ Add" doesn't persist. */
export function serializeTimeSegments(segments: TimeSegment[]): string {
  const kept = segments.filter(s => s.time_in || s.time_out);
  return kept.length ? JSON.stringify(kept) : '';
}

/** All blocks on a note in order: the primary time_in/out first, then the extras. */
export function allTimeSegments(note: {
  time_in?: string | null;
  time_out?: string | null;
  extra_time_segments?: string | null;
}): TimeSegment[] {
  const first: TimeSegment = { time_in: note.time_in || '', time_out: note.time_out || '' };
  const extras = parseTimeSegments(note.extra_time_segments);
  return [first, ...extras].filter(s => s.time_in || s.time_out);
}

/** Sum of minutes across complete blocks (blocks missing an end are ignored). */
export function totalSegmentMinutes(segments: TimeSegment[]): number {
  return segments.reduce((sum, s) => sum + calculateTreatmentMinutes(s.time_in, s.time_out), 0);
}
