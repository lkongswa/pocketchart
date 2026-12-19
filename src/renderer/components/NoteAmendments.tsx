import React, { useEffect, useRef, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import type { NoteAmendment } from '../../shared/types';

interface NoteAmendmentsProps {
  /** The SIGNED note these amendments belong to. */
  noteId: number;
  /** Open the "add an amendment" form straight away (the chart's Amend menu item). */
  startOpen?: boolean;
  onSaved?: () => void;
}

const stamp = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/**
 * Amendments to a signed note. The signed note is never changed: an amendment is text added
 * under it, with a required reason and its own date, time and signature. Each one prints on
 * the note's PDF and goes in the audit trail.
 */
export default function NoteAmendments({ noteId, startOpen, onSaved }: NoteAmendmentsProps) {
  const [amendments, setAmendments] = useState<NoteAmendment[]>([]);
  const [open, setOpen] = useState(Boolean(startOpen));
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [signer, setSigner] = useState('');
  const [signatureImage, setSignatureImage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cardRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    window.api.notes.listAmendments(noteId)
      .then((rows) => { if (!cancelled) setAmendments(rows || []); })
      .catch((err) => console.error('Failed to load amendments:', err));
    // The signature saved in Settings, same as a new note uses.
    Promise.all([
      window.api.settings.get('signature_name'),
      window.api.settings.get('signature_credentials'),
      window.api.settings.get('signature_image'),
    ]).then(([name, creds, image]) => {
      if (cancelled) return;
      setSigner((prev) => prev || [name, creds].filter(Boolean).join(', '));
      if (image) setSignatureImage(image);
    }).catch(() => { /* typed by hand instead */ });
    return () => { cancelled = true; };
  }, [noteId]);

  // Came here from "Amend": bring the form into view.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      textRef.current?.focus({ preventScroll: true });
    }, 150);
    return () => clearTimeout(timer);
  }, [open]);

  const canSave = text.trim().length > 0 && reason.trim().length > 0 && signer.trim().length > 0 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      const rows = await window.api.notes.amend(noteId, {
        text: text.trim(), reason: reason.trim(), signature_typed: signer.trim(), signature_image: signatureImage,
      });
      setAmendments(rows || []);
      setText('');
      setReason('');
      setOpen(false);
      onSaved?.();
    } catch (err: any) {
      setError(String(err?.message || err || 'Could not save the amendment.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    if ((text.trim() || reason.trim()) && !window.confirm('Discard this amendment? It has not been saved.')) return;
    setText('');
    setReason('');
    setError('');
    setOpen(false);
  };

  return (
    <div className="card p-6 mb-6" ref={cardRef} data-note-amendments>
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <FilePlus2 className="w-5 h-5 text-[var(--color-primary)]" />
          <h2 className="section-title mb-0">Amendments</h2>
        </div>
        {!open && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
            Amend
          </button>
        )}
      </div>
      <p className="text-sm text-[var(--color-text-secondary)] mb-3">
        This note is signed, so it stays exactly as it was signed. To add or correct something, add an
        amendment. It is saved under the note with its own date, time and signature, and it prints on the PDF.
      </p>

      {amendments.length === 0 && !open && (
        <p className="text-sm text-[var(--color-text-secondary)] italic">No amendments.</p>
      )}

      {amendments.map((a, i) => (
        <div key={a.id} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 mb-3" data-amendment>
          <div className="text-xs font-semibold text-amber-800 mb-1">
            Amendment{amendments.length > 1 ? ` ${i + 1}` : ''} · signed {stamp(a.signed_at)} by {a.signature_typed}
          </div>
          <div className="text-xs text-amber-800 mb-2">Reason: {a.reason}</div>
          <div className="text-sm text-[var(--color-text)] whitespace-pre-wrap">{a.content}</div>
        </div>
      ))}

      {open && (
        <div className="rounded-lg border border-[var(--color-border)] p-4" data-amend-form>
          <div className="mb-3">
            <label className="label" htmlFor="amend-text">What are you adding?</label>
            <textarea
              id="amend-text"
              ref={textRef}
              className="textarea"
              rows={5}
              placeholder="Write the addition or correction. The signed note above is not changed."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="mb-3">
            <label className="label" htmlFor="amend-reason">Reason for the amendment</label>
            <input
              id="amend-reason"
              type="text"
              className="input"
              placeholder="e.g. Left out the home program"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="mb-3">
            <label className="label" htmlFor="amend-signer">Typed Signature</label>
            <input
              id="amend-signer"
              type="text"
              className="input"
              placeholder="e.g. Jane Smith, PT, DPT"
              value={signer}
              onChange={(e) => setSigner(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}
          <div className="flex items-center justify-end gap-3">
            <button type="button" className="btn-ghost" onClick={cancel} disabled={saving}>Cancel</button>
            <button type="button" className="btn-primary" onClick={save} disabled={!canSave}>
              {saving ? 'Saving...' : 'Sign amendment'}
            </button>
          </div>
          <p className="text-xs text-[var(--color-text-secondary)] mt-2 text-right">
            Once signed, an amendment cannot be edited or removed.
          </p>
        </div>
      )}
    </div>
  );
}
