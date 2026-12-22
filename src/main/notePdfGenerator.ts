/**
 * Clinical Note + Evaluation PDF Generator
 *
 * Generates downloadable PDFs for:
 *  - Client SOAP notes (with CPT/units)
 *  - Contractor SOAP notes (with med history / interventions, no CPT)
 *  - Client evaluations (rich, discipline-aware)
 *  - Bulk packets (multiple signed notes for one patient, one page break per note)
 *
 * Mirrors the layout conventions used by buildInvoicePdf / buildSuperbillPdf in main.ts
 * (jsPDF, letter format, 40pt margins, Helvetica, practice header with optional logo).
 */

import { jsPDF } from 'jspdf';
import { DISCHARGE_REASON_LABELS, DISCHARGE_GOAL_STATUS_LABELS, DISCHARGE_RECOMMENDATION_LABELS, PROGRESS_REPORT_GOAL_STATUS_LABELS } from '../shared/types';
import type { ContractDischargeData, DischargeData, DischargeReason, DischargeGoalStatus, DischargeRecommendation, ProgressReportGoalStatus, SignatureLog } from '../shared/types';
import { allTimeSegments, totalSegmentMinutes } from '../shared/timeSegments';
import { parseSessionGoals, formatSessionGoalsForPdf, fmtPct } from '../shared/contractGoals';

// ── Colors (kept local; mirrors PDF_COLORS in main.ts) ──
const COLORS = {
  heading:      [35, 55, 75] as [number, number, number],
  body:         [51, 51, 51] as [number, number, number],
  label:        [100, 110, 120] as [number, number, number],
  light:        [140, 150, 160] as [number, number, number],
  accent:       [44, 82, 130] as [number, number, number],
  divider:      [210, 216, 224] as [number, number, number],
  signedGreen:  [21, 128, 61] as [number, number, number],
  draftAmber:   [180, 83, 9] as [number, number, number],
  footer:       [100, 110, 120] as [number, number, number],
  confidential: [180, 50, 50] as [number, number, number],
  // SOAP section left-border colors (match in-app UI)
  soapS:        [59, 130, 246] as [number, number, number],
  soapO:        [16, 185, 129] as [number, number, number],
  soapA:        [245, 158, 11] as [number, number, number],
  soapP:        [139, 92, 246] as [number, number, number],
};

// ── Shared types (kept loose; we pass DB rows through) ──
export interface NoteRow {
  id: number;
  date_of_service: string;
  time_in?: string;
  time_out?: string;
  extra_time_segments?: string; // JSON [{time_in,time_out}] — blocks 2..n of a split visit
  units?: number;
  cpt_code?: string;
  cpt_codes?: string; // JSON array on client notes
  cpt_modifiers?: string; // JSON array on client notes
  place_of_service?: string;
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  goals_addressed?: string; // JSON array of goal IDs
  signed_at?: string | null;
  signature_typed?: string;
  // Contractor-only extras
  medical_history?: string;
  interventions_provided?: string;
  long_term_goals?: string;
  short_term_goals?: string;
  session_goals?: string; // contract session notes: per-goal % + baseline (see shared/contractGoals.ts)
  contractor_patient_name?: string;
  patient_name?: string;
  entity_name?: string;
  note_type?: string;
  /** JSON: ContractDischargeData on a contract discharge note, DischargeData on a client's. */
  discharge_data?: string;
  progress_report_data?: string; // JSON ProgressReportData (client progress reports)
  contractor_patient_id?: number | null;
}

/** One goal's row in a client's progress report or discharge summary (progress_report_goals). */
export interface ReportGoalPdfRow {
  goal_id?: number;
  goal_text_snapshot?: string;
  status_at_report?: string;
  current_value?: string;
  measurement_type?: string;
  performance_data?: string;
  clinical_notes?: string;
}

export interface EvalRow {
  id: number;
  client_id?: number | null;
  eval_date: string;
  discipline?: string;
  content?: string; // JSON
  signed_at?: string | null;
  signature_typed?: string;
  eval_type?: string;
}

export interface PatientInfo {
  first_name?: string;
  last_name?: string;
  dob?: string;
  mrn?: string;
}

export interface PracticeInfo {
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  phone?: string;
  npi?: string;
  tax_id?: string;
  license_number?: string;
  /** PT | OT | ST | MFT — drives the discipline-name subtitle on contractor PDFs. */
  discipline?: string;
}

export interface EntityInfo {
  name?: string;
}

export interface GoalInfo {
  id: number;
  text?: string;
  category?: string;
}

// ── Helpers ──

