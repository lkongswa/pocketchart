import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Info, Plus, Trash2, Code2, Check, Loader2 } from 'lucide-react';
import type { IntakeFormTemplate, IntakeFormSection } from '../../shared/types';
import { INTAKE_LINE_OFF_MARKER as OFF } from '../../shared/intakeFormUtils';

interface IntakeTemplateEditorProps {
  template: IntakeFormTemplate;
  onSave: (updated: IntakeFormTemplate) => void | Promise<void>;
  onReset: (slug: string) => void;
  onChange?: (sections: IntakeFormSection[]) => void; // live preview updates
}

const AVAILABLE_VARIABLES = [
  { var: '{{practice_name}}', desc: 'Practice name' },
  { var: '{{practice_phone}}', desc: 'Practice phone' },
  { var: '{{practice_address}}', desc: 'Practice address' },
  { var: '{{practice_city}}', desc: 'Practice city' },
  { var: '{{practice_state}}', desc: 'Practice state' },
  { var: '{{practice_zip}}', desc: 'Practice ZIP' },
  { var: '{{client_name}}', desc: 'Full name' },
  { var: '{{client_first_name}}', desc: 'First name' },
  { var: '{{client_last_name}}', desc: 'Last name' },
  { var: '{{client_dob}}', desc: 'Date of birth' },
  { var: '{{client_phone}}', desc: 'Phone' },
  { var: '{{client_email}}', desc: 'Email' },
  { var: '{{client_insurance_payer}}', desc: 'Insurance' },
  { var: '{{client_insurance_member_id}}', desc: 'Member ID' },
  { var: '{{date}}', desc: 'Current date' },
  { var: '{{year}}', desc: 'Current year' },
];

const AUTOSAVE_MS = 700;
const BLANK = '_______________________________________________';

// ── Line model ──
// Section content is plain text, one "component" per line:
//   "Label: _____"            → fill-in field (edit the label)
//   "Label: {{client_phone}}" → auto-filled field (edit the label; variable stays)
//   "[ ] A    [ ] B"          → checkbox row (edit the options as a comma list)
//   anything else             → text (edit freely)
// A line switched off is kept with the OFF prefix so it can be switched back on.

type LineKind = 'blank' | 'field' | 'auto' | 'checkbox' | 'text';

interface ParsedLine {
  off: boolean;
  body: string;
  kind: LineKind;
  label: string;   // field/auto label, checkbox prefix, or full text
  tail: string;    // underscores / variables / checkbox options (comma list)
}

