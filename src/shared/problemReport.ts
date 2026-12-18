// Help / Report a problem — shared pieces used by main and renderer.
//
// PRIVACY RULE: a problem report must never carry patient data. Reports are
// built only from (1) the pills the user taps, (2) the words they type
// themselves (after a plain warning), and (3) technical context that is
// scrubbed here. The user is shown the exact report text before it leaves.

export interface ProblemErrorEntry {
  /** ISO time the error happened */
  at: string;
  /** Where it came from: an IPC channel name like "notes:save", or "page" */
  where: string;
  /** Error message AFTER scrubForReport() */
  message: string;
}

export interface ProblemDiagnostics {
  appVersion: string;
  os: string;
  recentErrors: ProblemErrorEntry[];
}

// Capitalised words that are ordinary error vocabulary, not names. Any other
// Capitalised word (other than the first word) is treated as possibly a name.
const SAFE_WORDS = new Set([
  'Cannot', 'Can', 'Could', 'Failed', 'Fail', 'Invalid', 'No', 'Not', 'Error', 'Unexpected',
  'Network', 'Request', 'Timeout', 'Timed', 'Unknown', 'Missing', 'Unable', 'The', 'This',
  'Please', 'Check', 'Database', 'Connection', 'Permission', 'Access', 'Denied', 'File',
  'Object', 'Array', 'Function', 'Promise', 'Maximum', 'Internal', 'Server', 'Bad', 'Gateway',
  'Service', 'Unavailable', 'Too', 'Many', 'Requests', 'Forbidden', 'Unauthorized', 'Found',
  'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'AbortError', 'DOMException',
  'PocketChart', 'Electron', 'SQLite', 'Gmail', 'Google', 'Workspace', 'Stripe', 'Telnyx',
  'Sinch', 'Documo', 'Fax', 'Email', 'Settings', 'Windows', 'Chromium', 'JSON', 'Uncaught',
  'Undefined', 'Null', 'True', 'False', 'Attempted', 'Received', 'Expected', 'Did',
  'Something', 'Went', 'Wrong', 'Unhandled', 'Rejection', 'Uncaught', 'An', 'A', 'Is', 'Was',
  // PocketChart's own nouns — product vocabulary, not people
  'Client', 'Patient', 'Note', 'Notes', 'Evaluation', 'Eval', 'Invoice', 'Appointment', 'Claim',
  'Physician', 'Practice', 'Session', 'Goal', 'Payment', 'Superbill', 'Intake', 'Form',
  'Document', 'Calendar', 'Billing', 'Contract', 'Entity', 'License', 'Backup', 'Signature',
]);

// ALL-CAPS tokens kept because they are technical codes, not names.
const SAFE_CAPS = /^(PDF|SMTP|IPC|CPT|NPI|HTTP|HTTPS|URL|API|SQL|DB|ID|OK|EDI|ERA|CMS|ABN|ICD|PIN|TLS|SSL|ENOENT|EACCES|EPERM|EBUSY|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|NOT|NULL|UNIQUE|FOREIGN|KEY|CHECK)$/;

const REDACTED = '[hidden]';

/**
 * Remove anything from an error message that could identify a patient or
 * the user: quoted text, emails, phone numbers, dates, long numbers, file
 * paths, and capitalised words that could be names. Errs on hiding too much.
 */
export function scrubForReport(input: unknown, maxLen = 160): string {
  let s = String(input ?? '').replace(/\s+/g, ' ').trim();
  // Stack traces and anything after a newline are dropped by the whitespace
  // collapse above; also cut "at Foo (file:...)" frames if present.
  s = s.replace(/\s+at\s+.*$/, '');
  // Windows / unix file paths (can include the user's account name)
  s = s.replace(/[A-Za-z]:\\[^\s'"]*/g, REDACTED);
  s = s.replace(/(?:file:\/\/)?\/(?:Users|home|tmp|var|private)\/[^\s'"]*/gi, REDACTED);
  // URLs (may carry ids / query strings)
  s = s.replace(/\bhttps?:\/\/[^\s'"]+/gi, '[link]');
  // Emails
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, REDACTED);
  // Quoted text — keep only short lowercase identifiers like 'notes:save'
  s = s.replace(/(["'`])(.*?)\1/g, (_m, q, inner: string) =>
    /^[a-z0-9_.:\-/]{1,40}$/.test(inner) ? `${q}${inner}${q}` : `${q}${REDACTED}${q}`);
  // Dates like 2026-12-18, 12/18/2026, 12-18-26
  s = s.replace(/\b\d{4}-\d{1,2}-\d{1,2}(T[\d:.]+Z?)?\b/g, REDACTED);
  s = s.replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, REDACTED);
  // Phone numbers and any run of 4+ digits (MRNs, member ids, SSNs, zips)
  s = s.replace(/\+?\(?\d[\d\s().-]{6,}\d/g, REDACTED);
  s = s.replace(/\d{4,}/g, REDACTED);
  // Capitalised words that might be names. Even the first word is checked:
  // "Jane Doe not found" must not leak "Jane".
  s = s.replace(/\b[A-Za-z][A-Za-z'’-]*\b/g, (w) => {
    if (/^[A-Z][a-z]/.test(w)) {
      if (SAFE_WORDS.has(w) || /(Error|Exception)$/.test(w)) return w;
      return REDACTED;
    }
    if (/^[A-Z]{2,}$/.test(w)) {
      return SAFE_CAPS.test(w) ? w : REDACTED;
    }
    return w;
  });
  // Collapse runs of [hidden]
  s = s.replace(/(\[hidden\][\s,]*){2,}/g, `${REDACTED} `).trim();
  if (s.length > maxLen) s = s.slice(0, maxLen - 1) + '…';
  return s;
}

/** Turn a route like /clients/42/note/7 into /clients/:id/note/:id */
export function scrubRoute(pathname: string): string {
  const path = (pathname || '/').split(/[?#]/)[0];
  return path
    .split('/')
    .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f-]{8,}$/i.test(seg) ? ':id' : seg))
    .join('/') || '/';
}
