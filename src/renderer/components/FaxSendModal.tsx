import React, { useState, useEffect } from 'react';
import { X, Send, CheckCircle, AlertCircle } from 'lucide-react';
import PhysicianCombobox from './PhysicianCombobox';
import type { Physician, ClientDocument } from '../../shared/types';

export type FaxDocType = 'eval' | 'note' | 'document';

const COVER_NOTE_MAX = 600;
/** One-click notes for the cover sheet. */
const COVER_NOTE_PICKS = [
  { label: 'Updated plan of care', text: 'Updated plan of care. This replaces the copy sent earlier. Please sign and return this one.' },
  { label: 'Resending', text: 'Resending in case the first copy did not come through. Please disregard if you already have it.' },
  { label: 'Second request', text: 'Second request. We have not received the signed copy yet. Please sign and return.' },
];

interface FaxSendModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId?: number;
  /** The ID of the eval, note, or client_document to fax */
  documentId?: number;
  /** What kind of document the ID refers to */
  docType?: FaxDocType;
  /** Pre-populate with this physician (from client.referring_physician_id) */
  referringPhysicianId?: number | null;
  /** Fallback: free-text physician name (from client.referring_physician) */
  referringPhysicianName?: string;
  /** Fallback: free-text referring fax (from client.referring_fax) */
  referringFax?: string;
  /** Called after a fax is successfully queued (e.g., to refresh outbox). Receives the recipient so
   *  the caller can toast "Fax queued to Dr. X". */
  onSent?: (info: { recipientName: string; faxNumber: string }) => void;
}

