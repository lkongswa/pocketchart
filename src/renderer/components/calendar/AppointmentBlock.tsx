import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Check, FilePlus2, FileText, Send, Video } from 'lucide-react';
import type { Appointment, AppointmentStatus, VisitType, SessionType } from '../../../shared/types';
import { VISIT_TYPE_LABELS, SESSION_TYPE_LABELS } from '../../../shared/types';
import { isPrivatePayException } from '../../../shared/billingOptions';
import AppointmentHoverCard from './AppointmentHoverCard';
import LocationTag from './LocationTag';

export type PaymentIndicator = 'paid' | 'unpaid' | 'none';

interface AppointmentBlockProps {
  appointment: Appointment;
  slotHeight: number;
  startHour: number;
  onClick: (appt: Appointment) => void;
  onNoteClick?: (appt: Appointment) => void;
  /** Manual (re)send of an appointment reminder from the calendar airplane icon. */
  onSendReminder?: (appt: Appointment) => void;
  onContextMenu?: (appt: Appointment, x: number, y: number) => void;
  onTodoDrop?: (todoId: number, date: string, time: string) => void;
  /** Called when the user finishes drag-resizing. Snapped to 15-min increments, min 15 min, no upper bound. */
  onResize?: (apptId: number, durationMinutes: number) => void;
  compact?: boolean;
  paymentStatus?: PaymentIndicator;
}

const RESIZE_SNAP_MIN = 15; // minutes
const MIN_DURATION = 15;

const STATUS_CLASSES: Record<AppointmentStatus, string> = {
  tentative: 'border-l-4 border-l-blue-400 border-dashed bg-white',
  scheduled: 'border-l-4 border-l-blue-500 bg-blue-50',
  confirmed: 'border-l-4 border-l-blue-500 bg-blue-50',
  completed: 'border-l-4 border-l-emerald-500 bg-emerald-50',
  cancelled: 'border-l-4 border-l-gray-400 bg-gray-50 opacity-60',
  'no-show': 'border-l-4 border-l-red-500 bg-red-50',
};

// Session type color overrides (eval=violet, recert=amber)
// Completed/cancelled/no-show use universal colors across all types
const EVAL_STATUS_CLASSES: Record<AppointmentStatus, string> = {
  tentative: 'border-l-4 border-l-violet-400 border-dashed bg-white',
  scheduled: 'border-l-4 border-l-violet-500 bg-violet-50',
  confirmed: 'border-l-4 border-l-violet-500 bg-violet-50',
  completed: 'border-l-4 border-l-emerald-500 bg-emerald-50',
  cancelled: 'border-l-4 border-l-gray-400 bg-gray-50 opacity-60',
  'no-show': 'border-l-4 border-l-red-500 bg-red-50',
};

const RECERT_STATUS_CLASSES: Record<AppointmentStatus, string> = {
  tentative: 'border-l-4 border-l-amber-400 border-dashed bg-white',
  scheduled: 'border-l-4 border-l-amber-500 bg-amber-50',
  confirmed: 'border-l-4 border-l-amber-500 bg-amber-50',
  completed: 'border-l-4 border-l-emerald-500 bg-emerald-50',
  cancelled: 'border-l-4 border-l-gray-400 bg-gray-50 opacity-60',
  'no-show': 'border-l-4 border-l-red-500 bg-red-50',
};

const CONSULT_STATUS_CLASSES: Record<AppointmentStatus, string> = {
  tentative: 'border-l-4 border-l-sky-400 border-dashed bg-white',
  scheduled: 'border-l-4 border-l-sky-500 bg-sky-50',
  confirmed: 'border-l-4 border-l-sky-500 bg-sky-50',
  completed: 'border-l-4 border-l-emerald-500 bg-emerald-50',
  cancelled: 'border-l-4 border-l-gray-400 bg-gray-50 opacity-60',
  'no-show': 'border-l-4 border-l-red-500 bg-red-50',
};