function formatDate(raw?: string): string {
  if (!raw) return '';
  try {
    return new Date(raw + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return raw;
  }
}

function formatDateTime(raw?: string): string {
  if (!raw) return '';
  try {
    const d = new Date(raw);
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch {
    return raw;
  }
}

function formatTime12(raw?: string): string {
  if (!raw) return '';
  const [hStr, mStr] = raw.split(':');
  const h = parseInt(hStr, 10);
  if (isNaN(h)) return raw;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${ampm}`;
}

function patientFullName(p: PatientInfo | null | undefined, fallback?: string): string {
  if (p && (p.first_name || p.last_name)) {
    return `${p.first_name || ''} ${p.last_name || ''}`.trim();
  }
  return (fallback || '').trim() || 'Unknown patient';
}

function sanitizeFilename(s: string): string {
  return (s || '').replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
}

/** Map the practice's stored discipline code to its full clinical name. */
function disciplineLabel(code: string | undefined): string {
  switch ((code || '').toUpperCase()) {
    case 'PT':  return 'Physical Therapy';
    case 'OT':  return 'Occupational Therapy';
    case 'ST':  return 'Speech-Language Pathology';
    case 'MFT': return 'Marriage & Family Therapy';
    default:    return code || '';
  }
}

/** What kind of note/eval this is, in human-readable form (e.g., "Evaluation", "Treatment Note"). */
function noteKindLabel(noteType: string | undefined): string {
  switch ((noteType || '').toLowerCase()) {
    case 'evaluation':      return 'Evaluation';
    case 'progress_report': return 'Progress Report';
    case 'discharge':       return 'Discharge Summary';
    default:                return 'Treatment Note';
  }
}

// ── Layout primitives ──

interface Layout {
  doc: jsPDF;
  pageWidth: number;
  pageHeight: number;
  marginLeft: number;
  marginRight: number;
  maxWidth: number;
  y: number;
}

function createLayout(): Layout {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginLeft = 40;
  const marginRight = 40;
  return {
    doc,
    pageWidth,
    pageHeight,
    marginLeft,
    marginRight,
    maxWidth: pageWidth - marginLeft - marginRight,
    y: 40,
  };
}

function checkPageBreak(L: Layout, needed: number): void {
  if (L.y + needed > L.pageHeight - 50) {
    L.doc.addPage();
    L.y = 40;
  }
}

/** Header options. When `entityName` is set, we switch to "contractor mode": the entity name
 *  goes on top with a discipline+kind subtitle, and the practice attribution is rendered
 *  smaller at the bottom of the doc (above the signature block). This matches what contracting
 *  agencies expect — their own letterhead, not the provider's. */
interface HeaderOptions {
  practice: PracticeInfo | null;
  logoBase64: string | null;
  /** Top-right tag for non-contractor docs (e.g., "EVALUATION", "SESSION NOTE"). Ignored in contractor mode. */
  title: string;
  /** When set, switches to contractor layout. */
  entityName?: string;
  /** When set, used as the subtitle under the entity name (e.g., "Speech-Language Pathology Evaluation"). */
  subtitle?: string;
}

function drawPracticeHeader(L: Layout, opts: HeaderOptions): void {
  const { doc, marginLeft, marginRight, pageWidth } = L;
  const { practice, logoBase64, title, entityName, subtitle } = opts;
  const contractorMode = Boolean(entityName);

  if (contractorMode) {
    // ── Contractor layout: entity name dominates the top, practice attribution moves to footer. ──
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.heading);
    doc.text(entityName!, marginLeft, L.y + 4);
    L.y += 22;

    if (subtitle) {
      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.accent);
      doc.text(subtitle, marginLeft, L.y);
      L.y += 14;
    }

    doc.setTextColor(...COLORS.body);
    L.y += 8;
  } else {
    // ── Default (client) layout: practice info top with optional logo, doc-type tag top-right. ──
    let textStartX = marginLeft;
    if (logoBase64) {
      try {
        const fmt = logoBase64.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(logoBase64, fmt, marginLeft, L.y - 6, 48, 48);
        textStartX = marginLeft + 56;
      } catch { /* skip logo */ }
    }

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.heading);
    doc.text(practice?.name || 'Practice', textStartX, L.y);
    L.y += 14;

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.label);
    if (practice?.address) { doc.text(practice.address, textStartX, L.y); L.y += 11; }
    const csz = [practice?.city, practice?.state, practice?.zip].filter(Boolean).join(', ');
    if (csz) { doc.text(csz, textStartX, L.y); L.y += 11; }
    if (practice?.phone) { doc.text(`Phone: ${practice.phone}`, textStartX, L.y); L.y += 11; }
    const npiTax: string[] = [];
    if (practice?.npi) npiTax.push(`NPI: ${practice.npi}`);
    if (practice?.tax_id) npiTax.push(`Tax ID: ${practice.tax_id}`);
    if (npiTax.length) { doc.text(npiTax.join('  |  '), textStartX, L.y); L.y += 11; }

    // Right-aligned doc-type tag
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.accent);
    doc.text(title, pageWidth - marginRight, 56, { align: 'right' });

    doc.setTextColor(...COLORS.body);

    if (logoBase64) L.y = Math.max(L.y, 96);
    L.y = Math.max(L.y, 110);
  }

  // Divider (both modes)
  doc.setLineWidth(1.5);
  doc.setDrawColor(...COLORS.accent);
  doc.line(marginLeft, L.y, pageWidth - marginRight, L.y);
  doc.setDrawColor(0, 0, 0);
  L.y += 20;
}

/** Two-column patient info block.
 *  When `entityInHeader` is true, we skip the "Entity:" row since it's already shown above. */
function drawPatientBlock(
  L: Layout,
  patient: PatientInfo | null,
  patientNameFallback: string,
  entity: EntityInfo | null | undefined,
  dateOfService: string,
  extras: Array<{ label: string; value: string }> = [],
  entityInHeader: boolean = false,
): void {
  const { doc, marginLeft, pageWidth, marginRight } = L;
  const colRightX = pageWidth / 2 + 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text('PATIENT', marginLeft, L.y);
  doc.text('VISIT', colRightX, L.y);
  L.y += 14;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.body);

  // Left column items
  const leftStartY = L.y;
  let leftY = L.y;
  const drawLeftRow = (label: string, value: string) => {
    if (!value) return;
    doc.setFont('helvetica', 'bold');
    doc.text(label, marginLeft, leftY);
    doc.setFont('helvetica', 'normal');
    doc.text(value, marginLeft + 70, leftY);
    leftY += 13;
  };

  drawLeftRow('Name:', patientFullName(patient, patientNameFallback));
  if (patient?.dob) drawLeftRow('DOB:', formatDate(patient.dob));
  if (patient?.mrn) drawLeftRow('MRN:', patient.mrn);
  if (entity?.name && !entityInHeader) drawLeftRow('Agency:', entity.name);

  // Right column items
  let rightY = leftStartY;
  const drawRightRow = (label: string, value: string) => {
    if (!value) return;
    doc.setFont('helvetica', 'bold');
    doc.text(label, colRightX, rightY);
    doc.setFont('helvetica', 'normal');
    doc.text(value, colRightX + 80, rightY);
    rightY += 13;
  };

  drawRightRow('Date of Service:', formatDate(dateOfService));
  for (const e of extras) drawRightRow(e.label, e.value);

  L.y = Math.max(leftY, rightY) + 10;
  doc.setDrawColor(...COLORS.divider);
  doc.line(marginLeft, L.y, pageWidth - marginRight, L.y);
  doc.setDrawColor(0, 0, 0);
  L.y += 16;
}

/** Render one named section with optional left accent bar. */
function drawSection(L: Layout, title: string, body: string, accent?: [number, number, number]): void {
  if (!body || !body.trim()) return;
  const { doc, marginLeft, maxWidth } = L;
  const lines = doc.splitTextToSize(body, maxWidth - 12);
  const blockHeight = 18 + lines.length * 12 + 4;
  checkPageBreak(L, blockHeight);

  // Optional accent bar
  if (accent) {
    doc.setFillColor(accent[0], accent[1], accent[2]);
    doc.rect(marginLeft, L.y - 10, 3, blockHeight - 4, 'F');
  }

  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text(title, marginLeft + (accent ? 10 : 0), L.y);
  L.y += 14;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.body);
  doc.text(lines, marginLeft + (accent ? 10 : 0), L.y);
  L.y += lines.length * 12 + 8;
}

/** Signature block — shows signed name + timestamp + clinician credentials (NPI, license),
 *  or an unsigned-draft notice. We keep this tight: no practice address/phone/tax-id, since
 *  for contractor work the entity already knows who you are, and for insurance work the
 *  practice info lives in the top header. */
function drawSignatureBlock(
  L: Layout,
  signedAt: string | null | undefined,
  signatureTyped: string | undefined,
  practice: PracticeInfo | null,
): void {
  const { doc, marginLeft, pageWidth, marginRight } = L;
  checkPageBreak(L, 70);

  L.y += 6;
  doc.setDrawColor(...COLORS.divider);
  doc.line(marginLeft, L.y, pageWidth - marginRight, L.y);
  doc.setDrawColor(0, 0, 0);
  L.y += 18;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text('ELECTRONIC SIGNATURE', marginLeft, L.y);
  L.y += 14;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  if (signedAt) {
    doc.setTextColor(...COLORS.signedGreen);
    doc.text(`Signed by: ${signatureTyped || '—'}`, marginLeft, L.y);
    L.y += 12;
    doc.setTextColor(...COLORS.body);
    doc.text(`Signed at: ${formatDateTime(signedAt)}`, marginLeft, L.y);
    L.y += 12;

    // Clinician credentials — combined onto one line, NPI first then License.
    const creds: string[] = [];
    if (practice?.npi)            creds.push(`NPI: ${practice.npi}`);
    if (practice?.license_number) creds.push(`License #: ${practice.license_number}`);
    if (creds.length) {
      doc.setTextColor(...COLORS.label);
      doc.text(creds.join('   ·   '), marginLeft, L.y);
      L.y += 12;
    }
  } else {
    doc.setTextColor(...COLORS.draftAmber);
    doc.text('UNSIGNED DRAFT — not a finalized clinical record', marginLeft, L.y);
    L.y += 12;
  }
  doc.setTextColor(...COLORS.body);
}

/**
 * One amendment of a signed note or evaluation: the document was opened, changed and signed
 * again. It prints at the bottom of the document, newest last: when, by whom, why, what changed.
 */
export interface NoteAmendmentRow {
  /** Plain-words lines, one per thing that changed. */
  changes: string[];
  reason?: string;
  /** When the amendment was signed. */
  signed_at?: string | null;
  /** Who signed the amendment. */
  signature_typed?: string;
  /** When the version it replaced had been signed. */
  previous_signed_at?: string | null;
}

function drawNoteAmendments(L: Layout, amendments: NoteAmendmentRow[] | undefined): void {
  if (!amendments || amendments.length === 0) return;
  const { doc, marginLeft, pageWidth, marginRight } = L;
  const width = pageWidth - marginLeft - marginRight;
  const write = (text: string, indent = 0) => {
    const lines: string[] = doc.splitTextToSize(text, width - indent);
    for (const line of lines) { checkPageBreak(L, 12); doc.text(line, marginLeft + indent, L.y); L.y += 12; }
  };
  amendments.forEach((a, i) => {
    checkPageBreak(L, 70);
    L.y += 12;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.heading);
    doc.text(amendments.length > 1 ? `AMENDMENT ${i + 1} OF ${amendments.length}` : 'AMENDMENT', marginLeft, L.y);
    L.y += 14;

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    write(`Amended ${formatDateTime(a.signed_at || undefined)}${a.signature_typed ? ` by ${a.signature_typed}` : ''}.`
      + (a.previous_signed_at ? ` The version signed ${formatDateTime(a.previous_signed_at)} is kept on file.` : ''));
    doc.setTextColor(...COLORS.label);
    write(`Reason: ${a.reason || ''}`);
    doc.setTextColor(...COLORS.body);
    if (a.changes.length > 0) {
      write('What changed:');
      for (const change of a.changes) write(`- ${change}`, 10);
    }
    L.y += 2;
  });
}