export default function FaxSendModal({ isOpen, onClose, clientId, documentId, docType, referringPhysicianId, referringPhysicianName, referringFax, onSent }: FaxSendModalProps) {
  const [selectedPhysician, setSelectedPhysician] = useState<Physician | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [manualFax, setManualFax] = useState('');
  const [documents, setDocuments] = useState<ClientDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<number | undefined>(documentId);
  const [selectedDocType, setSelectedDocType] = useState<FaxDocType | undefined>(docType);
  const [requestSignature, setRequestSignature] = useState(false);
  // A short note printed on the cover sheet (every fax goes out with one).
  const [coverNote, setCoverNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setSelectedDocId(documentId);
      setSelectedDocType(docType);
      setRequestSignature(false);
      setCoverNote('');
      setSending(false);
      setSent(false);
      setError(null);
    } else {
      setSelectedPhysician(null);
      setRecipientName('');
      setManualFax('');
      setRequestSignature(false);
      setError(null);
    }
  }, [isOpen, documentId, docType]);

  // Pre-populate referring physician when modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (!referringPhysicianId && !referringPhysicianName && !referringFax) return;

    window.api.physicians.list().then((physicians: Physician[]) => {
      // Try exact ID match first
      if (referringPhysicianId) {
        const match = physicians.find(p => p.id === referringPhysicianId);
        if (match) { setSelectedPhysician(match); setRecipientName(match.name); return; }
      }
      // Fallback: match by name
      if (referringPhysicianName) {
        const nameMatch = physicians.find(p =>
          p.name.toLowerCase() === referringPhysicianName.toLowerCase()
        );
        if (nameMatch) { setSelectedPhysician(nameMatch); setRecipientName(nameMatch.name); return; }
      }
      // Fallback: no directory record — still seed the recipient name AND fax from the
      // chart's free-text referring fields so the practitioner sees who it's going to.
      if (referringPhysicianName) setRecipientName(referringPhysicianName);
      if (referringFax) setManualFax(referringFax);
    });
  }, [isOpen, referringPhysicianId, referringPhysicianName, referringFax]);

  // Load client documents only when docType is 'document' or not set (fallback picker)
  useEffect(() => {
    if (!isOpen || !clientId) return;
    if (docType === 'eval' || docType === 'note') return; // no need to list documents
    window.api.documents.list({ clientId }).then((docs: ClientDocument[]) => {
      setDocuments(docs.filter(d => !d.deleted_at));
    });
  }, [isOpen, clientId, docType]);

  const faxNumber = selectedPhysician?.fax_number || manualFax;

  const handleSend = async () => {
    if (!faxNumber) return;
    setSending(true);
    setError(null);
    try {
      await window.api.fax.send({
        documentId: selectedDocId,
        docType: selectedDocType || 'document',
        physicianId: selectedPhysician?.id,
        faxNumber,
        clientId,
        requestSignature,
        recipientName: recipientName.trim() || undefined,
        coverNote: coverNote.trim() || undefined,
      });
      setSent(true);
      onSent?.({ recipientName: recipientName.trim() || selectedPhysician?.name || '', faxNumber });
    } catch (err: any) {
      console.error('Failed to send fax:', err);
      setError(err?.message || 'Failed to send fax. Check your fax credentials in Settings.');
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  const docLabel = docType === 'eval' ? 'Evaluation' : docType === 'note' ? 'Note' : 'Document';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md mx-4">
        {/* Header */}
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">
            Send Fax
          </h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          {sent ? (
            <div className="text-center py-4">
              <CheckCircle className="mx-auto mb-2 text-green-500" size={32} />
              <div className="text-green-600 font-medium">Fax queued successfully!</div>
              <p className="text-sm text-[var(--color-text-secondary)] mt-1">
                Track status in the Fax Center outbox.
              </p>
              <button type="button" className="btn-primary mt-4" onClick={onClose}>Done</button>
            </div>
          ) : (
            <>
              {/* Document info */}
              {documentId && (
                <div className="text-sm bg-gray-50 px-3 py-2 rounded border border-[var(--color-border)]">
                  <span className="text-[var(--color-text-secondary)]">Sending:</span>{' '}
                  <span className="font-medium text-[var(--color-text)]">{docLabel}</span>
                </div>
              )}

              {/* Recipient */}
              <div>
                <label className="label">Recipient</label>
                <PhysicianCombobox
                  value={recipientName}
                  physicianId={selectedPhysician?.id}
                  onChange={(physician, name) => {
                    setSelectedPhysician(physician);
                    setRecipientName(physician ? physician.name : name);
                    if (physician?.fax_number) setManualFax('');
                  }}
                  placeholder="Search physician or enter fax number..."
                />
              </div>

              {!selectedPhysician?.fax_number && (
                <div>
                  <label className="label">Fax Number</label>
                  <input
                    type="tel"
                    className="input w-full"
                    value={manualFax}
                    onChange={(e) => setManualFax(e.target.value)}
                    placeholder="(555) 123-4567"
                  />
                </div>
              )}

              {selectedPhysician?.fax_number && (
                <div className="text-sm text-[var(--color-text-secondary)] bg-gray-50 px-3 py-2 rounded">
                  Fax: {selectedPhysician.fax_number}
                </div>
              )}

              {/* Document selection — only for generic document faxing */}
              {!docType && clientId && documents.length > 0 && (
                <div>
                  <label className="label">Document</label>
                  <select
                    className="select w-full"
                    value={selectedDocId || ''}
                    onChange={(e) => setSelectedDocId(e.target.value ? Number(e.target.value) : undefined)}
                  >
                    <option value="">Select a document...</option>
                    {documents.map(doc => (
                      <option key={doc.id} value={doc.id}>{doc.original_name}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Note for the cover sheet */}
              <div data-fax-cover-note>
                <label className="label">Note on the cover sheet <span className="font-normal text-[var(--color-text-secondary)]">(optional)</span></label>
                <textarea
                  className="textarea text-sm"
                  rows={2}
                  maxLength={COVER_NOTE_MAX}
                  placeholder="e.g. Updated plan of care. Please sign this copy."
                  value={coverNote}
                  onChange={(e) => setCoverNote(e.target.value)}
                />
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  {COVER_NOTE_PICKS.map((pick) => (
                    <button
                      key={pick.label}
                      type="button"
                      className="px-2 py-0.5 rounded-full border border-[var(--color-border)] bg-white text-[11px] font-semibold text-[var(--color-text-secondary)] hover:bg-gray-50"
                      title={pick.text}
                      onClick={() => setCoverNote(pick.text)}
                    >
                      {pick.label}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] text-[var(--color-text-secondary)]">{coverNote.length}/{COVER_NOTE_MAX}</span>
                </div>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">
                  Every fax goes out with a cover sheet. This note is printed on it, in its own box.
                </p>
              </div>

              {/* Request Signature checkbox */}
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requestSignature}
                  onChange={(e) => setRequestSignature(e.target.checked)}
                  className="rounded border-gray-300 text-[var(--color-primary)] focus:ring-[var(--color-primary)]"
                />
                <span className="text-sm text-[var(--color-text)]">Request physician signature on this document</span>
              </label>

              {/* Error message */}
              {error && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700">
                  <AlertCircle size={16} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Send button */}
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  className="btn-primary flex items-center gap-2"
                  onClick={handleSend}
                  disabled={!faxNumber || sending}
                >
                  <Send size={14} />
                  {sending ? 'Sending...' : 'Send Fax'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
