import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLocalPreference } from '../hooks/useLocalPreference';
import {
  format,
  startOfWeek,
  endOfWeek,
  addDays,
  addWeeks,
  addMonths,
  startOfMonth,
  endOfMonth,
} from 'date-fns';
import { useNavigate, useLocation } from 'react-router-dom';
import { Copy, Clipboard, Edit3, Trash2, X, Ban, AlertTriangle, ListTodo, ChevronLeft, ChevronRight, GripVertical, CheckCircle2, Undo2, Plus, FileText, Link2, Check, UserPlus, Lock, PanelRightOpen, PanelRightClose, Clock, Send, Search, CalendarClock, Video, RefreshCw, CircleDashed, CheckCheck } from 'lucide-react';
import type { Appointment, AppointmentStatus, Invoice, InvoiceItem, DashboardTodo, CalendarBlock, QuickLink, CalendarPendingEvent, CalendarEventDetail, CalendarSyncStatus } from '../../shared/types';
import { calendarLabel, syncToast } from '../utils/calendarSyncMessage';
import { useTier } from '../hooks/useTier';
import { openAppointmentDoc, isNewToPractice } from '../utils/appointmentDoc';
import WaitlistPanel from '../components/WaitlistPanel';
import type { PaymentIndicator } from '../components/calendar/AppointmentBlock';
import AppointmentModal from '../components/AppointmentModal';
import TrialExpiredModal from '../components/TrialExpiredModal';
import { useTrialGuard } from '../hooks/useTrialGuard';
import CalendarToolbar from '../components/calendar/CalendarToolbar';
import DayView from '../components/calendar/DayView';
import WeekView from '../components/calendar/WeekView';
import MonthView from '../components/calendar/MonthView';
import QuickCreatePopover from '../components/calendar/QuickCreatePopover';
import ContextMenu, { type ContextMenuItem } from '../components/ContextMenu';
import CalendarImportWindow, { type CalendarWindowState } from '../components/calendar/CalendarImportWindow';

type CalendarView = 'day' | 'week' | 'month';

// Clipboard data for copy/paste
interface ClipboardAppointment {
  client_id: number;
  entity_id?: number | null;
  entity_rate?: number | null;
  duration_minutes: number;
  status: string;
  clientName: string;
  patient_name?: string | null;
  // The actual contractor-patient FK. Must be carried alongside patient_name —
  // copying only the free-text name and dropping this id orphans the pasted
  // appointment from its patient record.
  contractor_patient_id?: number | null;
  visit_type?: string | null;
  session_type?: string | null;
  service_modality?: string | null;
  location_note?: string | null;
}

// A copied calendar event (a non-client block). Pasting always makes a plain event —
// a copy of a task-linked block does not link back to the task.
interface ClipboardEvent {
  title: string;
  duration_minutes: number;
}

// Context menu state
interface ContextMenu {
  x: number;
  y: number;
  appointment: Appointment;
}

// Block context menu state
interface BlockContextMenu {
  x: number;
  y: number;
  block: CalendarBlock;
}