/** Marks a PDF of an earlier signed version, so it is never mistaken for the current one. */
function drawVersionNote(L: Layout, text: string | null | undefined): void {
  if (!text) return;
  const { doc, marginLeft, pageWidth, marginRight } = L;
  const width = pageWidth - marginLeft - marginRight;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  const lines: string[] = doc.splitTextToSize(text, width - 16);
  const height = lines.length * 12 + 10;
  checkPageBreak(L, height + 8);
  doc.setDrawColor(180, 83, 9);
  doc.setFillColor(255, 251, 235);
  doc.rect(marginLeft, L.y - 9, width, height, 'FD');
  doc.setTextColor(146, 64, 14);
  doc.text(lines, marginLeft + 8, L.y + 4);
  L.y += height + 6;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.body);
}

/** Human-readable goal value with its unit (e.g. "80%"), falling back to the raw value. */
function formatGoalValue(value: unknown, measurementType?: string): string {
  if (value === null || value === undefined || value === '') return '';
  const v = String(value).trim();
  if (!v) return '';
  if (measurementType === 'percentage' && !v.endsWith('%')) return `${v}%`;
  return v;
}

/** Eval goals: numbered [STG]/[LTG] goal text, each with a muted detail line
 *  (domain · baseline → target · instrument · target date). Long goal text wraps. */
function drawEvalGoals(L: Layout, entries: any[]): void {
  const { doc, marginLeft, maxWidth } = L;
  const stgs = entries.filter((g) => String(g?.goal_type || '').toUpperCase() !== 'LTG');
  const ltgs = entries.filter((g) => String(g?.goal_type || '').toUpperCase() === 'LTG');
  // Long-term goals first (the overarching outcome), then the short-term steps toward it.
  const ordered = [...ltgs, ...stgs];
  if (ordered.length === 0) return;

  checkPageBreak(L, 40);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text('Goals', marginLeft, L.y);
  L.y += 14;

  const indent = 36;
  ordered.forEach((g: any, i: number) => {
    const type = String(g?.goal_type || '').toUpperCase();
    const target = formatGoalValue(g?.target_value ?? g?.target, g?.measurement_type);
    const baseline = formatGoalValue(g?.baseline_value ?? g?.baseline, g?.measurement_type);
    const text = String(g?.goal_text || g?.composed_text || g?.text || '').trim()
      || [g?.category, target ? `target ${target}` : ''].filter(Boolean).join(' — ')
      || 'Goal';

    const meta: string[] = [];
    if (g?.category) meta.push(String(g.category));
    // Plain ASCII only here: jsPDF's built-in Helvetica has no glyph for arrows and
    // silently mangles the whole line's spacing when it meets one.
    if (baseline || target) meta.push(`Baseline ${baseline || 'n/a'} to target ${target || 'n/a'}`);
    if (g?.instrument) meta.push(String(g.instrument));
    if (g?.target_date) meta.push(`Target date ${formatDate(String(g.target_date))}`);
    if (g?.recert_status === 'met') meta.push('Goal met');
    else if (g?.recert_status === 'discontinued') meta.push('Discontinued');
    else if (g?.is_carried_over) meta.push('Carried over');

    doc.setFontSize(9.5);
    const bodyLines: string[] = doc.splitTextToSize(text, maxWidth - indent);
    doc.setFontSize(8.5);
    const metaLines: string[] = meta.length ? doc.splitTextToSize(meta.join('   ·   '), maxWidth - indent) : [];
    const blockHeight = bodyLines.length * 12 + metaLines.length * 11 + 8;
    checkPageBreak(L, blockHeight);

    // Number + type tag in the gutter
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.accent);
    doc.text(`${i + 1}.`, marginLeft, L.y);
    if (type) {
      doc.setFontSize(7);
      doc.text(type, marginLeft + 13, L.y - 0.5);
    }

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text(bodyLines, marginLeft + indent, L.y);
    L.y += bodyLines.length * 12;

    if (metaLines.length) {
      doc.setFontSize(8.5);
      doc.setTextColor(...COLORS.label);
      doc.text(metaLines, marginLeft + indent, L.y - 1);
      L.y += metaLines.length * 11;
    }
    L.y += 8;
  });
  L.y += 4;
  doc.setTextColor(...COLORS.body);
}

/** Physician certification — blank signature/date lines for the referring MD to sign
 *  the plan of care on paper (or via fax-back). Name + NPI pre-filled when known. */
function drawPhysicianCertification(
  L: Layout,
  physician: PhysicianInfo | null,
  frequencyDuration?: string,
  certPeriod?: { from: string; through: string } | null,
): void {
  const { doc, marginLeft, pageWidth, marginRight, maxWidth } = L;
  checkPageBreak(L, 130);

  L.y += 10;
  doc.setDrawColor(...COLORS.divider);
  doc.line(marginLeft, L.y, pageWidth - marginRight, L.y);
  doc.setDrawColor(0, 0, 0);
  L.y += 18;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text('PHYSICIAN CERTIFICATION', marginLeft, L.y);
  L.y += 14;

  const freq = frequencyDuration?.trim() ? ` (${frequencyDuration.trim()})` : '';
  const period = certPeriod?.from && certPeriod.through
    ? ` for the certification period ${formatDate(certPeriod.from)} through ${formatDate(certPeriod.through)}`
    : '';
  const statement =
    `I have reviewed this evaluation and the plan of care above${freq}${period}. I certify that the patient is under my care ` +
    `and that the services outlined are medically necessary.`;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.body);
  const stmtLines: string[] = doc.splitTextToSize(statement, maxWidth);
  doc.text(stmtLines, marginLeft, L.y);
  L.y += stmtLines.length * 11 + 22;

  const sigW = 250;
  const dateX = marginLeft + 300;
  const dateW = 120;

  // Signature + date lines
  doc.setDrawColor(...COLORS.label);
  doc.setLineWidth(0.6);
  doc.line(marginLeft, L.y, marginLeft + sigW, L.y);
  doc.line(dateX, L.y, dateX + dateW, L.y);
  L.y += 11;
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.label);
  doc.text('Physician Signature', marginLeft, L.y);
  doc.text('Date', dateX, L.y);
  L.y += 24;

  // Printed name + NPI lines (pre-filled when we know the referring MD)
  const name = physician?.name?.trim() || '';
  const npi = physician?.npi?.trim() || '';
  doc.setFontSize(9.5);
  doc.setTextColor(...COLORS.body);
  if (name) doc.text(name, marginLeft, L.y - 3);
  if (npi) doc.text(npi, dateX, L.y - 3);
  doc.line(marginLeft, L.y, marginLeft + sigW, L.y);
  doc.line(dateX, L.y, dateX + dateW, L.y);
  doc.setLineWidth(0.3);
  doc.setDrawColor(0, 0, 0);
  L.y += 11;
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.label);
  doc.text('Physician Name (Print)', marginLeft, L.y);
  doc.text('NPI', dateX, L.y);
  L.y += 12;
  doc.setTextColor(...COLORS.body);
  doc.setFont('helvetica', 'normal');
}

