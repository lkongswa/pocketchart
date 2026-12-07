import React from 'react';
import type { Appointment } from '../../../shared/types';
import { locationTagStyle } from '../../utils/locationTag';

/**
 * The little coloured "where" tag on a calendar visit (city / zip typed on the visit form).
 * Renders nothing when the visit has no location note.
 */
export default function LocationTag({ appointment, className = '' }: { appointment: Appointment; className?: string }) {
  const note = (appointment.location_note || '').trim();
  if (!note) return null;
  return (
    <span
      className={`inline-block max-w-full truncate rounded px-1 text-[10px] font-semibold leading-[14px] align-top ${className}`}
      style={locationTagStyle(note, appointment.location_color)}
      title={`Location: ${note}`}
      data-appt-location=""
    >
      {note}
    </span>
  );
}
