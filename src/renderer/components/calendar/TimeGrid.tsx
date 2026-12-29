import React, { useEffect, useRef, useState, useCallback } from 'react';
import { format, isSameDay } from 'date-fns';
import { MousePointerClick, Video, CalendarClock, AlertTriangle } from 'lucide-react';
import type { Appointment, CalendarBlock, CalendarPendingEvent } from '../../../shared/types';
import AppointmentBlock from './AppointmentBlock';
import type { PaymentIndicator } from './AppointmentBlock';
import { computeOverlapLayout, timeToMinutes, type LayoutItem } from './overlapLayout';

export interface TimeGridColumn {
  date: Date;
  dateStr: string; // YYYY-MM-DD
  label: string;
}

interface TimeGridProps {
  startHour: number;
  endHour: number;
  columns: TimeGridColumn[];
  appointments: Appointment[];
  calendarBlocks?: CalendarBlock[];
  onSlotClick: (date: string, time: string) => void;
  onAppointmentClick: (appt: Appointment) => void;
  onNoteClick?: (appt: Appointment) => void;
  onSendReminder?: (appt: Appointment) => void;
  onAppointmentDrop: (apptId: number, newDate: string, newTime: string) => void;
  onBlockDrop?: (blockId: number, newDate: string, newTime: string) => void;
  onTodoDrop?: (todoId: number, date: string, time: string) => void;
  onAppointmentContextMenu?: (appt: Appointment, x: number, y: number) => void;
  onBlockContextMenu?: (block: CalendarBlock, x: number, y: number) => void;
  onSlotContextMenu?: (date: string, time: string, x: number, y: number) => void;
  onAppointmentResize?: (apptId: number, durationMinutes: number) => void;
  onBlockResize?: (blockId: number, durationMinutes: number) => void;
  onBlockToggleDone?: (block: CalendarBlock) => void;
  onBlockRemove?: (block: CalendarBlock) => void;
  /** Events from a connected calendar still waiting for the user (dashed cards). */
  pendingCalendarEvents?: CalendarPendingEvent[];
  onPendingCalendarEventClick?: (ev: CalendarPendingEvent) => void;
  /** Click or drag on an empty slot → open the quick-create popover anchored at (anchorX, anchorY).
   *  Single click without drag uses the DEFAULT_NEW_DURATION fallback; otherwise duration is the
   *  drag distance snapped to 15-min increments. */
  onCreateAtSlot?: (date: string, time: string, duration: number, anchorX: number, anchorY: number) => void;
  paymentStatusMap?: Record<number, PaymentIndicator>;
}

// Calendar grid resolution. SLOT_MINUTES is the source of truth — change it and
// everything else (click granularity, drop snap, resize snap) follows.
// 15 min per slot × 24 px = 96 px per hour (same total height as the old 30-min × 48 px layout).
const SLOT_MINUTES = 15;
const SLOTS_PER_HOUR = 60 / SLOT_MINUTES; // 4
const SLOT_HEIGHT = 24; // pixels per SLOT_MINUTES-min slot
const PX_PER_MINUTE = SLOT_HEIGHT / SLOT_MINUTES; // 1.6

// Working-hours range. Slots outside this window get a subtle grey backdrop so
// the eye locks onto the workday immediately. Weekend columns get the same tint.
const WORK_START_HOUR = 8;
const WORK_END_HOUR = 18; // 6pm

// Pure-click (no drag) on an empty slot opens the quick-create popover with this default.
const DEFAULT_NEW_DURATION = 60;
// How many pixels the cursor must move before mousedown→mouseup counts as a drag vs a click.
const DRAG_THRESHOLD_PX = 5;

/**
 * Format an hour:minute pair into a compact gutter label.
 * Only the top of the hour (":00") and the half-hour (":30") get labels —
 * showing all four 15-min ticks would crowd the 60px gutter.
 */
function formatTimeLabel(hour: number, minute: number): string {
  const suffix = hour >= 12 ? 'p' : 'a';
  const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  if (minute === 0) return `${h12}${suffix}`;
  if (minute === 30) return `${h12}:30${suffix}`;
  return ''; // :15 and :45 are tick-only
}

/**
 * Convert hour:minute into a time string "HH:MM"
 */
function toTimeString(hour: number, minute: number): string {
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
}

