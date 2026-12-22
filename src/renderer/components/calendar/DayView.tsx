import React, { useMemo } from 'react';
import { format, isSameDay } from 'date-fns';
import type { Appointment, CalendarBlock, CalendarPendingEvent } from '../../../shared/types';
import TimeGrid from './TimeGrid';
import type { TimeGridColumn } from './TimeGrid';
import type { PaymentIndicator } from './AppointmentBlock';

interface DayViewProps {
  date: Date;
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
  pendingCalendarEvents?: CalendarPendingEvent[];
  onPendingCalendarEventClick?: (ev: CalendarPendingEvent) => void;
  onCreateAtSlot?: (date: string, time: string, duration: number, anchorX: number, anchorY: number) => void;
  paymentStatusMap?: Record<number, PaymentIndicator>;
}

export default function DayView({
  date,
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
}: DayViewProps) {
  const isToday = isSameDay(date, new Date());
  const dateStr = format(date, 'yyyy-MM-dd');
  const headerLabel = format(date, 'EEEE, MMMM d, yyyy');

  const columns: TimeGridColumn[] = useMemo(
    () => [
      {
        date,
        dateStr,
        label: headerLabel,
      },
    ],
    [dateStr]
  );

  return (
    <div>
      {/* Day Header */}
      <div className="cal-days">
        <div><b>{headerLabel}{isToday && <span className="today-tag">Today</span>}</b></div>
      </div>

      {/* Time Grid */}
      <TimeGrid
        startHour={7}
        endHour={19}
        columns={columns}
        appointments={appointments}
        calendarBlocks={calendarBlocks}
        onSlotClick={onSlotClick}
        onAppointmentClick={onAppointmentClick}
        onNoteClick={onNoteClick}
        onSendReminder={onSendReminder}
        onAppointmentDrop={onAppointmentDrop}
        onBlockDrop={onBlockDrop}
        onTodoDrop={onTodoDrop}
        onAppointmentContextMenu={onAppointmentContextMenu}
        onBlockContextMenu={onBlockContextMenu}
        onSlotContextMenu={onSlotContextMenu}
        onAppointmentResize={onAppointmentResize}
        onBlockResize={onBlockResize}
        onBlockToggleDone={onBlockToggleDone}
        onBlockRemove={onBlockRemove}
        pendingCalendarEvents={pendingCalendarEvents}
        onPendingCalendarEventClick={onPendingCalendarEventClick}
        onCreateAtSlot={onCreateAtSlot}
        paymentStatusMap={paymentStatusMap}
      />
    </div>
  );
}