function parseLine(raw: string): ParsedLine {
  const off = raw.startsWith(OFF);
  const body = off ? raw.slice(OFF.length) : raw;
  if (!body.trim()) return { off, body, kind: 'blank', label: '', tail: '' };

  if (body.includes('[ ]')) {
    const parts = body.split('[ ]');
    const prefix = parts[0].trim();
    const opts = parts.slice(1).map((p) => p.trim()).filter(Boolean);
    return { off, body, kind: 'checkbox', label: prefix, tail: opts.join(', ') };
  }

  const fieldMatch = body.match(/^(.*?)(_{3,}.*)$/);
  if (fieldMatch) {
    return { off, body, kind: 'field', label: fieldMatch[1].trim().replace(/:\s*$/, ''), tail: fieldMatch[2] };
  }

  const autoMatch = body.match(/^([^:{]+):\s*(.*\{\{.*)$/);
  if (autoMatch) {
    return { off, body, kind: 'auto', label: autoMatch[1].trim(), tail: autoMatch[2] };
  }

  return { off, body, kind: 'text', label: body, tail: '' };
}

function buildBody(kind: LineKind, label: string, tail: string, original: string): string {
  switch (kind) {
    case 'field':
      return label.trim() ? `${label.trim()}: ${tail}` : tail;
    case 'auto':
      return `${label.trim()}: ${tail}`;
    case 'checkbox': {
      const opts = tail.split(',').map((o) => o.trim()).filter(Boolean);
      const boxes = opts.map((o) => `[ ] ${o}`).join('    ');
      return label.trim() ? `${label.trim()} ${boxes}` : boxes;
    }
    case 'text':
      return label;
    default:
      return original;
  }
}

const KIND_BADGE: Record<Exclude<LineKind, 'blank'>, { text: string; cls: string; title: string }> = {
  field: { text: 'Fill-in', cls: 'bg-sky-50 text-sky-700', title: 'Patient writes their answer on a blank line' },
  auto: { text: 'Auto', cls: 'bg-teal-50 text-teal-700', title: 'Filled in automatically from the client chart' },
  checkbox: { text: 'Boxes', cls: 'bg-violet-50 text-violet-700', title: 'Checkboxes — separate options with commas' },
  text: { text: 'Text', cls: 'bg-gray-100 text-gray-600', title: 'Plain text' },
};

function Switch({ on, onToggle, size = 'md', title }: { on: boolean; onToggle: () => void; size?: 'sm' | 'md'; title?: string }) {
  const w = size === 'sm' ? 'w-7 h-4' : 'w-9 h-5';
  const knob = size === 'sm' ? 'h-3 w-3' : 'h-4 w-4';
  const shift = size === 'sm' ? 'translate-x-3' : 'translate-x-4';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={title}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className={`relative shrink-0 rounded-full transition-colors ${w} ${on ? 'bg-teal-500' : 'bg-gray-300'}`}
    >
      <span className={`absolute top-0.5 left-0.5 bg-white rounded-full shadow transition-transform ${knob} ${on ? shift : ''}`} />
    </button>
  );
}

function AutoText({ value, onChange, placeholder, disabled }: { value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="flex-1 min-w-0 resize-none overflow-hidden text-xs leading-snug bg-transparent rounded px-1.5 py-1 border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none disabled:text-gray-400"
    />
  );
}

function LineRow({
  line,
  onChange,
  onDelete,
}: {
  line: ParsedLine;
  onChange: (raw: string) => void;
  onDelete: () => void;
}) {
  if (line.kind === 'blank') return <div className="h-1.5" />;
  const badge = KIND_BADGE[line.kind];
  const emit = (patch: Partial<Pick<ParsedLine, 'label' | 'tail' | 'off'>>) => {
    const next = { ...line, ...patch };
    // Toggling only flips the prefix — keep the original text byte-for-byte
    const textEdited = patch.label !== undefined || patch.tail !== undefined;
    const body = textEdited ? buildBody(next.kind, next.label, next.tail, next.body) : line.body;
    onChange((next.off ? OFF : '') + body);
  };

  return (
    <div className={`group flex items-start gap-2 rounded-md px-1.5 py-0.5 ${line.off ? 'opacity-50' : ''} hover:bg-gray-50`}>
      <div className="pt-1.5">
        <Switch size="sm" on={!line.off} onToggle={() => emit({ off: !line.off })} title={line.off ? 'Show on form' : 'Hide from form'} />
      </div>
      <span title={badge.title} className={`mt-1 shrink-0 text-[9px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded ${badge.cls}`}>
        {badge.text}
      </span>

      {line.kind === 'text' && (
        <AutoText value={line.label} onChange={(v) => emit({ label: v.replace(/\n/g, ' ') })} />
      )}

      {(line.kind === 'field' || line.kind === 'auto') && (
        <div className="flex-1 min-w-0 flex items-center gap-1.5">
          <input
            className="flex-1 min-w-0 text-xs bg-transparent rounded px-1.5 py-1 border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none"
            value={line.label}
            placeholder={line.kind === 'field' ? 'Blank line (no label)' : 'Label'}
            onChange={(e) => emit({ label: e.target.value })}
          />
          {line.kind === 'auto' && (
            <span className="shrink-0 max-w-[45%] truncate text-[10px] font-mono text-teal-700 bg-teal-50 rounded px-1.5 py-0.5" title={line.tail}>
              {line.tail.replace(/\{\{([^}]+)\}\}/g, (_m, v: string) => v.replace(/^client_|^practice_/, '').replace(/_/g, ' '))}
            </span>
          )}
        </div>
      )}

      {line.kind === 'checkbox' && (
        <div className="flex-1 min-w-0 space-y-0.5">
          {line.label && (
            <input
              className="w-full text-xs bg-transparent rounded px-1.5 py-1 border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none"
              value={line.label}
              onChange={(e) => emit({ label: e.target.value })}
            />
          )}
          <AutoText
            value={line.tail}
            placeholder="Option 1, Option 2, Option 3"
            onChange={(v) => emit({ tail: v.replace(/\n/g, ' ') })}
          />
        </div>
      )}

      <button
        type="button"
        onClick={onDelete}
        className="mt-1 p-1 rounded text-gray-300 opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-red-50 transition"
        title="Delete line"
      >
        <Trash2 size={12} />
      </button>
    </div>
  );
}

export default function IntakeTemplateEditor({ template, onSave, onReset, onChange }: IntakeTemplateEditorProps) {
  const [sections, setSections] = useState<IntakeFormSection[]>(template.sections);
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [rawMode, setRawMode] = useState<Record<string, boolean>>({});
  const [showVariables, setShowVariables] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved'>('idle');

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRef = useRef<IntakeFormSection[]>(template.sections);
  const lastSavedRef = useRef<string>(JSON.stringify(template.sections));
  const templateRef = useRef(template);
  templateRef.current = template;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const flush = async () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    const json = JSON.stringify(latestRef.current);
    if (json === lastSavedRef.current) return;
    lastSavedRef.current = json;
    setSaveState('saving');
    try {
      await onSaveRef.current({ ...templateRef.current, sections: latestRef.current });
      setSaveState(timerRef.current ? 'pending' : 'saved');
    } catch {
      setSaveState('idle');
    }
  };

  // New template selected → load it fresh
  useEffect(() => {
    setSections(template.sections);
    latestRef.current = template.sections;
    lastSavedRef.current = JSON.stringify(template.sections);
    setConfirmReset(false);
    setSaveState('idle');
    setExpandedSection(null);
  }, [template.id]);

  // Template changed outside the editor (e.g. Reset to Default) → pick it up,
  // unless it's just our own save echoing back or the user is mid-edit.
  useEffect(() => {
    const json = JSON.stringify(template.sections);
    if (json === lastSavedRef.current || timerRef.current) return;
    setSections(template.sections);
    latestRef.current = template.sections;
    lastSavedRef.current = json;
  }, [template.sections]);

  // Save anything pending when the editor closes
  useEffect(() => () => { if (timerRef.current) void flush(); }, []);

  const updateSections = (newSections: IntakeFormSection[]) => {
    setSections(newSections);
    latestRef.current = newSections;
    onChange?.(newSections);
    setSaveState('pending');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; void flush(); }, AUTOSAVE_MS);
  };

  const patchSection = (sectionId: string, patch: Partial<IntakeFormSection>) => {
    updateSections(sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)));
  };

  const setLine = (section: IntakeFormSection, idx: number, raw: string) => {
    const lines = section.content.split('\n');
    lines[idx] = raw;
    patchSection(section.id, { content: lines.join('\n') });
  };

  const deleteLine = (section: IntakeFormSection, idx: number) => {
    const lines = section.content.split('\n');
    lines.splice(idx, 1);
    patchSection(section.id, { content: lines.join('\n') });
  };

  const addLine = (section: IntakeFormSection, raw: string) => {
    const content = section.content.trim() ? `${section.content}\n${raw}` : raw;
    patchSection(section.id, { content });
  };

  const addCustomSection = () => {
    const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    updateSections([
      ...sections,
      { id, title: 'New Section', content: `New field: ${BLANK}`, enabled: true, sort_order: sections.length + 1 },
    ]);
    setExpandedSection(id);
  };

  const removeSection = (sectionId: string) => {
    updateSections(sections.filter((s) => s.id !== sectionId));
  };

  const isCustomSection = (id: string) => id.startsWith('custom_');

  return (
    <div className="space-y-2">
      {sections.map((section) => {
        const expanded = expandedSection === section.id;
        const lines = section.content.split('\n').map(parseLine);
        const shown = lines.filter((l) => l.kind !== 'blank' && !l.off).length;
        const total = lines.filter((l) => l.kind !== 'blank').length;

        return (
          <div key={section.id} className={`border rounded-lg bg-white ${expanded ? 'border-teal-300 shadow-sm' : ''}`}>
            {/* Section header — click anywhere to open */}
            <div
              className="flex items-center gap-2.5 px-3 py-2.5 cursor-pointer select-none"
              onClick={() => setExpandedSection(expanded ? null : section.id)}
            >
              <span className="text-[var(--color-text-secondary)]">
                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>

              {expanded ? (
                <input
                  className="flex-1 min-w-0 text-sm font-medium bg-transparent rounded px-1 py-0.5 border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none"
                  value={section.title}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => patchSection(section.id, { title: e.target.value })}
                  placeholder="Section title..."
                />
              ) : (
                <span className={`flex-1 min-w-0 truncate text-sm font-medium ${section.enabled ? 'text-[var(--color-text)]' : 'text-gray-400 line-through'}`}>
                  {section.title}
                </span>
              )}

              {total > 0 && (
                <span className="text-[10px] text-[var(--color-text-tertiary)] shrink-0" title="Lines shown on the form">
                  {shown}/{total}
                </span>
              )}

              {isCustomSection(section.id) && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeSection(section.id); }}
                  className="p-1 text-red-300 hover:text-red-500 transition-colors"
                  title="Remove section"
                >
                  <Trash2 size={13} />
                </button>
              )}

              <Switch
                on={section.enabled}
                onToggle={() => patchSection(section.id, { enabled: !section.enabled })}
                title={section.enabled ? 'Hide whole section' : 'Show section'}
              />
            </div>

            {/* Line-by-line editor */}
            {expanded && (
              <div className={`px-2 pb-3 border-t ${section.enabled ? '' : 'opacity-60'}`}>
                {rawMode[section.id] ? (
                  <textarea
                    className="textarea w-full mt-2 font-mono text-xs"
                    rows={10}
                    value={section.content}
                    onChange={(e) => patchSection(section.id, { content: e.target.value })}
                    placeholder={'Use _____ for fillable blank lines\nUse [ ] for checkboxes\nUse {{variables}} for auto-fill data'}
                  />
                ) : (
                  <div className="mt-2 space-y-0.5">
                    {lines.map((line, idx) => (
                      <LineRow
                        key={idx}
                        line={line}
                        onChange={(raw) => setLine(section, idx, raw)}
                        onDelete={() => deleteLine(section, idx)}
                      />
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 mt-2 px-1.5">
                  {!rawMode[section.id] && (
                    <>
                      <button type="button" className="btn-ghost btn-sm text-xs gap-1" onClick={() => addLine(section, `New field: ${BLANK}`)}>
                        <Plus size={12} /> Fill-in
                      </button>
                      <button type="button" className="btn-ghost btn-sm text-xs gap-1" onClick={() => addLine(section, '[ ] Option 1    [ ] Option 2')}>
                        <Plus size={12} /> Checkboxes
                      </button>
                      <button type="button" className="btn-ghost btn-sm text-xs gap-1" onClick={() => addLine(section, 'New text')}>
                        <Plus size={12} /> Text
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="ml-auto flex items-center gap-1 text-[10px] text-[var(--color-text-tertiary)] hover:text-[var(--color-text)]"
                    onClick={() => setRawMode((m) => ({ ...m, [section.id]: !m[section.id] }))}
                    title="Edit the underlying text directly"
                  >
                    <Code2 size={11} />
                    {rawMode[section.id] ? 'Back to quick edit' : 'Raw text'}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* Add custom section */}
      <button
        type="button"
        className="w-full border-2 border-dashed border-gray-300 rounded-lg py-2.5 text-sm text-gray-400 hover:border-teal-400 hover:text-teal-600 transition-colors flex items-center justify-center gap-2"
        onClick={addCustomSection}
      >
        <Plus size={14} />
        Add Custom Section
      </button>

      {/* Variable reference */}
      <div className="border rounded-lg bg-white">
        <button
          type="button"
          className="flex items-center gap-2 px-4 py-2.5 w-full text-left text-xs text-[var(--color-text-secondary)]"
          onClick={() => setShowVariables(!showVariables)}
        >
          <Info size={12} />
          <span>Available Template Variables</span>
          {showVariables ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {showVariables && (
          <div className="px-4 pb-3 border-t">
            <div className="grid grid-cols-2 gap-1 mt-2">
              {AVAILABLE_VARIABLES.map((v) => (
                <div key={v.var} className="flex items-center gap-2 text-[10px] py-0.5">
                  <code className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-teal-700">{v.var}</code>
                  <span className="text-[var(--color-text-secondary)]">{v.desc}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between pt-2">
        <div>
          {confirmReset ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-600">Reset to defaults?</span>
              <button
                type="button"
                className="text-xs text-red-600 px-2 py-1 rounded hover:bg-red-50 font-medium"
                onClick={() => {
                  if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
                  lastSavedRef.current = '';
                  onReset(template.slug);
                  setConfirmReset(false);
                  setSaveState('idle');
                }}
              >
                Yes, reset
              </button>
              <button type="button" className="text-xs px-2 py-1 rounded hover:bg-gray-100" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="flex items-center gap-1.5 text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text)]"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw size={12} />
              Reset to Default
            </button>
          )}
        </div>
        <span className="flex items-center gap-1 text-xs text-[var(--color-text-tertiary)]" aria-live="polite">
          {saveState === 'pending' || saveState === 'saving' ? (
            <><Loader2 size={12} className="animate-spin" /> Saving…</>
          ) : saveState === 'saved' ? (
            <><Check size={12} className="text-teal-600" /> Saved</>
          ) : (
            'Changes save automatically'
          )}
        </span>
      </div>
    </div>
  );
}
