import React, { useState, useEffect, useCallback, useRef } from 'react';
import { X, Calendar, Clock, User, Building2, Repeat, UserPlus, MapPin, Video, ExternalLink } from 'lucide-react';
import { addDays, addWeeks, addMonths, format } from 'date-fns';
import type { Appointment, AppointmentStatus, Client, ContractedEntity, ContractorPatient, EntityFeeSchedule, VisitType, SessionType } from '../../shared/types';
import { VISIT_TYPE_LABELS, SESSION_TYPE_LABELS, APPOINTMENT_SERVICE_MODALITIES } from '../../shared/types';
import FancySelect from './FancySelect';
import WhoPaysField from './WhoPaysField';
import AbnSheetModal from './AbnSheetModal';
import { effectivePayer, hasInsuranceOnFile, type PayerChoice } from '../../shared/billingOptions';
import { isNewToPractice } from '../utils/appointmentDoc';

// Unified search result item
type SearchItem =
  | { type: 'client'; id: number; name: string; discipline?: string; data: Client }
  | { type: 'contract'; id: number; name: string; data: ContractedEntity };

type RepeatFrequency = 'none' | 'weekly' | 'biweekly' | 'monthly';

interface AppointmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Partial<Appointment>) => Promise<void>;
  onSaveBatch?: (items: Partial<Appointment>[]) => Promise<void>;
  appointment?: Appointment | null;
  defaultDate?: string;
  defaultTime?: string;
  /** Name to start the client search with on a NEW appointment (typed in the quick-create popover). */
  defaultSearch?: string;
  prefillEntityPatient?: { entity_id: number; contractor_patient_id: number; contractor_patient_name: string } | null;
  /** New visit made from a calendar booking: its length, video link and (when we can tell) the client. */
  defaultDuration?: number;
  defaultMeetingLink?: string | null;
  defaultClientId?: number | null;
  /** Shown above the form when the visit comes from a connected calendar. */
  fromCalendarTitle?: string | null;
}

const DURATION_OPTIONS = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: 50, label: '50 minutes' },
  { value: 60, label: '60 minutes' },
  { value: 75, label: '75 minutes' },
  { value: 90, label: '90 minutes' },
  { value: 105, label: '1h 45m' },
  { value: 120, label: '2 hours' },
];