// Override colors for contractor appointments
const CONTRACTOR_STATUS_CLASSES: Record<AppointmentStatus, string> = {
  tentative: 'border-l-4 border-l-purple-400 border-dashed bg-white',
  scheduled: 'border-l-4 border-l-purple-500 bg-purple-50',
  confirmed: 'border-l-4 border-l-purple-500 bg-purple-50',
  completed: 'border-l-4 border-l-emerald-500 bg-emerald-50',
  cancelled: 'border-l-4 border-l-gray-400 bg-gray-50 opacity-60',
  'no-show': 'border-l-4 border-l-red-500 bg-red-50',
};

const DISCIPLINE_BADGE: Record<string, string> = {
  PT: 'badge-pt',
  OT: 'badge-ot',
  ST: 'badge-st',
};

// Compact inline format: "11a", "11:30a", "3p", "3:30p" — designed for tight calendar cells.
function formatTime12(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const suffix = h >= 12 ? 'p' : 'a';
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${mStr}${suffix}`;
}

// Verbose format for tooltips where space isn't tight.
function formatTime12Long(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = parseInt(hStr, 10);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${mStr} ${suffix}`;
}

// Compute the end time given a start time and a duration, formatted in the compact style.
function computeEndTimeCompact(startTime24: string, durationMinutes: number): string {
  const [hStr, mStr] = startTime24.split(':');
  const totalMinutes = parseInt(hStr, 10) * 60 + parseInt(mStr, 10) + durationMinutes;
  const endHour = Math.floor(totalMinutes / 60) % 24;
  const endMin = totalMinutes % 60;
  const endTime24 = `${endHour.toString().padStart(2, '0')}:${endMin.toString().padStart(2, '0')}`;
  return formatTime12(endTime24);
}