/** Footer on every page (confidentiality + page numbers). */
function addFooters(L: Layout): void {
  const { doc, pageWidth, pageHeight } = L;
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(...COLORS.confidential);
    doc.text(
      'This document contains confidential health information. Unauthorized disclosure is prohibited.',
      pageWidth / 2, pageHeight - 20, { align: 'center' }
    );
    if (totalPages > 1) {
      doc.setTextColor(...COLORS.footer);
      doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
    }
  }
  doc.setTextColor(0, 0, 0);
}

// ── SOAP body renderer (shared by client + contractor notes) ──

/** Parse a goal list column from the notes table. Mirrors parseGoalList() in ContractorNotePage.
 *  Handles three formats: empty, JSON array of {text, timeframe}, or legacy plaintext. */
function parseStoredGoals(raw: string | null | undefined): Array<{ text: string; timeframe: string; baseline?: string }> {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((g: any) => ({ text: String(g?.text ?? ''), timeframe: String(g?.timeframe ?? ''), baseline: String(g?.baseline ?? '') }))
        .filter(g => g.text.trim() || g.timeframe.trim());
    }
  } catch {
    // legacy plaintext
  }
  return [{ text: raw, timeframe: '' }];
}

/** Render a list of goal entries as numbered lines with "[timeframe]" prefix when set. */
function formatStoredGoals(entries: Array<{ text: string; timeframe: string; baseline?: string }>): string {
  return entries
    .map((g, i) => {
      const tf = g.timeframe.trim() ? ` [${g.timeframe.trim()}]` : '';
      const text = g.text.trim() || '(no description)';
      const base = g.baseline && g.baseline.trim() ? `\n    Baseline: ${fmtPct(g.baseline.trim())}` : '';
      return `${i + 1}.${tf} ${text}${base}`;
    })
    .join('\n\n');
}

/** Render the discharge-specific sections for a contractor discharge note. */
function renderDischargeBody(L: Layout, note: NoteRow): void {
  let dc: ContractDischargeData | null = null;
  try { dc = note.discharge_data ? JSON.parse(note.discharge_data) as ContractDischargeData : null; } catch { dc = null; }
  if (!dc) return;

  // Discharge details
  const detail: string[] = [];
  detail.push(`Reason: ${DISCHARGE_REASON_LABELS[dc.discharge_reason as DischargeReason] || dc.discharge_reason}${dc.discharge_reason_detail ? ` — ${dc.discharge_reason_detail}` : ''}`);
  if (dc.start_of_care) detail.push(`Start of care: ${dc.start_of_care}`);
  if (dc.discharge_date) detail.push(`Discharge date: ${dc.discharge_date}`);
  if (dc.total_visits) detail.push(`Total visits: ${dc.total_visits}`);
  const freq = [dc.frequency_per_week ? `${dc.frequency_per_week}x/week` : '', dc.duration_weeks ? `${dc.duration_weeks} weeks` : ''].filter(Boolean).join(' × ');
  if (freq) detail.push(`Frequency: ${freq}`);
  if (dc.discipline) detail.push(`Discipline: ${dc.discipline}`);
  if (dc.primary_dx) detail.push(`Primary Dx: ${dc.primary_dx}`);
  drawSection(L, 'Discharge Details', detail.join('\n'));

  // Final goal status
  if (dc.goal_statuses && dc.goal_statuses.length > 0) {
    const body = dc.goal_statuses
      .map(g => `[${g.goal_type}] ${g.text} — ${DISCHARGE_GOAL_STATUS_LABELS[g.status as DischargeGoalStatus] || g.status}`)
      .join('\n\n');
    drawSection(L, 'Final Goal Status', body);
  }

  if (dc.discharge_summary) drawSection(L, 'Discharge Summary', dc.discharge_summary);

  // Recommendations
  const recs: string[] = [];
  for (const r of (dc.recommendations || [])) {
    recs.push(`• ${DISCHARGE_RECOMMENDATION_LABELS[r as DischargeRecommendation] || r}`);
  }
  if (dc.referral_to) recs.push(`Referral to: ${dc.referral_to}`);
  if (dc.return_to_therapy_if) recs.push(`Return to therapy if: ${dc.return_to_therapy_if}`);
  if (dc.equipment_details) recs.push(`Equipment: ${dc.equipment_details}`);
  if (dc.additional_recommendations) recs.push(dc.additional_recommendations);
  if (recs.length > 0) drawSection(L, 'Recommendations', recs.join('\n'));
}