// Anything drawn in the grid is at least this tall, so it takes at least this much room.
const MIN_BLOCK_PX = 24;
const MIN_VISUAL_MINUTES = MIN_BLOCK_PX / PX_PER_MINUTE;

export default function TimeGrid({
  startHour,
  endHour,
  columns,
  appointments,
  calendarBlocks = [],
  onSlotClick,
  onAppointmentClick,
  onNoteClick,
  onSendReminder,
  onAppointmentDrop,
  onBlockDrop,
  onTodoDrop,
  onAppointmentContextMenu,
  onBlockContextMenu,
  onSlotContextMenu,
  onAppointmentResize,
  onBlockResize,
  onBlockToggleDone,
  onBlockRemove,
  pendingCalendarEvents = [],
  onPendingCalendarEventClick,
  onCreateAtSlot,
  paymentStatusMap = {},
}: TimeGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [draggingBlockId, setDraggingBlockId] = useState<number | null>(null);
  // Drag-to-resize state for calendar blocks. Mirrors AppointmentBlock's pattern:
  // we keep a live previewDuration during the drag so the block height updates
  // smoothly, and commit on mouseup via onBlockResize.
  const [resizingBlock, setResizingBlock] = useState<{
    id: number;
    startY: number;
    startDuration: number;
    previewDuration: number;
  } | null>(null);

  // Drag-to-create state. mousedown on an empty slot starts it; mousemove grows the
  // teal ghost block, mouseup finalizes by handing the popover anchor + chosen duration
  // back to the parent via onCreateAtSlot. A pure click (no movement past
  // DRAG_THRESHOLD_PX) falls back to DEFAULT_NEW_DURATION.
  const [creating, setCreating] = useState<{
    columnIndex: number;
    startDate: string;
    startTime: string;
    startTopPx: number;
    startY: number;
    currentDuration: number;
    hasDragged: boolean;
  } | null>(null);

  useEffect(() => {
    if (!creating) return;
    const onMove = (e: MouseEvent) => {
      setCreating((cur) => {
        if (!cur) return cur;
        const delta = e.clientY - cur.startY;
        if (Math.abs(delta) < DRAG_THRESHOLD_PX) return cur;
        const minutes = delta / PX_PER_MINUTE;
        const snapped = Math.round(minutes / SLOT_MINUTES) * SLOT_MINUTES;
        // Each slot is SLOT_MINUTES tall; user starts "on" a slot, so minimum is SLOT_MINUTES.
        const newDuration = Math.max(SLOT_MINUTES, Math.min(240, snapped + SLOT_MINUTES));
        return { ...cur, currentDuration: newDuration, hasDragged: true };
      });
    };
    const onUp = (e: MouseEvent) => {
      setCreating((cur) => {
        if (!cur) return null;
        if (onCreateAtSlot) {
          const finalDuration = cur.hasDragged ? cur.currentDuration : DEFAULT_NEW_DURATION;
          onCreateAtSlot(cur.startDate, cur.startTime, finalDuration, e.clientX, e.clientY);
        }
        return null;
      });
    };
    // Esc mid-drag cancels without firing onCreateAtSlot — ghost block disappears, no popover.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCreating(null);
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keydown', onKey);
    };
  }, [creating, onCreateAtSlot]);

  // Document-level listeners while a block resize is active.
  useEffect(() => {
    if (!resizingBlock) return;
    const onMove = (e: MouseEvent) => {
      setResizingBlock((cur) => {
        if (!cur) return cur;
        const delta = e.clientY - cur.startY;
        const minutesAdded = delta / PX_PER_MINUTE;
        const raw = cur.startDuration + minutesAdded;
        const snapped = Math.round(raw / SLOT_MINUTES) * SLOT_MINUTES;
        const next = Math.max(SLOT_MINUTES, snapped);
        return { ...cur, previewDuration: next };
      });
    };
    const onUp = () => {
      setResizingBlock((cur) => {
        if (cur && cur.previewDuration !== cur.startDuration && onBlockResize) {
          onBlockResize(cur.id, cur.previewDuration);
        }
        return null;
      });
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, [resizingBlock, onBlockResize]);

  // Auto-scroll to ~8 AM on mount
  useEffect(() => {
    if (scrollRef.current) {
      const scrollTo8AM = (8 - startHour) * SLOTS_PER_HOUR * SLOT_HEIGHT;
      scrollRef.current.scrollTop = scrollTo8AM;
    }
  }, [startHour]);

  // Update current time indicator every minute
  useEffect(() => {
    const interval = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(interval);
  }, []);

  // Build time slots — SLOTS_PER_HOUR rows per hour at SLOT_MINUTES granularity.
  const slots: Array<{ hour: number; minute: number }> = [];
  for (let h = startHour; h < endHour; h++) {
    for (let m = 0; m < 60; m += SLOT_MINUTES) {
      slots.push({ hour: h, minute: m });
    }
  }

  const totalSlots = slots.length;
  const totalHeight = totalSlots * SLOT_HEIGHT;
  const colCount = columns.length;

  // ── Column-level drag targeting ──
  // DnD lives on the COLUMN, not the individual slots: dragover/drop bubble up
  // from whatever is on top (existing appointment/todo blocks included), so the
  // target slot always highlights — previously a drag hovering over an existing
  // block never reached the slot underneath and nothing lit up.

  // Where inside the dragged element the user grabbed it (px from its top).
  // Captured on dragstart (bubbles up from the block); appointments use it so the
  // highlight/drop reflect where the block's TOP will land, not the pointer.
  const dragGrabOffsetRef = useRef(0);
  const handleGridDragStart = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest?.('[draggable="true"]') as HTMLElement | null;
    dragGrabOffsetRef.current = el ? e.clientY - el.getBoundingClientRect().top : 0;
  }, []);

  // Snap a drag position to the slot it would land in. Appointment drags
  // ('text/plain') round using the grab offset — same math as the drop — so the
  // highlighted slot IS the landing slot. Todos/blocks land in the slot under
  // the pointer (floor), matching their drop behavior.
  const computeDragTargetMinutes = useCallback(
    (e: React.DragEvent<HTMLDivElement>, colRect: DOMRect): number => {
      const types = Array.from(e.dataTransfer.types || []);
      const isApptDrag = types.includes('text/plain') && !types.includes('application/todo-id') && !types.includes('application/block-id');
      const pointerMinutes = startHour * 60 + (e.clientY - colRect.top) / PX_PER_MINUTE;
      const target = isApptDrag
        ? Math.round((pointerMinutes - dragGrabOffsetRef.current / PX_PER_MINUTE) / SLOT_MINUTES) * SLOT_MINUTES
        : Math.floor(pointerMinutes / SLOT_MINUTES) * SLOT_MINUTES;
      return Math.max(startHour * 60, Math.min(endHour * 60 - SLOT_MINUTES, target));
    },
    [startHour, endHour]
  );

  const handleColumnDragOver = useCallback(
    (dateStr: string) => (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const minutes = computeDragTargetMinutes(e, (e.currentTarget as HTMLDivElement).getBoundingClientRect());
      const key = `${dateStr}-${toTimeString(Math.floor(minutes / 60), minutes % 60)}`;
      setDragOverSlot((prev) => (prev === key ? prev : key));
    },
    [computeDragTargetMinutes]
  );

  const handleColumnDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    // Only clear when truly leaving the column (not when crossing child elements).
    if (!(e.currentTarget as HTMLDivElement).contains(e.relatedTarget as Node)) {
      setDragOverSlot(null);
    }
  }, []);

  const handleColumnDrop = useCallback(
    (dateStr: string) => (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOverSlot(null);
      setDraggingBlockId(null);
      const colRect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
      const minutes = computeDragTargetMinutes(e, colRect);
      const timeStr = toTimeString(Math.floor(minutes / 60), minutes % 60);
      // Check for todo drop first
      const todoId = e.dataTransfer.getData('application/todo-id');
      if (todoId && onTodoDrop) {
        onTodoDrop(parseInt(todoId, 10), dateStr, timeStr);
        return;
      }
      // Check for calendar block drag
      const blockId = e.dataTransfer.getData('application/block-id');
      if (blockId && onBlockDrop) {
        onBlockDrop(parseInt(blockId, 10), dateStr, timeStr);
        return;
      }
      const apptId = parseInt(e.dataTransfer.getData('text/plain'), 10);
      if (!isNaN(apptId)) {
        onAppointmentDrop(apptId, dateStr, timeStr);
      }
    },
    [computeDragTargetMinutes, onAppointmentDrop, onBlockDrop, onTodoDrop]
  );

  const handleSlotClick = useCallback(
    (dateStr: string, timeStr: string) => () => {
      onSlotClick(dateStr, timeStr);
    },
    [onSlotClick]
  );

  const handleSlotContextMenu = useCallback(
    (dateStr: string, timeStr: string) => (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onSlotContextMenu) return;
      e.preventDefault();
      onSlotContextMenu(dateStr, timeStr, e.clientX, e.clientY);
    },
    [onSlotContextMenu]
  );

  // Get appointments for a specific column date
  const getColumnAppointments = (dateStr: string): Appointment[] => {
    return appointments
      .filter((a) => a.scheduled_date === dateStr)
      .sort((a, b) => a.scheduled_time.localeCompare(b.scheduled_time));
  };

  // Get calendar blocks for a specific column date
  const getColumnBlocks = (dateStr: string): CalendarBlock[] => {
    return calendarBlocks
      .filter((b) => b.scheduled_date === dateStr)
      .sort((a, b) => a.scheduled_time.localeCompare(b.scheduled_time));
  };

  // Current time indicator position
  const now = currentTime;
  const nowHour = now.getHours();
  const nowMinute = now.getMinutes();
  const nowInRange = nowHour >= startHour && nowHour < endHour;
  const nowTop = nowInRange
    ? ((nowHour - startHour) * 60 + nowMinute) * PX_PER_MINUTE
    : -1;

  // Find if today is in any column
  const todayColIndex = columns.findIndex((col) => isSameDay(col.date, now));

  return (
    <div
      ref={scrollRef}
      className="cal-grid overflow-y-auto border border-[var(--color-border)] rounded-lg bg-[var(--color-surface)]"
      style={{ maxHeight: 'calc(100vh - 240px)' }}
    >
      <div
        className="grid relative"
        style={{
          gridTemplateColumns: `60px repeat(${colCount}, 1fr)`,
          height: totalHeight,
        }}
      >
        {/* Time Gutter — labels only on the :00 and :30 rows; :15/:45 stay blank to keep the gutter clean */}
        <div className="cal-times relative" style={{ height: totalHeight }}>
          {slots.map((slot, idx) => {
            const label = formatTimeLabel(slot.hour, slot.minute);
            if (!label) return null;
            return (
              <div
                key={`gutter-${idx}`}
                className="absolute right-0 pr-2 text-xs text-right leading-none whitespace-nowrap"
                style={{
                  top: idx * SLOT_HEIGHT,
                  height: SLOT_HEIGHT,
                  width: 60,
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'flex-end',
                  paddingTop: 2,
                }}
              >
                {label}
              </div>
            );
          })}
        </div>

        {/* Day Columns */}
        {columns.map((col, colIdx) => {
          const colAppts = getColumnAppointments(col.dateStr);
          const colBlocks = getColumnBlocks(col.dateStr);
          const colPending = pendingCalendarEvents.filter(
            (ev) => ev.start_date === col.dateStr && (parseInt(ev.start_time, 10) || 0) >= startHour
          );
          // One layout for visits, admin blocks and waiting calendar events together,
          // so things that share time sit side by side instead of one hiding the other.
          const layoutItems: LayoutItem[] = [
            ...colAppts.map((a) => ({
              key: `appt-${a.id}`,
              start: timeToMinutes(a.scheduled_time),
              durationMinutes: a.duration_minutes,
            })),
            ...colBlocks.map((b) => ({
              key: `block-${b.id}`,
              start: timeToMinutes(b.scheduled_time),
              durationMinutes: resizingBlock?.id === b.id ? resizingBlock.previewDuration : b.duration_minutes,
            })),
            ...colPending.map((ev) => ({
              key: `cal-${ev.id}`,
              start: timeToMinutes(ev.start_time),
              durationMinutes: ev.duration_minutes,
            })),
          ];
          const overlapLayout = computeOverlapLayout(layoutItems, MIN_VISUAL_MINUTES);
          const dayOfWeek = col.date.getDay(); // 0 = Sun, 6 = Sat
          const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

          return (
            <div
              key={col.dateStr}
              className="relative"
              style={{ height: totalHeight }}
              onDragStart={handleGridDragStart}
              onDragOver={handleColumnDragOver(col.dateStr)}
              onDragLeave={handleColumnDragLeave}
              onDrop={handleColumnDrop(col.dateStr)}
            >
              {/* Slot backgrounds and click/drop targets — 4 per hour at 15-min granularity.
                  Border style hints at the slot's position in the hour:
                    :00 solid, :30 dashed, :15/:45 invisible (just click targets).
                  Off-hours (before 8a / after 6p) and weekend columns get a subtle grey backdrop. */}
              {slots.map((slot, slotIdx) => {
                const timeStr = toTimeString(slot.hour, slot.minute);
                const slotKey = `${col.dateStr}-${timeStr}`;
                const isDragTarget = dragOverSlot === slotKey;
                const isOffHour = slot.hour < WORK_START_HOUR || slot.hour >= WORK_END_HOUR;
                const isOffPeriod = isWeekend || isOffHour;
                const borderClass =
                  slot.minute === 0 ? 'border-t border-[var(--color-border)]'
                  : slot.minute === 30 ? 'border-t border-dashed border-gray-200'
                  : ''; // :15 and :45 — no gridline, keeps the visual quiet
                const bgClass = isDragTarget
                  ? 'bg-teal-200/60 ring-2 ring-inset ring-teal-500 z-20'
                  : isOffPeriod
                    ? 'bg-gray-50/60'
                    : '';

                return (
                  <div
                    key={slotKey}
                    className={`absolute left-0 right-0 ${borderClass} ${bgClass}`}
                    style={{
                      top: slotIdx * SLOT_HEIGHT,
                      height: SLOT_HEIGHT,
                    }}
                    data-date={col.dateStr}
                    data-time={timeStr}
                    onMouseDown={(e) => {
                      // Only left-click starts drag-to-create. Right-click hands off to the context menu.
                      if (e.button !== 0) return;
                      // If a popover handler is wired, use the new flow. Otherwise fall through to the
                      // legacy onClick → full modal path (preserved for callers that haven't opted in).
                      if (onCreateAtSlot) {
                        e.preventDefault();
                        setCreating({
                          columnIndex: colIdx,
                          startDate: col.dateStr,
                          startTime: timeStr,
                          startTopPx: slotIdx * SLOT_HEIGHT,
                          startY: e.clientY,
                          currentDuration: SLOT_MINUTES,
                          hasDragged: false,
                        });
                      } else {
                        // Legacy fallback: single-click opens the full modal.
                        onSlotClick(col.dateStr, timeStr);
                      }
                    }}
                    onContextMenu={handleSlotContextMenu(col.dateStr, timeStr)}
                  >
                    {/* Loud "you are dropping HERE" time chip on the target slot */}
                    {isDragTarget && (
                      <span className="absolute left-1 top-1/2 -translate-y-1/2 z-30 px-1.5 py-0.5 rounded bg-teal-600 text-white text-[10px] font-bold leading-none pointer-events-none shadow-sm">
                        {(() => {
                          const suffix = slot.hour >= 12 ? 'p' : 'a';
                          const h12 = slot.hour === 0 ? 12 : slot.hour > 12 ? slot.hour - 12 : slot.hour;
                          return `${h12}:${slot.minute.toString().padStart(2, '0')}${suffix}`;
                        })()}
                      </span>
                    )}
                  </div>
                );
              })}

              {/* Drag-to-create ghost block — appears in this column while the user is painting a duration */}
              {creating && creating.columnIndex === colIdx && (
                <div
                  className="absolute left-1 right-1 z-20 bg-teal-100/70 border-2 border-dashed border-teal-400 rounded pointer-events-none flex flex-col"
                  style={{
                    top: creating.startTopPx,
                    height: creating.currentDuration * PX_PER_MINUTE,
                  }}
                >
                  <div className="text-[10px] font-semibold text-teal-700 px-1.5 pt-0.5 whitespace-nowrap">
                    {(() => {
                      const [hStr, mStr] = creating.startTime.split(':');
                      const sh = parseInt(hStr, 10);
                      const sm = parseInt(mStr, 10);
                      const formatLabel = (h: number, m: number) => {
                        const suffix = h >= 12 ? 'p' : 'a';
                        const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
                        return m === 0 ? `${h12}${suffix}` : `${h12}:${m.toString().padStart(2, '0')}${suffix}`;
                      };
                      const endTotal = sh * 60 + sm + creating.currentDuration;
                      const eh = Math.floor(endTotal / 60) % 24;
                      const em = endTotal % 60;
                      return `${formatLabel(sh, sm)} → ${formatLabel(eh, em)}`;
                    })()}
                  </div>
                  <div className="text-[10px] text-teal-600/80 px-1.5">{creating.currentDuration}m · drag to resize</div>
                </div>
              )}

              {/* Appointment blocks */}
              {colAppts.map((appt) => {
                const layout = overlapLayout.get(`appt-${appt.id}`) || {
                  index: 0,
                  total: 1,
                };
                const widthPercent = 100 / layout.total;
                const leftPercent = layout.index * widthPercent;

                return (
                  <div
                    key={appt.id}
                    className="absolute pointer-events-none"
                    style={{
                      top: 0,
                      left: `${leftPercent}%`,
                      width: `${widthPercent}%`,
                      height: totalHeight,
                    }}
                  >
                    <AppointmentBlock
                      appointment={appt}
                      slotHeight={SLOT_HEIGHT}
                      startHour={startHour}
                      onClick={onAppointmentClick}
                      onNoteClick={onNoteClick}
                      onSendReminder={onSendReminder}
                      onContextMenu={onAppointmentContextMenu}
                      onTodoDrop={onTodoDrop}
                      onResize={onAppointmentResize}
                      paymentStatus={paymentStatusMap[appt.id] || 'none'}
                    />
                  </div>
                );
              })}

              {/* Calendar blocks (admin time blocks — rendered in slate/gray) */}
              {colBlocks.map((block) => {
                const [hStr, mStr] = block.scheduled_time.split(':');
                const blockHour = parseInt(hStr, 10);
                const blockMin = parseInt(mStr, 10);
                const isResizingThis = resizingBlock?.id === block.id;
                const effectiveDuration = isResizingThis ? resizingBlock!.previewDuration : block.duration_minutes;
                const topPx = ((blockHour - startHour) * 60 + blockMin) * PX_PER_MINUTE;
                const heightPx = Math.max(effectiveDuration * PX_PER_MINUTE, MIN_BLOCK_PX);
                const h12 = blockHour === 0 ? 12 : blockHour > 12 ? blockHour - 12 : blockHour;
                const suffix = blockHour >= 12 ? 'p' : 'a';
                const minutesPart = parseInt(mStr || '0', 10);
                const startLabel = minutesPart === 0 ? `${h12}${suffix}` : `${h12}:${mStr.padStart(2, '0')}${suffix}`;
                // Compute end label for the ghost preview during resize.
                let timeLabel = startLabel;
                if (isResizingThis) {
                  const endTotal = blockHour * 60 + blockMin + effectiveDuration;
                  const endH = Math.floor(endTotal / 60) % 24;
                  const endM = endTotal % 60;
                  const endH12 = endH === 0 ? 12 : endH > 12 ? endH - 12 : endH;
                  const endSuffix = endH >= 12 ? 'p' : 'a';
                  const endLabel = endM === 0 ? `${endH12}${endSuffix}` : `${endH12}:${endM.toString().padStart(2, '0')}${endSuffix}`;
                  timeLabel = `${startLabel} → ${endLabel}`;
                }
                const isDone = block.completed === 1;
                const blockLayout = overlapLayout.get(`block-${block.id}`) || { index: 0, total: 1 };
                const blockShares = blockLayout.total > 1;
                // Alone: the usual 4px gap each side. Sharing: its own lane, with a 2px gap.
                const blockInset = blockShares ? 2 : 4;
                const blockWidthPercent = 100 / blockLayout.total;

                return (
                  <div
                    key={`block-${block.id}`}
                    className={`group/block absolute z-10 rounded ${blockShares ? 'px-1' : 'px-2'} py-1 overflow-visible ${isResizingThis ? 'cursor-ns-resize ring-2 ring-slate-400' : 'cursor-grab'} ${
                      isDone
                        ? 'bg-slate-50 border-l-2 border-l-emerald-400 text-slate-400'
                        : 'bg-slate-100 border-l-2 border-l-slate-400 text-slate-600 hover:bg-slate-200/70'
                    }`}
                    style={{
                      top: topPx,
                      height: heightPx,
                      left: `calc(${blockLayout.index * blockWidthPercent}% + ${blockInset}px)`,
                      width: `calc(${blockWidthPercent}% - ${blockInset * 2}px)`,
                      // Disable pointer events on ALL blocks while dragging a block,
                      // so the drop falls through to the underlying slot div
                      pointerEvents: draggingBlockId !== null ? 'none' : undefined,
                    }}
                    title={`Admin: ${block.title}${isDone ? ' (Done)' : ''}`}
                    draggable={!isResizingThis}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/block-id', block.id.toString());
                      e.dataTransfer.effectAllowed = 'move';
                      // Use setTimeout so the drag ghost is captured before pointer-events: none kicks in
                      setTimeout(() => setDraggingBlockId(block.id), 0);
                    }}
                    onDragEnd={() => setDraggingBlockId(null)}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/todo-id') || e.dataTransfer.types.includes('application/block-id')) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                      }
                    }}
                    onDrop={(e) => {
                      const todoId = e.dataTransfer.getData('application/todo-id');
                      if (todoId && onTodoDrop) {
                        e.preventDefault();
                        e.stopPropagation();
                        onTodoDrop(parseInt(todoId, 10), col.dateStr, block.scheduled_time);
                        return;
                      }
                      const blockDragId = e.dataTransfer.getData('application/block-id');
                      if (blockDragId && onBlockDrop) {
                        e.preventDefault();
                        e.stopPropagation();
                        onBlockDrop(parseInt(blockDragId, 10), col.dateStr, block.scheduled_time);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (onBlockContextMenu) onBlockContextMenu(block, e.clientX, e.clientY);
                    }}
                  >
                    {/* Title first — it's what the user needs to read at a glance */}
                    <div className="flex items-center gap-1 min-w-0">
                      {block.meeting_link && /^https?:\/\//i.test(block.meeting_link) && !isDone && (
                        <button
                          type="button"
                          className="flex-shrink-0 rounded p-px text-teal-600 hover:bg-white/80 hover:text-teal-800"
                          title="Join the video meeting"
                          onClick={(e) => { e.stopPropagation(); window.api.shell.openExternal(block.meeting_link!); }}
                          onMouseDown={(e) => e.stopPropagation()}
                          draggable={false}
                        >
                          <Video className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <div className={`text-xs font-semibold truncate ${isDone ? 'line-through text-slate-400' : 'text-slate-800'}`}>{block.title}</div>
                    </div>
                    {heightPx >= 36 && (
                      <div className={`text-[10px] truncate ${isDone ? 'line-through text-slate-400' : 'text-slate-500'} ${isResizingThis ? 'text-slate-700' : ''}`}>{timeLabel}</div>
                    )}
                    {/* Hover action buttons — solid backdrop so they don't need permanent text padding */}
                    <div className="absolute top-0.5 right-0.5 flex items-center gap-0.5 opacity-0 group-hover/block:opacity-100 transition-opacity bg-white/85 rounded p-px">
                      <button
                        className={`w-5 h-5 rounded flex items-center justify-center transition-colors ${
                          isDone
                            ? 'bg-amber-100 text-amber-600 hover:bg-amber-200'
                            : 'bg-emerald-100 text-emerald-600 hover:bg-emerald-200'
                        }`}
                        title={isDone ? 'Mark undone' : 'Mark done'}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onBlockToggleDone) onBlockToggleDone(block);
                        }}
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="1.5,5.5 4,8 8.5,2" />
                        </svg>
                      </button>
                      <button
                        className="w-5 h-5 rounded bg-red-100 text-red-500 hover:bg-red-200 flex items-center justify-center transition-colors"
                        title={block.source_todo_id ? 'Remove & restore task' : 'Delete block'}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onBlockRemove) onBlockRemove(block);
                        }}
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <line x1="2" y1="2" x2="8" y2="8" />
                          <line x1="8" y1="2" x2="2" y2="8" />
                        </svg>
                      </button>
                    </div>
                    {/* Resize handle — drag the bottom edge to lengthen/shorten the block */}
                    {onBlockResize && (
                      <div
                        className="absolute left-0 right-0 bottom-0 h-2 cursor-ns-resize hover:bg-slate-400/30 transition-colors"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setResizingBlock({
                            id: block.id,
                            startY: e.clientY,
                            startDuration: block.duration_minutes,
                            previewDuration: block.duration_minutes,
                          });
                        }}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag to resize"
                      />
                    )}
                  </div>
                );
              })}

              {/* Waiting events from a connected calendar: dashed. Alone they sit on the right as before;
                  when they share time with a visit or block they get their own lane beside it. */}
              {colPending.map((ev) => {
                const [eh, em] = ev.start_time.split(':').map((x) => parseInt(x, 10) || 0);
                const calLayout = overlapLayout.get(`cal-${ev.id}`) || { index: 0, total: 1 };
                const calWidthPercent = 100 / calLayout.total;
                const calPosition: React.CSSProperties =
                  calLayout.total > 1
                    ? {
                        left: `calc(${calLayout.index * calWidthPercent}% + 2px)`,
                        width: `calc(${calWidthPercent}% - 4px)`,
                      }
                    : { left: '40%', right: 2 };
                const topPx = ((eh - startHour) * 60 + em) * PX_PER_MINUTE;
                const heightPx = Math.max(ev.duration_minutes * PX_PER_MINUTE, MIN_BLOCK_PX);
                const h12 = eh === 0 ? 12 : eh > 12 ? eh - 12 : eh;
                const timeLabel = `${h12}${em ? `:${String(em).padStart(2, '0')}` : ''}${eh >= 12 ? 'p' : 'a'}`;
                return (
                  <div
                    key={`cal-${ev.id}`}
                    role="button"
                    tabIndex={0}
                    data-testid="calendar-pending"
                    className="absolute z-20 rounded border-2 border-dashed border-amber-400 bg-amber-50/95 px-1.5 py-0.5 cursor-pointer hover:bg-amber-100 hover:shadow-md overflow-hidden"
                    style={{ top: topPx, height: heightPx, ...calPosition }}
                    title={`From your calendar: ${ev.title || '(no title)'} — click to add it`}
                    onClick={(e) => { e.stopPropagation(); onPendingCalendarEventClick?.(ev); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') onPendingCalendarEventClick?.(ev); }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onPendingCalendarEventClick?.(ev); }}
                  >
                    <div className="flex items-center gap-1 text-[10px] leading-tight text-amber-800 whitespace-nowrap">
                      <CalendarClock className="w-3 h-3 flex-shrink-0" />
                      <span className="truncate">{timeLabel} · from calendar</span>
                      {ev.overlap ? <AlertTriangle className="w-3 h-3 flex-shrink-0 text-amber-600" aria-label="Overlaps a visit" /> : null}
                      {ev.meeting_link ? <Video className="w-3 h-3 flex-shrink-0" aria-label="Has a video link" /> : null}
                    </div>
                    <div className="text-xs font-semibold text-amber-950 truncate leading-tight">{ev.title || '(no title)'}</div>
                  </div>
                );
              })}

              {/* Current time indicator */}
              {todayColIndex === colIdx && nowInRange && (
                <div
                  className="absolute left-0 right-0 z-20 pointer-events-none"
                  style={{ top: nowTop }}
                >
                  <div className="flex items-center">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500 -ml-1" />
                    <div className="flex-1 h-0.5 bg-red-500" />
                  </div>
                </div>
              )}

              {/* Right border between columns */}
              {colIdx < colCount - 1 && (
                <div className="absolute top-0 right-0 bottom-0 w-px bg-[var(--color-border)]" />
              )}
            </div>
          );
        })}

        {/* Empty-state coaching: only when nothing is on the calendar across all visible columns.
            Positioned just below the auto-scroll-to-8am landing so it's visible immediately on mount. */}
        {appointments.length === 0 && calendarBlocks.length === 0 && (
          <div
            className="absolute pointer-events-none flex justify-center"
            style={{
              left: 60,
              right: 0,
              top: (WORK_START_HOUR - startHour) * SLOTS_PER_HOUR * SLOT_HEIGHT + 32,
            }}
          >
            <div className="flex items-center gap-2 bg-white/90 backdrop-blur px-4 py-2 rounded-full border border-dashed border-[var(--color-border)] text-sm text-[var(--color-text-secondary)] shadow-sm">
              <MousePointerClick size={15} className="text-[var(--color-primary)]/70" />
              <span>Click any time slot to schedule</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