export default function AppointmentBlock({
  appointment,
  slotHeight,
  startHour,
  onClick,
  onNoteClick,
  onSendReminder,
  onContextMenu,
  onTodoDrop,
  onResize,
  compact = false,
  paymentStatus = 'none',
}: AppointmentBlockProps) {
  const [hStr, mStr] = appointment.scheduled_time.split(':');
  const hour = parseInt(hStr, 10);
  const minutes = parseInt(mStr, 10);

  // Live preview duration during drag-resize; null when not resizing.
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const resizeStateRef = useRef<{ startY: number; startDuration: number } | null>(null);

  // Hover quick-card state. We open after a small delay so it doesn't flash while the
  // cursor is just passing over the block. anchorRect drives the portal positioning.
  const [hoverAnchor, setHoverAnchor] = useState<DOMRect | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockRef = useRef<HTMLDivElement>(null);

  // True only while THIS block is being dragged (native DnD). The hover quick-card is
  // suppressed during a drag — otherwise it sits over the day column to the right (exactly
  // where you drag to reschedule onto the next day) and steals the drop.
  const [isDragging, setIsDragging] = useState(false);

  const HOVER_OPEN_DELAY = 380;
  const HOVER_CLOSE_GRACE = 160;

  const cancelHoverTimers = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };
  const handleBlockMouseEnter = () => {
    if (compact) return; // month view keeps the native tooltip
    if (isDragging) return; // never pop the card mid-drag
    cancelHoverTimers();
    hoverTimerRef.current = setTimeout(() => {
      if (blockRef.current) {
        setHoverAnchor(blockRef.current.getBoundingClientRect());
      }
    }, HOVER_OPEN_DELAY);
  };
  const handleBlockMouseLeave = () => {
    cancelHoverTimers();
    // small grace so the user can move the cursor INTO the card without it closing
    hoverTimerRef.current = setTimeout(() => setHoverAnchor(null), HOVER_CLOSE_GRACE);
  };

  useEffect(() => {
    return () => cancelHoverTimers();
  }, []);

  const effectiveDuration = previewDuration ?? appointment.duration_minutes;
  // slotHeight is the px-height of a SLOT_MINUTES (=15)-minute slot, so 1 minute = slotHeight / 15 px.
  // Compute position/height directly in minutes to stay independent of the slot size.
  const pxPerMinute = slotHeight / 15;
  const topPx = ((hour - startHour) * 60 + minutes) * pxPerMinute;
  const heightPx = Math.max(effectiveDuration * pxPerMinute, 24);

  const isContractorAppt = Boolean(appointment.entity_id);
  // For contractor appts, the patient is the primary subject — show their name first; entity is the secondary tag.
  // For regular client appts, show the client's name as before.
  const clientName = isContractorAppt
    ? (appointment.patient_name && appointment.patient_name.trim()
        ? appointment.patient_name
        : (appointment.entity_name || 'Unknown patient'))
    : appointment.first_name
    ? `${appointment.first_name} ${appointment.last_name ? appointment.last_name.charAt(0) + '.' : ''}`
    // No linked chart (e.g. a consult booked from the waitlist) — patient_name carries the identity.
    : (appointment.patient_name?.trim() || 'Unknown');
  // Secondary line under the primary name — only relevant for contractor appts that actually have both patient and entity.
  const secondaryLabel = isContractorAppt && appointment.patient_name && appointment.patient_name.trim() && appointment.entity_name
    ? appointment.entity_name
    : null;

  // Pick color set based on session type
  const sessionType = (appointment.session_type || 'visit') as SessionType;
  const statusClasses = isContractorAppt
    ? CONTRACTOR_STATUS_CLASSES
    : sessionType === 'eval'
    ? EVAL_STATUS_CLASSES
    : sessionType === 'recert'
    ? RECERT_STATUS_CLASSES
    : sessionType === 'consult'
    ? CONSULT_STATUS_CLASSES
    : STATUS_CLASSES;

  // Session type badge
  const sessionBadge = sessionType !== 'visit' ? (
    <span
      className={`inline-flex items-center justify-center px-1.5 py-0 rounded text-[9px] font-bold flex-shrink-0 ${
        sessionType === 'eval'
          ? 'bg-violet-200 text-violet-700'
          : sessionType === 'consult'
          ? 'bg-sky-200 text-sky-700'
          : 'bg-amber-200 text-amber-700'
      }`}
      title={SESSION_TYPE_LABELS[sessionType]}
    >
      {sessionType === 'eval' ? 'E' : sessionType === 'consult' ? 'CN' : 'RC'}
    </span>
  ) : null;

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.dataTransfer.setData('text/plain', appointment.id.toString());
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    e.dataTransfer.setData('application/grab-offset-y', (e.clientY - rect.top).toString());
    e.dataTransfer.effectAllowed = 'move';
    // Kill the hover quick-card (and any pending open-timer) the instant a drag begins so it
    // can't cover the day column you're dragging toward and intercept the drop.
    cancelHoverTimers();
    setHoverAnchor(null);
    setIsDragging(true);
  };

  const handleDragEnd = () => {
    setIsDragging(false);
  };

  // Allow todo items to be dropped onto time slots that already have appointments
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes('application/todo-id')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const todoId = e.dataTransfer.getData('application/todo-id');
    if (todoId && onTodoDrop) {
      e.preventDefault();
      e.stopPropagation();
      onTodoDrop(parseInt(todoId, 10), appointment.scheduled_date, appointment.scheduled_time);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onContextMenu) {
      onContextMenu(appointment, e.clientX, e.clientY);
    }
  };

  // ── Drag-to-resize from the bottom edge ──
  // Compute new duration from a Y-pixel delta off the original height. Snap to 15-min increments, clamp to MIN_DURATION (no upper bound).
  const computeResizedDuration = useCallback((deltaPx: number): number => {
    if (!resizeStateRef.current) return appointment.duration_minutes;
    const startDuration = resizeStateRef.current.startDuration;
    // 1 minute = slotHeight / 15 px (slotHeight is the height of a 15-min slot).
    const minutesAdded = (deltaPx * 15) / slotHeight;
    const raw = startDuration + minutesAdded;
    const snapped = Math.round(raw / RESIZE_SNAP_MIN) * RESIZE_SNAP_MIN;
    return Math.max(MIN_DURATION, snapped);
  }, [slotHeight, appointment.duration_minutes]);

  const handleResizeMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    resizeStateRef.current = { startY: e.clientY, startDuration: appointment.duration_minutes };
    setPreviewDuration(appointment.duration_minutes);
  }, [appointment.duration_minutes]);

  // Document-level mousemove/mouseup listeners during an active resize, so the drag works even when the cursor leaves the block.
  useEffect(() => {
    if (previewDuration === null) return;
    const onMove = (e: MouseEvent) => {
      if (!resizeStateRef.current) return;
      const delta = e.clientY - resizeStateRef.current.startY;
      setPreviewDuration(computeResizedDuration(delta));
    };
    const onUp = (e: MouseEvent) => {
      if (!resizeStateRef.current) return;
      const delta = e.clientY - resizeStateRef.current.startY;
      const finalDuration = computeResizedDuration(delta);
      resizeStateRef.current = null;
      setPreviewDuration(null);
      if (finalDuration !== appointment.duration_minutes && onResize) {
        onResize(appointment.id, finalDuration);
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, [previewDuration, computeResizedDuration, appointment.id, appointment.duration_minutes, onResize]);

  const dollarBadge = paymentStatus === 'paid'
    ? <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 text-white text-[9px] font-bold flex-shrink-0" title="Paid">$</span>
    : paymentStatus === 'unpaid'
    ? <span className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-gray-400 text-gray-400 bg-white text-[9px] font-bold flex-shrink-0" title="Unpaid">$</span>
    : null;

  const vt = (appointment as any).visit_type as VisitType | undefined;
  const VISIT_TYPE_BADGE_COLORS: Record<string, string> = {
    O: 'bg-blue-100 text-blue-600',
    T: 'bg-purple-100 text-purple-600',
    H: 'bg-amber-100 text-amber-600',
    C: 'bg-teal-100 text-teal-600',
  };
  const visitBadge = vt ? (
    <span
      className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold flex-shrink-0 ${VISIT_TYPE_BADGE_COLORS[vt] || 'bg-gray-200 text-gray-600'}`}
      title={VISIT_TYPE_LABELS[vt] || vt}
    >
      {vt}
    </span>
  ) : null;

  // Status mark: a green check for Confirmed, a dashed "?" for Tentative (pencilled in).
  // Colour stays with the visit type, so these two are told apart by the mark and the outline.
  const statusMark = appointment.status === 'confirmed' ? (
    <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-emerald-500 flex-shrink-0" title="Confirmed">
      <Check className="w-2.5 h-2.5 text-white" strokeWidth={4} />
    </span>
  ) : appointment.status === 'tentative' ? (
    <span
      className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-dashed border-slate-500 text-[9px] leading-none font-bold text-slate-600 flex-shrink-0"
      title="Tentative: pencilled in, not confirmed yet"
    >
      ?
    </span>
  ) : null;

  // Reminder status glyph (paper airplane). Shown once a reminder has been sent;
  // green = confirmed by client, amber = send failed. Cancelled is conveyed by the block style.
  const reminderStatus = (appointment as any).reminder_status as string | undefined;
  const reminderBadge = reminderStatus && reminderStatus !== 'none' && reminderStatus !== 'cancelled' ? (
    <span
      className="flex items-center flex-shrink-0"
      title={reminderStatus === 'confirmed' ? 'Confirmed by text' : reminderStatus === 'failed' ? 'Reminder failed to send' : 'Reminder sent — awaiting reply'}
    >
      <Send className={`w-3 h-3 ${reminderStatus === 'confirmed' ? 'text-emerald-600' : reminderStatus === 'failed' ? 'text-amber-500' : 'text-slate-400'}`} />
    </span>
  ) : null;

  // Interactive airplane (day/week view): click to send, click again to resend. Shown for any
  // client appointment that isn't cancelled — even before a first reminder has gone out.
  const canRemind = Boolean(appointment.client_id) && appointment.status !== 'cancelled';
  const reminderColor =
    reminderStatus === 'confirmed' ? 'text-emerald-600'
    : reminderStatus === 'failed' ? 'text-amber-500'
    : reminderStatus === 'sent' ? 'text-slate-400'
    : 'text-slate-300';
  const reminderTitle =
    !reminderStatus || reminderStatus === 'none' ? 'Send appointment reminder'
    : reminderStatus === 'confirmed' ? 'Confirmed by text — click to resend'
    : reminderStatus === 'failed' ? 'Reminder failed — click to resend'
    : 'Reminder sent — click to resend';
  const reminderControl = onSendReminder && canRemind ? (
    <button
      type="button"
      className={`flex items-center flex-shrink-0 rounded p-0.5 transition-colors hover:bg-white/70 hover:text-teal-600 ${reminderColor}`}
      title={reminderTitle}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); onSendReminder(appointment); }}
    >
      <Send className="w-3 h-3" />
    </button>
  ) : reminderBadge;

  // Video visit: one click opens the meeting (Google Meet, Zoom, …) in the browser.
  const meetingLink = (appointment.meeting_link || '').trim();
  const joinButton = /^https?:\/\//i.test(meetingLink) && appointment.status !== 'cancelled' ? (
    <button
      type="button"
      className="flex items-center flex-shrink-0 rounded p-0.5 text-teal-600 transition-colors hover:bg-white/70 hover:text-teal-800"
      title="Join the video visit"
      data-testid="join-video"
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); window.api.shell.openExternal(meetingLink); }}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
    >
      <Video className="w-3.5 h-3.5" />
    </button>
  ) : null;

  // Location note (city / zip) — one steady colour per place so same-area visits group at a glance.
  const locationNote = (appointment.location_note || '').trim();
  const locationTag = locationNote ? <LocationTag appointment={appointment} /> : null;
  // Tall enough for its own line under the name? Otherwise it rides next to the time.
  const locationOwnLine = Boolean(locationTag) && heightPx >= 56;

  // Only an insured patient's private-pay visit is tagged, so the calendar does not fill up with labels.
  const privatePayTag = isPrivatePayException(appointment.payer_type, !!(appointment.client_insurance_payer || '').trim()) ? (
    <span
      className="inline-flex items-center px-1 rounded text-[10px] font-semibold leading-4 bg-indigo-100 text-indigo-700 whitespace-nowrap flex-shrink-0"
      title="Private pay: not sent to insurance. This visit goes on the patient's invoice."
      data-testid="private-pay-tag"
    >
      Private pay
    </span>
  ) : null;
  // The tag sits under the name with the location when the block is tall enough; in a short
  // block it rides next to the time.
  const privateOwnLine = Boolean(privatePayTag) && heightPx >= 56;
  const tagLine = locationOwnLine || privateOwnLine;

  // Compact mode: inline rendering for month view
  if (compact) {
    return (
      <div
        className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-xs truncate cursor-pointer border border-slate-400/50 ${statusClasses[appointment.status]}`}
        draggable={true}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onClick={(e) => {
          e.stopPropagation();
          onClick(appointment);
        }}
        title={`${formatTime12Long(appointment.scheduled_time)} - ${clientName}${locationNote ? ` - ${locationNote}` : ''}`}
      >
        {statusMark}
        <span className="font-medium whitespace-nowrap">
          {formatTime12(appointment.scheduled_time)}
        </span>
        <span className={`truncate ${appointment.status === 'tentative' ? 'italic' : ''}`}>{clientName}</span>
        {privatePayTag}
        {locationTag && <span className="min-w-0 flex-shrink-[2] flex">{locationTag}</span>}
        {sessionBadge}
        {visitBadge}
        {dollarBadge}
        {reminderBadge}
        {joinButton}
      </div>
    );
  }

  // Full mode: absolutely positioned for day/week time grid
  const isResizing = previewDuration !== null;
  return (
    <div
      ref={blockRef}
      className={`absolute left-0.5 right-0.5 rounded-md px-1.5 py-1 overflow-hidden cursor-pointer transition-shadow hover:shadow-md z-10 pointer-events-auto border border-slate-400/50 ${statusClasses[appointment.status]} ${isResizing ? 'ring-2 ring-blue-400' : ''}`}
      style={{ top: topPx, height: heightPx }}
      draggable={!isResizing}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onClick={(e) => {
        if (isResizing) return;
        e.stopPropagation();
        onClick(appointment);
      }}
      onContextMenu={handleContextMenu}
      onMouseEnter={handleBlockMouseEnter}
      onMouseLeave={handleBlockMouseLeave}
    >
      <div className="flex items-center justify-between gap-1">
        <div className={`flex items-center gap-1 text-xs leading-tight whitespace-nowrap min-w-0 ${isResizing ? 'text-blue-600 font-semibold' : 'text-[var(--color-text-secondary)]'}`}>
          {!isResizing && statusMark}
          <span className="truncate flex-shrink-0">
            {isResizing
              ? `${formatTime12(appointment.scheduled_time)} → ${computeEndTimeCompact(appointment.scheduled_time, effectiveDuration)}`
              : formatTime12(appointment.scheduled_time)}
          </span>
          {privatePayTag && !privateOwnLine && !isResizing && privatePayTag}
          {locationTag && !locationOwnLine && !isResizing && <span className="min-w-0 flex">{locationTag}</span>}
        </div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          {sessionBadge}
          {visitBadge}
          {dollarBadge}
          {reminderControl}
          {joinButton}
        </div>
      </div>
      <div
        className={`text-sm font-medium truncate leading-tight ${
          appointment.status === 'cancelled'
            ? 'line-through text-gray-400'
            : appointment.status === 'tentative'
              ? 'italic text-[var(--color-text-secondary)]'
              : 'text-[var(--color-text)]'
        }`}
      >
        {clientName}
      </div>
      {tagLine && (
        <div className="flex items-center gap-1 pr-6 mt-px">
          {locationOwnLine && locationTag}
          {privateOwnLine && privatePayTag}
        </div>
      )}
      {secondaryLabel && heightPx >= (tagLine ? 68 : 40) && (
        <div className="text-[10px] text-[var(--color-text-secondary)] truncate leading-tight">
          {secondaryLabel}
        </div>
      )}
      {heightPx >= (tagLine ? 78 : 48) && appointment.client_discipline && (
        <div className="mt-0.5">
          <span
            className={`${
              DISCIPLINE_BADGE[appointment.client_discipline] || ''
            } text-[10px] px-1.5 py-0.5`}
          >
            {appointment.client_discipline}
          </span>
        </div>
      )}
      {/* Note shortcut icon — show for client appts; for contractor appts only when entity requires notes in PocketChart */}
      {onNoteClick && !!(appointment.client_id || (appointment.entity_id && appointment.entity_requires_notes)) && appointment.status !== 'cancelled' && heightPx >= 40 && (
        <button
          className={`absolute bottom-0.5 right-0.5 w-6 h-6 flex items-center justify-center rounded-md transition-all ${
            (appointment as any).note_id || (appointment as any).evaluation_id
              ? 'opacity-70 hover:opacity-100 bg-white/50 hover:bg-white/80'
              : 'opacity-80 hover:opacity-100 text-teal-700 bg-white/60 hover:bg-white/90 shadow-sm'
          }`}
          title={(appointment as any).note_id ? 'View note' : 'Write note'}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onNoteClick(appointment);
          }}
        >
          {(appointment as any).note_id || (appointment as any).evaluation_id
            ? <FileText size={16} className="text-current" />
            : <FilePlus2 size={16} className="text-current" />}
        </button>
      )}
      {/* Resize handle — bottom edge, drag downward to lengthen the appt */}
      {onResize && appointment.status !== 'cancelled' && (
        <div
          className="absolute left-0 right-0 bottom-0 h-2 cursor-ns-resize hover:bg-blue-400/30 transition-colors"
          onMouseDown={handleResizeMouseDown}
          onClick={(e) => e.stopPropagation()}
          title="Drag to resize"
        />
      )}
      {/* Hover quick-card — opens after ~380ms hover, suppressed while dragging/resizing */}
      {hoverAnchor && !isResizing && !isDragging && (
        <AppointmentHoverCard
          appointment={appointment}
          anchorRect={hoverAnchor}
          onMouseEnter={cancelHoverTimers}
          onMouseLeave={handleBlockMouseLeave}
          paymentStatus={paymentStatus}
        />
      )}
    </div>
  );
}