/** A client's progress report or discharge summary: its goals and summary, after the note sections. */
function renderClientReport(L: Layout, note: NoteRow, reportGoals: ReportGoalPdfRow[] | undefined): void {
  const isDischarge = note.note_type === 'discharge';
  const goalLines = (reportGoals || []).map((g) => {
    const status = isDischarge
      ? DISCHARGE_GOAL_STATUS_LABELS[g.status_at_report as DischargeGoalStatus]
      : PROGRESS_REPORT_GOAL_STATUS_LABELS[g.status_at_report as ProgressReportGoalStatus];
    const detail = [
      g.current_value ? `${isDischarge ? 'Final level' : 'Current level'}: ${formatGoalValue(g.current_value, g.measurement_type)}` : '',
      g.performance_data ? `${isDischarge ? 'Final performance' : 'Performance'}: ${g.performance_data}` : '',
      g.clinical_notes ? `${isDischarge ? 'Summary' : 'Clinical notes'}: ${g.clinical_notes}` : '',
    ].filter(Boolean).map((t) => `   ${t}`);
    return [`[${status || g.status_at_report || 'No status'}] ${g.goal_text_snapshot || ''}`, ...detail].join('\n');
  });

  if (!isDischarge) {
    if (goalLines.length > 0) drawSection(L, 'Goal Progress', goalLines.join('\n\n'));
    let pr: Record<string, any> = {};
    try { pr = note.progress_report_data ? JSON.parse(note.progress_report_data) || {} : {}; } catch { pr = {}; }
    drawSection(L, 'Clinical Summary', pr.clinical_summary || '');
    drawSection(L, 'Justification for Continued Treatment', pr.continued_treatment_justification || '');
    drawSection(L, 'Plan of Care Update', pr.plan_of_care_update || '');
    const period: string[] = [];
    const freq = [pr.frequency_per_week ? `${pr.frequency_per_week}x/week` : '', pr.duration_weeks ? `for ${pr.duration_weeks} weeks` : ''].filter(Boolean).join(' ');
    if (freq) period.push(`Frequency / duration: ${freq}`);
    if (pr.report_period_start || pr.report_period_end) {
      period.push(`Report period: ${[pr.report_period_start, pr.report_period_end].filter(Boolean).map((d: string) => formatDate(d)).join(' to ')}`);
    }
    if (pr.visits_in_period) period.push(`Visits in period: ${pr.visits_in_period}`);
    drawSection(L, 'Report Period', period.join('\n'));
    return;
  }

  let dc: Partial<DischargeData> = {};
  try { dc = note.discharge_data ? JSON.parse(note.discharge_data) || {} : {}; } catch { dc = {}; }
  const details: string[] = [];
  if (dc.discharge_reason) {
    details.push(`Reason: ${DISCHARGE_REASON_LABELS[dc.discharge_reason as DischargeReason] || dc.discharge_reason}${dc.discharge_reason_detail ? ` — ${dc.discharge_reason_detail}` : ''}`);
  }
  if (dc.start_of_care) details.push(`Start of care: ${formatDate(dc.start_of_care)}`);
  details.push(`Discharge date: ${formatDate(dc.discharge_date || note.date_of_service)}`);
  if (dc.total_visits) details.push(`Total visits: ${dc.total_visits}`);
  const freq = [dc.frequency_per_week ? `${dc.frequency_per_week}x/week` : '', dc.duration_weeks ? `${dc.duration_weeks} weeks` : ''].filter(Boolean).join(' × ');
  if (freq) details.push(`Frequency: ${freq}`);
  if (dc.primary_dx) details.push(`Primary diagnosis: ${dc.primary_dx}`);
  drawSection(L, 'Discharge Details', details.join('\n'));
  if (goalLines.length > 0) drawSection(L, 'Final Goal Status', goalLines.join('\n\n'));
  drawSection(L, 'Prior Level of Function', dc.prior_level_of_function || '');
  drawSection(L, 'Current Level of Function', dc.current_level_of_function || '');
  const recs: string[] = [];
  for (const r of dc.recommendations || []) recs.push(`• ${DISCHARGE_RECOMMENDATION_LABELS[r as DischargeRecommendation] || r}`);
  if (dc.referral_to) recs.push(`Referred to: ${dc.referral_to}`);
  if (dc.return_to_therapy_if) recs.push(`Return to therapy if: ${dc.return_to_therapy_if}`);
  if (dc.equipment_details) recs.push(`Equipment: ${dc.equipment_details}`);
  if (dc.additional_recommendations) recs.push(dc.additional_recommendations);
  drawSection(L, 'Recommendations', recs.join('\n'));
}

function renderNoteBody(L: Layout, note: NoteRow, goals: GoalInfo[] | undefined, reportGoals?: ReportGoalPdfRow[]): void {
  // A client's progress report or discharge summary (not a contract visit's discharge).
  const clientReport = !note.contractor_patient_id && (note.note_type === 'progress_report' || note.note_type === 'discharge');
  if (note.note_type === 'discharge' && !clientReport) {
    renderDischargeBody(L, note);
  } else {
    // Eval-only extras (when this note is a contractor eval)
    if (note.medical_history) {
      drawSection(L, 'Background / Medical History', note.medical_history);
    }
    if (note.interventions_provided) {
      drawSection(L, 'What Was Completed', note.interventions_provided);
    }
    const ltgList = parseStoredGoals(note.long_term_goals);
    if (ltgList.length > 0) {
      drawSection(L, 'Long-Term Goals', formatStoredGoals(ltgList));
    }
    const stgList = parseStoredGoals(note.short_term_goals);
    if (stgList.length > 0) {
      drawSection(L, 'Short-Term Goals', formatStoredGoals(stgList));
    }
  }

  drawSection(L, 'Subjective', note.subjective || '', COLORS.soapS);
  drawSection(L, 'Objective',  note.objective  || '', COLORS.soapO);
  // Contract session notes: goals with baseline + this session's % (agency rule may list every goal).
  if (note.note_type !== 'evaluation' && note.note_type !== 'discharge') {
    const goalsBody = formatSessionGoalsForPdf(parseSessionGoals(note.session_goals), (d) => formatDate(d));
    if (goalsBody) drawSection(L, 'Goals This Session', goalsBody);
  }
  drawSection(L, 'Assessment', note.assessment || '', COLORS.soapA);
  drawSection(L, 'Plan',       note.plan       || '', COLORS.soapP);

  // Goals addressed (only if we resolved any)
  if (goals && goals.length > 0) {
    const goalsBody = goals.map((g, i) => `${i + 1}. ${g.text || `Goal #${g.id}`}`).join('\n');
    drawSection(L, 'Goals Addressed', goalsBody);
  }

  if (clientReport) renderClientReport(L, note, reportGoals);
}

/** Extract visit-extras (time, units, CPT) into label/value pairs for the patient block. */
function visitExtras(note: NoteRow): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  // One line per time block; split visits (double session w/ a break) list each block,
  // and total minutes sums the blocks so the break isn't counted.
  const segments = allTimeSegments(note);
  const total = totalSegmentMinutes(segments);
  segments.forEach((seg, i) => {
    const range = [formatTime12(seg.time_in), formatTime12(seg.time_out)].filter(Boolean).join(' – ');
    const mins = totalSegmentMinutes([seg]);
    out.push({ label: i === 0 ? 'Time:' : '', value: mins > 0 && segments.length > 1 ? `${range} (${mins} min)` : range });
  });
  if (total > 0) out.push({ label: 'Total Time:', value: `${total} min` });
  if (note.units) out.push({ label: 'Units:', value: String(note.units) });

  // CPT codes — may be JSON array (client notes) or single code (contractor)
  let cpts: Array<{ code: string; units?: number }> = [];
  if (note.cpt_codes) {
    try {
      const parsed = JSON.parse(note.cpt_codes);
      if (Array.isArray(parsed)) cpts = parsed.filter(c => c?.code);
    } catch { /* ignore */ }
  }
  if (cpts.length === 0 && note.cpt_code) cpts = [{ code: note.cpt_code }];
  if (cpts.length > 0) {
    const cptStr = cpts
      .map(c => c.units && c.units !== 1 ? `${c.code} (${c.units}u)` : c.code)
      .join(', ');
    out.push({ label: 'CPT:', value: cptStr });
  }

  return out;
}

// ── Public builders ──

export interface BuildNotePdfArgs {
  note: NoteRow;
  patient: PatientInfo | null;
  practice: PracticeInfo | null;
  entity?: EntityInfo | null;
  goals?: GoalInfo[];
  /** Amendments signed after the note was first signed. */
  amendments?: NoteAmendmentRow[];
  /** A client's progress report or discharge summary: its goal rows. */
  reportGoals?: ReportGoalPdfRow[];
  /** Set when this PDF shows an earlier signed version: printed in a box under the header. */
  versionNote?: string | null;
  logoBase64?: string | null;
}

export function buildNotePdf(args: BuildNotePdfArgs): { base64Pdf: string; filename: string } {
  const { note, patient, practice, entity, goals, amendments, reportGoals, versionNote, logoBase64 } = args;
  const L = createLayout();

  const isContractor = Boolean(entity?.name);
  const isEval = note.note_type === 'evaluation';
  // Top-right tag for client mode only (contractor mode shows the kind in the subtitle instead).
  const tag = isEval ? 'EVALUATION' : note.note_type === 'progress_report' ? 'PROGRESS REPORT' : note.note_type === 'discharge' ? 'DISCHARGE SUMMARY' : 'SESSION NOTE';
  const subtitle = isContractor
    ? `${disciplineLabel(practice?.discipline)} ${noteKindLabel(note.note_type)}`.trim()
    : undefined;

  drawPracticeHeader(L, {
    practice,
    logoBase64: logoBase64 ?? null,
    title: tag,
    entityName: isContractor ? entity!.name : undefined,
    subtitle,
  });
  drawVersionNote(L, versionNote);
  drawPatientBlock(
    L,
    patient,
    note.contractor_patient_name || note.patient_name || '',
    entity ?? null,
    note.date_of_service,
    visitExtras(note),
    isContractor,
  );
  renderNoteBody(L, note, goals, reportGoals);
  drawSignatureBlock(L, note.signed_at, note.signature_typed, practice);
  drawNoteAmendments(L, amendments);
  addFooters(L);

  const filename = buildNoteFilename(note, patient);
  const pdfOutput = L.doc.output('arraybuffer');
  const base64Pdf = Buffer.from(pdfOutput).toString('base64');
  return { base64Pdf, filename };
}

