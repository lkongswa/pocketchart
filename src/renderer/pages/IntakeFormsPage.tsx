import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FileText, Printer, GripVertical, ToggleLeft, ToggleRight, ChevronDown, ChevronRight, Upload, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { useIntakeForms } from '../hooks/useIntakeForms';
import IntakeTemplateEditor from '../components/IntakeTemplateEditor';
import IntakeFormPreview from '../components/IntakeFormPreview';
import IntakePacketBuilder from '../components/IntakePacketBuilder';
import PdfFieldMapper from '../components/PdfFieldMapper';
import type { IntakeFormTemplate, IntakeFormSection } from '../../shared/types';
import type { PracticeInfo } from '../../shared/intakeFormUtils';
import { openPdf } from '../components/pdf/openPdf';

export default function IntakeFormsPage() {
  const { templates, loading, refresh, updateTemplate, resetTemplate, reorderTemplates } = useIntakeForms();
  const [showPacketBuilder, setShowPacketBuilder] = useState(false);
  // Uploading the practice's own blank intake PDF
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [offerOnlyOwn, setOfferOnlyOwn] = useState<string | null>(null); // name of the form just uploaded
  const [pdfName, setPdfName] = useState('');
  const [editingTemplateId, setEditingTemplateId] = useState<number | null>(null);
  const [editingSections, setEditingSections] = useState<IntakeFormSection[] | undefined>(undefined);
  const [practiceInfo, setPracticeInfo] = useState<Partial<PracticeInfo>>({});
  const [logoBase64, setLogoBase64] = useState<string | null>(null);

  // DnD state
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const dragNodeRef = useRef<HTMLDivElement | null>(null);

  // Sorted templates by sort_order
  const sortedTemplates = [...templates].sort((a, b) => a.sort_order - b.sort_order);

  // Load practice info + logo for preview
  useEffect(() => {
    window.api.practice.get().then((practice: any) => {
      if (practice) {
        setPracticeInfo({
          name: practice.name || '',
          phone: practice.phone || '',
          address: practice.address || '',
          city: practice.city || '',
          state: practice.state || '',
          zip: practice.zip || '',
          npi: practice.npi || '',
          tax_id: practice.tax_id || '',
        });
      }
    });
    // Load practice logo
    window.api.logo.getBase64().then((data: string | null) => {
      setLogoBase64(data);
    });
  }, []);

  const editingTemplate = editingTemplateId
    ? sortedTemplates.find(t => t.id === editingTemplateId) || null
    : null;

  const cleanError = (err: any) => String(err?.message || err || 'Something went wrong').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  const handleUploadPdf = async () => {
    setUploadError(null);
    setUploading(true);
    try {
      const created = await window.api.intakeForms.uploadPdf();
      if (!created) return; // picker closed
      await refresh();
      setEditingTemplateId(created.id);
      setPdfName(created.name);
      // Most practices that upload their own packet don't want the built-in forms too.
      if (templates.some(t => !t.pdf_filename && t.is_active)) setOfferOnlyOwn(created.name);
    } catch (err) {
      setUploadError(cleanError(err));
    } finally {
      setUploading(false);
    }
  };

  const switchOffBuiltIns = async () => {
    for (const t of templates.filter(t => !t.pdf_filename && t.is_active)) {
      await window.api.intakeForms.updateTemplate(t.id, { is_active: false });
    }
    await refresh();
    setOfferOnlyOwn(null);
  };

  const handleReplacePdf = async (tmpl: IntakeFormTemplate) => {
    setUploadError(null);
    try {
      const updated = await window.api.intakeForms.replacePdf(tmpl.id);
      if (updated) await refresh();
    } catch (err) {
      setUploadError(cleanError(err));
    }
  };

  const handleDeletePdf = async (tmpl: IntakeFormTemplate) => {
    if (!window.confirm(`Remove "${tmpl.name}" from your intake forms? Packets already sent are not affected.`)) return;
    try {
      await window.api.intakeForms.deleteOwnPdf(tmpl.id);
      setEditingTemplateId(null);
      await refresh();
    } catch (err) {
      setUploadError(cleanError(err));
    }
  };

  const handleRenamePdf = async (tmpl: IntakeFormTemplate) => {
    const name = pdfName.trim();
    if (!name || name === tmpl.name) return;
    await updateTemplate(tmpl.id, { name });
  };

  const handleToggleActive = async (template: IntakeFormTemplate, e: React.MouseEvent) => {
    e.stopPropagation();
    await updateTemplate(template.id, { is_active: !template.is_active });
  };

  const handleSaveTemplate = async (updated: IntakeFormTemplate) => {
    await updateTemplate(updated.id, { sections: updated.sections });
    setEditingSections(undefined);
  };

  const handleResetTemplate = async (slug: string) => {
    await resetTemplate(slug);
    setEditingSections(undefined);
  };

  const handleCardClick = (template: IntakeFormTemplate) => {
    if (editingTemplateId === template.id) {
      setEditingTemplateId(null);
      setEditingSections(undefined);
    } else {
      setEditingTemplateId(template.id);
      setEditingSections(undefined);
      setPdfName(template.name);
    }
  };

  const handleEditorChange = useCallback((sections: IntakeFormSection[]) => {
    setEditingSections(sections);
  }, []);

  // ── DnD handlers ──
  const handleDragStart = (idx: number, e: React.DragEvent) => {
    setDragIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
    if (dragNodeRef.current) {
      e.dataTransfer.setDragImage(dragNodeRef.current, 10, 10);
    }
  };

  const handleDragOver = (idx: number, e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragIdx !== null && idx !== dragIdx) {
      setDragOverIdx(idx);
    }
  };

  const handleDragEnd = async () => {
    if (dragIdx !== null && dragOverIdx !== null && dragIdx !== dragOverIdx) {
      const newOrder = sortedTemplates.map(t => t.id);
      const [moved] = newOrder.splice(dragIdx, 1);
      newOrder.splice(dragOverIdx, 0, moved);
      await reorderTemplates(newOrder);
    }
    setDragIdx(null);
    setDragOverIdx(null);
  };

  return (
    <div className="page-container flex flex-col" style={{ height: 'calc(100vh - 64px)' }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4 shrink-0">
        <div>
          <h1 className="page-title">Intake Forms</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Manage templates and generate patient intake packets
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary flex items-center gap-2"
            onClick={handleUploadPdf}
            disabled={uploading}
            title="Use the blank intake forms you already have. Upload the PDF once; it goes into every packet as is."
            data-testid="upload-own-pdf"
          >
            <Upload size={16} />
            {uploading ? 'Reading PDF…' : 'Upload your own form (PDF)'}
          </button>
          <button
            type="button"
            className="btn-primary flex items-center gap-2"
            onClick={() => setShowPacketBuilder(true)}
          >
            <Printer size={16} />
            Generate Packet
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="mb-3 px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between shrink-0">
          <span>{uploadError}</span>
          <button className="text-xs underline" onClick={() => setUploadError(null)}>Dismiss</button>
        </div>
      )}

      {offerOnlyOwn && (
        <div className="mb-3 px-4 py-3 rounded-lg bg-violet-50 border border-violet-200 flex items-center gap-3 shrink-0" data-testid="offer-only-own">
          <div className="flex-1 text-sm text-[var(--color-text)]">
            <b>"{offerOnlyOwn}" is added.</b> Use only your own forms in intake packets? The built-in forms are switched off, not deleted; you can switch any of them back on.
          </div>
          <button className="btn-primary btn-sm whitespace-nowrap" onClick={switchOffBuiltIns}>Use only my forms</button>
          <button className="btn-secondary btn-sm whitespace-nowrap" onClick={() => setOfferOnlyOwn(null)}>Keep both</button>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-[var(--color-text-secondary)]">Loading templates...</div>
      ) : (
        /* Two-column layout */
        <div className="flex gap-6 flex-1 min-h-0">
          {/* LEFT: Template cards */}
          <div className="w-[400px] shrink-0 overflow-y-auto space-y-2 pr-2">
            {sortedTemplates.map((tmpl, idx) => {
              const isEditing = editingTemplateId === tmpl.id;
              const isDragTarget = dragOverIdx === idx && dragIdx !== idx;

              return (
                <div key={tmpl.id}>
                  {/* Card */}
                  <div
                    draggable
                    onDragStart={(e) => handleDragStart(idx, e)}
                    onDragOver={(e) => handleDragOver(idx, e)}
                    onDragEnd={handleDragEnd}
                    onDragLeave={() => setDragOverIdx(null)}
                    className={`card cursor-pointer transition-all ${
                      isEditing ? 'ring-2 ring-teal-400 shadow-md' : 'hover:shadow-md'
                    } ${
                      !tmpl.is_active ? 'opacity-50' : ''
                    } ${
                      dragIdx === idx ? 'opacity-40' : ''
                    } ${
                      isDragTarget ? 'border-t-2 border-teal-400' : ''
                    }`}
                    onClick={() => handleCardClick(tmpl)}
                  >
                    <div className="flex items-center gap-3 p-3">
                      {/* Drag handle */}
                      <div
                        className="text-gray-300 hover:text-gray-500 cursor-grab active:cursor-grabbing shrink-0"
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <GripVertical size={16} />
                      </div>

                      <div className={`p-1.5 rounded-lg shrink-0 ${tmpl.pdf_filename ? 'bg-violet-50' : 'bg-teal-50'}`}>
                        <FileText size={16} className={tmpl.pdf_filename ? 'text-violet-600' : 'text-teal-600'} />
                      </div>

                      <div className="flex-1 min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--color-text)] truncate">{tmpl.name}</h3>
                        <p className="text-[10px] text-[var(--color-text-secondary)] truncate">{tmpl.description}</p>
                        <div className="text-[10px] text-[var(--color-text-tertiary)] mt-0.5">
                          {tmpl.pdf_filename
                            ? `Your PDF · ${tmpl.pdf_filename}`
                            : `${tmpl.sections.filter(s => s.enabled).length} / ${tmpl.sections.length} sections`}
                        </div>
                        {tmpl.slug === 'policies_procedures' && (() => {
                          // This page quotes a Medicare dollar amount that changes every January.
                          const quoted = tmpl.sections.map(s => s.content).join(' ').match(/\$[\d,]+ in (20\d\d)/);
                          const stale = quoted && Number(quoted[1]) < new Date().getFullYear();
                          const hint = !tmpl.is_active
                            ? 'Switched off. Read it, fill in your private rate, then switch it on to add it to intake packets.'
                            : stale ? `Quotes Medicare's ${quoted![1]} therapy amount. Check this year's figure and update the text.` : '';
                          return hint ? <div className="text-[10px] text-amber-700 mt-0.5" data-testid="policy-hint">{hint}</div> : null;
                        })()}
                      </div>

                      {/* Expand indicator */}
                      <div className="text-[var(--color-text-tertiary)] shrink-0">
                        {isEditing ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </div>

                      {/* Active toggle */}
                      <button
                        type="button"
                        className="flex items-center gap-1 text-[10px] shrink-0"
                        onClick={(e) => handleToggleActive(tmpl, e)}
                      >
                        {tmpl.is_active ? (
                          <ToggleRight size={18} className="text-teal-500" />
                        ) : (
                          <ToggleLeft size={18} className="text-gray-400" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Inline editor */}
                  {isEditing && editingTemplate && editingTemplate.pdf_filename && (
                    <div className="mt-2 mb-3 pl-2" data-testid="own-pdf-panel">
                      <div className="card p-3 space-y-3">
                        <div>
                          <label className="label" htmlFor="own-pdf-name">Name in the forms list</label>
                          <div className="flex gap-2">
                            <input id="own-pdf-name" className="input flex-1" value={pdfName} onChange={(e) => setPdfName(e.target.value)} onBlur={() => handleRenamePdf(editingTemplate)} onKeyDown={(e) => { if (e.key === 'Enter') handleRenamePdf(editingTemplate); }} />
                          </div>
                          <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">File: {editingTemplate.pdf_filename}</p>
                        </div>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          This form is your own PDF, so it can't be edited here. To change the wording, edit your original, then use Replace.
                        </p>
                        <PdfFieldMapper template={editingTemplate} onChanged={refresh} />
                        <div className="flex flex-wrap gap-2">
                          <button className="btn-secondary btn-sm gap-1.5" onClick={() => openPdf({ ref: { kind: 'intakeTemplate', id: editingTemplate.id } })}><ExternalLink size={13} /> Open</button>
                          <button className="btn-secondary btn-sm gap-1.5" onClick={() => handleReplacePdf(editingTemplate)}><RefreshCw size={13} /> Replace PDF</button>
                          <button className="btn-secondary btn-sm gap-1.5 text-red-600" onClick={() => handleDeletePdf(editingTemplate)}><Trash2 size={13} /> Remove</button>
                        </div>
                      </div>
                    </div>
                  )}
                  {isEditing && editingTemplate && !editingTemplate.pdf_filename && (
                    <div className="mt-2 mb-3 pl-2">
                      <IntakeTemplateEditor
                        template={editingTemplate}
                        onSave={handleSaveTemplate}
                        onReset={handleResetTemplate}
                        onChange={handleEditorChange}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* RIGHT: Live preview */}
          <div className="flex-1 overflow-y-auto bg-gray-100 rounded-xl p-6">
            <IntakeFormPreview
              template={editingTemplate}
              allTemplates={sortedTemplates}
              sections={editingSections}
              practiceInfo={practiceInfo}
              logoBase64={logoBase64}
            />
          </div>
        </div>
      )}

      {/* Packet builder modal */}
      <IntakePacketBuilder
        isOpen={showPacketBuilder}
        onClose={() => setShowPacketBuilder(false)}
        templates={sortedTemplates}
      />

      {/* Hidden drag ghost */}
      <div ref={dragNodeRef} className="fixed -left-[9999px] text-xs">Moving...</div>
    </div>
  );
}
