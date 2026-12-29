export type Discipline = 'PT' | 'OT' | 'ST' | 'MFT';
export type ClientStatus = 'active' | 'discharged' | 'hold';
export type GoalType = 'STG' | 'LTG';
export type GoalStatus = 'active' | 'met' | 'discontinued' | 'modified';
export type AppointmentStatus = 'tentative' | 'scheduled' | 'confirmed' | 'completed' | 'cancelled' | 'no-show';
export type ReminderChannel = 'sms' | 'email' | 'both';
export type ReminderStatus = 'none' | 'sent' | 'confirmed' | 'cancelled' | 'failed';

/** An extra CC email on a client, tagged with what it should receive. Stored as a
 *  JSON array in clients.additional_emails. */
export interface ClientEmail {
  email: string;
  reminders: boolean;   // CC on appointment-reminder emails
  receipts: boolean;    // CC on receipt / invoice emails
}

/** Parse clients.additional_emails (JSON) into a clean ClientEmail[] (defensive against bad data). */
export function parseClientEmails(raw: string | null | undefined): ClientEmail[] {
  if (!raw || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((e: any) => ({
        email: String(e?.email ?? '').trim(),
        reminders: !!e?.reminders,
        receipts: !!e?.receipts,
      }))
      .filter((e: ClientEmail) => e.email);
  } catch {
    return [];
  }
}

/** Comma-separated list of emails from a client's additional_emails filtered by purpose. */
export function clientCcList(raw: string | null | undefined, purpose: 'reminders' | 'receipts'): string {
  return parseClientEmails(raw).filter(e => e[purpose]).map(e => e.email).join(', ');
}
export type VisitType = 'T' | 'H' | 'O' | 'C';
export type SessionType = 'visit' | 'eval' | 'recert' | 'consult';
export type WaitlistStatus = 'waiting' | 'contacted' | 'scheduled_intake' | 'converted' | 'declined';
export type StagedGoalStatus = 'staged' | 'promoted' | 'dismissed';
export type ProgressReportGoalStatus = 'progressing' | 'met' | 'regressed' | 'plateau' | 'discontinued' | 'modified';

export type MeasurementType =
  | 'percentage'        // 0-100%, used for ST artic accuracy, language tasks, OT fine motor
  | 'assist_level'      // Dep → MaxA → ModA → MinA → CGA → SBA → Sup → Ind (PT mobility, transfers, OT ADLs)
  | 'cue_level'         // Max → Mod → Min → Ind (ST language, OT cognitive)
  | 'pain_scale'        // 0-10 numeric (PT pain management)
  | 'mmt_grade'         // 0/5 through 5/5 with ± variants (PT strength)
  | 'rom_degrees'       // 0-360 numeric degrees (PT ROM)
  | 'timed_seconds'     // Numeric seconds (PT balance, endurance)
  | 'standardized_score'// Named instrument + numeric score (PHQ-9, GAD-7, Berg, PCL-5, etc.)
  | 'frequency'         // Count per time period (MFT behavioral: X per week → Y per week)
  | 'severity'          // Severe → Mod → Mild → Minimal → Resolved (MFT, some ST)
  | 'fim_score'         // 1-7 FIM scale (OT ADLs when FIM is used)
  | 'custom_text';      // No structured metric — freeform goal, status-only tracking

export const MEASUREMENT_TYPE_LABELS: Record<MeasurementType, string> = {
  percentage: 'Percentage (e.g., 80% accuracy)',
  assist_level: 'Assist level (Ind / SBA / Min A / Mod A / Max A)',
  cue_level: 'Cue level (Independent / Min / Mod / Max cues)',
  pain_scale: 'Pain scale (0-10)',
  mmt_grade: 'Muscle strength (0/5 – 5/5)',
  rom_degrees: 'Range of motion (degrees)',
  timed_seconds: 'Timed performance (seconds)',
  standardized_score: 'Score on a test (PHQ-9, Berg, etc.)',
  frequency: 'Frequency count (per week/day)',
  severity: 'Severity rating (Severe → Resolved)',
  fim_score: 'FIM score (1-7)',
  custom_text: 'Other / no specific measure',
};

/** How many colours location tags rotate through (main hands out slots, the calendar paints them). */
export const LOCATION_TAG_COLOR_COUNT = 9;

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  T: 'Telehealth',
  H: 'Home Visit',
  O: 'Office',
  C: 'Community',
};

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  visit: 'Visit',
  eval: 'Evaluation',
  recert: 'Recertification',
  consult: 'Consultation',
};

export const PROGRESS_REPORT_GOAL_STATUS_LABELS: Record<ProgressReportGoalStatus, string> = {
  progressing: 'Progressing',
  met: 'Met',
  regressed: 'Regressed',
  plateau: 'Plateau',
  discontinued: 'Discontinued',
  modified: 'Modified',
};
export type SOAPSection = 'S' | 'O' | 'A' | 'P';

// Note Format Types
export type NoteFormat = 'SOAP' | 'DAP' | 'BIRP';

export const NOTE_FORMAT_LABELS: Record<NoteFormat, string> = {
  SOAP: 'SOAP (Subjective, Objective, Assessment, Plan)',
  DAP: 'DAP (Data, Assessment, Plan)',
  BIRP: 'BIRP (Behavior, Intervention, Response, Plan)',
};

/**
 * Maps note format sections to the underlying database fields.
 * All formats store to the same 4 fields — only the labels change.
 */
export const NOTE_FORMAT_SECTIONS: Record<NoteFormat, { field: string; label: string; placeholder: string }[]> = {
  SOAP: [
    { field: 'subjective', label: 'Subjective', placeholder: "Patient's reported symptoms, concerns, and relevant history..." },
    { field: 'objective', label: 'Objective', placeholder: 'Measurable findings, observations, clinical data...' },
    { field: 'assessment', label: 'Assessment', placeholder: 'Clinical interpretation of progress and response to treatment...' },
    { field: 'plan', label: 'Plan', placeholder: 'Next steps, treatment plan, follow-up...' },
  ],
  DAP: [
    { field: 'subjective', label: 'Data', placeholder: 'Objective and subjective data from session — what was observed, discussed, reported...' },
    { field: 'objective', label: 'Assessment', placeholder: 'Clinical assessment of progress, therapeutic interpretation, treatment response...' },
    { field: 'assessment', label: 'Plan', placeholder: 'Treatment plan, interventions to continue, homework, next session focus...' },
    { field: 'plan', label: '(unused)', placeholder: '' },
  ],
  BIRP: [
    { field: 'subjective', label: 'Behavior', placeholder: "Client's presenting behavior, mood, affect, and reported symptoms..." },
    { field: 'objective', label: 'Intervention', placeholder: 'Therapeutic interventions used — techniques, modalities, approaches...' },
    { field: 'assessment', label: 'Response', placeholder: "Client's response to interventions, engagement, progress indicators..." },
    { field: 'plan', label: 'Plan', placeholder: 'Treatment plan, next session goals, homework, referrals...' },
  ],
};

export const DISCIPLINE_DEFAULT_FORMAT: Record<Discipline, NoteFormat> = {
  PT: 'SOAP',
  OT: 'SOAP',
  ST: 'SOAP',
  MFT: 'DAP',
};

// V2/V3 Billing Types

// Gender for 837P compliance
export type Gender = 'M' | 'F' | 'U' | '';

// Subscriber relationship codes (SBR segment)
export type SubscriberRelationship =
  | '18' // Self
  | '01' // Spouse
  | '19' // Child
  | '20' // Employee
  | '21' // Unknown
  | 'G8' // Other
  | '';

// CMS-1500 Y/N fields
export type YesNo = 'Y' | 'N';

// CMS-1500 onset qualifier codes (Box 14)
export type OnsetQualifier =
  | '431' // Onset of current symptoms or illness
  | '484' // Last menstrual period
  | '304' // Latest visit or consultation
  | '453' // Acute manifestation of chronic condition
  | '439' // Accident
  | '455' // Last X-ray
  | '471' // Prescription
  | '';

export const ONSET_QUALIFIER_LABELS: Record<string, string> = {
  '431': 'Onset of Current Symptoms',
  '484': 'Last Menstrual Period',
  '304': 'Latest Visit/Consultation',
  '453': 'Acute Manifestation',
  '439': 'Accident',
  '455': 'Last X-Ray',
  '471': 'Prescription',
};

// CMS-1500 signature source
export type SignatureSource = 'SOF' | 'P' | '';

export const SIGNATURE_SOURCE_LABELS: Record<string, string> = {
  'SOF': 'Signature On File',
  'P': 'Patient Present',
};

// CMS-1500 referring provider qualifier (Box 17a)
export type ReferringQualifier = 'DN' | 'DK' | 'DQ' | '';

export const REFERRING_QUALIFIER_LABELS: Record<string, string> = {
  'DN': 'Referring Provider',
  'DK': 'Ordering Provider',
  'DQ': 'Supervising Provider',
};

// Place of service codes
export type PlaceOfService =
  | '02' // Telehealth (other than home)
  | '10' // Telehealth in patient home
  | '11' // Office
  | '12' // Home
  | '22' // Outpatient hospital
  | '31' // Skilled nursing facility
  | '32' // Nursing facility
  | '99' // Other
  | '';

// Common CPT modifiers for therapy
export type CPTModifier =
  | '59' // Distinct procedural service
  | '76' // Repeat procedure same physician
  | '77' // Repeat procedure different physician
  | 'GP' // Physical therapy services
  | 'GO' // Occupational therapy services
  | 'GN' // Speech-language pathology services
  | 'KX' // Requirements met
  | 'CO' // Concurrent outpatient rehab
  | 'GA' // Signed ABN on file; Medicare is expected to deny the service as not medically necessary
  | '';

/**
 * Who pays for one visit. NULL / undefined = not chosen: the visit follows the patient
 * (insurance when a payer is on file, otherwise private pay). See shared/billingOptions.
 */
export type PayerType = 'insurance' | 'private';

// Invoice status
export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'partial' | 'void' | 'overdue';

// Payment method
export type PaymentMethod = 'card' | 'cash' | 'check' | 'stripe' | 'insurance' | 'other';

// Claim status
export type ClaimStatus =
  | 'draft'
  | 'ready'
  | 'validated'
  | 'submitted'
  | 'accepted'
  | 'acknowledged'
  | 'rejected'
  | 'pending'
  | 'paid'
  | 'denied'
  | 'appeal_in_progress'
  | 'appealed'
  | 'void';

// Authorization status
export type AuthorizationStatus = 'active' | 'expired' | 'exhausted' | 'pending';

// Payer enrollment status
export type EnrollmentStatus = 'not_started' | 'pending' | 'active' | 'rejected';

export interface CptLine {
  code: string;
  units: number;
}

/** Disposition of a prior goal on a re-eval / recert. */
export type RecertGoalStatus = 'carryover' | 'met' | 'discontinued';

export interface EvalGoalEntry {
  goal_text: string;
  goal_type: GoalType;
  category: string;
  target_date: string;
  measurement_type: MeasurementType;
  baseline: number;         // numeric for sorting/charts
  target: number;           // numeric for sorting/charts
  baseline_value: string;   // human-readable: "ModA", "40", "7"
  target_value: string;     // human-readable: "SBA", "80", "3"
  instrument: string;       // for standardized_score: "PHQ-9", "Berg"
  pattern_id?: string;      // Which goal pattern was used
  components?: Record<string, any>;  // Component selections for pattern-based goals
  is_carried_over?: boolean;  // Carried from prior eval (reassessment/PR)
  /** What this recert decides for a carried-over goal. Absent = carried over (still active). */
  recert_status?: RecertGoalStatus;
  /** Due date the goal had before this recert moved it (shown as "was ..."). */
  prior_target_date?: string;
  goal_text_manual?: boolean; // User hand-edited goal_text — suppress pattern re-compose
}

export interface Practice {
  id: number;
  name: string;
  address: string;
  city: string;           // V2/V3: EDI-ready
  state: string;          // V2/V3: EDI-ready
  zip: string;            // V2/V3: EDI-ready
  phone: string;
  npi: string;
  tax_id: string;
  license_number: string;
  license_state: string;
  discipline: Discipline | 'MULTI';
  taxonomy_code: string;  // V2/V3: EDI-ready
}