function buildNoteFilename(note: NoteRow, patient: PatientInfo | null): string {
  const last = sanitizeFilename(patient?.last_name || (note.contractor_patient_name || note.patient_name || '').split(' ').slice(-1)[0] || 'Patient');
  const first = sanitizeFilename(patient?.first_name || (note.contractor_patient_name || note.patient_name || '').split(' ')[0] || '');
  const date = note.date_of_service || new Date().toISOString().slice(0, 10);
  const kind = note.note_type === 'evaluation' ? 'Eval' : note.note_type === 'discharge' ? 'Discharge' : note.note_type === 'progress_report' ? 'Progress_Report' : 'Note';
  return `${kind}_${last}${first ? '_' + first : ''}_${date}.pdf`;
}

// ── Physician signature log (audit trail for one eval) ──

export interface BuildSignatureLogPdfArgs {
  log: SignatureLog;
  practice: PracticeInfo | null;
  logoBase64?: string | null;
}

function fmtLogDateTime(raw?: string | null): string {
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Dated audit trail of everything done to obtain the physician's signature on a plan of care:
 *  each outbound fax attempt with its provider result, whether the signed copy came back, and
 *  every logged follow-up contact. Meant to answer "why don't you have a signature?" */
export function buildSignatureLogPdf(args: BuildSignatureLogPdfArgs): { base64Pdf: string; filename: string } {
  const { log, practice, logoBase64 } = args;
  const L = createLayout();
  const { doc, marginLeft, maxWidth } = L;

  drawPracticeHeader(L, { practice, logoBase64: logoBase64 ?? null, title: 'PHYSICIAN SIGNATURE LOG' });

  const evalKind = log.eval.eval_type === 'reassessment' ? 'Recertification' : log.eval.eval_type === 'discharge' ? 'Discharge' : 'Initial';
  const [first, ...rest] = log.eval.client_name.split(' ');
  drawPatientBlock(
    L,
    { first_name: first, last_name: rest.join(' ') },
    log.eval.client_name,
    null,
    log.eval.eval_date,
    [
      { label: 'Document:', value: `${evalKind} evaluation / plan of care` },
      { label: 'Signed:', value: log.eval.signed_at ? formatDate(log.eval.signed_at.slice(0, 10)) : 'Unsigned' },
    ],
  );

  // Physician
  const physLines: string[] = [];
  if (log.physician) {
    physLines.push(log.physician.name);
    if (log.physician.npi) physLines.push(`NPI: ${log.physician.npi}`);
    if (log.physician.fax) physLines.push(`Fax: ${log.physician.fax}`);
  } else {
    physLines.push('No referring physician on file');
  }
  drawSection(L, 'Referring / Certifying Physician', physLines.join('\n'));

  // Overall status
  const received = log.faxAttempts.find(a => a.received_back_at);
  const statusText = received
    ? `Signed copy received ${fmtLogDateTime(received.received_back_at)}.`
    : log.faxAttempts.length > 0
      ? 'Plan of care transmitted to physician; signed copy not yet received as of the date of this log.'
      : 'Plan of care has not yet been transmitted to the physician.';
  drawSection(L, 'Signature Status', statusText);

  // Fax attempts table
  checkPageBreak(L, 40);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text(`Fax Attempts (${log.faxAttempts.length})`, marginLeft, L.y);
  L.y += 14;

  if (log.faxAttempts.length === 0) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text('No fax attempts recorded.', marginLeft, L.y);
    L.y += 18;
  } else {
    const colX = [marginLeft, marginLeft + 120, marginLeft + 290, marginLeft + 440];
    const colW = [115, 165, 145, maxWidth - 440];
    const drawHeader = () => {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.label);
      doc.text('SENT', colX[0], L.y);
      doc.text('TO', colX[1], L.y);
      doc.text('RESULT', colX[2], L.y);
      doc.text('PAGES', colX[3], L.y);
      L.y += 6;
      doc.setDrawColor(...COLORS.divider);
      doc.line(marginLeft, L.y, marginLeft + maxWidth, L.y);
      doc.setDrawColor(0, 0, 0);
      L.y += 11;
    };
    drawHeader();
    for (const a of log.faxAttempts) {
      const resultLabel = a.received_back_at
        ? `Delivered; signed copy received ${fmtLogDateTime(a.received_back_at)}`
        : a.status === 'failed' ? `FAILED${a.error_message ? ': ' + a.error_message : ''}`
        : (a.status === 'queued' || a.status === 'sending') ? 'In progress (not confirmed)'
        : 'Delivered (confirmed by fax provider)';
      const toText = [a.physician_name || '', a.fax_number, a.fax_provider ? `via ${a.fax_provider}` : ''].filter(Boolean).join('\n');
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      const c0: string[] = doc.splitTextToSize(fmtLogDateTime(a.sent_at || a.created_at), colW[0]);
      const c1: string[] = doc.splitTextToSize(toText, colW[1]);
      const c2: string[] = doc.splitTextToSize(resultLabel, colW[2]);
      const rows = Math.max(c0.length, c1.length, c2.length);
      const h = rows * 11 + 6;
      if (L.y + h > L.pageHeight - 50) { doc.addPage(); L.y = 40; drawHeader(); }
      doc.setTextColor(...COLORS.body);
      doc.text(c0, colX[0], L.y);
      doc.text(c1, colX[1], L.y);
      if (a.status === 'failed') doc.setTextColor(...COLORS.confidential);
      else if (a.received_back_at) doc.setTextColor(...COLORS.signedGreen);
      doc.text(c2, colX[2], L.y);
      doc.setTextColor(...COLORS.body);
      doc.text(a.pages ? String(a.pages) : '—', colX[3], L.y);
      L.y += h;
    }
    L.y += 6;
  }

  // Follow-up contacts
  checkPageBreak(L, 40);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.heading);
  doc.text(`Follow-up Contacts (${log.followups.length})`, marginLeft, L.y);
  L.y += 14;
  if (log.followups.length === 0) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text('No follow-up contacts logged.', marginLeft, L.y);
    L.y += 18;
  } else {
    const typeLabel: Record<string, string> = { phone: 'Phone call', email: 'Email', fax: 'Fax', in_person: 'In person', other: 'Other' };
    for (const f of log.followups) {
      const head = `${fmtLogDateTime(f.communication_date)}  ·  ${typeLabel[f.type] || f.type}${f.contact_name ? `  ·  ${f.contact_name}` : ''}`;
      doc.setFontSize(9);
      const body: string[] = doc.splitTextToSize(f.summary || '', maxWidth - 12);
      const h = 12 + body.length * 11 + 8;
      checkPageBreak(L, h);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.label);
      doc.text(head, marginLeft, L.y);
      L.y += 12;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.body);
      doc.text(body, marginLeft + 12, L.y);
      L.y += body.length * 11 + 8;
    }
  }

  // Attestation line
  checkPageBreak(L, 40);
  L.y += 8;
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(...COLORS.label);
  const note: string[] = doc.splitTextToSize(
    `Generated ${fmtLogDateTime(new Date().toISOString())} from PocketChart fax transmission records and the client communication log. ` +
    'Fax results are as reported by the fax service provider at the time of transmission.',
    maxWidth,
  );
  doc.text(note, marginLeft, L.y);
  L.y += note.length * 10;

  addFooters(L);

  const filename = `SignatureLog_${sanitizeFilename(rest.join(' ') || 'Patient')}${first ? '_' + sanitizeFilename(first) : ''}_${log.eval.eval_date || ''}.pdf`;
  const pdfOutput = doc.output('arraybuffer');
  return { base64Pdf: Buffer.from(pdfOutput).toString('base64'), filename };
}