/** "10:00" + 45 → "10:45". Returns '' when the result would run past midnight. */
function addMinutesToTime(hhmm: string, minutes: number): string {
  const [h, m] = (hhmm || '').split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return '';
  const total = h * 60 + m + minutes;
  if (total >= 24 * 60) return '';
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** "13:05" → "1:05 PM". */
function time12(hhmm: string): string {
  const [h, m] = (hhmm || '').split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const PRIVATE_AFTER_LENGTHS = [30, 45, 60, 90];

/** "Jane Doe" → { first: "Jane", last: "Doe" }; "Jane" → { first: "Jane", last: "" }. */
function splitName(raw: string): { first: string; last: string } {
  const parts = raw.trim().split(/\s+/);
  return { first: parts[0] || '', last: parts.slice(1).join(' ') };
}

const STATUS_OPTIONS: Array<{ value: AppointmentStatus; label: string }> = [
  { value: 'tentative', label: 'Tentative (pencilled in)' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'no-show', label: 'No Show' },
];

export default function AppointmentModal({
  isOpen,
  onClose,
  onSave,
  onSaveBatch,
  appointment,
  defaultDate,
  defaultTime,
  defaultSearch,
  prefillEntityPatient,
  defaultDuration,
  defaultMeetingLink,
  defaultClientId,
  fromCalendarTitle,
}: AppointmentModalProps) {
  const [clients, setClients] = useState<Client[]>([]);
  const [entities, setEntities] = useState<ContractedEntity[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  // Selected item
  const [selectedItem, setSelectedItem] = useState<SearchItem | null>(null);

  // Inline "new client" quick-add (typed a name that isn't in the system yet)
  const [creatingClient, setCreatingClient] = useState(false);
  const [createClientError, setCreateClientError] = useState('');
  // Only offer "new client" for a name the user typed in THIS modal session — not for
  // the name pre-filled when editing (e.g. a discharged client who isn't in the active list).
  const [queryTouched, setQueryTouched] = useState(false);
  // Session Type auto-picks Evaluation for a first visit (new client, or a chart with
  // nothing documented or booked yet) — until the user picks a type themselves.
  const sessionTypeTouched = useRef(false);

  // Entity rate (for contract appointments)
  const [entityRate, setEntityRate] = useState<number | null>(null);

  // Repeat visit settings
  const [repeatFrequency, setRepeatFrequency] = useState<RepeatFrequency>('none');
  const [repeatEndDate, setRepeatEndDate] = useState('');
  const [showRepeat, setShowRepeat] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'date' | 'count'>('count');
  const [repeatOccurrences, setRepeatOccurrences] = useState(4);

  const [formData, setFormData] = useState({
    client_id: 0,
    scheduled_date: '',
    scheduled_time: '09:00',
    duration_minutes: 45,
    status: 'scheduled' as AppointmentStatus,
    visit_type: 'O' as VisitType,
    session_type: 'visit' as SessionType,
  });

  // Location note (city and/or zip) — shown on the calendar so same-area visits group at a glance.
  // A new visit starts from wherever this person was last seen, until the field is typed in.
  // Who pays for this visit. Only asked for a client with insurance on file; null = not chosen,
  // so the visit follows the patient (insurance).
  const [payerChoice, setPayerChoice] = useState<PayerChoice | null>(null);
  const [abnOnFile, setAbnOnFile] = useState(false);
  const [abnDate, setAbnDate] = useState('');
  const [abnCarriedOver, setAbnCarriedOver] = useState(false);
  const [showAbnSheet, setShowAbnSheet] = useState(false);
  // "Add a private-pay session right after this one": 0 = no, otherwise its length in minutes.
  const [privateAfterMinutes, setPrivateAfterMinutes] = useState(0);
  const [locationNote, setLocationNote] = useState('');
  // Video-visit link (Google Meet, Zoom, …). Reminders use it, and the calendar shows a Join button.
  const [meetingLink, setMeetingLink] = useState('');
  const [locationOptions, setLocationOptions] = useState<string[]>([]);
  const locationTouched = useRef(false);

  // Contractor patient combobox
  const [contractorPatients, setContractorPatients] = useState<ContractorPatient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<ContractorPatient | null>(null);
  const [patientQuery, setPatientQuery] = useState('');
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);
  const [creatingPatient, setCreatingPatient] = useState(false);
  const [patientMrn, setPatientMrn] = useState('');
  // Service modality: 'preset' picks from the fixed list; '__custom__' enables a free-text input.
  const [modalityChoice, setModalityChoice] = useState<string>('');  // '' = unset, '__custom__' = other
  const [modalityCustom, setModalityCustom] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;

    async function initModal() {
      locationTouched.current = false;
      setLocationNote(appointment ? ((appointment as any).location_note || '') : '');
      setMeetingLink(appointment ? (appointment.meeting_link || '') : (defaultMeetingLink || ''));
      setLoading(true);
      let loadedClients: Client[] = [];
      try {
        const [clientsData, entitiesData] = await Promise.all([
          window.api.clients.list({ status: 'active' }),
          window.api.contractedEntities.list().catch(() => [] as ContractedEntity[]),
        ]);
        setClients(clientsData);
        loadedClients = clientsData;
        setEntities(entitiesData);
      } catch (err) {
        console.error('Failed to load data:', err);
      }
      setLoading(false);

      // Always reset recurring UI on open — keeps a previous selection from
      // leaking across modal sessions (esp. now that the UI is also visible
      // when editing).
      setRepeatFrequency('none');
      setRepeatEndDate('');
      setShowRepeat(false);
      setRepeatMode('count');
      setRepeatOccurrences(4);
      setCreateClientError('');
      setQueryTouched(false);
      sessionTypeTouched.current = false;
      setPayerChoice(appointment?.payer_type === 'insurance' || appointment?.payer_type === 'private' ? appointment.payer_type : null);
      setAbnOnFile(!!appointment?.abn_on_file);
      setAbnDate(appointment?.abn_date || '');
      setAbnCarriedOver(false);
      setShowAbnSheet(false);
      setPrivateAfterMinutes(0);

      if (appointment) {
        setFormData({
          client_id: appointment.client_id,
          scheduled_date: appointment.scheduled_date,
          scheduled_time: appointment.scheduled_time,
          duration_minutes: appointment.duration_minutes,
          status: appointment.status,
          visit_type: (appointment as any).visit_type || 'O',
          session_type: appointment.session_type || 'visit',
        });
        // Clear any selection state left over from a PREVIOUS modal session before
        // re-seeding from THIS appointment. Without this, a stale selectedItem /
        // selectedPatient could survive and get written back on save — silently
        // re-assigning the appointment to the wrong client/patient. The effects
        // below (and the search/patient comboboxes) repopulate these from the
        // appointment currently being edited.
        setSelectedItem(null);
        setSelectedPatient(null);
        setContractorPatients([]);
        setFeeScheduleCache([]);
        // Restore selection
        if (appointment.entity_id && appointment.entity_name) {
          setSearchQuery(appointment.entity_name);
          // We'll set selectedItem once entities load
        } else if (appointment.first_name && appointment.last_name) {
          setSearchQuery(`${appointment.first_name} ${appointment.last_name}`);
        } else if (!appointment.client_id && appointment.patient_name) {
          // Chartless appointment (consult booked from the waitlist) — the free-text
          // patient_name is the identity; show it so the modal doesn't look empty.
          setSearchQuery(appointment.patient_name);
        }
        setEntityRate(appointment.entity_rate ?? null);
        setPatientQuery(appointment.contractor_patient_name || appointment.patient_name || '');
        // patientMrn gets re-seeded by the contract-edit useEffect once contractor patients load.
        setPatientMrn('');
        const savedModality = (appointment as any).service_modality || '';
        if (savedModality && !(APPOINTMENT_SERVICE_MODALITIES as readonly string[]).includes(savedModality)) {
          setModalityChoice('__custom__');
          setModalityCustom(savedModality);
        } else {
          setModalityChoice(savedModality);
          setModalityCustom('');
        }
      } else {
        let duration = 45;
        try {
          const saved = await window.api.settings.get('default_session_length');
          if (saved) duration = parseInt(saved, 10);
        } catch { /* use fallback */ }

        setFormData({
          client_id: 0,
          scheduled_date: defaultDate || new Date().toISOString().split('T')[0],
          scheduled_time: defaultTime || '09:00',
          duration_minutes: defaultDuration || duration,
          status: 'scheduled',
          // A booking with a video link (from the connected calendar) is a telehealth visit.
          visit_type: (defaultMeetingLink ? 'T' : 'O') as VisitType,
          session_type: 'visit' as SessionType,
        });
        // Don't clobber selection if we're being opened with a prefill payload —
        // the prefill effect below sets these and races with this async init.
        if (!prefillEntityPatient) {
          setSearchQuery(defaultSearch || '');
          setQueryTouched(!!defaultSearch);
          setSelectedItem(null);
          setEntityRate(null);
          setSelectedPatient(null);
          setPatientQuery('');
          setPatientMrn('');
          setContractorPatients([]);
          setModalityChoice('');
          setModalityCustom('');
        }
        // A visit made from a calendar booking whose guest or title points at one client: pick them.
        if (defaultClientId) {
          const client = loadedClients.find((c) => c.id === defaultClientId);
          if (client) {
            setSelectedItem({ type: 'client', id: client.id, name: `${client.first_name} ${client.last_name}`, discipline: client.discipline, data: client });
            setSearchQuery(`${client.first_name} ${client.last_name}`);
            setQueryTouched(false);
          }
        }
      }
    }

    initModal();
  }, [isOpen, appointment, defaultDate, defaultTime]);

  // Location suggestions follow whoever the visit is for: every place already in use (so the
  // same place is always spelled the same) and, for a new visit, this person's last location.
  const locClientId = selectedItem?.type === 'client' ? selectedItem.id : null;
  const locPatientId = selectedItem?.type === 'contract' ? (selectedPatient?.id ?? null) : null;
  useEffect(() => {
    if (!isOpen) return;
    let stale = false;
    window.api.appointments.locationHints({ clientId: locClientId, contractorPatientId: locPatientId })
      .then((hints) => {
        if (stale) return;
        setLocationOptions(hints?.all || []);
        if (!appointment?.id && !locationTouched.current) setLocationNote(hints?.last || '');
      })
      .catch(() => { /* suggestions are a nicety */ });
    return () => { stale = true; };
  }, [isOpen, appointment?.id, locClientId, locPatientId]);

  // Seed entity + contractor patient selection when navigated here with a prefill
  // payload (from EntityDetailPage's "Schedule" button). Only fires for new
  // appointments — editing an existing appointment goes through the next effect.
  useEffect(() => {
    if (!isOpen || appointment || !prefillEntityPatient) return;
    if (entities.length === 0) return;
    const ent = entities.find((e) => e.id === prefillEntityPatient.entity_id);
    if (!ent) return;
    setSelectedItem({ type: 'contract', id: ent.id, name: ent.name, data: ent });
    setSearchQuery(ent.name);
    setFormData((prev) => ({ ...prev, client_id: 0 }));
    Promise.all([
      window.api.contractedEntities.listFeeSchedule(ent.id),
      window.api.contractorPatients.list(ent.id).catch(() => [] as ContractorPatient[]),
    ]).then(([fees, patients]) => {
      setFeeScheduleCache(fees);
      setContractorPatients(patients);
      const target = (formData.session_type || 'visit') === 'eval' ? 'eval' : 'treatment';
      const match = fees.find((f: EntityFeeSchedule) => f.service_type === target) || fees[0];
      if (match) setEntityRate(match.default_rate);
      const p = patients.find((pp: ContractorPatient) => pp.id === prefillEntityPatient.contractor_patient_id);
      if (p) {
        setSelectedPatient(p);
        setPatientQuery(p.name);
        setPatientMrn(p.mrn || '');
      } else {
        setPatientQuery(prefillEntityPatient.contractor_patient_name);
        setPatientMrn('');
      }
    }).catch(() => {});
  }, [isOpen, appointment, prefillEntityPatient, entities]);

  // Set selectedItem once data loads for editing; also seed fee schedule cache and contractor patients for contractor edits
  useEffect(() => {
    if (!appointment || !isOpen) return;
    if (appointment.entity_id && entities.length > 0) {
      const ent = entities.find(e => e.id === appointment.entity_id);
      if (ent) {
        setSelectedItem({ type: 'contract', id: ent.id, name: ent.name, data: ent });
        Promise.all([
          window.api.contractedEntities.listFeeSchedule(ent.id),
          window.api.contractorPatients.list(ent.id).catch(() => [] as ContractorPatient[]),
        ]).then(([fees, patients]) => {
          setFeeScheduleCache(fees);
          setContractorPatients(patients);
          if (appointment.contractor_patient_id) {
            const p = patients.find((p: ContractorPatient) => p.id === appointment.contractor_patient_id);
            if (p) { setSelectedPatient(p); setPatientQuery(p.name); setPatientMrn(p.mrn || ''); }
          }
        }).catch(() => {});
      }
    } else if (appointment.client_id && clients.length > 0) {
      const client = clients.find(c => c.id === appointment.client_id);
      if (client) {
        setSelectedItem({ type: 'client', id: client.id, name: `${client.first_name} ${client.last_name}`, discipline: client.discipline, data: client });
      }
    }
  }, [appointment, clients, entities, isOpen]);

  // Build unified search results
  const searchResults: SearchItem[] = (() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return [];
    const clientResults: SearchItem[] = clients
      .filter(c => `${c.first_name} ${c.last_name}`.toLowerCase().includes(q))
      .map(c => ({ type: 'client' as const, id: c.id, name: `${c.first_name} ${c.last_name}`, discipline: c.discipline, data: c }));
    const entityResults: SearchItem[] = entities
      .filter(e => e.name.toLowerCase().includes(q))
      .map(e => ({ type: 'contract' as const, id: e.id, name: e.name, data: e }));
    return [...clientResults, ...entityResults];
  })();

  const [feeScheduleCache, setFeeScheduleCache] = useState<EntityFeeSchedule[]>([]);

  const handleSelectItem = async (item: SearchItem) => {
    setSelectedItem(item);
    setSearchQuery(item.name);
    setShowDropdown(false);

    if (item.type === 'client') {
      setFormData(prev => ({ ...prev, client_id: item.id }));
      // Booking a NEW appointment for someone with nothing documented or scheduled
      // yet → it's their initial evaluation. (Editing keeps whatever was saved.)
      if (!appointment?.id && !sessionTypeTouched.current) {
        isNewToPractice(item.id).then((first) => {
          if (sessionTypeTouched.current) return;
          setFormData(prev => ({ ...prev, session_type: first ? 'eval' : 'visit' }));
        });
      }
      setEntityRate(null);
      setFeeScheduleCache([]);
      setContractorPatients([]);
      setSelectedPatient(null);
      setPatientQuery('');
      setPatientMrn('');
      setModalityChoice('');
      setModalityCustom('');
    } else {
      // A contract was picked: drop any auto-picked Evaluation left over from a typed
      // new-client name (contract service type + rate start at Treatment).
      const autoReset = !appointment?.id && !sessionTypeTouched.current;
      const sessionType = autoReset ? 'visit' : (formData.session_type || 'visit');
      setFormData(prev => ({ ...prev, client_id: 0, ...(autoReset ? { session_type: 'visit' as SessionType } : {}) }));
      try {
        const [fees, patients] = await Promise.all([
          window.api.contractedEntities.listFeeSchedule(item.id),
          window.api.contractorPatients.list(item.id).catch(() => [] as ContractorPatient[]),
        ]);
        setFeeScheduleCache(fees);
        setContractorPatients(patients);
        const target = sessionType === 'eval' ? 'eval' : 'treatment';
        const match = fees.find((f: EntityFeeSchedule) => f.service_type === target) || fees[0];
        if (match) setEntityRate(match.default_rate);
      } catch {}
    }
  };

  // Offer "New client" whenever the typed name isn't already an exact client match
  // (partial matches still get the option — "Jane" shouldn't be blocked by "Janet").
  const typedName = searchQuery.trim();
  const canCreateClient =
    queryTouched &&
    !loading &&
    !selectedItem &&
    typedName.length > 0 &&
    !clients.some(c => `${c.first_name} ${c.last_name}`.trim().toLowerCase() === typedName.toLowerCase());

  // Create a bare-bones chart from the typed name and select it, so an appointment
  // can be booked for someone who isn't in the system yet. The rest of the chart
  // (DOB, dx, insurance…) gets filled in later from the client page.
  // Returns the new client as a selected item (also used by the submit button's
  // "Add Client & Create Appointment" path), or null if it couldn't be created.
  const handleCreateClient = async (): Promise<SearchItem | null> => {
    const { first, last } = splitName(searchQuery);
    if (!first || creatingClient) return null;
    setCreatingClient(true);
    setCreateClientError('');
    try {
      const practice: any = await window.api.practice.get().catch(() => null);
      const newClient = await window.api.clients.create({
        first_name: first,
        last_name: last,
        status: 'active',
        discipline: practice?.discipline || 'PT',
      });
      setClients(prev => [...prev, newClient]);
      const item: SearchItem = {
        type: 'client',
        id: newClient.id,
        name: `${newClient.first_name} ${newClient.last_name}`.trim(),
        discipline: newClient.discipline,
        data: newClient,
      };
      // Select it in the form too — if the appointment save then fails, the button
      // falls back to plain "Create Appointment" and a retry can't make a second chart.
      await handleSelectItem(item);
      return item;
    } catch (err) {
      console.error('Failed to create client from appointment modal:', err);
      setCreateClientError('Could not add the new client. Please try again.');
      return null;
    } finally {
      setCreatingClient(false);
    }
  };

  // When session type changes for a contract appt, auto-update the rate from the fee schedule
  const handleContractSessionTypeChange = (st: SessionType) => {
    sessionTypeTouched.current = true;
    setFormData(prev => ({ ...prev, session_type: st }));
    if (feeScheduleCache.length > 0) {
      const target = st === 'eval' ? 'eval' : 'treatment';
      const match = feeScheduleCache.find(f => f.service_type === target) || feeScheduleCache[0];
      if (match) setEntityRate(match.default_rate);
    }
  };

  // Generate recurring appointment dates
  const generateRecurringDates = (startDate: string, freq: RepeatFrequency, endDate: string): string[] => {
    if (freq === 'none' || !endDate) return [];
    const dates: string[] = [];
    let current = new Date(startDate + 'T00:00:00');
    const end = new Date(endDate + 'T00:00:00');
    // Skip the first date (the original appointment)
    while (true) {
      if (freq === 'weekly') current = addWeeks(current, 1);
      else if (freq === 'biweekly') current = addWeeks(current, 2);
      else if (freq === 'monthly') current = addMonths(current, 1);
      if (current > end) break;
      dates.push(format(current, 'yyyy-MM-dd'));
    }
    return dates;
  };

  // Derive the effective end date when in count mode.
  // Semantics differ by mode: in create mode the count is the total series
  // size (so we advance count-1 times past the base date); in edit mode the
  // count is how many MORE to add (so we advance count times past the
  // already-existing appointment).
  const effectiveEndDate = (() => {
    if (repeatFrequency === 'none') return '';
    if (repeatMode === 'date') return repeatEndDate;
    if (!formData.scheduled_date || repeatOccurrences < 1) return '';
    const advanceSteps = appointment ? repeatOccurrences : repeatOccurrences - 1;
    let current = new Date(formData.scheduled_date + 'T00:00:00');
    for (let i = 0; i < advanceSteps; i++) {
      if (repeatFrequency === 'weekly') current = addWeeks(current, 1);
      else if (repeatFrequency === 'biweekly') current = addWeeks(current, 2);
      else if (repeatFrequency === 'monthly') current = addMonths(current, 1);
    }
    return format(current, 'yyyy-MM-dd');
  })();

  const repeatCount = repeatFrequency !== 'none' && effectiveEndDate
    ? generateRecurringDates(formData.scheduled_date, repeatFrequency, effectiveEndDate).length
    : 0;

  // A chartless appointment (consult booked from the waitlist): no client, no entity,
  // identity lives in patient_name. Editable without forcing a client selection.
  const isChartlessAppt = !!appointment && !appointment.client_id && !appointment.entity_id && !!(appointment.patient_name || '').trim();

  // A typed name that isn't in the system: the main button adds the client AND
  // books the appointment in one go ("Add Client & Create Appointment").
  // Chartless consults keep their own identity unless converted from the dropdown.
  const willCreateClient = canCreateClient && !isChartlessAppt;

  // A brand-new client's first appointment is their evaluation — preselect it
  // (still changeable). Reverts to Visit if the new name is cleared again.
  useEffect(() => {
    if (!isOpen || appointment?.id || sessionTypeTouched.current || selectedItem) return;
    setFormData(prev => {
      const next: SessionType = willCreateClient ? 'eval' : 'visit';
      return prev.session_type === next ? prev : { ...prev, session_type: next };
    });
  }, [willCreateClient, isOpen, appointment, selectedItem]);

  // In a recurring series only the first appointment is the eval / re-eval;
  // the ones after it are ordinary visits.
  const followUpType = (st?: SessionType): SessionType | undefined =>
    st === 'eval' || st === 'recert' ? 'visit' : st;

  // City (or zip) from the client's chart — offered as a one-click fill when Location is empty.
  const chartPlace = selectedItem?.type === 'client'
    ? ((selectedItem.data.city || '').trim() || (selectedItem.data.zip || '').trim()).slice(0, 40)
    : '';

  // ── Who pays ──
  const payerClient: Client | null = selectedItem?.type === 'client' ? (selectedItem.data as Client) : null;
  const payerInsured = hasInsuranceOnFile(payerClient);
  const payerShown: PayerChoice = effectivePayer(payerChoice, payerInsured);

  const handlePayerChange = async (next: PayerChoice) => {
    setPayerChoice(next);
    if (next === 'private') setPrivateAfterMinutes(0);
    // A new private-pay visit starts with the ABN already on record for this patient, if there is one.
    if (next === 'private' && !abnOnFile && payerClient) {
      try {
        const last = await window.api.appointments.lastAbn(payerClient.id);
        if (last?.abn_date) { setAbnOnFile(true); setAbnDate(last.abn_date); setAbnCarriedOver(true); }
      } catch { /* leave it unticked */ }
    }
  };

  const privateAfterStart = addMinutesToTime(formData.scheduled_time, formData.duration_minutes);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem && !isChartlessAppt && !willCreateClient) return;

    try {
      setSaving(true);

      // `item` = who the appointment is for. Shadows the state value so a client
      // created just now is used immediately (state won't update until re-render).
      let item: SearchItem | null = selectedItem;
      if (!item && willCreateClient) {
        item = await handleCreateClient();
        if (!item) return; // error is shown under the name field
      }

      // For contract appts: ensure the typed patient name is linked to a
      // contractor_patient row, even if the user didn't explicitly pick from
      // the dropdown. Reuse existing patient on exact (case-insensitive) name
      // match; otherwise auto-create. This prevents orphan string-only entries
      // and stops apparent "new patient every time" behavior on the entity's
      // Unscheduled Patients list.
      let resolvedPatient: ContractorPatient | null = selectedPatient;
      const typedMrn = patientMrn.trim();
      if (item?.type === 'contract' && !resolvedPatient && patientQuery.trim()) {
        const typed = patientQuery.trim();
        const existing = contractorPatients.find(
          (p) => p.name.toLowerCase() === typed.toLowerCase()
        );
        if (existing) {
          resolvedPatient = existing;
        } else {
          try {
            resolvedPatient = await window.api.contractorPatients.create({
              entity_id: item.id,
              name: typed,
              mrn: typedMrn,
            });
          } catch (err) {
            console.error('Failed to auto-create contractor patient:', err);
          }
        }
      }
      // If the user edited the MRN on an existing contractor patient, sync it back.
      if (item?.type === 'contract' && resolvedPatient && typedMrn !== (resolvedPatient.mrn || '').trim()) {
        try {
          const updated = await window.api.contractorPatients.update(resolvedPatient.id, { mrn: typedMrn });
          resolvedPatient = updated;
        } catch (err) {
          console.error('Failed to update contractor patient MRN:', err);
        }
      }

      const resolvedModality = item?.type === 'contract'
        ? (modalityChoice === '__custom__' ? modalityCustom.trim() : modalityChoice)
        : '';

      const baseData: Partial<Appointment> = {
        ...formData,
        client_id: item?.type === 'client' ? item.id : 0,
        entity_id: item?.type === 'contract' ? item.id : undefined,
        entity_rate: item?.type === 'contract' ? entityRate ?? undefined : undefined,
        patient_name: item?.type === 'contract'
          ? (resolvedPatient?.name || patientQuery)
          // Chartless consult being edited with no new selection: keep the identity.
          : (!item && isChartlessAppt ? (appointment!.patient_name || '') : ''),
        contractor_patient_id: item?.type === 'contract' ? (resolvedPatient?.id ?? null) : null,
        service_modality: resolvedModality,
        location_note: locationNote.trim(),
        meeting_link: meetingLink.trim() || null,
      };
      // Who pays is only sent for a client with insurance on file; otherwise the saved value is left alone.
      const itemClient = item?.type === 'client' ? (item.data as Client) : null;
      if (itemClient && hasInsuranceOnFile(itemClient)) {
        baseData.payer_type = payerChoice;
        baseData.abn_on_file = payerChoice === 'private' && abnOnFile ? 1 : 0;
        baseData.abn_date = payerChoice === 'private' && abnOnFile && abnDate ? abnDate : null;
      }

      // "Add a private-pay session right after this one": a second visit for the same patient,
      // starting when this one ends, already marked private pay.
      let privateAfter: Partial<Appointment> | null = null;
      if (privateAfterMinutes > 0 && itemClient && hasInsuranceOnFile(itemClient) && payerChoice !== 'private'
        && privateAfterStart && onSaveBatch) {
        let carried: { abn_date: string } | null = null;
        try { carried = await window.api.appointments.lastAbn(itemClient.id); } catch { /* none on record */ }
        privateAfter = {
          ...baseData,
          scheduled_time: privateAfterStart,
          duration_minutes: privateAfterMinutes,
          status: 'scheduled',
          session_type: 'visit',
          payer_type: 'private',
          abn_on_file: carried?.abn_date ? 1 : 0,
          abn_date: carried?.abn_date || null,
        };
      }

      const wantsRecurring = repeatFrequency !== 'none' && !!effectiveEndDate && !!onSaveBatch;
      if (wantsRecurring && !appointment) {
        // New appointment + recurring: batch-create base and all recurring dates together.
        const recurringDates = generateRecurringDates(formData.scheduled_date, repeatFrequency, effectiveEndDate);
        const allItems: Partial<Appointment>[] = [
          baseData,
          ...recurringDates.map(d => ({ ...baseData, scheduled_date: d, session_type: followUpType(baseData.session_type) })),
        ];
        await onSaveBatch!(allItems);
      } else if (wantsRecurring && appointment) {
        // Editing an existing appointment + opting into recurrence after the fact:
        // update the original (so any concurrent field edits stick), then batch-create
        // the additional dates that follow it.
        await onSave(baseData);
        const recurringDates = generateRecurringDates(formData.scheduled_date, repeatFrequency, effectiveEndDate);
        if (recurringDates.length > 0) {
          await onSaveBatch!(recurringDates.map(d => ({ ...baseData, scheduled_date: d, session_type: followUpType(baseData.session_type) })));
        }
      } else {
        await onSave(baseData);
      }
      if (privateAfter) await onSaveBatch!([privateAfter]);
      onClose();
    } catch (err) {
      console.error('Failed to save appointment:', err);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      {/* Backdrop (visual only — click handled by outer div) */}
      <div className="absolute inset-0 bg-black/40 pointer-events-none" />

      {/* Modal */}
      <div
        className="relative z-10 bg-white rounded-xl shadow-xl w-full max-w-md mx-4 max-h-[90vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-[var(--color-text)]">
              {appointment ? 'Edit Appointment' : 'Add Appointment'}
            </h2>
            {fromCalendarTitle != null && !appointment && (
              <p className="text-xs text-[var(--color-text-secondary)] truncate">
                From your calendar: {fromCalendarTitle || '(no title)'}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-gray-100 transition-colors text-[var(--color-text-secondary)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
          {/* Unified Search - Clients + Contracts */}
          <div className="relative">
            <label className="label">
              <User className="w-3.5 h-3.5 inline mr-1" />
              Client or Contract
            </label>
            <input
              type="text"
              className="input"
              placeholder={loading ? 'Loading...' : 'Search clients & contracted agencies...'}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowDropdown(true);
                setQueryTouched(true);
                setCreateClientError('');
                if (selectedItem && e.target.value !== selectedItem.name) {
                  setSelectedItem(null);
                  setFormData(prev => ({ ...prev, client_id: 0 }));
                }
              }}
              onFocus={() => setShowDropdown(true)}
              onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
              onKeyDown={(e) => {
                // Enter in the search box picks the top match — it must never submit
                // the form, or a half-typed name would become a new chart.
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (!selectedItem && searchResults.length > 0) handleSelectItem(searchResults[0]);
              }}
            />
            {/* New-client badge — the main button will add the chart and book in one go */}
            {willCreateClient && (
              <div className="mt-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700">
                  <UserPlus className="w-3 h-3" /> New client — added when you save
                </span>
              </div>
            )}
            {/* Chartless consult badge — no client/entity linked */}
            {!selectedItem && isChartlessAppt && (
              <div className="mt-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-700">
                  <User className="w-3 h-3" /> Consult — not yet a client
                </span>
              </div>
            )}
            {/* Selected badge */}
            {selectedItem && (
              <div className="mt-1.5 flex items-center gap-2">
                {selectedItem.type === 'client' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-700">
                    <User className="w-3 h-3" /> Client
                    {selectedItem.discipline && ` · ${selectedItem.discipline}`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-700">
                    <Building2 className="w-3 h-3" /> Contract
                  </span>
                )}
                {entityRate !== null && selectedItem.type === 'contract' && (
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    Rate: ${entityRate.toFixed(2)}
                  </span>
                )}
              </div>
            )}
            {/* Dropdown results */}
            {showDropdown && searchQuery.length > 0 && !selectedItem && (
              <div className="absolute z-10 w-full mt-1 bg-white border border-[var(--color-border)] rounded-lg shadow-lg max-h-56 overflow-y-auto">
                {searchResults.length === 0 && !willCreateClient && (
                  <div className="px-4 py-2.5 text-xs text-[var(--color-text-secondary)]">
                    No clients or contracted agencies match &ldquo;{typedName}&rdquo;
                  </div>
                )}
                {searchResults.length > 0 && (
                  <>
                    {/* Client results */}
                    {searchResults.filter(r => r.type === 'client').length > 0 && (
                      <div>
                        <div className="px-3 py-1.5 text-[10px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider bg-gray-50">
                          Clients
                        </div>
                        {searchResults.filter(r => r.type === 'client').map((item) => (
                          <button
                            key={`client-${item.id}`}
                            type="button"
                            className="w-full text-left px-4 py-2.5 text-sm hover:bg-blue-50 transition-colors flex items-center justify-between"
                            onMouseDown={() => handleSelectItem(item)}
                          >
                            <span className="font-medium">{item.name}</span>
                            {item.type === 'client' && item.discipline && (
                              <span className={`badge-${item.discipline.toLowerCase()}`}>
                                {item.discipline}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {/* Contract results */}
                    {searchResults.filter(r => r.type === 'contract').length > 0 && (
                      <div>
                        <div className="px-3 py-1.5 text-[10px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider bg-gray-50">
                          Contracted Agencies
                        </div>
                        {searchResults.filter(r => r.type === 'contract').map((item) => (
                          <button
                            key={`contract-${item.id}`}
                            type="button"
                            className="w-full text-left px-4 py-2.5 text-sm hover:bg-purple-50 transition-colors flex items-center justify-between"
                            onMouseDown={() => handleSelectItem(item)}
                          >
                            <span className="font-medium">{item.name}</span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-100 text-purple-600">
                              <Building2 className="w-3 h-3" /> Contract
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {/* Not in the system yet — nothing to click here; the main button
                    ("Add Client & Create Appointment") does both steps. */}
                {willCreateClient && (
                  <div className={`px-4 py-2.5 text-xs text-emerald-700 flex items-center gap-1.5 ${searchResults.length > 0 ? 'border-t border-[var(--color-border)]' : ''}`}>
                    <UserPlus className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>
                      {searchResults.length > 0 ? 'None of these? ' : 'No match — '}
                      &ldquo;{typedName}&rdquo; will be added as a new client when you save.
                    </span>
                  </div>
                )}
              </div>
            )}
            {createClientError && (
              <p className="mt-1 text-xs text-red-600">{createClientError}</p>
            )}
          </div>

          {/* Patient combobox (for contract appointments) */}
          {selectedItem?.type === 'contract' && (
            <div>
              {/* Inner relative wrapper anchors the combobox dropdown to the Patient
                  input itself — without this, the dropdown was positioned relative to
                  the outer Patient/MRN/Modality container and rendered below the
                  Modality field, which looked like the dropdown belonged there. */}
              <div className="relative">
                <label className="label">
                  <User className="w-3.5 h-3.5 inline mr-1" />
                  Patient
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="Search or add patient name…"
                  value={patientQuery}
                  onChange={(e) => {
                    setPatientQuery(e.target.value);
                    setShowPatientDropdown(true);
                    if (selectedPatient && e.target.value !== selectedPatient.name) {
                      setSelectedPatient(null);
                      setPatientMrn('');
                    }
                  }}
                  onFocus={() => setShowPatientDropdown(true)}
                  onBlur={() => setTimeout(() => setShowPatientDropdown(false), 150)}
                />
                {selectedPatient && (
                  <p className="text-[11px] text-emerald-600 mt-0.5 font-medium">Existing patient — history will be linked</p>
                )}
                {showPatientDropdown && (contractorPatients.length > 0 || patientQuery.trim()) && (
                  <div className="absolute left-0 right-0 top-full z-20 mt-1 bg-white border border-[var(--color-border)] rounded-lg shadow-lg max-h-56 overflow-y-auto">
                  {/* Matching existing patients. When the input is empty, show ALL patients
                      for this entity (combobox style) so the user can spot the one they want
                      without having to remember the spelling first. Sorted alphabetically. */}
                  {(() => {
                    const q = patientQuery.toLowerCase().trim();
                    const matches = contractorPatients
                      .filter((p) => !q || p.name.toLowerCase().includes(q))
                      .sort((a, b) => a.name.localeCompare(b.name));
                    if (matches.length === 0 && !q) {
                      return (
                        <div className="px-4 py-2 text-xs text-[var(--color-text-secondary)]">
                          No saved patients for this contract yet. Start typing a name to add one.
                        </div>
                      );
                    }
                    return matches.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="w-full text-left px-4 py-2 text-sm hover:bg-blue-50 transition-colors"
                        onMouseDown={() => {
                          setSelectedPatient(p);
                          setPatientQuery(p.name);
                          setPatientMrn(p.mrn || '');
                          setShowPatientDropdown(false);
                        }}
                      >
                        <span className="font-medium">{p.name}</span>
                        {p.mrn && <span className="ml-2 text-xs font-mono text-[var(--color-text-secondary)]">MRN: {p.mrn}</span>}
                        {p.phone && <span className="ml-2 text-xs text-[var(--color-text-secondary)]">{p.phone}</span>}
                      </button>
                    ));
                  })()}
                  {/* "+ Add new" only when typed text doesn't match an existing patient. */}
                  {patientQuery.trim() && !contractorPatients.find((p) => p.name.toLowerCase() === patientQuery.toLowerCase()) && (
                    <button
                      type="button"
                      className="w-full text-left px-4 py-2 text-sm text-[var(--color-primary)] hover:bg-blue-50 transition-colors border-t border-[var(--color-border)] font-medium"
                      disabled={creatingPatient}
                      onMouseDown={async () => {
                        if (!selectedItem || selectedItem.type !== 'contract') return;
                        setCreatingPatient(true);
                        try {
                          const newP: ContractorPatient = await window.api.contractorPatients.create({
                            entity_id: selectedItem.id,
                            name: patientQuery.trim(),
                            mrn: patientMrn.trim(),
                          });
                          setContractorPatients((prev) => [...prev, newP]);
                          setSelectedPatient(newP);
                          setShowPatientDropdown(false);
                        } catch {
                          /* ignore */
                        } finally {
                          setCreatingPatient(false);
                        }
                      }}
                    >
                      {creatingPatient ? 'Adding…' : `+ Add "${patientQuery.trim()}" as new patient`}
                    </button>
                  )}
                </div>
              )}
              </div>

              {/* MRN — sits OUTSIDE the relative wrapper so the dropdown can overlap it cleanly. */}
              <div className="mt-2">
                <label className="label">
                  MRN <span className="text-[11px] text-[var(--color-text-secondary)] font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="Medical record number"
                  value={patientMrn}
                  onChange={(e) => setPatientMrn(e.target.value)}
                />
                {selectedPatient && patientMrn.trim() !== (selectedPatient.mrn || '').trim() && (
                  <p className="text-[11px] text-blue-600 mt-0.5">Will update the patient record on save.</p>
                )}
              </div>

              {/* Service Modality — also outside the relative wrapper. */}
              <div className="mt-2">
                <label className="label">
                  Service Modality <span className="text-[11px] text-[var(--color-text-secondary)] font-normal">(optional — shows on invoice)</span>
                </label>
                <FancySelect
                  value={modalityChoice}
                  onChange={(v) => {
                    setModalityChoice(v);
                    if (v !== '__custom__') setModalityCustom('');
                  }}
                  options={[
                    { value: '', label: '—' },
                    ...APPOINTMENT_SERVICE_MODALITIES.map((m) => ({ value: m, label: m })),
                    { value: '__custom__', label: 'Other…' },
                  ]}
                />
                {modalityChoice === '__custom__' && (
                  <input
                    type="text"
                    className="input mt-2"
                    placeholder='e.g. "Fluency", "AAC", "Voice prosthesis"'
                    value={modalityCustom}
                    onChange={(e) => setModalityCustom(e.target.value)}
                    autoFocus
                  />
                )}
              </div>
            </div>
          )}

          {/* Date */}
          <div>
            <label className="label">
              <Calendar className="w-3.5 h-3.5 inline mr-1" />
              Date
            </label>
            <input
              type="date"
              className="input"
              value={formData.scheduled_date}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, scheduled_date: e.target.value }))
              }
              required
            />
          </div>

          {/* Time */}
          <div>
            <label className="label">
              <Clock className="w-3.5 h-3.5 inline mr-1" />
              Time
            </label>
            <input
              type="time"
              step={900}
              className="input"
              value={formData.scheduled_time}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, scheduled_time: e.target.value }))
              }
              required
            />
          </div>

          {/* Duration */}
          <div>
            <label className="label">Duration</label>
            <FancySelect
              value={String(formData.duration_minutes)}
              onChange={(v) =>
                setFormData((prev) => ({
                  ...prev,
                  duration_minutes: parseInt(v, 10),
                }))
              }
              options={DURATION_OPTIONS.map((opt) => ({
                value: String(opt.value),
                label: opt.label,
              }))}
            />
          </div>

          {/* Status */}
          <div>
            <label className="label">Status</label>
            <FancySelect
              value={formData.status}
              onChange={(v) =>
                setFormData((prev) => ({
                  ...prev,
                  status: v as AppointmentStatus,
                }))
              }
              options={STATUS_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
            />
          </div>

          {/* Visit Type */}
          <div>
            <label className="label">Visit Type</label>
            <div className="flex gap-1">
              {(['O', 'T', 'H', 'C'] as VisitType[]).map((vt) => (
                <button
                  key={vt}
                  type="button"
                  onClick={() => setFormData((prev) => ({ ...prev, visit_type: vt }))}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
                    formData.visit_type === vt
                      ? 'bg-[var(--color-primary)] text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {VISIT_TYPE_LABELS[vt]}
                </button>
              ))}
            </div>
          </div>

          {/* Location note — shows on the calendar */}
          <div>
            <label className="label" htmlFor="appt-location-note">
              <MapPin className="w-3.5 h-3.5 inline mr-1" />
              Location <span className="font-normal text-[var(--color-text-secondary)]">(optional)</span>
            </label>
            <input
              id="appt-location-note"
              type="text"
              className="input"
              list="appt-location-options"
              maxLength={40}
              autoComplete="off"
              placeholder="City or zip, e.g. Tigard or 97223"
              value={locationNote}
              onChange={(e) => { locationTouched.current = true; setLocationNote(e.target.value); }}
            />
            <datalist id="appt-location-options">
              {locationOptions.map((opt) => <option key={opt} value={opt} />)}
            </datalist>
            {chartPlace && !locationNote.trim() ? (
              <button
                type="button"
                className="mt-1 text-xs text-[var(--color-primary)] hover:underline"
                onClick={() => { locationTouched.current = true; setLocationNote(chartPlace); }}
              >
                Use {chartPlace} from the chart
              </button>
            ) : (
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Shows on the calendar so nearby visits are easy to group.</p>
            )}
          </div>

          {/* Video link — reminders include it and the calendar shows a Join button */}
          <div>
            <label className="label" htmlFor="appt-meeting-link">
              <Video className="w-3.5 h-3.5 inline mr-1" />
              Video link <span className="font-normal text-[var(--color-text-secondary)]">(optional)</span>
            </label>
            <div className="flex gap-2">
              <input
                id="appt-meeting-link"
                type="text"
                className="input flex-1"
                maxLength={500}
                autoComplete="off"
                placeholder="Google Meet, Zoom or other video visit link"
                value={meetingLink}
                onChange={(e) => setMeetingLink(e.target.value)}
              />
              {/^https?:\/\//i.test(meetingLink.trim()) && (
                <button
                  type="button"
                  className="btn-secondary btn-sm inline-flex items-center gap-1 whitespace-nowrap"
                  onClick={() => window.api.shell.openExternal(meetingLink.trim())}
                  title="Open the video visit in your browser"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Join
                </button>
              )}
            </div>
          </div>

          {/* Session Type (client appointments + chartless consults) */}
          {(selectedItem?.type === 'client' || willCreateClient || (!selectedItem && isChartlessAppt)) && (
            <div>
              <label className="label">Session Type</label>
              <div className="flex gap-1">
                {(['visit', 'eval', 'recert', 'consult'] as SessionType[]).map((st) => {
                  const colors: Record<SessionType, string> = {
                    visit: formData.session_type === st ? 'bg-teal-500 text-white' : 'bg-teal-50 text-teal-700 hover:bg-teal-100',
                    eval: formData.session_type === st ? 'bg-violet-500 text-white' : 'bg-violet-50 text-violet-700 hover:bg-violet-100',
                    recert: formData.session_type === st ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-100',
                    consult: formData.session_type === st ? 'bg-sky-500 text-white' : 'bg-sky-50 text-sky-700 hover:bg-sky-100',
                  };
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => { sessionTypeTouched.current = true; setFormData((prev) => ({ ...prev, session_type: st })); }}
                      className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${colors[st]}`}
                    >
                      {SESSION_TYPE_LABELS[st]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Who pays — only for a client with insurance on file (anyone else is private pay already) */}
          {payerClient && payerInsured && (
            <WhoPaysField
              payerName={(payerClient.insurance_payer || '').trim()}
              firstName={payerClient.first_name}
              value={payerShown}
              onChange={handlePayerChange}
              abnOnFile={abnOnFile}
              abnDate={abnDate}
              onAbnChange={(on, date) => { setAbnOnFile(on); setAbnDate(date); setAbnCarriedOver(false); }}
              abnCarriedOver={abnCarriedOver}
              context="appointment"
              onPrintAbnSheet={() => setShowAbnSheet(true)}
              insuranceExtra={privateAfterStart && onSaveBatch && repeatFrequency === 'none' ? (
                <div className="mt-1.5" data-testid="private-after">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-indigo-700 font-medium">
                    <input
                      type="checkbox"
                      className="rounded border-[var(--color-border)]"
                      checked={privateAfterMinutes > 0}
                      onChange={(e) => setPrivateAfterMinutes(e.target.checked ? 45 : 0)}
                    />
                    Add a private-pay session right after this one
                  </label>
                  {privateAfterMinutes > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {PRIVATE_AFTER_LENGTHS.map((len) => (
                        <button
                          key={len}
                          type="button"
                          aria-pressed={privateAfterMinutes === len}
                          onClick={() => setPrivateAfterMinutes(len)}
                          className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                            privateAfterMinutes === len
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-indigo-700 border-indigo-200 hover:border-indigo-400'
                          }`}
                        >
                          {len} min
                        </button>
                      ))}
                      <span className="text-[var(--color-text-tertiary)]">
                        Starts at {time12(privateAfterStart)}, saved as its own visit.
                      </span>
                    </div>
                  )}
                </div>
              ) : null}
            />
          )}

          {/* Service Type for contractor appointments (Treatment vs Eval) */}
          {selectedItem?.type === 'contract' && (
            <div>
              <label className="label">Service Type</label>
              <div className="flex gap-1">
                {([['visit', 'Treatment'], ['eval', 'Eval']] as [SessionType, string][]).map(([st, label]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleContractSessionTypeChange(st)}
                    className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                      formData.session_type === st
                        ? st === 'eval' ? 'bg-violet-500 text-white' : 'bg-teal-500 text-white'
                        : st === 'eval' ? 'bg-violet-50 text-violet-700 hover:bg-violet-100' : 'bg-teal-50 text-teal-700 hover:bg-teal-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {/* Editable rate: lets the user fix billing on appointments that were created
                  without a rate (e.g., before the fee schedule existed, or imported from elsewhere).
                  "Use contract rate" pulls the current fee-schedule rate for the selected session
                  type so they don't have to look it up manually. */}
              <div className="mt-2">
                <label className="label">
                  Rate <span className="text-[11px] text-[var(--color-text-secondary)] font-normal">(billed to agency)</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)] text-sm">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="input pl-6"
                      placeholder="0.00"
                      value={entityRate === null ? '' : entityRate}
                      onChange={(e) => {
                        const v = e.target.value;
                        setEntityRate(v === '' ? null : parseFloat(v));
                      }}
                    />
                  </div>
                  {(() => {
                    const target = (formData.session_type || 'visit') === 'eval' ? 'eval' : 'treatment';
                    const match = feeScheduleCache.find((f) => f.service_type === target) || feeScheduleCache[0];
                    const contractRate = match?.default_rate ?? null;
                    const alreadyMatches = contractRate !== null && entityRate !== null && Math.abs(entityRate - contractRate) < 0.005;
                    if (contractRate === null) return null;
                    return (
                      <button
                        type="button"
                        className="btn-secondary btn-sm whitespace-nowrap"
                        disabled={alreadyMatches}
                        onClick={() => setEntityRate(contractRate)}
                        title={alreadyMatches ? 'Already at contract rate' : `Apply $${contractRate.toFixed(2)} from the ${target} fee schedule`}
                      >
                        {alreadyMatches ? `✓ $${contractRate.toFixed(2)}` : `Use $${contractRate.toFixed(2)}`}
                      </button>
                    );
                  })()}
                </div>
                {entityRate === null && feeScheduleCache.length === 0 && (
                  <p className="text-[11px] text-amber-600 mt-1">
                    No fee schedule set for this contract — add one in the contract's settings to enable one-click rate apply.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Recurring Schedule — available both at create time and when editing
              an existing single appointment (so the user can add a series after
              the fact). In edit mode the count means "add N more"; in create
              mode it's "N total in the series". */}
          <div className={`rounded-lg border transition-colors ${showRepeat ? 'border-[var(--color-primary)]/30 bg-blue-50/40' : 'border-[var(--color-border)]'}`}>
              {/* Checkbox toggle row */}
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                <input
                  id="repeat-toggle"
                  type="checkbox"
                  className="w-4 h-4 rounded accent-[var(--color-primary)] cursor-pointer"
                  checked={showRepeat}
                  onChange={(e) => {
                    setShowRepeat(e.target.checked);
                    if (e.target.checked && repeatFrequency === 'none') setRepeatFrequency('weekly');
                    if (!e.target.checked) setRepeatFrequency('none');
                  }}
                />
                <label htmlFor="repeat-toggle" className="flex items-center gap-2 cursor-pointer select-none flex-1">
                  <Repeat className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
                  <span className="text-sm font-medium text-[var(--color-text)]">Recurring schedule</span>
                  {showRepeat && repeatCount > 0 && (
                    <span className="ml-auto text-xs font-medium text-[var(--color-primary)]">
                      {appointment ? `+${repeatCount} more` : `${repeatCount + 1} appointments`}
                    </span>
                  )}
                </label>
              </div>

              {showRepeat && (
                <div className="px-3 pb-3 space-y-3 border-t border-[var(--color-border)]">
                  {/* Frequency */}
                  <div className="flex gap-1.5 pt-3">
                    {(['weekly', 'biweekly', 'monthly'] as RepeatFrequency[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setRepeatFrequency(f)}
                        className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                          repeatFrequency === f
                            ? 'bg-[var(--color-primary)] text-white'
                            : 'bg-white border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:border-[var(--color-primary)]/40'
                        }`}
                      >
                        {f === 'weekly' ? 'Weekly' : f === 'biweekly' ? 'Every 2 wks' : 'Monthly'}
                      </button>
                    ))}
                  </div>

                  {/* Count vs date toggle */}
                  <div className="flex gap-3">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="radio" className="accent-[var(--color-primary)]" checked={repeatMode === 'count'}
                        onChange={() => setRepeatMode('count')} />
                      <span className="text-xs text-[var(--color-text)]">
                        For the next
                        <input
                          type="number"
                          min={1}
                          max={52}
                          value={repeatOccurrences}
                          onClick={(e) => { setRepeatMode('count'); e.stopPropagation(); }}
                          onChange={(e) => { setRepeatMode('count'); setRepeatOccurrences(Math.max(1, parseInt(e.target.value) || 1)); }}
                          className="mx-1.5 w-12 px-1.5 py-0.5 text-xs text-center border border-[var(--color-border)] rounded focus:outline-none focus:border-[var(--color-primary)]"
                        />
                        times
                      </span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="radio" className="accent-[var(--color-primary)]" checked={repeatMode === 'date'}
                        onChange={() => setRepeatMode('date')} />
                      <span className="text-xs text-[var(--color-text)]">Until</span>
                      <input
                        type="date"
                        className="text-xs px-1.5 py-0.5 border border-[var(--color-border)] rounded focus:outline-none focus:border-[var(--color-primary)]"
                        value={repeatEndDate}
                        min={formData.scheduled_date}
                        onClick={() => setRepeatMode('date')}
                        onChange={(e) => { setRepeatMode('date'); setRepeatEndDate(e.target.value); }}
                      />
                    </label>
                  </div>

                  {/* Preview */}
                  {repeatCount > 0 && effectiveEndDate && (
                    <p className="text-xs text-[var(--color-primary)] font-medium">
                      {appointment
                        ? `Adds ${repeatCount} more ${repeatCount === 1 ? 'appointment' : 'appointments'}`
                        : `Creates ${repeatCount + 1} appointments`} — last on {new Date(effectiveEndDate + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </p>
                  )}
                </div>
              )}
            </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--color-border)]">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={saving || creatingClient || (!selectedItem && !isChartlessAppt && !willCreateClient)}
            >
              {saving
                ? 'Saving...'
                : (willCreateClient ? 'Add Client & ' : '') + (appointment
                ? (repeatCount > 0
                    ? `Save + Add ${repeatCount} More`
                    : 'Update Appointment')
                : repeatCount > 0
                ? `Create ${repeatCount + 1} Appointments`
                : 'Create Appointment')}
            </button>
          </div>
        </form>
      </div>
      {showAbnSheet && payerClient && (
        // Clicks inside the sheet must not reach the backdrop, which closes this form.
        <div onClick={(e) => e.stopPropagation()}>
          <AbnSheetModal
            isOpen
            onClose={() => setShowAbnSheet(false)}
            client={payerClient}
            minutes={formData.duration_minutes}
          />
        </div>
      )}
    </div>
  );
}