export default function CalendarPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { guardAction, showExpiredModal, dismissExpiredModal } = useTrialGuard();
  const routeState = (location.state as {
    date?: string;
    view?: CalendarView;
    prefillAppt?: { entity_id: number; contractor_patient_id: number; contractor_patient_name: string };
    /** Open the new-appointment form straight away (dashboard "+ Appointment"). */
    newAppointment?: boolean;
  }) || {};
  const [currentView, setCurrentView] = useState<CalendarView>(routeState.view || 'week');
  const [currentDate, setCurrentDate] = useState(() => {
    if (routeState.date) return new Date(routeState.date + 'T00:00:00');
    return new Date();
  });
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  // Transient toast for manual reminder sends (bottom-right).
  const [toast, setToast] = useState<{ msg: string; kind: 'success' | 'error' } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);
  const [selectedTime, setSelectedTime] = useState<string | undefined>(undefined);
  // Name typed in the quick-create popover before hitting "More" (no client picked yet).
  const [prefillSearch, setPrefillSearch] = useState('');
  const [prefillEntityPatient, setPrefillEntityPatient] = useState<
    { entity_id: number; contractor_patient_id: number; contractor_patient_name: string } | null
  >(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentStatusMap, setPaymentStatusMap] = useState<Record<number, PaymentIndicator>>({});

  // Copy/paste state
  // One clipboard: copying an appointment clears a copied event and vice versa.
  // It stays filled after a paste so one copy can be pasted many times; the X on the
  // "Copied" bar (or copying something else) clears it.
  const [clipboardAppt, setClipboardAppt] = useState<ClipboardAppointment | null>(null);
  const [clipboardEvent, setClipboardEvent] = useState<ClipboardEvent | null>(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);

  // Todo sidebar state — persisted
  const [todoSidebarOpen, setTodoSidebarOpen] = useLocalPreference('calendar-sidebar-open', false);
  const [incompleteTodos, setIncompleteTodos] = useState<DashboardTodo[]>([]);

  // Payment badge toggle — OFF by default
  // Payment badges are always shown on appointments (the old $ toolbar toggle is gone).

  // Sidebar tab state
  type SidebarTab = 'tasks' | 'scratchpad' | 'links' | 'waitlist';
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('tasks');
  const { hasFeature } = useTier();
  const canAccessWaitlist = hasFeature('waitlist');
  const [newTodoText, setNewTodoText] = useState('');
  // Inline edit state for sidebar (unplaced) tasks
  const [editingSidebarTodoId, setEditingSidebarTodoId] = useState<number | null>(null);
  const [editSidebarTodoText, setEditSidebarTodoText] = useState('');

  // Scratchpad state
  const [scratchpadContent, setScratchpadContent] = useState('');
  const [scratchpadSaving, setScratchpadSaving] = useState(false);
  const scratchpadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Links state
  const [quickLinks, setQuickLinks] = useState<QuickLink[]>([]);
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  // Calendar blocks (admin time blocks — separate from appointments)
  const [calendarBlocks, setCalendarBlocks] = useState<CalendarBlock[]>([]);
  // Connected calendar (read-only): events still waiting for the user, and how many things need a look.
  const [pendingCalEvents, setPendingCalEvents] = useState<CalendarPendingEvent[]>([]);
  const [calReviewCount, setCalReviewCount] = useState(0);
  const [calStatus, setCalStatus] = useState<CalendarSyncStatus | null>(null);
  const [calRefreshing, setCalRefreshing] = useState(false);
  const [calWindow, setCalWindow] = useState<CalendarWindowState>(null);
  // The visit form opened from a calendar event (filled in from it; saving links the two).
  const [calVisitFrom, setCalVisitFrom] = useState<{ detail: CalendarEventDetail; clientId: number | null } | null>(null);

  // Block context menu state
  const [blockContextMenu, setBlockContextMenu] = useState<BlockContextMenu | null>(null);
  // Inline edit state for placed calendar blocks
  const [editingBlock, setEditingBlock] = useState<CalendarBlock | null>(null);
  const [editBlockText, setEditBlockText] = useState('');
  // Quick "non-client event" created straight from the calendar (right-click → New event)
  const [newEvent, setNewEvent] = useState<{ date: string; time: string; title: string; duration: number } | null>(null);

  // Empty-slot context menu state (right-click on a time slot)
  const [slotContextMenu, setSlotContextMenu] = useState<{ x: number; y: number; date: string; time: string } | null>(null);

  // Keyboard shortcut help overlay
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);

  // Quick-create popover anchored at a slot (drag-to-create or click-to-create)
  const [quickCreate, setQuickCreate] = useState<{
    date: string;
    time: string;
    duration: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  // Compute date range based on current view
  const getDateRange = useCallback((): { startDate: string; endDate: string } => {
    switch (currentView) {
      case 'day': {
        const dayStr = format(currentDate, 'yyyy-MM-dd');
        return { startDate: dayStr, endDate: dayStr };
      }
      case 'week': {
        const ws = startOfWeek(currentDate, { weekStartsOn: 1 });
        const we = endOfWeek(currentDate, { weekStartsOn: 1 });
        return { startDate: format(ws, 'yyyy-MM-dd'), endDate: format(we, 'yyyy-MM-dd') };
      }
      case 'month': {
        const ms = startOfWeek(startOfMonth(currentDate), { weekStartsOn: 1 });
        const me = endOfWeek(endOfMonth(currentDate), { weekStartsOn: 1 });
        return { startDate: format(ms, 'yyyy-MM-dd'), endDate: format(me, 'yyyy-MM-dd') };
      }
    }
  }, [currentView, currentDate]);

  const loadAppointments = useCallback(async () => {
    try {
      setLoading(true);
      const { startDate, endDate } = getDateRange();
      const result = await window.api.appointments.list({ startDate, endDate });
      setAppointments(result);

      // Build payment status map for completed appointments
      const statusMap: Record<number, PaymentIndicator> = {};
      const completedWithNotes = result.filter(a => a.note_id && a.status === 'completed');
      if (completedWithNotes.length > 0) {
        try {
          const invoices = await window.api.invoices.list({ startDate, endDate });
          // Build a set of note_ids that have paid invoices vs unpaid
          const notePaymentStatus = new Map<number, 'paid' | 'unpaid'>();
          for (const inv of invoices) {
            try {
              const full = await window.api.invoices.get(inv.id);
              for (const item of full.items) {
                if (item.note_id) {
                  if (inv.status === 'paid') {
                    notePaymentStatus.set(item.note_id, 'paid');
                  } else if (!notePaymentStatus.has(item.note_id)) {
                    notePaymentStatus.set(item.note_id, 'unpaid');
                  }
                }
              }
            } catch {}
          }
          for (const appt of completedWithNotes) {
            if (appt.note_id && notePaymentStatus.has(appt.note_id)) {
              statusMap[appt.id] = notePaymentStatus.get(appt.note_id)!;
            } else if (appt.note_id) {
              // Has a note but no invoice yet — mark as unpaid
              statusMap[appt.id] = 'unpaid';
            }
          }
        } catch {
          // Invoice lookup failed — don't show indicators
        }
      }
      setPaymentStatusMap(statusMap);
    } catch (err) {
      console.error('Failed to load appointments:', err);
    } finally {
      setLoading(false);
    }
  }, [getDateRange]);

  // Load calendar blocks (admin time blocks)
  const loadCalendarBlocks = useCallback(async () => {
    try {
      const { startDate, endDate } = getDateRange();
      const blocks = await window.api.calendarBlocks.list({ startDate, endDate });
      setCalendarBlocks(blocks);
    } catch (err) {
      console.error('Failed to load calendar blocks:', err);
    }
  }, [getDateRange]);

  const loadCalendarImport = useCallback(async () => {
    try {
      const { startDate, endDate } = getDateRange();
      const [pending, count, status] = await Promise.all([
        window.api.calendarSync.pendingInRange({ startDate, endDate }),
        window.api.calendarSync.reviewCount(),
        window.api.calendarSync.status(),
      ]);
      setPendingCalEvents(pending);
      setCalReviewCount(count);
      setCalStatus(status);
    } catch (err) {
      console.error('Failed to load calendar import:', err);
    }
  }, [getDateRange]);

  useEffect(() => {
    loadAppointments();
    loadCalendarBlocks();
    loadCalendarImport();
  }, [loadAppointments, loadCalendarBlocks, loadCalendarImport]);

  // The connected calendar changed (a sync ran, or something was placed): redraw.
  useEffect(() => {
    const offChanged = window.api.calendarSync.onChanged(() => {
      loadAppointments();
      loadCalendarBlocks();
      loadCalendarImport();
    });
    const offOpen = window.api.calendarSync.onOpenReview(() => setCalWindow({ kind: 'review' }));
    return () => { offChanged(); offOpen(); };
  }, [loadAppointments, loadCalendarBlocks, loadCalendarImport]);

  // Refresh button: read the connected calendar now, redraw, and say what changed.
  const refreshConnectedCalendar = async () => {
    if (calRefreshing) return;
    setCalRefreshing(true);
    try {
      const r = await window.api.calendarSync.syncNow();
      setToast(syncToast(r));
    } catch (err: any) {
      setToast({ msg: (err?.message || 'The calendar couldn\'t be read.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), kind: 'error' });
    } finally {
      setCalRefreshing(false);
      await Promise.all([loadAppointments(), loadCalendarBlocks(), loadCalendarImport()]);
    }
  };

  // Save the visit made from a calendar event, then link the two so later calendar changes follow.
  const handleSaveCalendarVisit = async (data: Partial<Appointment>) => {
    if (!calVisitFrom) return;
    const created = await window.api.appointments.create(data);
    if (created?.id) await window.api.calendarSync.linkVisit(calVisitFrom.detail.id, created.id);
    await Promise.all([loadAppointments(), loadCalendarBlocks(), loadCalendarImport()]);
  };

  // If we navigated here with a prefill payload (e.g., from EntityDetailPage's
  // "Schedule" button on an unscheduled contractor patient), auto-open the
  // AppointmentModal with the entity + patient pre-selected.
  useEffect(() => {
    if (routeState.prefillAppt) {
      setPrefillEntityPatient(routeState.prefillAppt);
      setSelectedDate(undefined);
      setSelectedTime(undefined);
      setEditingAppointment(null);
      setModalOpen(true);
      // Clear the route state so a back-nav doesn't re-trigger the modal.
      window.history.replaceState({}, '');
    }
  }, [routeState.prefillAppt]);

  useEffect(() => {
    if (routeState.newAppointment) {
      window.history.replaceState({}, '');
      if (!guardAction()) return; // same trial guard as the calendar's own "+" button
      setPrefillEntityPatient(null);
      setSelectedDate(undefined);
      setSelectedTime(undefined);
      setEditingAppointment(null);
      setModalOpen(true);
      window.history.replaceState({}, '');
    }
  }, [routeState.newAppointment]);

  // Navigation
  const handleNavigate = (direction: 'prev' | 'next' | 'today') => {
    if (direction === 'today') {
      setCurrentDate(new Date());
      return;
    }
    const delta = direction === 'prev' ? -1 : 1;
    switch (currentView) {
      case 'day':
        setCurrentDate((d) => addDays(d, delta));
        break;
      case 'week':
        setCurrentDate((d) => addWeeks(d, delta));
        break;
      case 'month':
        setCurrentDate((d) => addMonths(d, delta));
        break;
    }
  };

  // The "go to a date" box that opens from the title in the toolbar (or with G).
  const [pickerOpen, setPickerOpen] = useState(false);

  // Search filter — covers private clients (first/last name) AND contractor
  // appointments (patient_name / contractor_patient_name + agency name).
  const filteredAppointments = searchQuery.trim()
    ? appointments.filter((appt) => {
        const q = searchQuery.toLowerCase();
        const haystack = [
          `${appt.first_name || ''} ${appt.last_name || ''}`,
          (appt as any).patient_name || '',
          (appt as any).contractor_patient_name || '',
          (appt as any).entity_name || '',
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      })
    : appointments;

  // Left-click appointment — open edit modal
  const handleAppointmentClick = (appt: Appointment) => {
    if (!guardAction()) return;
    setEditingAppointment(appt);
    setSelectedDate(undefined);
    setSelectedTime(undefined);
    setModalOpen(true);
  };

  // Note icon click — route by session type (preserves all original navigation logic)
  // Auto-dismiss the reminder toast.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Manual (re)send of an appointment reminder from the calendar airplane icon.
  const handleSendReminder = async (appt: Appointment) => {
    const name = appt.first_name || 'client';
    try {
      const res = await window.api.reminders.sendForAppointment(appt.id);
      if (res.success) {
        const via = res.channel === 'sms' ? ' via text' : res.channel === 'email' ? ' via email' : '';
        setToast({ msg: `Reminder sent to ${name}${via}.`, kind: 'success' });
      } else {
        setToast({ msg: res.error || 'Could not send reminder.', kind: 'error' });
      }
      await loadAppointments();
    } catch (err: any) {
      setToast({ msg: err?.message || 'Could not send reminder.', kind: 'error' });
    }
  };

  // Change an appointment's status from the context menu — works in both directions
  // (e.g. Attended → Scheduled). Cancel/No-show route through their fee-prompting handlers.
  const handleSetStatus = async (appt: Appointment, status: AppointmentStatus) => {
    setContextMenu(null);
    if (appt.status === status) return;
    if (status === 'cancelled') { await handleCancelAppointment(appt); return; }
    if (status === 'no-show') { await handleNoShow(appt); return; }
    await window.api.appointments.update(appt.id, { ...appt, status });
    await loadAppointments();
  };

  // Eval vs. re-eval vs. daily note vs. contractor note (and first-visit → eval
  // detection) lives in utils/appointmentDoc so the dashboard opens the same thing.
  const handleNoteClick = (appt: Appointment) => {
    void openAppointmentDoc(appt, navigate);
  };

  // Add appointment (from button)
  const handleAddAppointment = () => {
    if (!guardAction()) return;
    setEditingAppointment(null);
    setSelectedDate(undefined);
    setSelectedTime(undefined);
    setModalOpen(true);
  };

  // Slot click on time grid — opens the FULL appointment modal. Now mostly called
  // from the right-click "New appointment here" context menu; the primary
  // single-click/drag flow goes through handleCreateAtSlot → quick-create popover.
  const handleSlotClick = (date: string, time: string) => {
    if (!guardAction()) return;
    setEditingAppointment(null);
    setSelectedDate(date);
    setSelectedTime(time);
    setModalOpen(true);
  };

  // Drag-to-create or single-click on an empty slot → open quick-create popover.
  const handleCreateAtSlot = (date: string, time: string, duration: number, anchorX: number, anchorY: number) => {
    if (!guardAction()) return;
    setQuickCreate({ date, time, duration, anchorX, anchorY });
  };

  // Save from the popover — minimum-fields appointment create.
  const handleQuickCreateSave = async ({ clientId, duration }: { clientId: number; duration: number; clientName: string }) => {
    if (!quickCreate) return;
    // Someone with no evals, notes or appointments yet → this booking is their initial eval.
    const firstVisit = await isNewToPractice(clientId);
    // Same starting point as the full form: wherever this person was last seen.
    const lastLocation = await window.api.appointments.locationHints({ clientId }).then((h) => h?.last || '').catch(() => '');
    await window.api.appointments.create({
      client_id: clientId,
      scheduled_date: quickCreate.date,
      scheduled_time: quickCreate.time,
      duration_minutes: duration,
      status: 'scheduled',
      session_type: firstVisit ? 'eval' : 'visit',
      visit_type: 'O' as any,
      location_note: lastLocation,
    });
    await loadAppointments();
    setQuickCreate(null);
  };

  // "More options" in the popover → escalate to the full modal with the popover's state.
  const handleQuickCreateMoreOptions = ({ clientId, duration, clientName }: { clientId: number | null; duration: number; clientName: string }) => {
    if (!quickCreate) return;
    // Nothing picked yet but a name was typed → carry it into the full form's search.
    setPrefillSearch(clientId ? '' : clientName);
    setEditingAppointment(
      clientId
        ? ({ client_id: clientId, scheduled_date: quickCreate.date, scheduled_time: quickCreate.time, duration_minutes: duration, status: 'scheduled', session_type: 'visit' } as any)
        : null
    );
    setSelectedDate(quickCreate.date);
    setSelectedTime(quickCreate.time);
    setModalOpen(true);
    setQuickCreate(null);
  };

  // Save appointment.
  // NOTE: we gate on `editingAppointment?.id`, NOT just truthiness — the quick-create
  // popover's "More options" path hands the modal a partial pre-fill object (no id)
  // as editingAppointment so the form starts populated. Treating that as "edit existing"
  // would call appointments.update(undefined, data) which is a real bug.
  const handleSaveAppointment = async (data: Partial<Appointment>) => {
    if (editingAppointment?.id) {
      await window.api.appointments.update(editingAppointment.id, data);
    } else {
      await window.api.appointments.create(data);
    }
    await loadAppointments();
  };

  // Load incomplete todos for sidebar
  const loadIncompleteTodos = useCallback(async () => {
    const todos = await window.api.dashboardTodos.listIncomplete();
    setIncompleteTodos(todos);
  }, []);

  useEffect(() => {
    if (todoSidebarOpen) loadIncompleteTodos();
  }, [todoSidebarOpen, loadIncompleteTodos]);

  // ── Sidebar: Task CRUD ──
  const handleAddTodo = async () => {
    const text = newTodoText.trim();
    if (!text) return;
    await window.api.dashboardTodos.create(text);
    setNewTodoText('');
    await loadIncompleteTodos();
  };

  const handleToggleTodo = async (todo: DashboardTodo) => {
    await window.api.dashboardTodos.update(todo.id, { completed: todo.completed ? 0 : 1 });
    await loadIncompleteTodos();
  };

  const handleDeleteTodo = async (id: number) => {
    await window.api.dashboardTodos.delete(id);
    await loadIncompleteTodos();
  };

  const handleStartEditTodo = (todo: DashboardTodo) => {
    setEditingSidebarTodoId(todo.id);
    setEditSidebarTodoText(todo.text);
  };

  const handleCancelEditTodo = () => {
    setEditingSidebarTodoId(null);
    setEditSidebarTodoText('');
  };

  const handleSaveEditTodo = async (id: number) => {
    const text = editSidebarTodoText.trim();
    if (!text) { handleCancelEditTodo(); return; }
    await window.api.dashboardTodos.update(id, { text });
    setEditingSidebarTodoId(null);
    setEditSidebarTodoText('');
    await loadIncompleteTodos();
  };

  // ── Sidebar: Scratchpad ──
  const loadScratchpad = async () => {
    const note = await window.api.scratchpad.get();
    setScratchpadContent(note?.content || '');
  };

  const handleScratchpadChange = (val: string) => {
    setScratchpadContent(val);
    setScratchpadSaving(true);
    if (scratchpadTimerRef.current) clearTimeout(scratchpadTimerRef.current);
    scratchpadTimerRef.current = setTimeout(async () => {
      await window.api.scratchpad.save(val);
      setScratchpadSaving(false);
    }, 500);
  };

  // ── Sidebar: Quick Links ──
  const loadQuickLinks = async () => {
    const result = await window.api.quickLinks.list();
    setQuickLinks(result);
  };

  const handleAddLink = async () => {
    let url = newLinkUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const title = newLinkTitle.trim();
    await window.api.quickLinks.create({ title: title || url, url });
    setNewLinkTitle('');
    setNewLinkUrl('');
    await loadQuickLinks();
  };

  const handleDeleteLink = async (id: number) => {
    await window.api.quickLinks.delete(id);
    await loadQuickLinks();
  };

  // Load sidebar data when sidebar opens or tab changes
  useEffect(() => {
    if (!todoSidebarOpen) return;
    if (sidebarTab === 'tasks') loadIncompleteTodos();
    if (sidebarTab === 'scratchpad') loadScratchpad();
    if (sidebarTab === 'links') loadQuickLinks();
  }, [todoSidebarOpen, sidebarTab]);

  // Cleanup scratchpad timer on unmount
  useEffect(() => {
    return () => {
      if (scratchpadTimerRef.current) clearTimeout(scratchpadTimerRef.current);
    };
  }, []);

  // ── Keyboard shortcuts ──
  // T = today, G = go to a date, D/W/M = view switch, N = new appt, ← → or J/K = prev/next period, ? = help.
  // Skipped while typing in an input/textarea or when any modal/menu is open.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't interfere with browser shortcuts or any in-progress text entry.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      // Bail if any modal / context menu is open — those have their own key handlers.
      if (modalOpen || contextMenu || blockContextMenu || slotContextMenu || newEvent || editingBlock || calWindow || calVisitFrom) return;

      switch (e.key) {
        case 't':
        case 'T':
          handleNavigate('today');
          e.preventDefault();
          break;
        case 'g':
        case 'G':
          setPickerOpen(true);
          e.preventDefault();
          break;
        case 'd':
        case 'D':
          setCurrentView('day');
          e.preventDefault();
          break;
        case 'w':
        case 'W':
          setCurrentView('week');
          e.preventDefault();
          break;
        case 'm':
        case 'M':
          setCurrentView('month');
          e.preventDefault();
          break;
        case 'n':
        case 'N':
          handleAddAppointment();
          e.preventDefault();
          break;
        case 'ArrowLeft':
        case 'j':
        case 'J':
          handleNavigate('prev');
          e.preventDefault();
          break;
        case 'ArrowRight':
        case 'k':
        case 'K':
          handleNavigate('next');
          e.preventDefault();
          break;
        case '?':
          setShowShortcutsHelp((s) => !s);
          e.preventDefault();
          break;
        case 'Escape':
          if (showShortcutsHelp) {
            setShowShortcutsHelp(false);
            e.preventDefault();
          }
          break;
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [modalOpen, contextMenu, blockContextMenu, slotContextMenu, showShortcutsHelp, newEvent, editingBlock, calWindow, calVisitFrom]);

  // Handle todo dropped onto calendar — create admin block (NOT an appointment)
  const handleTodoDrop = async (todoId: number, date: string, time?: string) => {
    const todo = incompleteTodos.find((t) => t.id === todoId);
    if (!todo) return;
    // Create calendar block in separate non-clinical table
    await window.api.calendarBlocks.create({
      title: todo.text,
      scheduled_date: date,
      scheduled_time: time || '09:00',
      duration_minutes: 30,
      source_todo_id: todo.id,
    });
    // Mark todo as completed
    await window.api.dashboardTodos.update(todoId, { completed: 1 });
    await loadCalendarBlocks();
    await loadIncompleteTodos();
  };

  // Drag calendar block to new time/date
  const handleBlockDrop = async (blockId: number, newDate: string, newTime: string) => {
    await window.api.calendarBlocks.update(blockId, {
      scheduled_date: newDate,
      scheduled_time: newTime,
    });
    await loadCalendarBlocks();
  };

  // Drag-resize the bottom edge of a calendar block — same UX as appointments.
  const handleBlockResize = async (blockId: number, durationMinutes: number) => {
    await window.api.calendarBlocks.update(blockId, { duration_minutes: durationMinutes });
    await loadCalendarBlocks();
  };

  // Drag and drop
  const handleAppointmentDrop = async (apptId: number, newDate: string, newTime?: string) => {
    const appt = appointments.find((a) => a.id === apptId);
    if (!appt) return;

    const updateData: Partial<Appointment> = {
      ...appt,
      scheduled_date: newDate,
      scheduled_time: newTime || appt.scheduled_time,
    };

    await window.api.appointments.update(apptId, updateData);
    await loadAppointments();
  };

  // Drag-resize from the bottom edge of an appointment block.
  const handleAppointmentResize = async (apptId: number, durationMinutes: number) => {
    const appt = appointments.find((a) => a.id === apptId);
    if (!appt) return;
    await window.api.appointments.update(apptId, { ...appt, duration_minutes: durationMinutes });
    await loadAppointments();
  };

  // Batch save for recurring appointments
  const handleSaveBatch = async (items: Partial<Appointment>[]) => {
    await window.api.appointments.createBatch(items);
    await loadAppointments();
  };

  // A second, private-pay visit for the same patient, starting when this one ends. It is its own
  // visit with its own note, so only the first one is offered for the insurance claim.
  const handleAddPrivateAfter = async (appt: Appointment, minutes: number) => {
    setContextMenu(null);
    const [h, m] = (appt.scheduled_time || '').split(':').map((n) => parseInt(n, 10));
    const start = h * 60 + m + (appt.duration_minutes || 0);
    if (Number.isNaN(start) || start >= 24 * 60) {
      setToast({ msg: 'That session would start after midnight.', kind: 'error' });
      return;
    }
    try {
      const last = await window.api.appointments.lastAbn(appt.client_id);
      await window.api.appointments.create({
        client_id: appt.client_id,
        scheduled_date: appt.scheduled_date,
        scheduled_time: `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`,
        duration_minutes: minutes,
        status: 'scheduled',
        visit_type: appt.visit_type,
        session_type: 'visit',
        location_note: appt.location_note || '',
        payer_type: 'private',
        abn_on_file: last?.abn_date ? 1 : 0,
        abn_date: last?.abn_date || null,
      });
      await loadAppointments();
      setToast({
        msg: last?.abn_date
          ? 'Private-pay session added.'
          : 'Private-pay session added. No ABN is on file for this patient yet.',
        kind: 'success',
      });
    } catch (err: any) {
      setToast({ msg: err?.message || 'Could not add the session.', kind: 'error' });
    }
  };

  // Context menu for appointments
  const handleAppointmentContextMenu = useCallback((appt: Appointment, x: number, y: number) => {
    setContextMenu({ x, y, appointment: appt });
    setBlockContextMenu(null);
    setSlotContextMenu(null);
  }, []);

  // Block context menu handler
  const handleBlockContextMenu = useCallback((block: CalendarBlock, x: number, y: number) => {
    setBlockContextMenu({ x, y, block });
    setContextMenu(null);
    setSlotContextMenu(null);
  }, []);

  // Empty-slot right-click handler — opens a small menu with "New appointment" + "Paste" (when clipboard has data)
  const handleSlotContextMenu = useCallback((date: string, time: string, x: number, y: number) => {
    setSlotContextMenu({ x, y, date, time });
    setContextMenu(null);
    setBlockContextMenu(null);
  }, []);

  // Block actions
  const handleToggleBlockDone = async (block: CalendarBlock) => {
    setBlockContextMenu(null);
    await window.api.calendarBlocks.update(block.id, { completed: block.completed ? 0 : 1 });
    await loadCalendarBlocks();
  };

  const handleDeleteAndRestoreBlock = async (block: CalendarBlock) => {
    setBlockContextMenu(null);
    await window.api.calendarBlocks.deleteAndRestore(block.id);
    await loadCalendarBlocks();
    await loadIncompleteTodos();
  };

  const handleDeleteBlock = async (block: CalendarBlock) => {
    setBlockContextMenu(null);
    await window.api.calendarBlocks.delete(block.id);
    await loadCalendarBlocks();
  };

  // Create a non-client event (calendar block with no linked task)
  const handleCreateEvent = async () => {
    if (!newEvent) return;
    const title = newEvent.title.trim();
    if (!title) return;
    await window.api.calendarBlocks.create({
      title,
      scheduled_date: newEvent.date,
      scheduled_time: newEvent.time,
      duration_minutes: newEvent.duration,
    });
    setNewEvent(null);
    await loadCalendarBlocks();
  };

  // Rename a placed block. If it's linked to a task, keep the underlying task text in sync.
  const handleStartEditBlock = (block: CalendarBlock) => {
    setBlockContextMenu(null);
    setEditingBlock(block);
    setEditBlockText(block.title);
  };

  const handleSaveEditBlock = async () => {
    if (!editingBlock) return;
    const text = editBlockText.trim();
    if (!text) { setEditingBlock(null); setEditBlockText(''); return; }
    await window.api.calendarBlocks.update(editingBlock.id, { title: text });
    if (editingBlock.source_todo_id) {
      await window.api.dashboardTodos.update(editingBlock.source_todo_id, { text });
    }
    setEditingBlock(null);
    setEditBlockText('');
    await loadCalendarBlocks();
    await loadIncompleteTodos();
  };

  // Inline block remove (X button): if linked to a todo, restore it; otherwise just delete
  const handleBlockRemoveInline = async (block: CalendarBlock) => {
    if (block.source_todo_id) {
      await window.api.calendarBlocks.deleteAndRestore(block.id);
      await loadCalendarBlocks();
      await loadIncompleteTodos();
    } else {
      await window.api.calendarBlocks.delete(block.id);
      await loadCalendarBlocks();
    }
  };

  // Copy appointment to clipboard
  const handleCopyAppointment = (appt: Appointment) => {
    const clientName = appt.entity_name
      ? appt.entity_name
      : `${appt.first_name || 'Unknown'} ${appt.last_name || ''}`.trim();
    setClipboardAppt({
      client_id: appt.client_id,
      entity_id: appt.entity_id,
      entity_rate: appt.entity_rate,
      duration_minutes: appt.duration_minutes,
      status: 'scheduled',
      clientName,
      patient_name: (appt as any).patient_name ?? null,
      contractor_patient_id: (appt as any).contractor_patient_id ?? null,
      visit_type: (appt as any).visit_type ?? null,
      session_type: (appt as any).session_type ?? null,
      service_modality: (appt as any).service_modality ?? null,
      location_note: (appt as any).location_note ?? null,
    });
    setClipboardEvent(null);
    setContextMenu(null);
  };

  // Copy a calendar event (non-client block) to the clipboard
  const handleCopyBlock = (block: CalendarBlock) => {
    setClipboardEvent({ title: block.title, duration_minutes: block.duration_minutes });
    setClipboardAppt(null);
    setBlockContextMenu(null);
  };

  // Paste the copied event at the given slot. The clipboard is kept so it can be pasted again.
  const handlePasteEvent = async (date: string, time: string) => {
    if (!clipboardEvent) return;
    setSlotContextMenu(null);
    await window.api.calendarBlocks.create({
      title: clipboardEvent.title,
      scheduled_date: date,
      scheduled_time: time,
      duration_minutes: clipboardEvent.duration_minutes,
    });
    await loadCalendarBlocks();
  };

  // Edit appointment from context menu
  const handleEditAppointment = (appt: Appointment) => {
    setEditingAppointment(appt);
    setSelectedDate(undefined);
    setSelectedTime(undefined);
    setModalOpen(true);
    setContextMenu(null);
  };

  // Delete appointment from context menu
  const handleDeleteAppointment = async (appt: Appointment) => {
    setContextMenu(null);
    if (window.confirm(`Delete appointment for ${appt.first_name || appt.entity_name || 'this client'}?`)) {
      await window.api.appointments.delete(appt.id);
      await loadAppointments();
    }
  };

  // Cancel appointment with optional late cancel fee
  const handleCancelAppointment = async (appt: Appointment) => {
    setContextMenu(null);
    const name = appt.first_name || appt.entity_name || 'this client';
    if (!window.confirm(`Mark appointment for ${name} as cancelled?`)) return;

    await window.api.appointments.update(appt.id, {
      ...appt,
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      late_cancel: true,
    });

    // Check for late cancel fee setting
    try {
      const feeStr = await window.api.settings.get('late_cancel_fee');
      const fee = parseFloat(feeStr || '0');
      if (fee > 0 && !appt.entity_is_w2) {
        const charge = window.confirm(`Charge late cancellation fee of $${fee.toFixed(2)}?`);
        if (charge) {
          await window.api.invoices.createFeeInvoice({
            client_id: appt.client_id || undefined,
            entity_id: appt.entity_id || undefined,
            description: 'Late Cancellation Fee',
            amount: fee,
            service_date: appt.scheduled_date,
          });
        }
      }
    } catch {}
    await loadAppointments();
  };

  // No-show with optional fee
  const handleNoShow = async (appt: Appointment) => {
    setContextMenu(null);
    const name = appt.first_name || appt.entity_name || 'this client';
    if (!window.confirm(`Mark appointment for ${name} as no-show?`)) return;

    await window.api.appointments.update(appt.id, {
      ...appt,
      status: 'no-show',
    });

    // Check for no-show fee setting
    try {
      const feeStr = await window.api.settings.get('no_show_fee');
      const fee = parseFloat(feeStr || '0');
      if (fee > 0 && !appt.entity_is_w2) {
        const charge = window.confirm(`Charge no-show fee of $${fee.toFixed(2)}?`);
        if (charge) {
          await window.api.invoices.createFeeInvoice({
            client_id: appt.client_id || undefined,
            entity_id: appt.entity_id || undefined,
            description: 'No-Show Fee',
            amount: fee,
            service_date: appt.scheduled_date,
          });
        }
      }
    } catch {}
    await loadAppointments();
  };

  // Paste the copied appointment at the given slot. Triggered from the slot context menu (not from a stray left-click).
  // The clipboard is kept so the same copy can be pasted again.
  const handlePasteAppointment = async (date: string, time: string) => {
    if (!clipboardAppt) return;
    setSlotContextMenu(null);
    const pasteData: Partial<Appointment> = {
      client_id: clipboardAppt.client_id,
      entity_id: clipboardAppt.entity_id,
      entity_rate: clipboardAppt.entity_rate,
      duration_minutes: clipboardAppt.duration_minutes,
      scheduled_date: date,
      scheduled_time: time,
      status: 'scheduled',
      patient_name: clipboardAppt.patient_name ?? '',
      contractor_patient_id: clipboardAppt.contractor_patient_id ?? null,
      visit_type: (clipboardAppt.visit_type ?? 'O') as any,
      session_type: (clipboardAppt.session_type ?? 'visit') as any,
      service_modality: (clipboardAppt.service_modality ?? '') as any,
      location_note: clipboardAppt.location_note ?? '',
    };
    await window.api.appointments.create(pasteData);
    await loadAppointments();
  };

  // Day click in month view
  const handleDayClick = (day: Date) => {
    setCurrentDate(day);
    setCurrentView('day');
  };

  const weekStart = startOfWeek(currentDate, { weekStartsOn: 1 });

  return (
    <div className="absolute inset-0 p-6 flex gap-3 overflow-hidden">
      {/* ── Left column: toolbar sized to the calendar + the calendar itself ── */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
      <CalendarToolbar
        currentView={currentView}
        onViewChange={setCurrentView}
        currentDate={currentDate}
        onNavigate={handleNavigate}
        onGoToDate={setCurrentDate}
        pickerOpen={pickerOpen}
        onPickerOpenChange={setPickerOpen}
      />

      {/* Connected calendar: refresh it now, and bookings PocketChart couldn't place by itself */}
      {(calStatus?.connected || calReviewCount > 0) && (
        <div className="flex items-center gap-2 mt-2 self-start">
          {calStatus?.connected && (
            <button
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[var(--color-border)] rounded-lg text-xs text-[var(--color-text)] hover:bg-gray-50 disabled:opacity-60"
              onClick={refreshConnectedCalendar}
              disabled={calRefreshing}
              title={`Read ${calendarLabel(calStatus)} now${calStatus.lastSuccessAt ? ` (last read ${new Date(calStatus.lastSuccessAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })})` : ''}. It's also read every 5 minutes.`}
              data-testid="calendar-refresh"
            >
              <RefreshCw size={13} className={calRefreshing ? 'animate-spin' : ''} />
              <span className="font-medium">{calRefreshing ? 'Checking…' : `Refresh ${calendarLabel(calStatus) === 'Google Calendar' ? 'Google Calendar' : 'calendar'}`}</span>
            </button>
          )}
          {calReviewCount > 0 && (
            <button
              className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-900 hover:bg-amber-100"
              onClick={() => setCalWindow({ kind: 'review' })}
              data-testid="calendar-review-chip"
            >
              <CalendarClock size={13} className="text-amber-600" />
              <span className="font-medium">{calReviewCount} from your calendar to look at</span>
              <ChevronRight size={13} />
            </button>
          )}
        </div>
      )}

      {/* Clipboard indicator */}
      {(clipboardAppt || clipboardEvent) && (
        <div className="flex items-center gap-2 mt-2 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-700">
          <Clipboard size={12} />
          <span className="font-medium">Copied:</span>{' '}
          {clipboardAppt
            ? `${clipboardAppt.clientName} (${clipboardAppt.duration_minutes}min)`
            : `${clipboardEvent!.title} (${clipboardEvent!.duration_minutes}min)`}
          <span className="text-blue-500">— Right-click a time slot and choose Paste. Paste as many times as you need.</span>
          <button
            className="ml-auto p-0.5 rounded hover:bg-blue-100 transition-colors"
            onClick={() => { setClipboardAppt(null); setClipboardEvent(null); }}
            title="Clear clipboard"
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-hidden mt-2">
        {/* Main calendar area */}
        <div className="h-full overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <div className="text-[var(--color-text-secondary)]">Loading appointments...</div>
            </div>
          ) : currentView === 'day' ? (
            <DayView
              date={currentDate}
              appointments={filteredAppointments}
              calendarBlocks={calendarBlocks}
              onSlotClick={handleSlotClick}
              onAppointmentClick={handleAppointmentClick}
              onNoteClick={handleNoteClick}
              onSendReminder={handleSendReminder}
              onAppointmentDrop={handleAppointmentDrop}
              onBlockDrop={handleBlockDrop}
              onTodoDrop={handleTodoDrop}
              onAppointmentContextMenu={handleAppointmentContextMenu}
              onBlockContextMenu={handleBlockContextMenu}
              onSlotContextMenu={handleSlotContextMenu}
              onAppointmentResize={handleAppointmentResize}
              onBlockResize={handleBlockResize}
              onBlockToggleDone={handleToggleBlockDone}
              onBlockRemove={handleBlockRemoveInline}
              onCreateAtSlot={handleCreateAtSlot}
              paymentStatusMap={paymentStatusMap}
              pendingCalendarEvents={pendingCalEvents}
              onPendingCalendarEventClick={(ev) => setCalWindow({ kind: 'event', id: ev.id })}
            />
          ) : currentView === 'week' ? (
            <WeekView
              weekStart={weekStart}
              appointments={filteredAppointments}
              calendarBlocks={calendarBlocks}
              onSlotClick={handleSlotClick}
              onAppointmentClick={handleAppointmentClick}
              onNoteClick={handleNoteClick}
              onSendReminder={handleSendReminder}
              onAppointmentDrop={handleAppointmentDrop}
              onBlockDrop={handleBlockDrop}
              onTodoDrop={handleTodoDrop}
              onAppointmentContextMenu={handleAppointmentContextMenu}
              onBlockContextMenu={handleBlockContextMenu}
              onSlotContextMenu={handleSlotContextMenu}
              onAppointmentResize={handleAppointmentResize}
              onBlockResize={handleBlockResize}
              onBlockToggleDone={handleToggleBlockDone}
              onBlockRemove={handleBlockRemoveInline}
              onCreateAtSlot={handleCreateAtSlot}
              paymentStatusMap={paymentStatusMap}
              pendingCalendarEvents={pendingCalEvents}
              onPendingCalendarEventClick={(ev) => setCalWindow({ kind: 'event', id: ev.id })}
            />
          ) : (
            <MonthView
              currentDate={currentDate}
              appointments={filteredAppointments}
              calendarBlocks={calendarBlocks}
              onDayClick={handleDayClick}
              onDayContextMenu={(date, x, y) => handleSlotContextMenu(date, '09:00', x, y)}
              onAppointmentClick={handleAppointmentClick}
              onAppointmentDrop={(apptId, newDate) => handleAppointmentDrop(apptId, newDate)}
              onTodoDrop={(todoId, date) => handleTodoDrop(todoId, date)}
              onBlockContextMenu={handleBlockContextMenu}
              onBlockToggleDone={handleToggleBlockDone}
              onBlockRemove={handleBlockRemoveInline}
              paymentStatusMap={paymentStatusMap}
              pendingCalendarEvents={pendingCalEvents}
              onPendingCalendarEventClick={(ev) => setCalWindow({ kind: 'event', id: ev.id })}
            />
          )}
        </div>
      </div>
      </div>

      {/* ── Right column: search + sidebar panel, full height ── */}
      <div className="flex flex-col shrink-0 overflow-hidden">
        {/* Search — its own little container above the panel */}
        {todoSidebarOpen && (
          <div className="mb-2 bg-white border border-gray-300 rounded-xl p-2 shadow-sm">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-text-secondary)] pointer-events-none" />
              <input
                type="text"
                className="input pl-8 text-sm py-1.5 w-full"
                placeholder="Search appointments..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>
        )}

        {/* ── Sidebar panel (collapsible) ── */}
        {(() => {
          const blockedTodoIds = new Set(
            calendarBlocks.filter(b => b.source_todo_id).map(b => b.source_todo_id)
          );
          const sidebarTodos = incompleteTodos.filter(t => !blockedTodoIds.has(t.id));

          const sidebarTabs: { key: SidebarTab; label: string; icon: React.ReactNode }[] = [
            { key: 'tasks', label: 'Tasks', icon: <ListTodo size={15} /> },
            { key: 'scratchpad', label: 'Pad', icon: <FileText size={15} /> },
            { key: 'links', label: 'Links', icon: <Link2 size={15} /> },
            { key: 'waitlist', label: 'Waitlist', icon: canAccessWaitlist ? <UserPlus size={15} /> : <><UserPlus size={15} /><Lock size={9} className="absolute -bottom-0.5 -right-0.5" /></> },
          ];

          return (
          <div
            className={`flex-1 min-h-0 shrink-0 rounded-xl border border-gray-300 shadow-sm bg-white flex flex-col overflow-hidden transition-all duration-200 ease-in-out ${
              todoSidebarOpen ? 'w-72' : 'w-11'
            }`}
          >
            {/* ── Collapsed: icon rail ── */}
            {!todoSidebarOpen && (
              <div className="flex flex-col items-center py-2 gap-1">
                <button
                  type="button"
                  className="p-1.5 rounded-md hover:bg-gray-100 text-[var(--color-text-secondary)] hover:text-teal-600 transition-colors"
                  onClick={() => setTodoSidebarOpen(true)}
                  title="Open sidebar"
                >
                  <PanelRightOpen size={16} />
                </button>
                <div className="w-5 border-t border-[var(--color-border)] my-0.5" />
                {sidebarTabs.map((tab) => (
                  <button
                    key={tab.key}
                    className={`relative p-1.5 rounded-md transition-colors ${
                      sidebarTab === tab.key
                        ? 'bg-teal-50 text-teal-600'
                        : 'text-[var(--color-text-secondary)] hover:bg-gray-100 hover:text-[var(--color-text)]'
                    }`}
                    onClick={() => { setSidebarTab(tab.key); setTodoSidebarOpen(true); }}
                    title={tab.label}
                  >
                    {tab.icon}
                    {tab.key === 'tasks' && incompleteTodos.length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 text-[9px] font-bold bg-teal-500 text-white rounded-full w-3.5 h-3.5 flex items-center justify-center">
                        {incompleteTodos.length > 9 ? '9+' : incompleteTodos.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* ── Expanded: full panel ── */}
            {todoSidebarOpen && (
              <>
                {/* Tab bar — collapse control lives on the LEFT edge so it can never
                    scroll out of view when the window is narrow (it used to hide
                    off the right edge under the horizontal-scroll layout). */}
                <div className="flex items-stretch gap-1 px-2 py-2 bg-[var(--dh-head)]">
                  <button
                    type="button"
                    className="px-1.5 rounded-md text-[#e2e8f0] hover:bg-white/15 hover:text-white transition-colors flex-shrink-0"
                    onClick={() => setTodoSidebarOpen(false)}
                    title="Collapse sidebar"
                  >
                    <PanelRightClose size={15} />
                  </button>
                  <div className="w-px my-2 bg-white/30 flex-shrink-0" />
                  {/* Icon above label, four equal widths: every tab fits the panel at any zoom. */}
                  {sidebarTabs.map((tab) => (
                    <button
                      key={tab.key}
                      className={`flex-1 min-w-0 flex flex-col items-center gap-1 px-0.5 py-1.5 rounded-md text-xs leading-none font-medium transition-colors ${
                        sidebarTab === tab.key
                          ? 'bg-[var(--color-surface)] text-[var(--color-text)]'
                          : 'text-[#e2e8f0] hover:bg-white/15 hover:text-white'
                      }`}
                      onClick={() => setSidebarTab(tab.key)}
                      title={tab.label}
                    >
                      <span className="relative">{tab.icon}</span>
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>

                {/* ── Tasks Tab ── */}
                {sidebarTab === 'tasks' && (
                  <>
                    {/* Add task input */}
                    <div className="p-3 border-b border-[var(--color-border)]">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          className="flex-1 min-w-0 text-sm border border-[var(--color-border)] rounded-md px-2.5 py-1.5 focus:outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30"
                          placeholder="Add a task..."
                          value={newTodoText}
                          onChange={(e) => setNewTodoText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleAddTodo()}
                        />
                        <button
                          className="p-2 flex-shrink-0 bg-teal-500 text-white rounded-md text-xs hover:bg-teal-600 transition-colors disabled:opacity-40"
                          onClick={handleAddTodo}
                          disabled={!newTodoText.trim()}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Task list with drag handles */}
                    <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-0.5">
                      {sidebarTodos.length === 0 ? (
                        <div className="text-center text-[var(--color-text-secondary)] text-xs py-8 px-4">
                          No pending tasks.
                        </div>
                      ) : (
                        sidebarTodos.map((todo) => {
                          const isEditing = editingSidebarTodoId === todo.id;
                          return (
                          <div
                            key={todo.id}
                            className={`group flex items-center gap-2 px-1.5 py-2 rounded-md hover:bg-gray-50 transition-colors ${isEditing ? '' : 'cursor-grab'}`}
                            draggable={!isEditing}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/todo-id', todo.id.toString());
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                          >
                            <GripVertical size={10} className="shrink-0 text-[var(--color-text-secondary)] opacity-40 group-hover:opacity-80" />
                            <button
                              className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                                todo.completed
                                  ? 'bg-teal-500 border-teal-500 text-white'
                                  : 'border-gray-300 hover:border-teal-400'
                              }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleTodo(todo);
                              }}
                            >
                              {todo.completed ? <Check size={10} /> : null}
                            </button>
                            {isEditing ? (
                              <input
                                type="text"
                                autoFocus
                                className="flex-1 min-w-0 text-xs border border-teal-400 rounded px-1.5 py-1 focus:outline-none"
                                value={editSidebarTodoText}
                                onChange={(e) => setEditSidebarTodoText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') { e.preventDefault(); handleSaveEditTodo(todo.id); }
                                  else if (e.key === 'Escape') { e.preventDefault(); handleCancelEditTodo(); }
                                }}
                                onBlur={() => handleSaveEditTodo(todo.id)}
                              />
                            ) : (
                              <span
                                className="text-sm text-[var(--color-text)] leading-snug flex-1 min-w-0 break-words cursor-text"
                                onDoubleClick={() => handleStartEditTodo(todo)}
                                title={todo.text}
                              >
                                {todo.text}
                              </span>
                            )}
                            {!isEditing && (
                              <>
                                <button
                                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-teal-50 text-[var(--color-text-secondary)] hover:text-teal-500 transition-all"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleStartEditTodo(todo);
                                  }}
                                  title="Edit task"
                                >
                                  <Edit3 size={12} />
                                </button>
                                <button
                                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-50 text-red-400 hover:text-red-500 transition-all"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteTodo(todo.id);
                                  }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </>
                            )}
                          </div>
                          );
                        })
                      )}
                    </div>

                    {/* Drag hint footer */}
                    <div className="px-3 py-2.5 border-t border-[var(--color-border)] text-xs leading-snug text-center text-[var(--color-text-secondary)]">
                      Drag a task onto the calendar to block time
                    </div>
                  </>
                )}

                {/* ── Scratchpad Tab ── */}
                {sidebarTab === 'scratchpad' && (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    <div className="flex items-center justify-end px-3 pt-2 pb-1 text-xs text-[var(--color-text-secondary)]">
                      {scratchpadSaving ? 'Saving...' : 'Saved'}
                    </div>
                    <textarea
                      className="flex-1 w-full px-3 pb-3 text-sm text-[var(--color-text)] resize-none focus:outline-none leading-relaxed"
                      placeholder="Quick notes, reminders, anything..."
                      value={scratchpadContent}
                      onChange={(e) => handleScratchpadChange(e.target.value)}
                    />
                  </div>
                )}

                {/* ── Links Tab ── */}
                {sidebarTab === 'links' && (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    <div className="p-3 border-b border-[var(--color-border)] space-y-2">
                      <input
                        type="text"
                        className="w-full text-sm border border-[var(--color-border)] rounded-md px-2.5 py-1.5 focus:outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30"
                        placeholder="Title (optional)"
                        value={newLinkTitle}
                        onChange={(e) => setNewLinkTitle(e.target.value)}
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          className="flex-1 min-w-0 text-sm border border-[var(--color-border)] rounded-md px-2.5 py-1.5 focus:outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30"
                          placeholder="https://..."
                          value={newLinkUrl}
                          onChange={(e) => setNewLinkUrl(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleAddLink()}
                        />
                        <button
                          className="p-2 flex-shrink-0 bg-teal-500 text-white rounded-md text-xs hover:bg-teal-600 transition-colors"
                          onClick={handleAddLink}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-0.5">
                      {quickLinks.length === 0 ? (
                        <div className="text-center text-[var(--color-text-secondary)] text-xs py-8 px-4">
                          No saved links.
                        </div>
                      ) : (
                        quickLinks.map((link) => (
                          <div
                            key={link.id}
                            className="group flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-gray-50 transition-colors"
                          >
                            <button
                              className="flex-1 min-w-0 text-left text-sm text-teal-600 hover:text-teal-700 truncate"
                              onClick={() => window.api.shell.openExternal(link.url)}
                              title={link.url}
                            >
                              {link.title || link.url}
                            </button>
                            <button
                              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-50 text-red-400 hover:text-red-500 transition-all"
                              onClick={() => handleDeleteLink(link.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* ── Waitlist Tab ── */}
                {sidebarTab === 'waitlist' && (
                  canAccessWaitlist ? (
                    <WaitlistPanel />
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full px-6 text-center">
                      <Lock size={24} className="text-gray-300 mb-2" />
                      <p className="text-sm font-medium text-[var(--color-text)] mb-1">Waitlist needs an active license</p>
                      <p className="text-xs text-[var(--color-text-secondary)] mb-3">
                        Track prospective clients and convert them to charts with one click.
                      </p>
                      <button
                        className="text-xs text-teal-600 hover:text-teal-700 font-medium"
                        onClick={() => window.location.hash = '#/settings'}
                      >
                        Activate PocketChart
                      </button>
                    </div>
                  )
                )}
              </>
            )}
          </div>
          );
        })()}
      </div>

      {/* Appointment Context Menu */}
      {contextMenu && (() => {
        const appt = contextMenu.appointment;
        const items: ContextMenuItem[] = [
          { label: 'Copy Appointment', icon: <Copy size={14} />, onClick: () => handleCopyAppointment(appt) },
          { label: 'Edit', icon: <Edit3 size={14} />, onClick: () => handleEditAppointment(appt) },
          {
            label: 'Write Note',
            icon: <FileText size={14} />,
            className: 'hover:bg-blue-50 text-blue-700',
            onClick: () => { setContextMenu(null); handleNoteClick(appt); },
          },
        ];
        if (appt.meeting_link && /^https?:\/\//i.test(appt.meeting_link) && appt.status !== 'cancelled') {
          items.push({
            label: 'Join video visit',
            icon: <Video size={14} />,
            className: 'hover:bg-teal-50 text-teal-700',
            onClick: () => { setContextMenu(null); window.api.shell.openExternal(appt.meeting_link!); },
          });
        }
        // Came in from the connected calendar but isn't a client visit (lunch, a meeting): make it a plain event.
        if (appt.external_event_id && !appt.note_id && !(appt as any).evaluation_id) {
          items.push({
            label: 'Not a client visit: make it an event',
            icon: <CalendarClock size={14} />,
            onClick: async () => {
              setContextMenu(null);
              try {
                await window.api.calendarSync.visitToEvent(appt.id);
              } catch (err: any) {
                setToast({ msg: (err?.message || 'That didn\'t work.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), kind: 'error' });
              }
              await Promise.all([loadAppointments(), loadCalendarBlocks(), loadCalendarImport()]);
            },
          });
        }
        // Split the day: an insured patient's visit can be followed by a private-pay one.
        if (appt.client_id && !appt.entity_id && (appt.client_insurance_payer || '').trim()
          && appt.payer_type !== 'private' && appt.status !== 'cancelled') {
          items.push({
            label: 'Add a private-pay session right after',
            icon: <Plus size={14} />,
            className: 'text-indigo-700',
            onClick: () => {},
            choices: [30, 45, 60, 90].map((len) => ({ label: `${len} min`, onClick: () => handleAddPrivateAfter(appt, len) })),
          });
        }
        // Resend reminder — only for client appointments (contractor appts have no client contact)
        if (appt.client_id && appt.status !== 'cancelled') {
          const remStatus = (appt as any).reminder_status;
          items.push({
            label: !remStatus || remStatus === 'none' ? 'Send Reminder' : 'Resend Reminder',
            icon: <Send size={14} />,
            className: 'hover:bg-teal-50 text-teal-700',
            dividerBefore: true,
            onClick: () => { setContextMenu(null); handleSendReminder(appt); },
          });
        }
        // Status — switch in any direction (e.g. Attended → Scheduled). Current one is marked.
        const STATUS_OPTIONS: { value: AppointmentStatus; label: string; icon: React.ReactNode; cls: string }[] = [
          { value: 'tentative', label: 'Tentative', icon: <CircleDashed size={14} />, cls: 'hover:bg-slate-50 text-slate-600' },
          { value: 'scheduled', label: 'Scheduled', icon: <Clock size={14} />, cls: 'hover:bg-blue-50 text-blue-700' },
          { value: 'confirmed', label: 'Confirmed', icon: <CheckCheck size={14} />, cls: 'hover:bg-emerald-50 text-emerald-700' },
          { value: 'completed', label: 'Attended', icon: <CheckCircle2 size={14} />, cls: 'hover:bg-emerald-50 text-emerald-700' },
          { value: 'no-show', label: 'No-Show', icon: <AlertTriangle size={14} />, cls: 'hover:bg-orange-50 text-orange-700' },
          { value: 'cancelled', label: 'Cancelled', icon: <Ban size={14} />, cls: 'hover:bg-amber-50 text-amber-700' },
        ];
        STATUS_OPTIONS.forEach((opt, i) => {
          const isCurrent = appt.status === opt.value;
          items.push({
            label: isCurrent ? `${opt.label} · current` : opt.label,
            icon: isCurrent ? <Check size={14} className="text-emerald-600" /> : opt.icon,
            className: isCurrent ? 'text-[var(--color-text-secondary)] cursor-default' : opt.cls,
            dividerBefore: i === 0,
            onClick: isCurrent ? () => setContextMenu(null) : () => handleSetStatus(appt, opt.value),
          });
        });
        items.push({
          label: 'Delete',
          icon: <Trash2 size={14} />,
          className: 'hover:bg-red-50 text-red-600',
          dividerBefore: true,
          onClick: () => handleDeleteAppointment(appt),
        });
        return (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={items}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}

      {/* Block Context Menu */}
      {blockContextMenu && (() => {
        const block = blockContextMenu.block;
        const items: ContextMenuItem[] = [
          {
            label: block.completed ? 'Mark Undone' : 'Mark Done',
            icon: <CheckCircle2 size={14} className={block.completed ? 'text-amber-500' : 'text-emerald-500'} />,
            onClick: () => handleToggleBlockDone(block),
          },
          {
            label: 'Copy Event',
            icon: <Copy size={14} />,
            onClick: () => handleCopyBlock(block),
          },
          {
            label: 'Edit',
            icon: <Edit3 size={14} />,
            onClick: () => handleStartEditBlock(block),
          },
        ];
        if (block.meeting_link && /^https?:\/\//i.test(block.meeting_link)) {
          items.push({
            label: 'Join video meeting',
            icon: <Video size={14} />,
            className: 'hover:bg-teal-50 text-teal-700',
            onClick: () => { setBlockContextMenu(null); window.api.shell.openExternal(block.meeting_link!); },
          });
        }
        // An event that came in from the connected calendar but is really a client visit.
        if (block.external_event_id) {
          items.push({
            label: 'Make it a client visit…',
            icon: <UserPlus size={14} />,
            className: 'hover:bg-teal-50 text-teal-700',
            onClick: () => { setBlockContextMenu(null); setCalWindow({ kind: 'event', id: block.external_event_id! }); },
          });
        }
        if (block.source_todo_id) {
          items.push({
            label: 'Remove & Restore Task',
            icon: <Undo2 size={14} />,
            className: 'hover:bg-amber-50 text-amber-700',
            dividerBefore: true,
            onClick: () => handleDeleteAndRestoreBlock(block),
          });
        }
        items.push({
          label: 'Delete Block',
          icon: <Trash2 size={14} />,
          className: 'hover:bg-red-50 text-red-600',
          dividerBefore: !block.source_todo_id,
          onClick: () => handleDeleteBlock(block),
        });
        return (
          <ContextMenu
            x={blockContextMenu.x}
            y={blockContextMenu.y}
            items={items}
            onClose={() => setBlockContextMenu(null)}
          />
        );
      })()}

      {/* Slot Context Menu (right-click on an empty time slot) */}
      {slotContextMenu && (() => {
        const { date, time } = slotContextMenu;
        const items: ContextMenuItem[] = [
          {
            label: 'New appointment here',
            icon: <Plus size={14} />,
            onClick: () => { setSlotContextMenu(null); handleSlotClick(date, time); },
          },
          {
            label: 'New event (not a client)',
            icon: <Clock size={14} />,
            onClick: () => { setSlotContextMenu(null); setNewEvent({ date, time, title: '', duration: 30 }); },
          },
        ];
        if (clipboardAppt) {
          items.push({
            label: `Paste "${clipboardAppt.clientName}" here`,
            icon: <Clipboard size={14} />,
            className: 'hover:bg-blue-50 text-blue-700',
            dividerBefore: true,
            onClick: () => handlePasteAppointment(date, time),
          });
        }
        if (clipboardEvent) {
          items.push({
            label: `Paste "${clipboardEvent.title}" here`,
            icon: <Clipboard size={14} />,
            className: 'hover:bg-blue-50 text-blue-700',
            dividerBefore: true,
            onClick: () => handlePasteEvent(date, time),
          });
        }
        return (
          <ContextMenu
            x={slotContextMenu.x}
            y={slotContextMenu.y}
            items={items}
            onClose={() => setSlotContextMenu(null)}
          />
        );
      })()}

      {/* Rename modal for a placed calendar block */}
      {editingBlock && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30"
          onMouseDown={(e) => { if (e.target === e.currentTarget) { setEditingBlock(null); setEditBlockText(''); } }}
        >
          <div className="bg-white rounded-lg shadow-xl w-80 p-4">
            <h3 className="text-sm font-semibold text-[var(--color-text)] mb-2">Edit task</h3>
            <input
              type="text"
              autoFocus
              className="w-full text-sm border border-[var(--color-border)] rounded-md px-2.5 py-2 focus:outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30"
              value={editBlockText}
              onChange={(e) => setEditBlockText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); handleSaveEditBlock(); }
                else if (e.key === 'Escape') { e.preventDefault(); setEditingBlock(null); setEditBlockText(''); }
              }}
            />
            {editingBlock.source_todo_id ? (
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-1.5">
                Also updates the linked task.
              </p>
            ) : null}
            <div className="flex justify-end gap-2 mt-3">
              <button
                className="px-3 py-1.5 text-xs rounded-md border border-[var(--color-border)] hover:bg-gray-50 text-[var(--color-text-secondary)]"
                onClick={() => { setEditingBlock(null); setEditBlockText(''); }}
              >
                Cancel
              </button>
              <button
                className="px-3 py-1.5 text-xs rounded-md bg-teal-500 text-white hover:bg-teal-600 disabled:opacity-50"
                onClick={handleSaveEditBlock}
                disabled={!editBlockText.trim()}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New non-client event */}
      {newEvent && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setNewEvent(null); }}
        >
          <div className="bg-white rounded-lg shadow-xl w-80 p-4">
            <h3 className="text-sm font-semibold text-[var(--color-text)] mb-0.5">New event</h3>
            <p className="text-[11px] text-[var(--color-text-secondary)] mb-2">
              Not a client visit — lunch, admin time, meetings, etc.
            </p>
            <input
              type="text"
              autoFocus
              placeholder="What is it?"
              className="w-full text-sm border border-[var(--color-border)] rounded-md px-2.5 py-2 focus:outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30"
              value={newEvent.title}
              onChange={(e) => setNewEvent((ev) => ev && { ...ev, title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void handleCreateEvent(); }
                else if (e.key === 'Escape') { e.preventDefault(); setNewEvent(null); }
              }}
            />
            <div className="grid grid-cols-3 gap-2 mt-2">
              <input
                type="date"
                className="col-span-3 text-xs border border-[var(--color-border)] rounded-md px-2 py-1.5"
                value={newEvent.date}
                onChange={(e) => setNewEvent((ev) => ev && { ...ev, date: e.target.value })}
              />
              <input
                type="time"
                step={900}
                className="col-span-2 text-xs border border-[var(--color-border)] rounded-md px-2 py-1.5"
                value={newEvent.time}
                onChange={(e) => setNewEvent((ev) => ev && { ...ev, time: e.target.value })}
              />
              <select
                className="text-xs border border-[var(--color-border)] rounded-md px-1.5 py-1.5"
                value={newEvent.duration}
                onChange={(e) => setNewEvent((ev) => ev && { ...ev, duration: parseInt(e.target.value, 10) })}
              >
                {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => (
                  <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} hr`}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 mt-3">
              <button
                className="px-3 py-1.5 text-xs rounded-md border border-[var(--color-border)] hover:bg-gray-50 text-[var(--color-text-secondary)]"
                onClick={() => setNewEvent(null)}
              >
                Cancel
              </button>
              <button
                className="px-3 py-1.5 text-xs rounded-md bg-teal-500 text-white hover:bg-teal-600 disabled:opacity-50"
                onClick={() => void handleCreateEvent()}
                disabled={!newEvent.title.trim()}
              >
                Add to calendar
              </button>
            </div>
          </div>
        </div>
      )}

      <AppointmentModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingAppointment(null);
          setPrefillEntityPatient(null);
          setPrefillSearch('');
        }}
        onSave={handleSaveAppointment}
        onSaveBatch={handleSaveBatch}
        appointment={editingAppointment}
        defaultDate={selectedDate}
        defaultTime={selectedTime}
        defaultSearch={prefillSearch}
        prefillEntityPatient={prefillEntityPatient}
      />

      {/* A visit made from a calendar event: filled in from it, linked to it on save */}
      <AppointmentModal
        isOpen={!!calVisitFrom}
        onClose={() => setCalVisitFrom(null)}
        onSave={handleSaveCalendarVisit}
        appointment={null}
        defaultDate={calVisitFrom?.detail.start_date}
        defaultTime={calVisitFrom?.detail.start_time}
        defaultDuration={calVisitFrom?.detail.duration_minutes}
        defaultMeetingLink={calVisitFrom?.detail.meeting_link || null}
        defaultClientId={calVisitFrom?.clientId ?? null}
        defaultSearch={calVisitFrom && !calVisitFrom.clientId ? (calVisitFrom.detail.guests[0]?.name || '') : ''}
        fromCalendarTitle={calVisitFrom ? calVisitFrom.detail.title : null}
      />

      <CalendarImportWindow
        state={calWindow}
        onClose={() => setCalWindow(null)}
        onOpen={setCalWindow}
        onMakeVisit={(detail, clientId) => { setCalWindow(null); setCalVisitFrom({ detail, clientId }); }}
        onShowDate={(date) => { setCurrentDate(new Date(date + 'T00:00:00')); setCurrentView('day'); }}
        onChanged={() => { loadAppointments(); loadCalendarBlocks(); loadCalendarImport(); }}
      />

      {/* Trial Expired Modal */}
      {showExpiredModal && <TrialExpiredModal onClose={dismissExpiredModal} />}

      {/* Quick-create popover (drag-to-create flow) */}
      {quickCreate && (
        <QuickCreatePopover
          anchor={{ x: quickCreate.anchorX, y: quickCreate.anchorY }}
          date={quickCreate.date}
          time={quickCreate.time}
          duration={quickCreate.duration}
          onSave={handleQuickCreateSave}
          onMoreOptions={handleQuickCreateMoreOptions}
          onClose={() => setQuickCreate(null)}
        />
      )}

      {/* Keyboard shortcut help (toggle with `?`) */}
      {showShortcutsHelp && (
        <div
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowShortcutsHelp(false)}
        >
          <div
            className="bg-white rounded-lg shadow-xl max-w-md w-full p-6 border border-[var(--color-border)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[var(--color-text)]">Calendar shortcuts</h2>
              <button
                className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]"
                onClick={() => setShowShortcutsHelp(false)}
              >
                <X size={16} />
              </button>
            </div>
            <ul className="space-y-2 text-sm text-[var(--color-text)]">
              {[
                { keys: ['T'], label: 'Jump to today' },
                { keys: ['G'], label: 'Go to a date' },
                { keys: ['D'], label: 'Day view' },
                { keys: ['W'], label: 'Week view' },
                { keys: ['M'], label: 'Month view' },
                { keys: ['N'], label: 'New appointment' },
                { keys: ['←', 'J'], label: 'Previous period' },
                { keys: ['→', 'K'], label: 'Next period' },
                { keys: ['?'], label: 'Toggle this help' },
                { keys: ['Esc'], label: 'Close menu / modal' },
              ].map((row) => (
                <li key={row.label} className="flex items-center justify-between py-1.5 border-b border-[var(--color-border)] last:border-b-0">
                  <span className="text-[var(--color-text-secondary)]">{row.label}</span>
                  <span className="flex items-center gap-1">
                    {row.keys.map((k) => (
                      <kbd
                        key={k}
                        className="inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded border border-[var(--color-border)] bg-gray-50 text-[11px] font-mono font-semibold text-[var(--color-text)]"
                      >
                        {k}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11px] text-[var(--color-text-secondary)]">
              Shortcuts are paused while typing in any field or while a modal is open.
            </p>
          </div>
        </div>
      )}

      {/* Toast: reminder sent, calendar refreshed, … */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-[9999] flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg text-sm font-medium text-white animate-fade-in ${
            toast.kind === 'success' ? 'bg-emerald-600' : 'bg-red-600'
          }`}
        >
          {toast.kind === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