export interface Client {
  id: number;
  first_name: string;
  last_name: string;
  dob: string;
  phone: string;
  email: string;
  additional_emails: string;                 // JSON array of ClientEmail — extra CC addresses for reminders/receipts
  address: string;
  city: string;                              // V2/V3: EDI-ready
  state: string;                             // V2/V3: EDI-ready
  zip: string;                               // V2/V3: EDI-ready
  gender: Gender;                            // V2/V3: EDI-ready
  mrn: string;                               // Medical record number (external)
  primary_dx_code: string;
  primary_dx_description: string;
  secondary_dx: string; // JSON array
  default_cpt_code: string;
  default_place_of_service: string;          // POS code pre-filled on new notes ('' = Office)
  default_modifiers: string;                 // JSON array of modifier codes pre-filled on new notes
  insurance_payer: string;
  insurance_member_id: string;
  insurance_group: string;
  insurance_payer_id: string;                // V2/V3: EDI payer ID
  subscriber_relationship: SubscriberRelationship; // V2/V3: EDI-ready
  subscriber_first_name: string;             // V2/V3: EDI-ready
  subscriber_last_name: string;              // V2/V3: EDI-ready
  subscriber_dob: string;                    // V2/V3: EDI-ready
  referring_physician: string;
  referring_npi: string;
  referring_physician_qualifier: ReferringQualifier; // CMS-1500 Box 17a
  referral_source: string;                   // V2/V3: Tracking
  referring_fax: string;                     // V4: Physician fax number
  fax?: string;                              // The client's own fax number (e.g. to fax them an intake packet)
  referring_physician_id: number | null;     // V4: FK to physicians table
  stripe_customer_id: string;                // V2: Stripe integration
  // CMS-1500 claim fields
  onset_date: string;                        // CMS-1500 Box 14
  onset_qualifier: OnsetQualifier;           // CMS-1500 Box 14 qualifier
  employment_related: YesNo;                 // CMS-1500 Box 10a
  auto_accident: YesNo;                      // CMS-1500 Box 10b
  auto_accident_state: string;               // CMS-1500 Box 10b state
  other_accident: YesNo;                     // CMS-1500 Box 10c
  claim_accept_assignment: YesNo;            // CMS-1500 Box 27
  patient_signature_source: SignatureSource;  // CMS-1500 Box 12
  insured_signature_source: SignatureSource;  // CMS-1500 Box 13
  prior_auth_number: string;                 // CMS-1500 Box 23
  additional_claim_info: string;             // CMS-1500 Box 19
  service_facility_name: string;             // CMS-1500 Box 32
  service_facility_npi: string;              // CMS-1500 Box 32a
  status: ClientStatus;
  discipline: Discipline;
  assigned_user_id: number | null;           // V4: Multi-provider
  // Appointment reminders (Messaging feature)
  send_appointment_reminders: boolean;       // per-client toggle (stored 0/1)
  reminder_channel: ReminderChannel;         // 'sms' | 'email' | 'both'
  sms_consent_at: string | null;             // TCPA consent timestamp, set when the toggle is enabled
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Goal {
  id: number;
  client_id: number;
  goal_text: string;
  goal_type: GoalType;
  category: string;
  status: GoalStatus;
  target_date: string;
  met_date: string;
  measurement_type: MeasurementType;         // What metric this goal tracks
  baseline: number;                          // numeric for sorting/charts
  target: number;                            // numeric for sorting/charts
  baseline_value: string;                    // human-readable: "ModA", "40", "7"
  target_value: string;                      // human-readable: "SBA", "80", "3"
  instrument: string;                        // for standardized_score: "PHQ-9", "Berg"
  pattern_id: string;                        // Which goal pattern was used (for re-editing)
  components_json: string;                   // Serialized component selections (for re-editing)
  created_by_user_id: number | null;         // V4: Multi-provider
  source_document_id: number | null;         // eval ID or note ID that established this goal
  source_document_type: string | null;       // 'eval' | 'progress_report' | null (null = pending)
  created_at: string;
  deleted_at: string | null;
}

export interface GoalProgressEntry {
  id: number;
  goal_id: number;
  client_id: number;
  recorded_date: string;
  measurement_type: string;
  value: string;
  numeric_value: number;
  instrument: string;
  source_type: 'eval' | 'progress_report' | 'recert' | 'discharge' | 'session';
  source_document_id: number;
}

/** A skill or task tracked over time beside the goals (e.g. an app exercise). */
export interface ProgressTask {
  id: number;
  client_id: number;
  name: string;
  position: number;
  entries: ProgressTaskEntry[];
}

/** What was done on a skill / task on one date. */
export interface ProgressTaskEntry {
  id: number;
  task_id: number;
  recorded_date: string;
  level: string;             // free text: "3", "Lvl 2", "Mod cues"
  accuracy: number | null;   // percent 0-100
  note: string;
}

/** A single goal's measured performance captured on a session note. */
export interface SessionGoalProgress {
  value: string;             // human-readable, e.g. "75%", "ModA", "4/5"
  numeric: number;           // numeric value for charting/sorting
  measurement_type: string;  // mirrors the goal's measurement_type at capture time
}

/** JSON shape stored in notes.goal_progress — keyed by goal id. */
export type SessionGoalProgressMap = Record<number, SessionGoalProgress>;

export interface Evaluation {
  id: number;
  client_id: number;
  eval_date: string;
  discipline: Discipline;
  content: string; // JSON blob
  signature_image: string;
  signature_typed: string;
  signed_at: string;
  created_by_user_id: number | null;         // V4: Multi-provider
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Text added to a SIGNED note afterwards. The signed note itself is never changed. */
/** One amendment of a signed note: it was opened, changed and signed again. */
export interface NoteAmendment {
  id: number;
  note_id: number;
  /** When the amendment was signed (ISO timestamp). */
  signed_at: string;
  /** Who signed the amendment. */
  signature_typed: string;
  reason: string;
  /** Plain-words lines, one per thing that changed. */
  changes: string[];
  /** When the version it replaced had been signed; that version is kept and can be opened. */
  previous_signed_at: string;
}

/** What signing an amendment of a note returned. */
export interface NoteAmendResult {
  note: Note;
  amendments: NoteAmendment[];
  /** Goals on the chart that followed an amended result in a progress report or discharge summary. */
  goals_changed: Array<{ goal_id: number; goal_text: string; from: string; to: string }>;
  /** Goals whose result was amended but which were left as they are, because they changed since or a later report covered them. */
  goals_left_alone: Array<{ goal_id: number; goal_text: string; status_now: string; why: 'changed_since' | 'later_report' }>;
}

export interface Note {
  id: number;
  client_id: number;
  date_of_service: string;
  time_in: string;
  time_out: string;
  units: number;
  cpt_code: string;
  cpt_codes: string; // JSON array of CptLine[]
  cpt_modifiers: string;                     // V2/V3: JSON array like ["GN", "59"]
  charge_amount: number;                     // V2/V3: Charge per service
  place_of_service: PlaceOfService;          // V2/V3: EDI-ready
  diagnosis_pointers: string;                // V2/V3: JSON array like [1] or [1,2]
  rendering_provider_npi: string;            // V2/V3: EDI-ready
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  goals_addressed: string; // JSON array of goal IDs
  goal_progress: string;   // JSON map { [goalId]: { value, numeric, measurement_type } } — per-session goal performance
  signature_image: string;
  signature_typed: string;
  signed_at: string;
  created_by_user_id: number | null;         // V4: Multi-provider
  // Contractor module fields
  entity_id: number | null;
  rate_override: number | null;
  rate_override_reason: string;
  // Frequency/duration structured data (for evals/progress reports)
  frequency_per_week: number | null;
  duration_weeks: number | null;
  frequency_notes: string;
  // Note type for compliance engine
  note_type: 'soap' | 'progress_report' | 'recertification' | 'discharge' | 'non_billing' | 'evaluation';
  patient_name: string;
  progress_report_data: string;          // JSON ProgressReportData
  discharge_data: string;                // JSON DischargeData
  // Contractor eval template fields (v60)
  medical_history?: string;
  interventions_provided?: string;
  // Contractor eval template fields (v65)
  long_term_goals?: string;
  short_term_goals?: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  cms1500_generated_at: string | null;
  /** 1 when the visit is on a claim, or on a claim form made after the note was signed. Read with the note. */
  on_claim_form?: number;
  /** When a claim form was made from this note before it was signed. That form does not count. */
  early_claim_form?: string | null;
  // Who pays for this visit (v86). Private-pay notes are never offered for the insurance claim.
  payer_type?: PayerType | null;
  abn_on_file?: number | boolean;            // Signed ABN (CMS-R-131) on file for this private-pay visit
  abn_date?: string | null;                  // Date the patient signed it (YYYY-MM-DD)
  // Joined fields
  entity_name?: string;
}

/**
 * A note enriched with the joined name of its subject + a source_type discriminator.
 * Returned by `notes:listAll`. Lets cross-cutting views (DocumentationPage, Dashboard
 * stats) render BOTH client notes and contractor notes through a single shape without
 * doing per-row lookups for the patient/entity name.
 */
export interface UnifiedNote extends Note {
  /** Discriminator: 'client' for regular notes, 'contractor' for entity/patient notes. */
  source_type: 'client' | 'contractor';
  /** For client notes — joined from clients.first_name. */
  client_first_name?: string | null;
  /** For client notes — joined from clients.last_name. */
  client_last_name?: string | null;
  /** For contractor notes — joined from contractor_patients.name. */
  contractor_patient_name?: string | null;
  /** For contractor notes — joined from contracted_entities.name. Inherited from Note. */
}

export interface Appointment {
  id: number;
  client_id: number;
  scheduled_date: string;
  scheduled_time: string;
  duration_minutes: number;
  status: AppointmentStatus;
  note_id: number | null;
  user_id: number | null;                    // V4: Multi-provider
  cancelled_at: string | null;               // V2/V3: Cancellation tracking
  cancellation_reason: string;               // V2/V3: Cancellation tracking
  late_cancel: boolean;                      // V2/V3: Cancellation tracking
  // Appointment reminders (Messaging feature) — engine-managed, read by the calendar glyph
  reminder_status: ReminderStatus;           // none | sent | confirmed | cancelled | failed
  reminder_sent_at: string | null;           // ISO timestamp when the reminder went out
  reminder_message_sid: string | null;       // provider message id (status polling + reply correlation)
  reminder_responded_at: string | null;      // ISO timestamp when the client replied
  meeting_link: string | null;               // Optional telehealth / video-visit link for this appointment
  /** Set when this visit came from a connected calendar (external_events.id). */
  external_event_id?: number | null;
  // Contractor module fields
  entity_id: number | null;
  entity_rate: number | null;
  rate_override_reason: string;
  patient_name: string;
  visit_type: VisitType;
  session_type: SessionType;
  service_modality: string;                  // e.g. "Speech/Language", "Swallow" — appears on contract invoices
  location_note?: string;                    // Short "where" note (city and/or zip) shown on the calendar
  location_color?: number | null;            // Joined from location_tags: this place's colour slot on the calendar
  // Who pays for this visit (v86); the note written from it starts with the same answer.
  payer_type?: PayerType | null;
  abn_on_file?: number | boolean;
  abn_date?: string | null;
  client_insurance_payer?: string | null;    // Joined from clients: lets the calendar tag a private-pay visit of an insured patient
  evaluation_id: number | null;
  contract_invoice_id: number | null;
  created_at: string;
  deleted_at: string | null;
  // Joined fields
  first_name?: string;
  last_name?: string;
  client_discipline?: Discipline;
  entity_name?: string;
  entity_requires_notes?: number;
  entity_is_w2?: number;        // 1 = the agency is a W-2 job (never invoiced)
  contractor_patient_id?: number | null;
  contractor_patient_name?: string;
}

export interface NoteBankEntry {
  id: number;
  discipline: Discipline | 'ALL';
  category: string;
  section: SOAPSection | 'rehab_potential';
  phrase: string;
  is_default: boolean;
  is_favorite: boolean;
  created_at: string;
}

export interface PatternOverride {
  id: number;
  pattern_id: string;
  component_key: string;
  custom_options: string[];    // User-added options (JSON in DB)
  removed_options: string[];   // Default options hidden by user (JSON in DB)
}

export interface CustomPattern {
  id: number;
  discipline: Discipline;
  category: string;
  label: string;
  icon: string;
  measurement_type: MeasurementType;
  chips_json: string;          // JSON array of string[]
  created_at: string;
  deleted_at: string | null;
}

// Client Document types
export type ClientDocumentCategory =
  | 'signed_poc'           // Signed Plan of Care
  | 'recertification'      // Signed Recertification
  | 'physician_order'      // Orders, Rx, Referrals — all "MD says go"
  | 'prior_authorization'  // Auth letters from insurance
  | 'intake_form'          // Intake / consent forms
  | 'correspondence'       // Letters, fax confirmations, misc
  | 'discharge_summary'    // Discharge documentation
  | 'good_faith_estimate'  // Good Faith Estimate (No Surprises Act)
  | 'other';               // Catch-all

export const CLIENT_DOCUMENT_CATEGORY_LABELS: Record<ClientDocumentCategory, string> = {
  signed_poc: 'Signed Plan of Care',
  recertification: 'Recertification',
  physician_order: 'Orders / Referrals',
  prior_authorization: 'Prior Authorization',
  intake_form: 'Intake / Consent Forms',
  correspondence: 'Correspondence',
  discharge_summary: 'Discharge Summary',
  good_faith_estimate: 'Good Faith Estimate',
  other: 'Other',
};

/** A stored PDF the built-in viewer can open: chart document, contract-partner document, vault, or intake form. */
export interface PdfDocRef {
  kind: 'client' | 'entity' | 'vault' | 'intakeTemplate';
  id: number;
}

export interface ClientDocument {
  id: number;
  client_id: number;
  filename: string;
  original_name: string;
  file_type: string;
  file_size: number;
  category: ClientDocumentCategory;
  notes: string;
  // Certification/order tracking fields
  certification_period_start: string;
  certification_period_end: string;
  received_date: string;
  sent_date: string;
  physician_name: string;
  fax_confirmation_id: string;
  /** Set when this is an edited copy made in the PDF editor: the original document's id. */
  edited_from_id?: number | null;
  // Standard fields
  created_at: string;
  deleted_at: string | null;
}

// Superbill types
export interface SuperbillGenerateRequest {
  clientId: number;
  noteIds: number[];
  practiceInfo?: Partial<Practice>;
}

export interface SuperbillSaveRequest {
  base64Pdf: string;
  filename: string;
}

export interface SuperbillBulkRequest {
  clientId: number;
  startDate: string;
  endDate: string;
}

export interface SuperbillResult {
  base64Pdf: string;
  filename: string;
}

export interface PinSetupResult {
  success: boolean;
  error?: string;
}

// Dashboard Workspace types
export interface DashboardNote {
  id: number;
  content: string;
  updated_at: string;
  created_at: string;
}

export interface DashboardTodo {
  id: number;
  text: string;
  completed: number; // 0 or 1
  position: number;
  priority: number; // 0 or 1
  created_at: string;
  updated_at: string;
}

export interface CalendarBlock {
  id: number;
  title: string;
  scheduled_date: string;
  scheduled_time: string;
  duration_minutes: number;
  source_todo_id: number | null;
  completed: number; // 0 or 1
  created_at: string;
  /** Optional video link (a staff meeting on Meet). */
  meeting_link?: string | null;
  /** Set when this event came from a connected calendar (external_events.id). */
  external_event_id?: number | null;
}

// ── Calendar import (read-only) ──

export interface CalendarGuest {
  email: string;
  name: string;
}

/** An event read from a connected calendar that is waiting for the user, drawn as a dashed card. */
export interface CalendarPendingEvent {
  id: number;
  start_date: string;
  start_time: string;
  duration_minutes: number;
  title: string;
  location: string;
  meeting_link: string | null;
  guests: CalendarGuest[];
  overlap: number;
  suggested_appointment_id: number | null;
}

export interface CalendarReviewRow extends CalendarPendingEvent {
  calendar_id: number;
  state: 'pending' | 'visit';
  appointment_id: number | null;
  auto_linked: number;
  first_name: string | null;
  last_name: string | null;
  overlaps: number;
}

export interface CalendarEventDetail extends CalendarPendingEvent {
  state: string;
  appointment_id: number | null;
  block_id: number | null;
  cancelled: number;
  suggestions: Array<{ id: number; name: string; why: 'email' | 'name'; status: string }>;
  sameTime: Appointment | null;
  overlaps: Appointment[];
}

export interface CalendarSyncSummary {
  seen: number;
  added: number;
  autoVisits: number;
  linkedExisting: number;
  updated: number;
  cancelled: number;
  newPending: number;
  newOverlaps: number;
}

export interface CalendarSyncStatus {
  connected: boolean;
  calendarName: string;
  urlMasked: string;
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  notify: boolean;
  reviewCount: number;
}

export interface QuickLink {
  id: number;
  title: string;
  url: string;
  position: number;
  created_at: string;
}

export type AppTier = 'unlicensed' | 'basic' | 'pro';

/**
 * Where "Buy PocketChart" buttons send people. The website, not a checkout link: the site's
 * buy button can be re-pointed at any time without shipping an app update.
 */
export const PURCHASE_URL = 'https://pocketchart.app';

export interface LicenseStatus {
  tier: AppTier;
  licenseKey: string | null;
  activatedAt: string | null;
  subscriptionStatus: 'active' | 'expired' | 'cancelled' | null;
  subscriptionExpiresAt: string | null;
  lastValidatedAt: string | null;
  // Trial fields
  trialActive: boolean;
  trialExpired: boolean;
  trialDaysRemaining: number;
}

export interface LicenseActivateResult {
  success: boolean;
  tier: AppTier;
  error?: string;
}

// Modalities offered for contract appointments. Stored as the display string itself
// so custom values from the "Other" picker round-trip cleanly. Empty string means unset.
export const APPOINTMENT_SERVICE_MODALITIES = [
  'Speech/Language',
  'Swallow',
  'Cognitive-Communication',
  'Voice',
] as const;

// ── Contractor Module Types ──

export interface ContractorPatient {
  id: number;
  entity_id: number;
  name: string;
  phone: string;
  address: string;
  dob: string;
  mrn: string;        // Medical record number (external)
  notes: string;
  /** This patient's own CPT code: pre-fills their notes and wins over the agency's code. */
  default_cpt_code?: string;
  created_at: string;
  deleted_at: string | null;
}

/**
 * A contractor patient enriched for the cross-cutting roster view (ClientsPage's
 * "Contract Patients" tab). Adds the joined entity name and computed appointment
 * stats so the table can render in one query without per-row lookups.
 */
export interface ContractorPatientRow extends ContractorPatient {
  /** Joined from contracted_entities.name. */
  entity_name: string | null;
  /** YYYY-MM-DD of the most recent COMPLETED appointment (null if never seen). */
  last_visit_date: string | null;
  /** Count of appointments with status='completed'. Excludes scheduled/cancelled/no-show. */
  visit_count: number;
  /** Count of future appointments still status='scheduled'. */
  upcoming_count: number;
}

export type BillingCycle = 'weekly' | 'biweekly' | 'monthly' | 'custom';

export interface ContractedEntity {
  id: number;
  name: string;
  contact_name: string;       // first name (used as the {contact} greeting in emails)
  contact_last_name: string;  // last name (stored for records; not sent in emails)
  contact_email: string;
  contact_phone: string;
  additional_emails: string;  // JSON array of ClientEmail — extra CC addresses on invoice emails
  billing_address_street: string;
  billing_address_city: string;
  billing_address_state: string;
  billing_address_zip: string;
  default_note_type: 'soap' | 'evaluation' | 'progress_report';
  notes: string;
  requires_notes: number;   // 1 = therapists document in PocketChart; 0 = external
  is_w2?: number;           // 1 = W-2 job: visits are tracked and counted, never invoiced (pay comes through payroll)
  goals_on_every_note?: number; // 1 = every eval goal prints on every session note, addressed or not
  default_cpt_code?: string;    // contract-required CPT; auto-fills contract notes + invoice lines
  billing_cycle: BillingCycle;
  billing_day: number;      // day-of-month (1–28) for monthly; day-of-week (0–6) for weekly
  invoice_columns: string | null;  // JSON array of InvoiceColumnKey; null = use defaults
  baa_on_file: number;             // 1 = BAA signed with this agency; gates emailing clinical docs
  baa_signed_date: string | null;  // YYYY-MM-DD, optional
  cancellation_fee: number | null; // flat $ billed for a cancelled visit; null = $0 / not billable
  no_show_fee: number | null;      // flat $ billed for a no-show visit; null = $0 / not billable
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

// ── Per-contract invoice template ──
// Each contracted entity can pick which columns appear on its invoice line items
// (both in the editor and on the rendered PDF). Stored as JSON array on
// contracted_entities.invoice_columns. When null, ENTITY_INVOICE_DEFAULT_COLUMNS apply.

export type InvoiceColumnKey =
  | 'patient_name'
  | 'mrn'
  | 'cpt_code'
  | 'dx_code'
  | 'service_date'
  | 'service_time'
  | 'service_type'
  | 'description'
  | 'units'
  | 'rate';
// Note: 'amount' is always shown — every invoice has line totals.

export interface InvoiceColumnDef {
  key: InvoiceColumnKey;
  label: string;       // header label on the PDF + editor
  shortLabel?: string; // for tight editor headers
  editable: boolean;   // false = derived from appointment/client/note
  helpText?: string;   // shown in the checkbox row
}

export const INVOICE_COLUMNS: Record<InvoiceColumnKey, InvoiceColumnDef> = {
  patient_name:  { key: 'patient_name',  label: 'Patient',     editable: false, helpText: 'Auto-filled from appointment' },
  mrn:           { key: 'mrn',           label: 'MRN',         editable: false, helpText: 'From patient record' },
  cpt_code:      { key: 'cpt_code',      label: 'CPT',         editable: true },
  dx_code:       { key: 'dx_code',       label: 'DX',          editable: true,  helpText: 'Auto-filled from note or client; editable' },
  service_date:  { key: 'service_date',  label: 'Date',        editable: false, helpText: 'Date of service' },
  service_time:  { key: 'service_time',  label: 'Time',        editable: false, helpText: 'Time of service from appointment' },
  service_type:  { key: 'service_type',  label: 'Service',     editable: false, helpText: 'Treatment / Evaluation from appointment' },
  description:   { key: 'description',   label: 'Description', editable: true },
  units:         { key: 'units',         label: 'Units',       shortLabel: 'Un.', editable: true },
  rate:          { key: 'rate',          label: 'Rate',        editable: true },
};

// Replicates the historical entity-invoice layout: Patient | Service | Date | Rate | Amount.
export const ENTITY_INVOICE_DEFAULT_COLUMNS: InvoiceColumnKey[] = [
  'patient_name',
  'service_type',
  'service_date',
  'rate',
];

// Client-invoice layout: Date | Description | CPT | Units | Rate | Amount.
// Date of service leads so a multi-visit invoice reads as a list of sessions.
export const CLIENT_INVOICE_DEFAULT_COLUMNS: InvoiceColumnKey[] = [
  'service_date',
  'description',
  'cpt_code',
  'units',
  'rate',
];

export function parseInvoiceColumns(
  raw: string | null | undefined,
  fallback: InvoiceColumnKey[],
): InvoiceColumnKey[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const valid = parsed.filter((k): k is InvoiceColumnKey => typeof k === 'string' && k in INVOICE_COLUMNS);
    return valid.length ? valid : fallback;
  } catch {
    return fallback;
  }
}

/** Columns for an agency invoice. If the agency has a required CPT and its column template was
 *  never customized, add a CPT column (after Date) so the code actually shows on the invoice. */
export function entityInvoiceColumns(
  entity?: { invoice_columns?: string | null; default_cpt_code?: string | null } | null,
): InvoiceColumnKey[] {
  const cols = parseInvoiceColumns(entity?.invoice_columns ?? null, ENTITY_INVOICE_DEFAULT_COLUMNS);
  if (!entity?.invoice_columns && (entity?.default_cpt_code || '').trim() && !cols.includes('cpt_code')) {
    const out = [...cols];
    const at = out.indexOf('service_date');
    out.splice(at >= 0 ? at + 1 : out.length, 0, 'cpt_code');
    return out;
  }
  return cols;
}

export type EntityFeeUnit = 'per_visit' | 'per_hour' | 'per_unit';

export interface EntityFeeSchedule {
  id: number;
  entity_id: number;
  service_type: string;
  cpt_code: string;
  description: string;
  default_rate: number;
  unit: EntityFeeUnit;
  effective_date: string;
  notes: string;
  created_at: string;
  deleted_at: string | null;
}

export type EntityDocumentCategory = 'contract' | 'credentialing' | 'w9' | 'route_sheet' | 'other';

export interface EntityDocument {
  id: number;
  entity_id: number;
  filename: string;
  original_name: string;
  file_path: string;
  category: EntityDocumentCategory;
  expiration_date: string | null;
  notes: string;
  appointment_id: number | null;  // set for per-visit docs (route sheets); NULL = entity-level
  uploaded_at: string;
  deleted_at: string | null;
}

// ── Professional Vault Types ──

export type VaultDocumentType =
  | 'state_license'
  | 'malpractice_insurance'
  | 'asha_certification'
  | 'npi_confirmation'
  | 'tb_test'
  | 'flu_shot'
  | 'cpr_certification'
  | 'drivers_license'
  | 'auto_insurance'
  | 'resume_cv'
  | 'w9'
  | 'business_license'
  | 'dei_training'
  | 'hipaa_training'
  | 'background_check'
  | 'cloud_baa'        // Cloud Storage Business Associate Agreement
  | 'other';

// ── Cloud Detection Types ──

export type CloudProvider = 'google_drive' | 'dropbox' | 'onedrive' | 'icloud';

export interface CloudDetectionResult {
  isCloudSynced: boolean;
  provider: CloudProvider | null;
  providerDisplayName: string | null;
  baaUrl: string | null;
  baaAvailable: boolean;
}

export interface SetDataPathResult {
  newPath: string;
  cloud: CloudDetectionResult;
}

export interface VaultDocument {
  id: number;
  document_type: VaultDocumentType;
  custom_label: string | null;
  filename: string;
  original_name: string;
  file_path: string;
  issue_date: string | null;
  expiration_date: string | null;
  reminder_days_before: number;
  notes: string;
  uploaded_at: string;
  updated_at: string;
  deleted_at: string | null;
}

// ── Compliance Engine Types ──

export type CompliancePreset = 'medicare' | 'custom' | 'none';
export type RecertSignatureStatus = 'not_sent' | 'sent' | 'received';

export interface ComplianceTracking {
  id: number;
  client_id: number;
  tracking_enabled: boolean;
  compliance_preset: CompliancePreset;
  progress_visit_threshold: number;
  progress_day_threshold: number;
  recert_day_threshold: number;
  visits_since_last_progress: number;
  last_progress_date: string | null;
  last_recert_date: string | null;
  next_progress_due: string | null;
  next_recert_due: string | null;
  recert_md_signature_received: boolean;
  recert_md_signature_status: RecertSignatureStatus;
  recert_md_signature_sent_at: string | null;
  recert_eval_cleared: boolean;
  physician_order_required: boolean;
  physician_order_expiration: string | null;
  physician_order_document_id: number | null;
  created_at: string;
  updated_at: string;
}

/** A client whose recertification is coming due (Documentation Queue). */
export interface RecertDueRow {
  client_id: number;
  first_name: string;
  last_name: string;
  next_recert_due: string;
  last_recert_date: string | null;
  /** Where the current cert period stands with the physician (not_sent | sent | received). */
  recert_md_signature_status?: RecertSignatureStatus | null;
  recert_md_signature_sent_at?: string | null;
}

// ── Staged Goals & Progress Report Types ──

export interface StagedGoal {
  id: number;
  client_id: number;
  goal_text: string;
  goal_type: GoalType;
  category: string;
  rationale: string;
  flagged_at: string;
  flagged_from_note_id: number | null;
  status: StagedGoalStatus;
  promoted_at: string | null;
  promoted_in_note_id: number | null;
  promoted_to_goal_id: number | null;
  dismissed_at: string | null;
  dismiss_reason: string;
  created_at: string;
  deleted_at: string | null;
}

export interface ProgressReportGoal {
  id: number;
  note_id: number;
  goal_id: number;
  status_at_report: ProgressReportGoalStatus;
  performance_data: string;
  clinical_notes: string;
  goal_text_snapshot: string;
  measurement_type: MeasurementType;
  current_value: string;
  current_numeric: number;
  baseline_value_snapshot: string;
  target_value_snapshot: string;
  baseline_snapshot: number;
  target_snapshot: number;
  is_new_goal: boolean;
  is_staged_promotion: boolean;
  staged_goal_id: number | null;
  created_at: string;
  deleted_at: string | null;
}

export interface ProgressReportData {
  clinical_summary: string;
  continued_treatment_justification: string;
  frequency_per_week: number | null;
  duration_weeks: number | null;
  plan_of_care_update: string;
  report_period_start: string;
  report_period_end: string;
  visits_in_period: number;
}

// ── Discharge Summary Types ──

export type NoteMode = 'soap' | 'progress_report' | 'discharge';

export type DischargeReason =
  | 'goals_met'
  | 'patient_choice'
  | 'non_compliance'
  | 'moved'
  | 'physician_order'
  | 'auth_exhausted'
  | 'referred_out'
  | 'medical_change'
  | 'other';

export const DISCHARGE_REASON_LABELS: Record<DischargeReason, string> = {
  goals_met: 'Goals met / max benefit reached',
  patient_choice: 'Patient choice',
  non_compliance: 'Non-compliance / attendance',
  moved: 'Moved / relocated',
  physician_order: 'Physician order to discharge',
  auth_exhausted: 'Authorization / insurance exhausted',
  referred_out: 'Referred to another provider',
  medical_change: 'Medical status change',
  other: 'Other',
};

export type DischargeGoalStatus = 'met' | 'partially_met' | 'not_met' | 'discontinued' | 'deferred';

export const DISCHARGE_GOAL_STATUS_LABELS: Record<DischargeGoalStatus, string> = {
  met: 'Met',
  partially_met: 'Partially Met',
  not_met: 'Not Met',
  discontinued: 'Discontinued',
  deferred: 'Deferred (referred out)',
};

export type DischargeRecommendation =
  | 'home_program'
  | 'caregiver_training'
  | 'referral'
  | 'return_to_therapy'
  | 'follow_up_physician'
  | 'equipment';

export const DISCHARGE_RECOMMENDATION_LABELS: Record<DischargeRecommendation, string> = {
  home_program: 'Home exercise program / home program provided',
  caregiver_training: 'Caregiver / family training completed',
  referral: 'Referral to another provider',
  return_to_therapy: 'Return to therapy if condition changes',
  follow_up_physician: 'Follow up with physician',
  equipment: 'Equipment recommendations',
};

export interface DischargeData {
  discharge_reason: DischargeReason;
  discharge_reason_detail: string;
  start_of_care: string;
  discharge_date: string;
  total_visits: number;
  frequency_per_week: number | null;
  duration_weeks: number | null;
  frequency_notes: string;
  primary_dx: string;
  discipline: string;
  prior_level_of_function: string;
  current_level_of_function: string;
  recommendations: DischargeRecommendation[];
  referral_to: string;
  return_to_therapy_if: string;
  equipment_details: string;
  additional_recommendations: string;
  is_standalone: boolean;
}

/** Final status for a single goal on a contract discharge. Contract patients have no
 *  cross-session chart goals, so the status attaches to the free-text LTG/STG entries
 *  typed on the note itself (matched by text + type). */
export interface ContractDischargeGoalStatus {
  text: string;
  goal_type: 'LTG' | 'STG';
  status: DischargeGoalStatus;
}

/** Discharge summary payload for a CONTRACTOR note (stored in notes.discharge_data as JSON).
 *  A self-contained variant of DischargeData: no chart-goal machinery, plus a narrative and
 *  per-goal statuses scored against the note's own LTG/STG list. */
export interface ContractDischargeData {
  discharge_reason: DischargeReason;
  discharge_reason_detail: string;
  start_of_care: string;
  discharge_date: string;
  total_visits: number;
  frequency_per_week: number | null;
  duration_weeks: number | null;
  primary_dx: string;
  discipline: string;
  discharge_summary: string;
  goal_statuses: ContractDischargeGoalStatus[];
  recommendations: DischargeRecommendation[];
  referral_to: string;
  return_to_therapy_if: string;
  equipment_details: string;
  additional_recommendations: string;
}

export interface EpisodeSummary {
  start_of_care: string | null;
  total_visits: number;
  frequency_per_week: number | null;
  duration_weeks: number | null;
  frequency_notes: string;
  primary_dx_code: string;
  primary_dx_description: string;
  discipline: string;
}

// ── Mileage Types ──

export interface MileageEntry {
  id: number;
  date: string;
  appointment_id: number | null;
  client_id: number | null;
  entity_id: number | null;
  origin_address: string;
  destination_address: string;
  miles: number;
  reimbursement_rate: number | null;
  reimbursement_amount: number | null;
  is_reimbursable: boolean;
  notes: string;
  created_at: string;
  deleted_at: string | null;
  // Joined fields
  client_name?: string;
  entity_name?: string;
}

// ── CMS-1500 Readiness Types ──

export interface CMS1500ReadinessCheck {
  field: string;
  label: string;
  status: 'pass' | 'fail' | 'warn';
  message?: string;
}

export interface CMS1500Readiness {
  ready: boolean;
  checks: CMS1500ReadinessCheck[];
  passCount: number;
  failCount: number;
  warnCount: number;
}

// ── CMS-1500 Bulk Generation Types ──

export interface CMS1500UnbilledNote {
  id: number;
  date_of_service: string;
  cpt_code: string;
  cpt_codes: string;
  cpt_modifiers?: string;
  units?: number;
  charge_amount: number;
  signed_at: string;
  time_in?: string | null;
  abn_on_file?: number | boolean;
  abn_date?: string | null;
}

export interface CMS1500UnbilledClient {
  id: number;
  first_name: string;
  last_name: string;
  insurance_payer: string;
  insurance_member_id: string;
  primary_dx_code: string;
  unbilledNoteCount: number;
  unbilledNotes: CMS1500UnbilledNote[];
  /** Signed private-pay notes of this patient: shown for reference, never offered for the claim. */
  privatePayNotes?: CMS1500UnbilledNote[];
}

export interface CMS1500BulkRequest {
  entries: Array<{ clientId: number; noteIds: number[] }>;
  outputMode: 'combined' | 'separate';
}

export interface CMS1500BulkResult {
  pdfs: Array<{ base64Pdf: string; filename: string; clientId: number }>;
  notesMarked: number[];
}

// ── Communication Log Types ──

export type CommunicationType = 'phone' | 'email' | 'fax' | 'in_person' | 'other';
export type CommunicationDirection = 'outgoing' | 'incoming';

export interface CommunicationLogEntry {
  id: number;
  client_id: number;
  entity_id: number | null;
  communication_date: string;
  type: CommunicationType;
  direction: CommunicationDirection;
  contact_name: string;
  summary: string;
  created_at: string;
  deleted_at: string | null;
  /** Set when the entry is a physician-signature follow-up for a specific evaluation. */
  eval_id?: number | null;
  /** The plan's reference number for a call to the insurance. */
  reference_number?: string;
  /** 'insurance' for calls to the plan (listed under Coverage too). */
  about?: string;
}

// ── Physician signature tracking (per evaluation) ──
export interface SignatureFaxAttempt {
  id: number;
  sent_at: string | null;
  created_at: string;
  fax_number: string;
  physician_name: string | null;
  status: string;
  pages: number;
  error_message: string;
  fax_provider: string;
  /** When an inbound fax (the signed copy) was linked back to this send. */
  received_back_at: string | null;
}

export interface SignatureLog {
  eval: {
    id: number;
    client_id: number;
    client_name: string;
    eval_date: string;
    eval_type: string;
    signed_at: string | null;
    signature_typed: string;
  };
  physician: { name: string; npi: string; fax: string } | null;
  faxAttempts: SignatureFaxAttempt[];
  followups: CommunicationLogEntry[];
  /** compliance_tracking.recert_md_signature_status for the client, if tracking is on. */
  complianceStatus: string | null;
}

export interface SignatureFollowupInput {
  evalId: number;
  clientId: number;
  communication_date?: string;
  type: CommunicationType;
  contact_name?: string;
  summary: string;
}

// ── Physician Directory Types ──

export interface Physician {
  id: number;
  name: string;
  npi: string;
  fax_number: string;
  phone: string;
  specialty: string;
  clinic_name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  notes: string;
  is_favorite: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

// ── Fax Types ──

export type FaxDirection = 'inbound' | 'outbound';
export type FaxStatus = 'queued' | 'sending' | 'sent' | 'delivered' | 'failed' | 'received' | 'matched' | 'unmatched';
export type FaxMatchConfidence = 'exact' | 'name' | 'partial' | 'unmatched' | 'ambiguous' | '';

export type FaxProviderType = 'srfax' | 'faxage' | 'phaxio';

export interface ClearinghousePayer {
  payerId: string;
  payerName: string;
  state: string;
  /** 'yes', 'no', or 'enrollment' when the practice has to enroll first. */
  claims: string;
  /** The same, for electronic payment reports (ERA). */
  payments: string;
}

export type ReviewPromptAction = 'review_site' | 'feedback' | 'dismissed' | 'remind_later';

export interface FaxLogEntry {
  id: number;
  direction: FaxDirection;
  client_id: number | null;
  physician_id: number | null;
  fax_number: string;
  document_id: number | null;
  eval_id: number | null;
  note_id: number | null;
  linked_outbound_fax_id: number | null;
  srfax_id: string;
  provider_fax_id: string;
  fax_provider: string;
  status: FaxStatus;
  pages: number;
  sent_at: string | null;
  received_at: string | null;
  matched_confidence: FaxMatchConfidence;
  error_message: string;
  created_at: string;
  // Joined fields for display
  client_name?: string;
  physician_name?: string;
  document_name?: string;
}

/** An outbound fax (eval/note awaiting MD signature) that an inbound fax might be the signed copy of. */
export interface InboundFaxCandidate {
  outboundFaxId: number;
  clientId: number;
  clientName: string;
  evalId: number | null;
  noteId: number | null;
  /** e.g. "Initial evaluation (Aug 13, 2026)" */
  label: string;
  sentAt: string | null;
  physicianName: string | null;
  suggestedCategory: ClientDocumentCategory;
  suggestedCategoryLabel: string;
}

/** An unfiled inbound fax plus the outbound sends it plausibly answers. */
/** What the practice fills in on Medicare's ABN (CMS-R-131). Options and signature stay blank. */
export interface AbnInput {
  service: string;
  reason: string;
  cost: string;
  /** Optional chart number. Never the Medicare or Social Security number. */
  idNumber?: string;
  additionalInfo?: string;
}

/** One outbound fax as the dashboard's "Faxes out" card shows it. */
export interface TrackedFax {
  id: number;
  client_id: number | null;
  physician_id: number | null;
  fax_number: string;
  status: string;
  pages: number;
  error_message: string;
  sent_at: string | null;
  created_at: string;
  eval_id: number | null;
  note_id: number | null;
  document_id: number | null;
  return_expected: number;
  returned_at: string | null;
  return_note: string;
  sent_label: string;
  abn_included: number;
  client_name: string;
  physician_name: string | null;
  document_name: string | null;
  eval_type: string | null;
  note_type: string | null;
  /** When a returned fax was filed to the chart and linked to this send. */
  received_back_at: string | null;
  /** How many times this same document was sent again to the same number afterwards. */
  resent: number;
}

export interface InboundFaxSuggestion {
  faxLogId: number;
  providerFaxId: string;
  fromFaxNumber: string;
  physicianName: string | null;
  receivedAt: string | null;
  pages: number;
  candidates: InboundFaxCandidate[];
}

export interface FaxTrackingEntry {
  id: number;
  eval_id: number | null;
  note_id: number | null;
  document_id: number | null;
  status: FaxStatus;
  sent_at: string | null;
  has_received_back: number;
}

// ── Intake Form Types ──

export interface IntakeFormSection {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
  sort_order: number;
}

export interface IntakeFormTemplate {
  id: number;
  name: string;
  slug: string;
  description: string;
  sections: IntakeFormSection[];
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  /** Set for a practice's own uploaded blank PDF (sent as is, no sections). Empty for built-in text forms. */
  pdf_filename?: string;
  pdf_page_count?: number;
  /** Uploaded PDFs: its fill-in boxes (null = not looked at yet; [] = none). */
  pdf_fields?: import('./intakeAutofill').PdfFieldInfo[] | null;
  /** Box name -> chart field. Used only once the practice has confirmed it. */
  pdf_field_map?: import('./intakeAutofill').PdfFieldMap;
  pdf_map_confirmed?: boolean;
}

export type IntakeTemplateSlug =
  | 'patient_information'
  | 'consent_to_treat'
  | 'hipaa_notice'
  | 'financial_agreement'
  | 'release_of_information'
  | 'assignment_of_benefits'
  | 'policies_procedures';

// ── Waitlist Types ──

export interface WaitlistEntry {
  id: number;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  discipline: string;
  referral_source: string;
  entity_id: number | null;
  notes: string;
  status: WaitlistStatus;
  priority: number;
  last_contacted: string | null;
  converted_client_id: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface WaitlistContactLogEntry {
  id: number;
  waitlist_id: number;
  contacted_at: string;
  note: string;
  created_at: string;
  deleted_at: string | null;
}

// ── Dashboard Types ──

export interface IncompleteChart {
  clientId: number;
  clientName: string;
  missingFields: string[];
}

export interface BasicAlerts {
  unsignedNotes: UnsignedNote[];
  complianceAlerts: ComplianceAlert[];
  expiringOrders: { client_id: number; client_name: string; physician_order_expiration: string }[];
  authorizationAlerts: (Authorization & { client_name: string })[];
  incompleteCharts: IncompleteChart[];
}

export interface AnalyticsData {
  revenueByMonth: { month: string; invoiced: number; collected: number }[];
  clientGrowth: { month: string; newClients: number }[];
  sessionsVolume: { month: string; sessions: number }[];
  collectionRate: number;
  avgRevenuePerSession: number;
  stats: {
    outstanding: number;
    paidThisMonth: number;
    draftCount: number;
    overdueCount: number;
  };
}

export interface DashboardOverview {
  todayAppointments: Appointment[];
  complianceAlerts: ComplianceAlert[];
  unsignedNotes: UnsignedNote[];
  expiringCredentials: VaultDocument[];
  expiringOrders: ComplianceTracking[];
  authorizationAlerts: Authorization[];
  outstandingInvoices: Invoice[];
}

export interface ComplianceAlert {
  client_id: number;
  client_name: string;
  alert_type: 'progress_due' | 'progress_overdue' | 'recert_due' | 'recert_overdue';
  detail: string;
  visits_count?: number;
  threshold?: number;
}

export interface UnsignedNote {
  id: number;
  client_id: number;
  client_name: string;
  date_of_service: string;
  created_at: string;
}

// ── Year-End Tax Summary Types ──

export interface YearEndSummary {
  revenueByEntity: { entity_id: number; entity_name: string; total: number }[];
  revenuePrivatePay: number;
  totalMileage: number;
  reimbursedMileage: number;
  deductibleMileage: number;
  visitsByEntity: { entity_id: number; entity_name: string; count: number; is_w2?: number }[];
  /** Expected pay for visits at W-2 jobs (never invoiced), by agency. */
  w2PayByEntity: { entity_id: number; entity_name: string; total: number; count: number }[];
}

// V2 Billing Interfaces

/** A past private-pay session not on a live invoice (billing:unbilledSessions). Mirrors main/unbilledSessions.ts.
 *  source: 'signed' note, 'draft' (unsigned) note, or 'calendar' (appointment, no note). */
export interface UnbilledSession {
  key: string;
  date: string;
  time: string | null;
  source: 'signed' | 'draft' | 'calendar';
  note_id: number | null;
  appointment_id: number | null;
  appt_status: string | null;
  note_type: string | null;
  cpt_lines: Array<{ code: string; units: number }>;
  /** Who pays, as stored on the note (or the appointment when there is no note). NULL = follows the patient. */
  payer_type?: PayerType | null;
}

export interface FeeScheduleEntry {
  id: number;
  cpt_code: string;
  description: string;
  default_units: number;
  amount: number;
  effective_date: string;
  is_timed: number | null;   // 1 = timed (8-min rule), 0 = service-based, null = N/A (MFT)
  created_at: string;
  deleted_at: string | null;
}

export interface Invoice {
  id: number;
  client_id: number;
  entity_id: number | null;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  discount_amount: number;
  total_amount: number;
  status: InvoiceStatus;
  notes: string;
  stripe_invoice_id: string;
  stripe_payment_link_id: string;
  stripe_payment_link_url: string;
  emailed_at: string | null;   // ISO timestamp of last successful email send; null if never emailed
  emailed_to: string | null;   // recipient address of last successful email send
  service_period_start: string | null; // entity invoices: explicit service period start (YYYY-MM-DD); null → line-item span
  service_period_end: string | null;   // entity invoices: explicit service period end (YYYY-MM-DD)
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  // Joined fields
  entity_name?: string;
  cpt_summary?: string;
  // From invoices:list — span of service dates on the invoice + number of line items
  first_service_date?: string | null;
  last_service_date?: string | null;
  item_count?: number;
}

export interface InvoiceItem {
  id: number;
  invoice_id: number;
  note_id: number | null;
  appointment_id?: number | null;
  description: string;
  cpt_code: string;
  dx_code: string;
  service_date: string;
  units: number;
  unit_price: number;
  amount: number;
  created_at: string;
}

export interface Payment {
  id: number;
  client_id: number;
  invoice_id: number | null;
  payment_date: string;
  amount: number;
  payment_method: PaymentMethod;
  reference_number: string;
  stripe_payment_intent_id: string;
  notes: string;
  created_at: string;
  deleted_at: string | null;
}

// Payment ↔ invoice matching (payments:suggestMatches). Mirrors src/main/paymentMatching.ts.
export interface PaymentMatchPayment {
  id: number;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number: string;
  notes: string;
  invoice_id: number | null;
  is_csv: boolean;
}
export interface PaymentMatchInvoice {
  id: number;
  invoice_number: string;
  invoice_date: string;
  total_amount: number;
  status: string;
  first_service_date: string | null;
  last_service_date: string | null;
  session_count: number;
  applied: PaymentMatchPayment[];
  suggested_removals: number[];
}
export interface PaymentMatchSuggestions {
  unapplied: Array<PaymentMatchPayment & { suggested_invoice_id: number | null; match_reason: string }>;
  invoices: PaymentMatchInvoice[];
}

/** payments:planOldestFirst — preview of pouring payments into sessions oldest-first. Mirrors paymentMatching.ts. */
export interface OldestFirstPreview {
  billed: number;
  collected: number;
  owed: number;
  credit: number;
  sessions: Array<{ item_id: number; invoice_id: number; service_date: string; cpt_code: string; amount: number; paid: number; state: 'paid' | 'partial' | 'unpaid' }>;
  invoices: Array<{
    id: number; invoice_date: string; total_amount: number;
    first_service_date: string | null; last_service_date: string | null; session_count: number;
    paid_before: number; paid_after: number; status_before: string; status_after: 'paid' | 'partial' | 'unpaid';
  }>;
  duplicate_dates: Array<{ date: string; invoice_ids: number[] }>;
  splits: number;
  changes: number;
}

// Revenue Pipeline Types

export interface PipelineData {
  needsNote: Array<{
    appointment_id: number;
    client_id: number;
    scheduled_date: string;
    visit_type: string;
    entity_id: number | null;
    first_name: string;
    last_name: string;
    default_cpt_code: string | null;
    entity_name: string | null;
    days_old: number;
    already_billed: number;
    billed_invoice_id: number | null;
  }>;
  needsSignature: Array<{
    note_id?: number;
    eval_id?: number;
    note_type: string;
    client_id: number;
    date_of_service: string;
    cpt_code?: string;
    cpt_codes?: string;
    units?: number;
    charge_amount?: number;
    entity_id?: number | null;
    first_name: string;
    last_name: string;
    entity_name?: string | null;
    days_old: number;
  }>;
  readyToBill: Array<{
    note_id: number;
    note_type: string;
    client_id: number;
    date_of_service: string;
    cpt_code: string;
    cpt_codes: string;
    units: number;
    charge_amount: number;
    signed_at: string;
    entity_id: number | null;
    first_name: string;
    last_name: string;
    entity_name: string | null;
    days_uninvoiced: number;
  }>;
  awaitingPayment: Array<{
    invoice_id: number;
    invoice_number: string;
    client_id: number;
    invoice_date: string;
    total_amount: number;
    status: string;
    stripe_payment_link_url: string | null;
    entity_id: number | null;
    first_name: string;
    last_name: string;
    entity_name: string | null;
    days_since_sent: number;
  }>;
  draftInvoices: Array<{
    invoice_id: number;
    invoice_number: string;
    client_id: number;
    total_amount: number;
    first_name: string;
    last_name: string;
  }>;
  paid: Array<{
    invoice_id: number;
    invoice_number: string;
    client_id: number;
    total_amount: number;
    entity_id: number | null;
    first_name: string;
    last_name: string;
    entity_name: string | null;
    payment_date: string;
    payment_method: string;
  }>;
}

// V3 Insurance Billing Interfaces

export interface Payer {
  id: number;
  name: string;
  edi_payer_id: string;
  clearinghouse: string;
  enrollment_required: boolean;
  enrollment_status: EnrollmentStatus;
  enrollment_date: string;
  notes: string;
  created_at: string;
}

export interface Authorization {
  id: number;
  client_id: number;
  entity_id: number | null;
  payer_name: string;
  payer_id: string;
  auth_number: string;
  start_date: string;
  end_date: string;
  units_approved: number;
  units_used: number;
  cpt_codes: string; // JSON array
  status: AuthorizationStatus;
  notes: string;
  /** Who at the plan approved it. */
  approved_by?: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Claim {
  id: number;
  client_id: number;
  claim_number: string;
  clearinghouse_claim_id: string;
  payer_claim_number: string;
  payer_name: string;
  payer_id: string;
  service_date_start: string;
  service_date_end: string;
  total_charge: number;
  status: ClaimStatus;
  submitted_at: string | null;
  accepted_at: string | null;
  paid_at: string | null;
  rejection_codes: string; // JSON array
  rejection_reasons: string; // JSON array
  paid_amount: number;
  adjustment_amount: number;
  patient_responsibility: number;
  submission_method?: 'edi' | 'paper' | null;
  patient_invoice_id?: number | null;
  era_id: number | null;
  edi_837_content: string;
  edi_835_content: string;
  validated_at: string | null;
  acknowledged_at: string | null;
  denied_at: string | null;
  appeal_submitted_at: string | null;
  appeal_notes: string;
  correction_notes: string;
  original_claim_id: number | null;
  client_name?: string; // Joined field
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ClaimLine {
  id: number;
  claim_id: number;
  note_id: number | null;
  line_number: number;
  service_date: string;
  cpt_code: string;
  modifiers: string; // JSON array
  units: number;
  charge_amount: number;
  diagnosis_pointers: string; // JSON array
  place_of_service: PlaceOfService;
  paid_amount: number;
  adjustment_amount: number;
  adjustment_reason_codes: string; // JSON array
  patient_responsibility: number;
  created_at: string;
}

// V3 Insurance: Eligibility Check
export interface EligibilityCheck {
  id: number;
  client_id: number;
  payer_name: string;
  payer_id: string;
  check_date: string;
  raw_response: string | null;
  plan_name: string | null;
  plan_type: string | null;
  coverage_active: number;
  copay_amount: number | null;
  coinsurance_percent: number | null;
  deductible_total: number | null;
  deductible_met: number | null;
  out_of_pocket_max: number | null;
  out_of_pocket_met: number | null;
  therapy_visits_allowed: number | null;
  therapy_visits_used: number | null;
  therapy_visits_remaining: number | null;
  auth_required: number;
  auth_number: string | null;
  referral_required: number;
  benefit_period_start: string | null;
  benefit_period_end: string | null;
  parsed_benefits: string; // JSON
  notes: string | null;
  created_at: string;
  /** Since v92: active | inactive | unknown | refused ('' on older rows). */
  status?: string;
  /** JSON CoverageSummary (src/shared/coverage.ts). */
  summary?: string | null;
  service_date?: string | null;
  message?: string;
}

// V3 Insurance: Denial Code reference
export interface DenialCode {
  id: number;
  code: string;
  group_code: string;
  description: string;
  plain_english: string;
  what_to_do: string;
  common_in_therapy: number;
}

// Good Faith Estimate (No Surprises Act)
export type GFEStatus = 'active' | 'superseded' | 'expired';

export interface GFELineItem {
  description: string;
  cpt_code: string;
  quantity: number;
  rate: number;
  total: number;
}

export interface GoodFaithEstimate {
  id: number;
  client_id: number;
  document_id: number | null;
  service_period_start: string;
  service_period_end: string;
  estimated_total: number;
  line_items: string;        // JSON array of GFELineItem
  diagnosis_codes: string;   // JSON array of diagnosis codes at time of estimate
  status: GFEStatus;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface GFEGenerateRequest {
  clientId: number;
  servicePeriodStart: string;
  servicePeriodEnd: string;
  lineItems: GFELineItem[];
  diagnosisCodes: string[];
}

// Audit Log
export interface AuditLogEntry {
  id: number;
  entity_type: string;
  entity_id: number | null;
  action: string;
  old_values: string | null; // JSON
  new_values: string | null; // JSON
  user_id: number | null;
  client_id: number | null;
  amount: number | null;
  description: string | null;
  ip_address: string | null;
  created_at: string;
}

// Discount System
export type DiscountType = 'package' | 'flat_rate' | 'persistent';
export type DiscountStatus = 'active' | 'exhausted' | 'expired' | 'cancelled';

export interface ClientDiscount {
  id: number;
  client_id: number;
  discount_type: DiscountType;
  label: string;
  total_sessions: number | null;
  paid_sessions: number | null;
  sessions_used: number;
  session_rate: number | null;
  flat_rate: number | null;
  flat_rate_sessions: number | null;
  flat_rate_sessions_used: number;
  discount_percent: number | null;
  discount_fixed: number | null;
  start_date: string | null;
  end_date: string | null;
  status: DiscountStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface DiscountTemplate {
  id: number;
  name: string;
  discount_type: DiscountType;
  total_sessions: number | null;
  paid_sessions: number | null;
  session_rate: number | null;
  flat_rate: number | null;
  flat_rate_sessions: number | null;
  discount_percent: number | null;
  discount_fixed: number | null;
  created_at: string;
  deleted_at: string | null;
}

// ── Backup & Restore Types ──

export interface BackupSummary {
  filePath: string;
  fileSize: number;
  schemaVersion: number;
  clientCount: number;
  activeClients: number;
  noteCount: number;
  signedNotes: number;
  evalCount: number;
  goalCount: number;
  appointmentCount: number;
  invoiceCount: number;
  entityCount: number;
  earliestDate: string;
  latestDate: string;
  practiceInfo: { name?: string; discipline?: string } | null;
  fileModified: string;
  isEncrypted: boolean;
  isCompatible: boolean;
  currentSchemaVersion: number;
}

export interface BackupClientInfo {
  id: number;
  first_name: string;
  last_name: string;
  dob: string;
  status: string;
  discipline: string;
  noteCount: number;
  signedNoteCount: number;
  evalCount: number;
  goalCount: number;
  appointmentCount: number;
  earliestService: string;
  latestService: string;
  existsInCurrent: boolean;
}

export interface ImportResult {
  success: boolean;
  clients: number;
  notes: number;
  evaluations: number;
  goals: number;
  appointments: number;
  documents: number;
  documentFilesMissing: number;
  invoices: number;
  payments: number;
  entities: number;
  warnings: string[];
}

export interface IntegrityCheckResult {
  quickCheckPassed: boolean;
  quickCheckResult: string;
  fullCheckPassed?: boolean;
  fullCheckResult?: string;
  fullCheckRan: boolean;
  timestamp: string;
}

// A single outbound-message record for the Sent Messages log (derived from the audit log:
// appointment reminders, confirm/cancel replies, invoice emails, intake-form emails).
export type SentMessageKind = 'reminder' | 'reply' | 'invoice' | 'intake' | 'email' | 'documents';

// A document to include in a client-documents bundle email (clientDocuments.emailBundle).
export type ClientDocumentEmailSpec =
  | { kind: 'document'; documentId: number }
  | { kind: 'intake'; templateIds: number[]; fillable?: boolean }
  | { kind: 'invoice'; invoiceId: number }
  | { kind: 'superbill'; startDate: string; endDate: string }
  | { kind: 'statement'; startDate: string; endDate: string };
export type SentMessageChannel = 'sms' | 'email';
export type SentMessageStatus = 'sent' | 'failed' | 'confirmed' | 'cancelled';
export interface SentMessage {
  id: number;
  timestamp: string;          // ISO 8601 (UTC-normalized)
  kind: SentMessageKind;
  channel: SentMessageChannel | null;
  status: SentMessageStatus;
  who: string;                // client name, else recipient, else 'Unknown'
  recipient: string;          // email / phone if known
  context: string;            // e.g. "Appt Sun, Jun 2 · 10:00 AM", "Invoice INV-0042", "2 intake forms"
  error: string | null;
}

// Breakdown of outstanding money for the dashboard's collapsible balance panel.
export interface OutstandingBreakdown {
  total: number;                                  // = contract.amount + individual.amount (all unpaid invoices)
  contract: { amount: number; count: number };    // unpaid invoices billed to a contracted entity/agency
  individual: { amount: number; count: number };   // unpaid invoices billed to an individual client
  overdue: { amount: number; count: number };      // subset of unpaid whose due_date has passed
  unbilled: { amount: number; count: number };     // signed client sessions not yet on any invoice
}

// API interface exposed through preload
export interface PocketChartAPI {
  app: {
    getVersion: () => Promise<string>;
  };
  help: {
    getDiagnostics: () => Promise<import('./problemReport').ProblemDiagnostics>;
    recordPageError: (message: string) => Promise<void>;
    openReportEmail: (data: { subject: string; body: string }) => Promise<boolean>;
  };
  practice: {
    get: () => Promise<Practice | null>;
    save: (data: Partial<Practice>) => Promise<Practice>;
  };
  clients: {
    list: (filters?: { status?: string; discipline?: string; search?: string }) => Promise<Client[]>;
    get: (id: number) => Promise<Client>;
    create: (data: Partial<Client>) => Promise<Client>;
    update: (id: number, data: Partial<Client>) => Promise<Client>;
    delete: (id: number) => Promise<boolean>;
    canRemove: (id: number) => Promise<{ canRemove: boolean; notes: number; evals: number; appts: number; goals: number }>;
    remove: (id: number) => Promise<boolean>;
  };
  goals: {
    listByClient: (clientId: number) => Promise<Goal[]>;
    create: (data: Partial<Goal>) => Promise<Goal>;
    update: (id: number, data: Partial<Goal>) => Promise<Goal>;
    delete: (id: number) => Promise<boolean>;
    tagSource: (goalId: number, docId: number, docType: string) => Promise<boolean>;
    getProgressHistory: (goalId: number) => Promise<GoalProgressEntry[]>;
    getProgressHistoryBatch: (goalIds: number[]) => Promise<Record<number, GoalProgressEntry[]>>;
    addProgressEntry: (data: Omit<GoalProgressEntry, 'id'>) => Promise<{ id: number }>;
  };
  progressTasks: {
    listByClient: (clientId: number) => Promise<ProgressTask[]>;
    create: (data: { client_id: number; name: string }) => Promise<ProgressTask>;
    rename: (id: number, name: string) => Promise<{ id: number; name: string }>;
    delete: (id: number) => Promise<{ success: boolean }>;
    saveEntry: (data: { task_id: number; recorded_date: string; level?: string; accuracy?: number | null; note?: string }) => Promise<ProgressTaskEntry | null>;
  };
  stagedGoals: {
    listByClient: (clientId: number) => Promise<StagedGoal[]>;
    listAllByClient: (clientId: number) => Promise<StagedGoal[]>;
    create: (data: Partial<StagedGoal>) => Promise<StagedGoal>;
    update: (id: number, data: Partial<StagedGoal>) => Promise<StagedGoal>;
    promote: (id: number, noteId: number) => Promise<{ stagedGoal: StagedGoal; goal: Goal }>;
    dismiss: (id: number, reason: string) => Promise<StagedGoal>;
  };
  progressReportGoals: {
    listByNote: (noteId: number) => Promise<ProgressReportGoal[]>;
    upsert: (noteId: number, goals: Partial<ProgressReportGoal>[]) => Promise<ProgressReportGoal[]>;
    getLastForGoal: (goalId: number) => Promise<ProgressReportGoal | null>;
  };
  notes: {
    list: (filters?: { clientId?: number; entityId?: number; signed?: boolean }) => Promise<Note[]>;
    listByClient: (clientId: number) => Promise<Note[]>;
    /** Change who pays on a saved note (signed or not). Refused for private pay once a claim form exists. */
    setPayer: (noteId: number, data: { payer_type: PayerType | null; abn_on_file?: boolean; abn_date?: string | null }) => Promise<Note>;
    /** Unified list of ALL notes (client + contractor) with joined subject names and source_type. */
    listAll: () => Promise<UnifiedNote[]>;
    get: (id: number) => Promise<Note>;
    create: (data: Partial<Note>) => Promise<Note>;
    update: (id: number, data: Partial<Note>) => Promise<Note>;
    delete: (id: number) => Promise<boolean>;
    getEpisodeSummary: (clientId: number) => Promise<EpisodeSummary>;
    getUnbilledForClient: (clientId: number) => Promise<Array<{ id: number; date_of_service: string; cpt_code: string; charge_amount: number; entity_id: number | null }>>;
    /** Note IDs that appear on an invoice (billed) — drives the Documentation kanban "Billed" column. */
    getBilledIdsForClient: (clientId: number) => Promise<number[]>;
    /** Build a single-note PDF (works for both client SOAP notes and contractor notes). */
    generatePdf: (noteId: number) => Promise<{ base64Pdf: string; filename: string }>;
    /** Build a multi-note PDF packet. All notes must belong to the same patient. */
    generateBulkPdf: (noteIds: number[]) => Promise<{ base64Pdf: string; filename: string }>;
    /** Save a previously-generated PDF via system save dialog. Returns the chosen path, or null if canceled. */
    savePdf: (data: { base64Pdf: string; filename: string }) => Promise<string | null>;
    /** Amendments added to a signed note, oldest first. */
    listAmendments: (noteId: number) => Promise<NoteAmendment[]>;
    /** Add a signed amendment to a SIGNED note. The note is not changed. Returns the note's amendments. */
    /** report_goals: a progress report's or discharge summary's goal rows, as amended. */
    amend: (noteId: number, data: Partial<Note> & { report_goals?: unknown[] }, reason: string) => Promise<NoteAmendResult>;
    generateVersionPdf: (noteId: number, amendmentId: number) => Promise<{ base64Pdf: string; filename: string }>;
  };
  evaluations: {
    listByClient: (clientId: number) => Promise<Evaluation[]>;
    get: (id: number) => Promise<Evaluation>;
    create: (data: Partial<Evaluation>) => Promise<Evaluation>;
    update: (id: number, data: Partial<Evaluation>) => Promise<Evaluation>;
    delete: (id: number) => Promise<boolean>;
    createReassessment: (clientId: number) => Promise<{ priorContent: string; activeGoals: any[] } | null>;
    /** Correct the date of a SIGNED evaluation / recert (reason required; kept on the document and in the audit log). */
    correctDate: (id: number, newDate: string, reason: string) => Promise<Evaluation>;
    /** Amend a SIGNED evaluation / recert: edited and signed again; the earlier version and the reason are kept. */
    amend: (id: number, data: Partial<Evaluation> & { eval_type?: string }, reason: string) => Promise<Evaluation>;
    countIncomplete: () => Promise<number>;
    listIncomplete: () => Promise<any[]>;
    listAll: () => Promise<any[]>;
    generatePdf: (evalId: number) => Promise<{ base64Pdf: string; filename: string }>;
    generateVersionPdf: (evalId: number, versionIndex: number) => Promise<{ base64Pdf: string; filename: string }>;
    signatureLog: (evalId: number) => Promise<SignatureLog>;
    addSignatureFollowup: (data: SignatureFollowupInput) => Promise<CommunicationLogEntry>;
    signatureLogPdf: (evalId: number) => Promise<{ base64Pdf: string; filename: string }>;
  };
  appointments: {
    list: (filters?: { startDate?: string; endDate?: string; clientId?: number }) => Promise<Appointment[]>;
    create: (data: Partial<Appointment>) => Promise<Appointment>;
    createBatch: (items: Partial<Appointment>[]) => Promise<Appointment[]>;
    update: (id: number, data: Partial<Appointment>) => Promise<Appointment>;
    delete: (id: number) => Promise<boolean>;
    linkEval: (appointmentId: number, evaluationId: number) => Promise<boolean>;
    linkNote: (appointmentId: number, noteId: number) => Promise<boolean>;
    locationHints: (who?: { clientId?: number | null; contractorPatientId?: number | null }) => Promise<{ last: string; all: string[] }>;
    /** The patient's most recent signed ABN on record, if any (a new private-pay visit starts with it). */
    lastAbn: (clientId: number) => Promise<{ abn_date: string } | null>;
  };
  customPatterns: {
    list: () => Promise<CustomPattern[]>;
    create: (data: Partial<CustomPattern>) => Promise<CustomPattern>;
    update: (id: number, data: Partial<CustomPattern>) => Promise<CustomPattern>;
    delete: (id: number) => Promise<boolean>;
  };
  noteBank: {
    list: (filters?: { discipline?: string; section?: string; category?: string }) => Promise<NoteBankEntry[]>;
    create: (data: Partial<NoteBankEntry>) => Promise<NoteBankEntry>;
    update: (id: number, data: Partial<NoteBankEntry>) => Promise<NoteBankEntry>;
    delete: (id: number) => Promise<boolean>;
    toggleFavorite: (id: number) => Promise<NoteBankEntry>;
    getCategories: (discipline: string) => Promise<string[]>;
  };
  patternOverrides: {
    list: () => Promise<PatternOverride[]>;
    upsert: (patternId: string, componentKey: string, customOptions: string[], removedOptions: string[]) => Promise<PatternOverride>;
    delete: (patternId: string, componentKey: string) => Promise<boolean>;
    deleteAll: (patternId: string) => Promise<boolean>;
  };
  settings: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<boolean>;
  };
  superbill: {
    generate: (data: SuperbillGenerateRequest) => Promise<SuperbillResult>;
    save: (data: SuperbillSaveRequest) => Promise<boolean>;
    generateBulk: (data: SuperbillBulkRequest) => Promise<SuperbillResult>;
  };
  statement: {
    generate: (data: { clientId: number; startDate: string; endDate: string }) => Promise<{ base64Pdf: string; filename: string }>;
    save: (data: { base64Pdf: string; filename: string }) => Promise<boolean>;
  };
  backup: {
    exportManual: () => Promise<string | null>;
    getDbPath: () => Promise<string>;
    exportClientPdf: (data: { clientId: number }) => Promise<string>;
    savePdf: (data: { base64Pdf: string; defaultFilename: string }) => Promise<string | null>;
    exportCsv: () => Promise<string | null>;
    exportAllChartsPdf: () => Promise<{ path: string; clientCount: number; documentCount: number } | null>;
    pickBackupFolder: () => Promise<{ folderPath: string; cloud: { isCloudSynced: boolean; providerDisplayName?: string } } | null>;
    clearBackupFolder: () => Promise<boolean>;
    quickBackup: () => Promise<{ filePath: string; deletedCount: number } | null>;
  };
  storage: {
    getDataPath: () => Promise<string>;
    setDataPath: () => Promise<SetDataPathResult | null>;
    getDefaultPath: () => Promise<string>;
    resetDataPath: () => Promise<string>;
    detectCloud: (folderPath: string) => Promise<CloudDetectionResult>;
  };
  logo: {
    upload: () => Promise<string | null>;
    get: () => Promise<string | null>;
    getBase64: () => Promise<string | null>;
    remove: () => Promise<boolean>;
  };
  security: {
    isPinEnabled: () => Promise<boolean>;
    setPin: (newPin: string, currentPin?: string) => Promise<PinSetupResult>;
    verifyPin: (pin: string) => Promise<boolean>;
    removePin: (currentPin: string) => Promise<PinSetupResult>;
    requestPinReset: () => Promise<{ success: boolean; filePath?: string }>;
    verifyRecoveryToken: (token: string) => Promise<{ success: boolean; error?: string }>;
    getTimeoutMinutes: () => Promise<number>;
    setTimeoutMinutes: (minutes: number) => Promise<boolean>;
  };
  documents: {
    upload: (data: {
      clientId: number;
      category?: string;
      certification_period_start?: string;
      certification_period_end?: string;
      received_date?: string;
      sent_date?: string;
      physician_name?: string;
    }) => Promise<ClientDocument | null>;
    updateMeta: (data: {
      documentId: number;
      certification_period_start?: string;
      certification_period_end?: string;
      received_date?: string;
      sent_date?: string;
      physician_name?: string;
      category?: string;
    }) => Promise<ClientDocument>;
    uploadFromPath: (data: {
      clientId: number;
      filePath: string;
      category?: string;
    }) => Promise<ClientDocument>;
    dropIn: (data: { clientId: number; filePath: string; text?: string }) => Promise<{
      document: ClientDocument;
      sortedFrom: 'name' | 'form' | 'words' | 'none';
      answers: import('./documentSort').IntakeAnswer[];
    }>;
    pathForFile: (file: File) => string;
    list: (data: { clientId: number }) => Promise<ClientDocument[]>;
    open: (data: { documentId: number }) => Promise<string>;
    delete: (data: { documentId: number }) => Promise<boolean>;
    getPath: (data: { documentId: number }) => Promise<string>;
  };
  license: {
    getStatus: () => Promise<LicenseStatus>;
    activate: (licenseKey: string) => Promise<LicenseActivateResult>;
    deactivate: () => Promise<LicenseActivateResult>;
    getActivationInfo: () => Promise<{ activationUsage: number | null; activationLimit: number; countUnknown?: boolean }>;
    onTierChanged: (callback: (tier: string) => void) => () => void;
  };
  secureStorage: {
    /** Check if OS-level encryption is available */
    isAvailable: () => Promise<boolean>;
    /** Store a value securely (encrypted at rest) */
    set: (key: string, value: string) => Promise<boolean>;
    /** Retrieve a securely stored value (decrypted) */
    get: (key: string) => Promise<string | null>;
    /** Get a masked version of a secret for display (e.g., sk_live_...1234) */
    getMasked: (key: string) => Promise<string | null>;
    /** Delete a securely stored value */
    delete: (key: string) => Promise<boolean>;
    /** Check if a key exists in secure storage */
    exists: (key: string) => Promise<boolean>;
  };
  /** Shell operations - open URLs in default system browser */
  /** Built-in PDF viewer / editor. Stored PDFs come over as bytes; edits save as a new document. */
  pdfViewer: {
    load: (ref: PdfDocRef) => Promise<{ bytes: Uint8Array; name: string; canEdit: boolean; clientId: number | null; editedFromName: string | null }>;
    /** Save edits as a new document beside the original (the original is never changed). Returns the new row. */
    saveEdited: (args: { ref: PdfDocRef; bytes: Uint8Array }) => Promise<any>;
    /** Save dialog; returns the chosen path, or null if cancelled. */
    saveCopy: (args: { ref?: PdfDocRef | null; bytes: Uint8Array; name: string }) => Promise<string | null>;
    logPrint: (ref: PdfDocRef) => Promise<boolean>;
    /** Fallback: open the stored file in the system's PDF app. */
    openExternal: (ref: PdfDocRef) => Promise<boolean>;
    pickPdf: () => Promise<{ bytes: Uint8Array; name: string } | null>;
  };
  shell: {
    /** Open a URL in the user's default browser (only http/https allowed) */
    openExternal: (url: string) => Promise<boolean>;
  };
  // System events (power, sleep, etc.)
  system: {
    onLock: (callback: () => void) => () => void;
  };
  // V2 Billing APIs
  feeSchedule: {
    list: () => Promise<FeeScheduleEntry[]>;
    get: (id: number) => Promise<FeeScheduleEntry>;
    create: (data: Partial<FeeScheduleEntry>) => Promise<FeeScheduleEntry>;
    update: (id: number, data: Partial<FeeScheduleEntry>) => Promise<FeeScheduleEntry>;
    delete: (id: number) => Promise<boolean>;
    reset: (discipline: string) => Promise<boolean>;
  };
  invoices: {
    list: (filters?: { clientId?: number; entityId?: number; status?: InvoiceStatus; startDate?: string; endDate?: string }) => Promise<Invoice[]>;
    get: (id: number) => Promise<Invoice & { items: InvoiceItem[] }>;
    create: (data: Partial<Invoice>, items: Partial<InvoiceItem>[]) => Promise<Invoice>;
    update: (id: number, data: Partial<Invoice>) => Promise<Invoice>;
    replaceItems: (invoiceId: number, items: Partial<InvoiceItem>[]) => Promise<Invoice>;
    delete: (id: number) => Promise<boolean>;
    /** Void the invoice, free its sessions for re-billing, release its payments as account credit. */
    uninvoice: (id: number) => Promise<{ sessions: number; paymentsReleased: number; amountReleased: number }>;
    generateFromNotes: (clientId: number, noteIds: number[], entityId?: number) => Promise<Invoice>;
    generatePdf: (invoiceId: number) => Promise<{ base64Pdf: string; filename: string }>;
    savePdf: (data: { base64Pdf: string; filename: string }) => Promise<string | null>;
    createFeeInvoice: (data: { client_id?: number; entity_id?: number; description: string; amount: number; service_date: string }) => Promise<Invoice>;
    noteStatuses: () => Promise<Record<number, { invoice_id: number; invoice_number: string; status: string }>>;
    prepareEmail: (invoiceId: number) => Promise<{
      emailConfigured: boolean;
      fromAddress: string;
      to: string;
      cc: string;
      billToName: string;
      subject: string;
      bodyText: string;
      paymentLink: string | null;
      filename: string;
      invoiceNumber: string;
      total: string;
      alreadyEmailedAt: string | null;
      alreadyEmailedTo: string | null;
    }>;
    email: (data: { invoiceId: number; to: string; cc?: string; subject: string; bodyText: string }) => Promise<{
      success: boolean;
      error?: string;
      status: InvoiceStatus;
      emailedAt: string | null;
      emailedTo: string | null;
    }>;
  };
  // ── Invoice Email template (Pro) ──
  invoiceEmail: {
    getConfig: () => Promise<{ subject: string; body: string }>;
    saveConfig: (cfg: { subject?: string; body?: string }) => Promise<{ success: boolean }>;
  };
  billing: {
    getOverview: () => Promise<import('./billingOverview').BillingOverview>;
    setCollectBy: (invoiceId: number, by: 'cash' | null) => Promise<boolean>;
    invoicePatientShare: (claimId: number) => Promise<Invoice>;
    getPipelineData: (options?: { paidDays?: number }) => Promise<PipelineData>;
    quickInvoice: (data: { clientId: number; noteIds: number[]; entityId?: number }) => Promise<Invoice>;
    quickInvoiceFromAppointment: (data: { appointmentId: number; clientId: number; entityId?: number; cptCode?: string }) => Promise<Invoice>;
    unbilledSessions: (clientId: number) => Promise<{ sessions: UnbilledSession[]; suggestedCpt: string }>;
  };
  payments: {
    list: (filters?: { clientId?: number; startDate?: string; endDate?: string }) => Promise<Payment[]>;
    create: (data: Partial<Payment>) => Promise<Payment>;
    update: (id: number, data: Partial<Payment>) => Promise<Payment>;
    refund: (id: number) => Promise<Payment>;
    delete: (id: number) => Promise<boolean>;
    suggestMatches: (clientId: number) => Promise<PaymentMatchSuggestions>;
    applyMatches: (clientId: number, data: { assignments: Array<{ paymentId: number; invoiceId: number | null }>; removePaymentIds: number[] }) => Promise<{ matched: number; removed: number }>;
    planOldestFirst: (clientId: number) => Promise<OldestFirstPreview>;
    listRemoved: (clientId: number) => Promise<Array<{ id: number; payment_date: string; amount: number; payment_method: string; reference_number: string; notes: string; deleted_at: string }>>;
    restore: (id: number) => Promise<boolean>;
    applyOldestFirst: (clientId: number) => Promise<{ moved: number; split: number }>;
  };
  // CSV Payment Import
  csvImport: {
    pickFile: () => Promise<string | null>;
    parseFile: (filePath: string) => Promise<{
      headers: string[];
      previewRows: Record<string, string>[];
      totalRows: number;
      fileSizeBytes: number;
      delimiter: string;
    }>;
    autoDetectColumns: (headers: string[], sampleRows?: Record<string, string>[]) => Promise<Record<string, string | undefined>>;
    matchClients: (data: {
      filePath: string;
      mapping: {
        dateColumn: string;
        amountColumn: string;
        clientNameColumn?: string;
        clientFirstNameColumn?: string;
        clientLastNameColumn?: string;
        methodColumn?: string;
        referenceColumn?: string;
        notesColumn?: string;
      };
    }) => Promise<Array<{
      csvName: string;
      paymentCount: number;
      totalAmount: number;
      suggestedClientId: number | null;
      suggestedClientName: string | null;
      matchConfidence: 'exact' | 'high' | 'partial' | 'none';
      allCandidates: Array<{ clientId: number; clientName: string; confidence: string }>;
    }>>;
    prepareRows: (data: {
      filePath: string;
      mapping: any;
      clientMatches: Record<string, number>;
      fixedClientId?: number;
    }) => Promise<Array<{
      rowIndex: number;
      paymentDate: string;
      amount: number;
      csvName: string;
      clientId: number | null;
      clientName: string;
      paymentMethod: string;
      referenceNumber: string;
      notes: string;
      isDuplicate: boolean;
      skipReason: string | null;
    }>>;
    execute: (data: {
      rows: any[];
      skipDuplicates: boolean;
    }) => Promise<{
      imported: number;
      skipped: number;
      duplicatesSkipped: number;
      totalAmount: number;
      errors: string[];
      importTag: string;
    }>;
  };
  // V3 Insurance Billing APIs
  authorizations: {
    listByClient: (clientId: number) => Promise<Authorization[]>;
    create: (data: Partial<Authorization>) => Promise<Authorization>;
    update: (id: number, data: Partial<Authorization>) => Promise<Authorization>;
    delete: (id: number) => Promise<boolean>;
  };
  claims: {
    list: (filters?: { clientId?: number; status?: ClaimStatus; startDate?: string; endDate?: string }) => Promise<Claim[]>;
    get: (id: number) => Promise<Claim & { lines: ClaimLine[] }>;
    create: (data: Partial<Claim>, lines: Partial<ClaimLine>[]) => Promise<Claim>;
    update: (id: number, data: Partial<Claim>) => Promise<Claim>;
    delete: (id: number) => Promise<boolean>;
    createFromNotes: (clientId: number, noteIds: number[], method?: import('./billingOverview').ClaimMethod) => Promise<Claim>;
    trackForm: (noteIds: number[]) => Promise<Claim>;
    printForms: (claimIds: number[]) => Promise<{ base64Pdf: string; filename: string }>;
    saveFiles: (claimIds: number[]) => Promise<number[]>;
    markSent: (claimIds: number[], method: import('./billingOverview').ClaimMethod) => Promise<boolean>;
    submitElectronic: (claimId: number) => Promise<{ success: boolean; message: string }>;
    checkAnswers: () => Promise<import('./billingOverview').ClaimCheckResult>;
    paymentReports: () => Promise<import('./billingOverview').PaymentReportRow[]>;
    paymentReport: (id: number) => Promise<import('./billingOverview').PaymentReportView>;
    answer: (claimId: number, answer: import('./billingOverview').ClaimAnswer) => Promise<Claim>;
    fixDenied: (claimId: number, fix: { field?: import('./denialCodes').DenialFixField; value?: string }) => Promise<Claim>;
    undo: (claimId: number) => Promise<boolean>;
    generate837P: (claimId: number) => Promise<{ ediContent: string; claimNumber: string }>;
  };
  payers: {
    list: () => Promise<Payer[]>;
    create: (data: Partial<Payer>) => Promise<Payer>;
    update: (id: number, data: Partial<Payer>) => Promise<Payer>;
    delete: (id: number) => Promise<boolean>;
  };
  clearinghouse: {
    connect: (type: string, credentials: Record<string, string>) => Promise<{ success: boolean; message: string }>;
    getStatus: () => Promise<{ connected: boolean; testAccount: boolean; accountNumber: string }>;
    disconnect: () => Promise<boolean>;
    findPayers: (name: string) => Promise<ClearinghousePayer[]>;
  };
  eligibilityChecks: {
    listByClient: (clientId: number) => Promise<EligibilityCheck[]>;
    getLatest: (clientId: number) => Promise<EligibilityCheck | null>;
    run: (clientId: number) => Promise<EligibilityCheck>;
  };
  denialCodes: {
    lookup: (code: string) => Promise<DenialCode | null>;
    listCommon: () => Promise<DenialCode[]>;
  };
  onboarding: {
    getStatus: () => Promise<{
      practiceSetUp: boolean;
      pinSet: boolean;
      hasClient: boolean;
      hasNote: boolean;
      hasSignedNote: boolean;
      hasBackup: boolean;
    }>;
  };
  auditLog: {
    list: (filters?: {
      entityType?: string;
      entityId?: number;
      clientId?: number;
      actionType?: string;
      startDate?: string;
      endDate?: string;
      limit?: number;
      offset?: number;
    }) => Promise<{ rows: AuditLogEntry[]; total: number }>;
    create: (data: {
      entityType: string;
      entityId?: number;
      action: string;
      oldValues?: any;
      newValues?: any;
      clientId?: number;
      amount?: number;
      description?: string;
    }) => Promise<AuditLogEntry>;
    logWarningDismissal: (data: {
      actionType: string;
      detail: Record<string, any>;
    }) => Promise<boolean>;
  };
  update: {
    check: () => Promise<{ updateAvailable: boolean }>;
    /** Backs up, then downloads. needsBackup: no backup could be made and nothing was downloaded, so ask. */
    download: (opts?: { backup?: 'made' | 'declined' }) => Promise<{ needsBackup?: 'no-folder' | 'unreachable' | 'failed' }>;
    install: () => void;
    onAvailable: (callback: (info: { version: string; releaseNotes?: string; releaseDate?: string }) => void) => () => void;
    onNotAvailable: (callback: () => void) => () => void;
    onProgress: (callback: (progress: { percent: number; transferred: number; total: number }) => void) => () => void;
    onDownloaded: (callback: (info: { version: string }) => void) => () => void;
    onBackupComplete?: (callback: () => void) => () => void;
    onBackupFailed?: (callback: (info?: { message: string }) => void) => () => void;
    onDownloadFailed?: (callback: (info: { message: string }) => void) => () => void;
    onError?: (callback: (info: { message: string }) => void) => () => void;
  };
  /** Stripe Payment Integration */
  stripe: {
    /** Get or create a Stripe customer for a client */
    getOrCreateCustomer: (clientId: number) => Promise<{ customerId: string; created: boolean }>;
    /** Create a payment link for an invoice (client pays via browser) */
    createPaymentLink: (invoiceId: number, options?: { markSent?: boolean }) => Promise<{ url: string; id: string; existing: boolean }>;
    /** Check if an invoice's payment link has been paid (polling-based) */
    checkPaymentStatus: (invoiceId: number) => Promise<{
      status: 'paid' | 'pending' | 'no_payment_link';
      alreadyRecorded?: boolean;
      paymentIntentId?: string;
      amountPaid?: number;
    }>;
    /** Check all outstanding payment links at once (background polling) */
    checkAllPendingPayments: () => Promise<{
      checked: number;
      paid: Array<{ invoiceId: number; invoiceNumber: string; amount: number }>;
    }>;
  };
  // ── Contracted Entities (Pro) ──
  contractedEntities: {
    list: () => Promise<ContractedEntity[]>;
    get: (id: number) => Promise<ContractedEntity>;
    create: (data: Partial<ContractedEntity>) => Promise<ContractedEntity>;
    update: (id: number, data: Partial<ContractedEntity>) => Promise<ContractedEntity>;
    delete: (id: number) => Promise<boolean>;
    listFeeSchedule: (entityId: number) => Promise<EntityFeeSchedule[]>;
    createFeeScheduleEntry: (data: Partial<EntityFeeSchedule>) => Promise<EntityFeeSchedule>;
    updateFeeScheduleEntry: (id: number, data: Partial<EntityFeeSchedule>) => Promise<EntityFeeSchedule>;
    deleteFeeScheduleEntry: (id: number) => Promise<boolean>;
    listAppointments: (entityId: number, filters?: { startDate?: string; endDate?: string; invoiced?: boolean }) => Promise<Appointment[]>;
    createInvoiceFromAppointments: (entityId: number, appointmentIds: number[], invoiceDate: string, dueDate?: string, noteIds?: number[]) => Promise<Invoice>;
  };
  // ── Contractor Patients (Pro) ──
  contractorPatients: {
    list: (entityId: number) => Promise<ContractorPatient[]>;
    /** Cross-cutting roster: every contractor patient, joined with entity name + visit stats. */
    listAll: () => Promise<ContractorPatientRow[]>;
    get: (id: number) => Promise<ContractorPatient>;
    create: (data: Partial<ContractorPatient>) => Promise<ContractorPatient>;
    update: (id: number, data: Partial<ContractorPatient>) => Promise<ContractorPatient>;
    delete: (id: number) => Promise<boolean>;
  };
  // ── Contractor Notes (Pro) ──
  contractorNotes: {
    list: (contractorPatientId: number) => Promise<any[]>;
    get: (id: number) => Promise<any>;
    create: (data: any) => Promise<any>;
    update: (id: number, data: any) => Promise<any>;
    dischargeDefaults: (contractorPatientId: number) => Promise<{ total_visits: number; start_of_care: string; last_visit: string; discipline: string }>;
  };
  // ── Entity Documents (Pro) ──
  entityDocuments: {
    list: (entityId: number) => Promise<EntityDocument[]>;
    upload: (data: { entityId: number; category?: EntityDocumentCategory; appointmentId?: number }) => Promise<EntityDocument | null>;
    uploadFromPath: (data: { entityId: number; filePath: string; category?: EntityDocumentCategory; appointmentId?: number }) => Promise<EntityDocument>;
    open: (documentId: number) => Promise<string>;
    delete: (documentId: number) => Promise<boolean>;
    readAsAttachment: (documentId: number) => Promise<{ fileName: string; contentBase64: string; contentType: string }>;
  };
  // ── Pop-out windows ──
  appWindows: {
    open: (route: string) => Promise<boolean>;
    onClosed: (callback: () => void) => () => void;
  };
  // ── UI zoom ──
  zoom: {
    get: () => Promise<{ level: number; defaultLevel: number }>;
    set: (level: number) => Promise<number>;
    onChanged: (callback: (level: number) => void) => () => void;
  };
  // ── Professional Vault (Pro) ──
  vault: {
    list: () => Promise<VaultDocument[]>;
    upload: (data: { documentType: VaultDocumentType; customLabel?: string; expirationDate?: string; issueDate?: string; reminderDaysBefore?: number }) => Promise<VaultDocument | null>;
    update: (id: number, data: Partial<VaultDocument>) => Promise<VaultDocument>;
    delete: (id: number) => Promise<boolean>;
    open: (id: number) => Promise<string>;
    getExpiringDocuments: () => Promise<VaultDocument[]>;
    exportCredentialingPacket: (documentIds: number[]) => Promise<string | null>;
  };
  // ── Compliance Tracking (Pro) ──
  compliance: {
    getByClient: (clientId: number) => Promise<ComplianceTracking | null>;
    updateSettings: (clientId: number, data: Partial<ComplianceTracking>) => Promise<ComplianceTracking>;
    incrementVisit: (clientId: number) => Promise<ComplianceTracking>;
    setVisitCount: (clientId: number, count: number) => Promise<ComplianceTracking>;
    resetProgressCounter: (clientId: number) => Promise<ComplianceTracking>;
    resetRecertCounter: (clientId: number) => Promise<ComplianceTracking>;
    /** Manually override the next recert due date (YYYY-MM-DD). */
    setRecertDue: (clientId: number, dueDate: string) => Promise<ComplianceTracking>;
    /** Active, tracked clients whose recert is due on/before `throughDate` (YYYY-MM-DD). */
    listRecertsDue: (throughDate: string) => Promise<RecertDueRow[]>;
    updateSignatureStatus: (clientId: number, status: RecertSignatureStatus) => Promise<ComplianceTracking>;
    clearEvalGate: (clientId: number, cleared: boolean) => Promise<ComplianceTracking>;
    getAlerts: () => Promise<ComplianceAlert[]>;
    getDueItems: (clientId: number) => Promise<ComplianceAlert[]>;
  };
  // ── Mileage (Pro) ──
  mileage: {
    list: (filters?: { startDate?: string; endDate?: string; entityId?: number; clientId?: number }) => Promise<MileageEntry[]>;
    create: (data: Partial<MileageEntry>) => Promise<MileageEntry>;
    update: (id: number, data: Partial<MileageEntry>) => Promise<MileageEntry>;
    delete: (id: number) => Promise<boolean>;
    getSummary: (startDate: string, endDate: string) => Promise<{ totalMiles: number; reimbursable: number; deductible: number }>;
    exportCsv: (startDate: string, endDate: string) => Promise<string | null>;
  };
  // ── Communication Log (Pro) ──
  communicationLog: {
    list: (clientId: number) => Promise<CommunicationLogEntry[]>;
    create: (data: Partial<CommunicationLogEntry>) => Promise<CommunicationLogEntry>;
    delete: (id: number) => Promise<boolean>;
  };
  // ── Dashboard ──
  dashboard: {
    getBasicAlerts: () => Promise<BasicAlerts>;
    getOverview: () => Promise<DashboardOverview>;
    getAnalytics: (filters?: { startDate?: string; endDate?: string; monthsBack?: number }) => Promise<AnalyticsData>;
    getOutstandingBalance: () => Promise<{ outstanding: number; unpaidCount: number }>;
    getOutstandingBreakdown: () => Promise<OutstandingBreakdown>;
  };
  // ── Reports (Pro) ──
  reports: {
    yearEndSummary: (year: number) => Promise<YearEndSummary>;
    exportYearEnd: (year: number, format: 'pdf' | 'csv') => Promise<string | null>;
  };
  // ── Direct Access Rules ──
  directAccess: {
    requiresReferral: (state: string, discipline: Discipline) => Promise<boolean>;
    getRules: () => Promise<Array<{ state: string; discipline: Discipline; requires_referral: boolean }>>;
  };
  // ── Client Discounts & Packages ──
  clientDiscounts: {
    listByClient: (clientId: number) => Promise<ClientDiscount[]>;
    getActive: (clientId: number) => Promise<ClientDiscount[]>;
    create: (data: Partial<ClientDiscount>) => Promise<ClientDiscount>;
    update: (id: number, data: Partial<ClientDiscount>) => Promise<ClientDiscount>;
    delete: (id: number) => Promise<boolean>;
    incrementUsage: (id: number, count?: number) => Promise<ClientDiscount>;
    decrementUsage: (id: number, count?: number) => Promise<ClientDiscount>;
  };
  discountTemplates: {
    list: () => Promise<DiscountTemplate[]>;
    create: (data: Partial<DiscountTemplate>) => Promise<DiscountTemplate>;
    update: (id: number, data: Partial<DiscountTemplate>) => Promise<DiscountTemplate>;
    delete: (id: number) => Promise<boolean>;
  };
  // ── CMS-1500 Claim Form Generator ──
  cms1500: {
    generate: (data: { clientId: number; noteIds: number[]; printMode?: 'full' | 'data-only' }) => Promise<{ base64Pdf: string; filename: string }>;
    save: (data: { base64Pdf: string; filename: string }) => Promise<string | null>;
    openPreview: (data: { base64Pdf: string; filename: string }) => Promise<string>;
    getUnbilledClients: () => Promise<CMS1500UnbilledClient[]>;
    generateBulk: (data: CMS1500BulkRequest & { printMode?: 'full' | 'data-only' }) => Promise<CMS1500BulkResult>;
    markBilled: (noteIds: number[]) => Promise<void>;
    clearBilled: (noteIds: number[]) => Promise<void>;
    saveBulk: (data: { pdfs: Array<{ base64Pdf: string; filename: string }> }) => Promise<string | null>;
    generateAlignmentTest: () => Promise<{ base64Pdf: string; filename: string }>;
  };
  // ── Data Integrity ──
  integrity: {
    runCheck: () => Promise<{ tamperedDocuments: Array<{ type: string; id: number; clientId: number; date: string }>; totalChecked: number }>;
    verifyAuditChain: () => Promise<{ intact: boolean; breakPoint?: number; totalEntries: number }>;
    startupCheck: () => Promise<IntegrityCheckResult>;
  };
  // ── Dashboard Scratchpad ──
  scratchpad: {
    get: () => Promise<DashboardNote | null>;
    save: (content: string) => Promise<DashboardNote>;
  };
  // ── Dashboard Todos ──
  dashboardTodos: {
    list: () => Promise<DashboardTodo[]>;
    create: (text: string) => Promise<DashboardTodo>;
    update: (id: number, data: Partial<Pick<DashboardTodo, 'text' | 'completed' | 'position' | 'priority'>>) => Promise<DashboardTodo>;
    delete: (id: number) => Promise<boolean>;
    search: (query: string) => Promise<DashboardTodo[]>;
    reorder: (items: Array<{ id: number; position: number }>) => Promise<DashboardTodo[]>;
    listIncomplete: () => Promise<DashboardTodo[]>;
  };
  // ── Calendar Blocks (admin time blocks) ──
  calendarBlocks: {
    list: (filters?: { startDate?: string; endDate?: string }) => Promise<CalendarBlock[]>;
    create: (data: { title: string; scheduled_date: string; scheduled_time?: string; duration_minutes?: number; source_todo_id?: number; meeting_link?: string | null }) => Promise<CalendarBlock>;
    delete: (id: number) => Promise<boolean>;
    update: (id: number, data: { completed?: number; title?: string; scheduled_date?: string; scheduled_time?: string; duration_minutes?: number; meeting_link?: string | null }) => Promise<CalendarBlock>;
    deleteAndRestore: (id: number) => Promise<boolean>;
  };
  calendarSync: {
    status: () => Promise<CalendarSyncStatus>;
    connect: (url: string) => Promise<CalendarSyncStatus & { summary: CalendarSyncSummary | null; eventsFound: number }>;
    disconnect: () => Promise<CalendarSyncStatus>;
    syncNow: () => Promise<CalendarSyncStatus & { result: { connected: boolean; ok?: boolean; error?: string; busy?: boolean; summary?: CalendarSyncSummary } }>;
    setNotify: (on: boolean) => Promise<CalendarSyncStatus>;
    importFile: () => Promise<{ canceled: boolean; fileName?: string; eventsFound?: number; summary?: CalendarSyncSummary }>;
    review: () => Promise<CalendarReviewRow[]>;
    reviewCount: () => Promise<number>;
    pendingInRange: (range: { startDate: string; endDate: string }) => Promise<CalendarPendingEvent[]>;
    get: (id: number) => Promise<CalendarEventDetail | null>;
    linkVisit: (id: number, appointmentId: number) => Promise<boolean>;
    makeEvent: (id: number, title?: string) => Promise<boolean>;
    visitToEvent: (appointmentId: number) => Promise<boolean>;
    ignore: (id: number) => Promise<boolean>;
    okOverlap: (id: number) => Promise<boolean>;
    onChanged: (callback: () => void) => () => void;
    onOpenReview: (callback: () => void) => () => void;
  };
  // ── Quick Links ──
  quickLinks: {
    list: () => Promise<QuickLink[]>;
    create: (data: { title: string; url: string }) => Promise<QuickLink>;
    update: (id: number, data: Partial<Pick<QuickLink, 'title' | 'url' | 'position'>>) => Promise<QuickLink>;
    delete: (id: number) => Promise<boolean>;
  };
  // ── Review Prompts ──
  reviewPrompts: {
    checkEligible: () => Promise<{ eligible: boolean; milestone: string | null }>;
    record: (data: { rating: number | null; action: string }) => Promise<{ id: number }>;
  };
  // ── Restore ──
  restore: {
    pickFile: () => Promise<string | null>;
    /** False for every backup made since V2 (not encrypted). */
    needsPassphrase: (filePath: string) => Promise<boolean>;
    validateAndSummarize: (filePath: string, passphrase: string) => Promise<{ summary?: BackupSummary; error?: string }>;
    execute: (filePath: string, passphrase: string) => Promise<{ success: boolean; recoveryKey?: string; error?: string }>;
    executeFromSettings: (filePath: string, passphrase: string) => Promise<{ success: boolean; error?: string }>;
    getBackupClients: (filePath: string, passphrase: string) => Promise<{ clients?: BackupClientInfo[]; backupInfo?: { filePath: string; fileModified: string; schemaVersion: number }; error?: string }>;
    importClients: (filePath: string, passphrase: string, clientIds: number[]) => Promise<ImportResult>;
    getCurrentSummary: () => Promise<BackupSummary>;
    getPendingRecoveryKey: () => Promise<string | null>;
    clearPendingRecoveryKey: () => Promise<void>;
  };
  // ── Encryption ──
  encryption: {
    getStatus: () => Promise<{ needsSetup: boolean; needsPassphrase: boolean; needsMigration: boolean; decryptionNeeded?: boolean }>;
    setup: (passphrase: string) => Promise<{ success: boolean; recoveryKey?: string; error?: string }>;
    setupPlaintext: () => Promise<{ success: boolean }>;
    unlock: (passphrase: string) => Promise<{ success: boolean; error?: string }>;
    unlockWithRecovery: (recoveryKey: string) => Promise<{ success: boolean; error?: string }>;
    changePassphrase: (current: string, newPass: string) => Promise<{ success: boolean; error?: string }>;
    regenerateRecoveryKey: (passphrase: string) => Promise<{ success: boolean; recoveryKey?: string; error?: string }>;
    verifyPassphrase: (passphrase: string) => Promise<boolean>;
    migrateAndSetup: (passphrase: string) => Promise<{ success: boolean; recoveryKey?: string; error?: string }>;
    onDbReady: (callback: () => void) => () => void;
  };
  // ── Physician Directory ──
  physicians: {
    list: (filters?: { search?: string; favoritesOnly?: boolean }) => Promise<Physician[]>;
    get: (id: number) => Promise<Physician>;
    create: (data: Partial<Physician>) => Promise<Physician>;
    update: (id: number, data: Partial<Physician>) => Promise<Physician>;
    delete: (id: number) => Promise<boolean>;
    search: (query: string) => Promise<Physician[]>;
  };
  // ── Fax ──
  fax: {
    send: (data: { documentId?: number; docType?: 'eval' | 'note' | 'document'; documents?: Array<{ id: number; type: 'eval' | 'note' | 'document' }>; physicianId?: number; faxNumber: string; clientId?: number; requestSignature?: boolean; recipientName?: string; coverNote?: string }) => Promise<FaxLogEntry>;
    getStatus: (faxLogId: number) => Promise<FaxLogEntry>;
    listInbox: () => Promise<FaxLogEntry[]>;
    listOutbox: () => Promise<FaxLogEntry[]>;
    listTracked: (opts?: { days?: number }) => Promise<TrackedFax[]>;
    markReturned: (args: { faxLogId: number; returned: boolean; note?: string }) => Promise<any>;
    retry: (faxLogId: number) => Promise<any>;
    retrieveFax: (providerFaxId: string) => Promise<{ base64Pdf: string; filename: string }>;
    matchToClient: (faxLogId: number, clientId: number) => Promise<FaxLogEntry>;
    getOutboundByClient: (clientId: number) => Promise<FaxTrackingEntry[]>;
    saveToChart: (data: { faxLogId: number; clientId: number; category: string; linkToOutboundFaxId?: number }) => Promise<FaxLogEntry>;
    pollStatuses: () => Promise<{ updated: number }>;
    pollInbox: () => Promise<{ newFaxes: number; suggestions: InboundFaxSuggestion[] }>;
    /** Unfiled inbound faxes that look like signed copies of something we sent. */
    getInboundSuggestions: () => Promise<InboundFaxSuggestion[]>;
    /** "Not this one" — stop suggesting this inbound fax as a signed copy. */
    dismissInboundSuggestion: (faxLogId: number) => Promise<boolean>;
    // Provider management
    setProvider: (type: string, credentials: Record<string, string>) => Promise<boolean>;
    getProviderStatus: () => Promise<{ configured: boolean; provider: FaxProviderType | null; faxNumber?: string }>;
    testProvider: () => Promise<{ success: boolean; message: string; faxNumber?: string; balance?: string }>;
    removeProvider: () => Promise<boolean>;
  };
  // ── Email (Pro) ──
  email: {
    send: (params: { to: string; cc?: string; subject: string; bodyText: string; bodyHtml?: string; attachments?: Array<{ fileName: string; contentBase64: string; contentType?: string }>; replyTo?: string; clientId?: number }) => Promise<{ success: boolean; messageId: string; error?: string }>;
    setProvider: (type: string, credentials: Record<string, string>) => Promise<boolean>;
    getProviderStatus: () => Promise<{ configured: boolean; provider: string | null; fromAddress?: string }>;
    testProvider: () => Promise<{ success: boolean; message: string; fromAddress?: string }>;
    removeProvider: () => Promise<boolean>;
  };
  // ── SMS / Text Messaging (Pro) ──
  sms: {
    setProvider: (type: string, credentials: Record<string, string>) => Promise<boolean>;
    getProviderStatus: () => Promise<{ configured: boolean; provider: string | null; fromNumber?: string }>;
    testProvider: () => Promise<{ success: boolean; message: string; fromNumber?: string }>;
    removeProvider: () => Promise<boolean>;
    pollInbox: () => Promise<{ confirmed: number; cancelled: number }>;
  };
  // ── Appointment Reminders (Pro) ──
  reminders: {
    runDue: () => Promise<{ sent: number; failed: number; skipped: number; busy?: boolean }>;
    sendForAppointment: (appointmentId: number) => Promise<{ success: boolean; status: 'sent' | 'failed' | 'skipped'; channel?: 'sms' | 'email'; error?: string }>;
    getConfig: () => Promise<{ leadHours: number; smsTemplate: string; emailSubject: string; emailBody: string; defaultMeetingLink: string }>;
    saveConfig: (cfg: { leadHours?: number; smsTemplate?: string; emailSubject?: string; emailBody?: string; defaultMeetingLink?: string }) => Promise<{ success: boolean }>;
  };
  // ── Intake Forms ──
  intakeForms: {
    listTemplates: () => Promise<IntakeFormTemplate[]>;
    getTemplate: (id: number) => Promise<IntakeFormTemplate>;
    updateTemplate: (id: number, data: Partial<IntakeFormTemplate>) => Promise<IntakeFormTemplate>;
    resetTemplate: (slug: string) => Promise<IntakeFormTemplate>;
    generatePdf: (data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => Promise<{ base64Pdf: string; filename: string }>;
    savePdf: (data: { base64Pdf: string; filename: string }) => Promise<string | null>;
    prepareEmail: (data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => Promise<{
      emailConfigured: boolean;
      fromAddress: string;
      to: string;
      subject: string;
      bodyText: string;
      formNames: string[];
    }>;
    email: (data: { templateIds: number[]; clientId?: number; fillable?: boolean; to: string; subject: string; bodyText: string }) => Promise<{
      success: boolean;
      error?: string;
    }>;
    reorderTemplates: (ids: number[]) => Promise<boolean>;
    /** Upload the practice's own blank intake PDF (file picked in a dialog). null if the picker was closed. */
    uploadPdf: (opts?: { name?: string; active?: boolean }) => Promise<IntakeFormTemplate | null>;
    replacePdf: (id: number) => Promise<IntakeFormTemplate | null>;
    scanPdfFields: (id: number) => Promise<IntakeFormTemplate>;
    saveFieldMap: (id: number, map: Record<string, string>) => Promise<IntakeFormTemplate>;
    deleteOwnPdf: (id: number) => Promise<boolean>;
    openPdf: (id: number) => Promise<boolean>;
    /** Fax the intake packet (pre-filled) to a client. Returns the fax_log row. */
    fax: (data: { templateIds: number[]; clientId: number; faxNumber: string; recipientName?: string; coverNote?: string; saveFaxToClient?: boolean; abn?: AbnInput | null }) => Promise<any>;
    previewAbn: (data: { clientId: number; abn: AbnInput }) => Promise<boolean>;
    buildAbnPdf: (data: { clientId: number; abn: AbnInput }) => Promise<{ base64Pdf: string; filename: string }>;
    checkAbn: (abn: AbnInput) => Promise<string[]>;
  };
  // ── Intake Email template (Pro) ──
  intakeEmail: {
    getConfig: () => Promise<{ subject: string; body: string }>;
    saveConfig: (cfg: { subject?: string; body?: string }) => Promise<{ success: boolean }>;
  };
  // ── Sent Messages log (reminders + invoice/intake emails, from the audit log) ──
  messages: {
    listSent: (opts?: { limit?: number; offset?: number }) => Promise<SentMessage[]>;
  };
  // ── Email a bundle of client documents (GFE, intake, superbill, invoices, uploads) ──
  clientDocuments: {
    emailBundle: (data: {
      clientId: number;
      to: string;
      subject: string;
      bodyText: string;
      specs: ClientDocumentEmailSpec[];
    }) => Promise<{ success: boolean; error?: string; count: number; skipped: Array<{ label: string; reason: string }> }>;
  };
  // ── Waitlist (Pro) ──
  waitlist: {
    list: (filters?: { status?: string; discipline?: string }) => Promise<WaitlistEntry[]>;
    create: (data: Partial<WaitlistEntry>) => Promise<WaitlistEntry>;
    update: (id: number, data: Partial<WaitlistEntry>) => Promise<WaitlistEntry>;
    delete: (id: number) => Promise<boolean>;
    search: (query: string) => Promise<WaitlistEntry[]>;
    convertToClient: (id: number) => Promise<WaitlistEntry>;
    linkClient: (waitlistId: number, clientId: number) => Promise<WaitlistEntry>;
    count: () => Promise<number>;
    contactLog: {
      list: (waitlistId: number) => Promise<WaitlistContactLogEntry[]>;
      create: (data: { waitlist_id: number; contacted_at?: string; note?: string }) => Promise<WaitlistContactLogEntry>;
      update: (id: number, data: { contacted_at?: string; note?: string }) => Promise<WaitlistContactLogEntry>;
      delete: (id: number) => Promise<boolean>;
    };
  };
  // ── Good Faith Estimates (No Surprises Act) ──
  gfe: {
    generate: (data: GFEGenerateRequest) => Promise<{ gfeId: number; documentId: number; base64Pdf: string; filename: string; estimatedTotal: number }>;
    save: (data: { base64Pdf: string; filename: string }) => Promise<boolean>;
    list: (clientId: number) => Promise<GoodFaithEstimate[]>;
    get: (id: number) => Promise<GoodFaithEstimate | null>;
  };
  // ── Dev (temporary) ──
  dev: {
    seedDemoData: () => Promise<{ seeded: boolean; message: string; counts?: any }>;
  };
}

declare global {
  interface Window {
    api: PocketChartAPI;
  }
}
