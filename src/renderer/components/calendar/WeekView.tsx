import React, { useMemo } from 'react';
import { format, addDays, isSameDay } from 'date-fns';
import type { Appointment, CalendarBlock, CalendarPendingEvent } from '../../../shared/types';
import TimeGrid from './TimeGrid';
import type { TimeGridColumn } from './TimeGrid';
import type { PaymentIndicator } from './AppointmentBlock';

interface WeekViewProps {
  weekStart: Date;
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

export default function WeekView({
  weekStart,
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
}: WeekViewProps) {
  const today = new Date();

  const columns: TimeGridColumn[] = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const day = addDays(weekStart, i);
      return {
        date: day,
        dateStr: format(day, 'yyyy-MM-dd'),
        label: format(day, 'EEE d'),
      };
    });
  }, [weekStart.toISOString()]);

  return (
    <div>
      {/* Day Headers */}
      <div
        className="cal-days"
        style={{
          // the last 7px sit over the scroll bar, so the days line up with the columns below
          paddingRight: 7,
          gridTemplateColumns: `61px repeat(7, 1fr)`,
        }}
      >
        {/* Empty cell for time gutter */}
        <div />

        {columns.map((col) => {
          const isToday = isSameDay(col.date, today);
          return (
            <div
              key={col.dateStr}
              className={isToday ? 'today' : ''}
            >
              {format(col.date, 'EEE')}
              <b>{format(col.date, 'd')}</b>
            </div>
          );
        })}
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