// ── Evaluation builder ──

export interface PhysicianInfo {
  name?: string;
  npi?: string;
}

export interface BuildEvalPdfArgs {
  evaluation: EvalRow;
  patient: PatientInfo | null;
  practice: PracticeInfo | null;
  goals?: GoalInfo[];
  /** Referring / certifying physician — pre-fills the printed name + NPI under the MD signature line. */
  physician?: PhysicianInfo | null;
  /** The certification period this eval / recert covers (YYYY-MM-DD, both days included). */
  certPeriod?: { from: string; through: string } | null;
  /** The client's diagnoses, primary first (ICD-10 code and description). */
  diagnoses?: Array<{ code?: string; description?: string }> | null;
  /** Set when this PDF shows an earlier signed version: printed in a box under the header. */
  versionNote?: string | null;
  logoBase64?: string | null;
}

export function buildEvalPdf(args: BuildEvalPdfArgs): { base64Pdf: string; filename: string } {
  const { evaluation, patient, practice, goals, physician, certPeriod, diagnoses, versionNote, logoBase64 } = args;
  const L = createLayout();

  let content: any = {};
  try { content = JSON.parse(evaluation.content || '{}'); } catch { /* keep empty */ }

  // Title varies by eval_type
  const evalTypeLabel = (evaluation.eval_type || 'initial').toUpperCase();
  const title = evalTypeLabel === 'INITIAL' ? 'EVALUATION' : `${evalTypeLabel} EVALUATION`;

  drawPracticeHeader(L, {
    practice,
    logoBase64: logoBase64 ?? null,
    title,
  });
  drawVersionNote(L, versionNote);

  // Eval-specific visit extras (discipline)
  const extras: Array<{ label: string; value: string }> = [];
  if (evaluation.discipline) extras.push({ label: 'Discipline:', value: evaluation.discipline });
  if (content.frequency_duration) extras.push({ label: 'Frequency:', value: content.frequency_duration });
  if (certPeriod?.from && certPeriod.through) {
    extras.push({ label: 'Cert Period:', value: `${formatDate(certPeriod.from)} - ${formatDate(certPeriod.through)}` });
  }
  drawPatientBlock(L, patient, '', null, evaluation.eval_date, extras);

  // Diagnoses — a plan of care has to name them. Primary first.
  const dxLines = (diagnoses || [])
    .map((d) => [String(d.code || '').trim(), String(d.description || '').trim()].filter(Boolean).join(' - '))
    .filter(Boolean)
    .map((line, i, all) => (all.length > 1 ? `${i === 0 ? 'Primary' : 'Secondary'}: ${line}` : line));
  if (dxLines.length > 0) drawSection(L, dxLines.length > 1 ? 'Diagnoses' : 'Diagnosis', dxLines.join('\n'));

  // Referral section
  if (content.referral_source || content.referral_physician_npi) {
    const lines: string[] = [];
    if (content.referral_source) lines.push(`Source: ${content.referral_source}`);
    if (content.referral_physician_npi) lines.push(`Referring NPI: ${content.referral_physician_npi}`);
    drawSection(L, 'Referral', lines.join('\n'));
  }

  // Narrative sections
  drawSection(L, 'Medical History',          content.medical_history          || '');
  drawSection(L, 'Prior Level of Function',  content.prior_level_of_function  || '');
  drawSection(L, 'Current Complaints',       content.current_complaints       || '');

  // Objective Assessment — discipline-specific fields, only render ones with content
  const obj = content.objective_assessment || {};
  const enabled: string[] | undefined = content.enabled_objective_fields;
  const objLines: string[] = [];
  for (const [field, value] of Object.entries(obj) as Array<[string, string]>) {
    if (!value || typeof value !== 'string' || !value.trim()) continue;
    if (enabled && !enabled.includes(field)) continue;
    const label = field.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    objLines.push(`${label}:\n${value.trim()}`);
  }
  if (objLines.length > 0) {
    drawSection(L, 'Objective Assessment', objLines.join('\n\n'));
  }

  drawSection(L, 'Clinical Impression',     content.clinical_impression     || '');
  drawSection(L, 'Rehabilitation Potential', content.rehabilitation_potential || '');
  drawSection(L, 'Precautions',             content.precautions             || '');

  // Goals — prefer structured entries, fall back to legacy free-text
  if (Array.isArray(content.goal_entries) && content.goal_entries.length > 0) {
    drawEvalGoals(L, content.goal_entries);
  } else if (content.goals && content.goals.trim()) {
    drawSection(L, 'Goals', content.goals);
  } else if (goals && goals.length > 0) {
    const goalsBody = goals.map((g, i) => `${i + 1}. ${g.text || `Goal #${g.id}`}`).join('\n');
    drawSection(L, 'Goals', goalsBody);
  }

  drawSection(L, 'Treatment Plan',  content.treatment_plan  || '');

  // Initial session note (if present in eval content)
  const sn = content.session_note;
  if (sn && (sn.subjective || sn.objective || sn.assessment || sn.plan)) {
    checkPageBreak(L, 40);
    L.y += 6;
    L.doc.setFontSize(11);
    L.doc.setFont('helvetica', 'bold');
    L.doc.setTextColor(...COLORS.heading);
    L.doc.text('INITIAL SESSION NOTE', L.marginLeft, L.y);
    L.y += 16;
    L.doc.setTextColor(...COLORS.body);
    drawSection(L, 'Subjective', sn.subjective || '', COLORS.soapS);
    drawSection(L, 'Objective',  sn.objective  || '', COLORS.soapO);
    drawSection(L, 'Assessment', sn.assessment || '', COLORS.soapA);
    drawSection(L, 'Plan',       sn.plan       || '', COLORS.soapP);
  }

  drawSignatureBlock(L, evaluation.signed_at, evaluation.signature_typed, practice);
  // Amendments and date corrections made after signing stay on the record.
  // A timestamp prints as the local day it happened, not the UTC day its text starts with.
  const stampDay = (stamp?: string): string => {
    const d = stamp ? new Date(stamp) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  };
  const historyLines: string[] = [];
  if (Array.isArray(content.amendments)) {
    drawNoteAmendments(L, (content.amendments as Array<{ amended_at?: string; reason?: string; signature_typed?: string; changes?: string[]; previous?: { signed_at?: string } }>)
      .map((a) => ({
        changes: Array.isArray(a.changes) ? a.changes.map(String) : [],
        reason: a.reason || '',
        signed_at: a.amended_at || null,
        signature_typed: a.signature_typed || '',
        previous_signed_at: a.previous?.signed_at || null,
      })));
    if (content.amendments.length > 0) L.y += 6;
  }
  if (Array.isArray(content.date_corrections)) {
    for (const c of content.date_corrections as Array<{ from?: string; to?: string; reason?: string; corrected_at?: string }>) {
      historyLines.push(`Date corrected ${stampDay(c.corrected_at)}: was ${formatDate(c.from)}, now ${formatDate(c.to)}. Reason: ${c.reason || ''}`);
    }
  }
  if (historyLines.length > 0) {
    L.doc.setFontSize(8.5);
    L.doc.setFont('helvetica', 'normal');
    L.doc.setTextColor(...COLORS.label);
    for (const line of historyLines) {
      const lines: string[] = L.doc.splitTextToSize(line, L.pageWidth - L.marginLeft - L.marginRight);
      checkPageBreak(L, lines.length * 11 + 4);
      L.doc.text(lines, L.marginLeft, L.y);
      L.y += lines.length * 11;
    }
    L.doc.setTextColor(...COLORS.body);
  }
  drawPhysicianCertification(L, physician ?? null, content.frequency_duration, certPeriod ?? null);
  addFooters(L);

  const last = sanitizeFilename(patient?.last_name || 'Patient');
  const first = sanitizeFilename(patient?.first_name || '');
  const filename = `Eval_${last}${first ? '_' + first : ''}_${evaluation.eval_date}.pdf`;

  const pdfOutput = L.doc.output('arraybuffer');
  const base64Pdf = Buffer.from(pdfOutput).toString('base64');
  return { base64Pdf, filename };
}

// ── Bulk packet ──

export interface BuildBulkPdfArgs {
  notes: NoteRow[];
  patient: PatientInfo | null;
  practice: PracticeInfo | null;
  entity?: EntityInfo | null;
  /** Map of noteId -> resolved goals addressed in that note. */
  goalsByNoteId?: Record<number, GoalInfo[]>;
  /** Map of noteId -> amendments added after that note was signed. */
  amendmentsByNoteId?: Record<number, NoteAmendmentRow[]>;
  /** Map of noteId -> goal rows of a client's progress report or discharge summary. */
  reportGoalsByNoteId?: Record<number, ReportGoalPdfRow[]>;
  logoBase64?: string | null;
}

export function buildBulkNotesPdf(args: BuildBulkPdfArgs): { base64Pdf: string; filename: string } {
  const { notes, patient, practice, entity, goalsByNoteId, amendmentsByNoteId, reportGoalsByNoteId, logoBase64 } = args;
  if (notes.length === 0) {
    throw new Error('No notes provided for bulk PDF');
  }

  const sorted = [...notes].sort((a, b) => (a.date_of_service || '').localeCompare(b.date_of_service || ''));
  const isContractor = Boolean(entity?.name);
  const L = createLayout();

  // Packet cover page
  drawPracticeHeader(L, {
    practice,
    logoBase64: logoBase64 ?? null,
    title: 'NOTES PACKET',
    entityName: isContractor ? entity!.name : undefined,
    subtitle: isContractor ? `${disciplineLabel(practice?.discipline)} Notes Packet`.trim() : undefined,
  });

  const colRightX = L.pageWidth / 2 + 10;
  L.doc.setFontSize(10);
  L.doc.setFont('helvetica', 'bold');
  L.doc.setTextColor(...COLORS.heading);
  L.doc.text('PATIENT', L.marginLeft, L.y);
  L.doc.text('PACKET CONTENTS', colRightX, L.y);
  L.y += 14;

  L.doc.setFontSize(9.5);
  L.doc.setFont('helvetica', 'normal');
  L.doc.setTextColor(...COLORS.body);

  const leftStartY = L.y;
  let leftY = L.y;
  const drawLeftRow = (label: string, value: string) => {
    if (!value) return;
    L.doc.setFont('helvetica', 'bold');
    L.doc.text(label, L.marginLeft, leftY);
    L.doc.setFont('helvetica', 'normal');
    L.doc.text(value, L.marginLeft + 70, leftY);
    leftY += 13;
  };
  drawLeftRow('Name:', patientFullName(patient, sorted[0].contractor_patient_name || sorted[0].patient_name || ''));
  if (patient?.dob) drawLeftRow('DOB:', formatDate(patient.dob));
  if (patient?.mrn) drawLeftRow('MRN:', patient.mrn);
  if (entity?.name && !isContractor) drawLeftRow('Agency:', entity.name);

  let rightY = leftStartY;
  L.doc.setFont('helvetica', 'normal');
  L.doc.text(`${sorted.length} note${sorted.length !== 1 ? 's' : ''}`, colRightX, rightY);
  rightY += 13;
  const firstDate = formatDate(sorted[0].date_of_service);
  const lastDate = formatDate(sorted[sorted.length - 1].date_of_service);
  L.doc.text(firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`, colRightX, rightY);
  rightY += 13;
  L.doc.setTextColor(...COLORS.label);
  L.doc.text(`Generated: ${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`, colRightX, rightY);
  L.doc.setTextColor(...COLORS.body);

  L.y = Math.max(leftY, rightY) + 16;

  // Table of contents
  L.doc.setFontSize(10);
  L.doc.setFont('helvetica', 'bold');
  L.doc.setTextColor(...COLORS.heading);
  L.doc.text('Contents', L.marginLeft, L.y);
  L.y += 14;
  L.doc.setFontSize(9);
  L.doc.setFont('helvetica', 'normal');
  L.doc.setTextColor(...COLORS.body);
  sorted.forEach((n, i) => {
    checkPageBreak(L, 14);
    const kind = n.note_type === 'evaluation' ? 'Evaluation' : n.note_type === 'discharge' ? 'Discharge summary' : n.note_type === 'progress_report' ? 'Progress report' : 'Session note';
    const status = n.signed_at ? '✓' : '(draft)';
    L.doc.text(`${i + 1}.  ${formatDate(n.date_of_service)}  —  ${kind}  ${status}`, L.marginLeft + 10, L.y);
    L.y += 12;
  });

  // One note per page
  for (const n of sorted) {
    L.doc.addPage();
    L.y = 40;
    const tag = n.note_type === 'evaluation' ? 'EVALUATION' : n.note_type === 'progress_report' ? 'PROGRESS REPORT' : n.note_type === 'discharge' ? 'DISCHARGE SUMMARY' : 'SESSION NOTE';
    const subtitle = isContractor ? `${disciplineLabel(practice?.discipline)} ${noteKindLabel(n.note_type)}`.trim() : undefined;
    drawPracticeHeader(L, {
      practice,
      logoBase64: logoBase64 ?? null,
      title: tag,
      entityName: isContractor ? entity!.name : undefined,
      subtitle,
    });
    drawPatientBlock(
      L,
      patient,
      n.contractor_patient_name || n.patient_name || '',
      entity ?? null,
      n.date_of_service,
      visitExtras(n),
      isContractor,
    );
    renderNoteBody(L, n, goalsByNoteId?.[n.id], reportGoalsByNoteId?.[n.id]);
    drawSignatureBlock(L, n.signed_at, n.signature_typed, practice);
    drawNoteAmendments(L, amendmentsByNoteId?.[n.id]);
  }

  addFooters(L);

  const last = sanitizeFilename(patient?.last_name || sorted[0].contractor_patient_name?.split(' ').slice(-1)[0] || 'Patient');
  const first = sanitizeFilename(patient?.first_name || '');
  const dateRange = sorted[0].date_of_service === sorted[sorted.length - 1].date_of_service
    ? sorted[0].date_of_service
    : `${sorted[0].date_of_service}_to_${sorted[sorted.length - 1].date_of_service}`;
  const filename = `Notes_${last}${first ? '_' + first : ''}_${dateRange}.pdf`;

  const pdfOutput = L.doc.output('arraybuffer');
  const base64Pdf = Buffer.from(pdfOutput).toString('base64');
  return { base64Pdf, filename };
}
