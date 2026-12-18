// Where "Report a problem" reports go. This is the ONLY place that decides.
//
// Lyda's choice (2026-12-18): 'email-app'. Send opens the user's own email app
// with the report filled in, to support@pocketchart.app; they press Send there.
// No server, no token in the app. The panel also always offers Copy.
// Other modes are left as slots so a later change only touches this file:
//   'copy-only' – nothing opens; the report is copied to paste into an email
//   'webhook'   – POST to an endpoint we run (e.g. a Make webhook)
// The panel only calls deliverReport(); it doesn't care which one is used.

export const SUPPORT_EMAIL = 'support@pocketchart.app';

export type ReportDeliveryMode = 'email-app' | 'copy-only' | 'webhook';

export const REPORT_DELIVERY = 'email-app' as ReportDeliveryMode;

export interface ProblemReport {
  subject: string;
  /** The full report text, exactly as shown in "See exactly what gets sent" */
  body: string;
}

export interface DeliveryResult {
  ok: boolean;
  /** Short line for the panel's done screen */
  message: string;
}

/** Full text for the clipboard, with the address so it can be pasted anywhere. */
export function reportForClipboard(r: ProblemReport): string {
  return `To: ${SUPPORT_EMAIL}\nSubject: ${r.subject}\n\n${r.body}`;
}

export async function deliverReport(r: ProblemReport): Promise<DeliveryResult> {
  switch (REPORT_DELIVERY) {
    case 'email-app': {
      // Main fixes the recipient and trims to fit a mailto link.
      const opened = await window.api.help.openReportEmail({ subject: r.subject, body: r.body });
      return opened
        ? { ok: true, message: 'Check it over, then press Send in your email app.' }
        : { ok: false, message: `Your email app didn't open. Copy the report and email it to ${SUPPORT_EMAIL}.` };
    }
    case 'copy-only': {
      await navigator.clipboard.writeText(reportForClipboard(r));
      return { ok: true, message: `Copied. Paste it into an email to ${SUPPORT_EMAIL}.` };
    }
    case 'webhook':
    default:
      throw new Error('This way of sending reports is not set up yet.');
  }
}
