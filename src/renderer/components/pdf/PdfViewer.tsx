/**
 * PocketChart's built-in PDF viewer and light editor (replaces sending PDFs to Adobe/Edge).
 *
 * View: pages, zoom, page list, print, save a copy, "Open in another app" fallback.
 * Edit (stored documents only): the PDF's own fill-in boxes, text anywhere, check marks,
 * signature, today's date, rotate/delete pages, add pages from another PDF.
 * "Save to chart" stores the result as a NEW document beside the original; the original is never changed.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  X, ZoomIn, ZoomOut, Printer, Download, ExternalLink, Type, Check, PenLine, CalendarDays,
  RotateCw, Trash2, FilePlus2, Undo2, Loader2, AlertTriangle,
} from 'lucide-react';
import { loadPdf, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs';
import { applyEdits, checkEditable, trimSignature, type EditState, type FieldValue, type PageItem, type Placed } from './pdfEdits';
import { PageView, PageCanvas, viewportFor, type FieldWidget, type Tool } from './PdfPage';
import { base64ToBytes, bytesToBase64, type PdfSource } from './openPdf';
import SignaturePad from '../SignaturePad';

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const today = () => new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
let idSeq = 0;
const newId = () => `p${Date.now().toString(36)}${(idSeq++).toString(36)}`;

function readFields(annots: any[]): FieldWidget[] {
  const out: FieldWidget[] = [];
  for (const a of annots) {
    if (a.subtype !== 'Widget' || !a.fieldName || a.hidden) continue;
    let type: FieldWidget['type'] | null = null;
    if (a.fieldType === 'Tx') type = 'text';
    else if (a.fieldType === 'Btn' && a.checkBox) type = 'checkbox';
    else if (a.fieldType === 'Btn' && a.radioButton) type = 'radio';
    else if (a.fieldType === 'Ch') type = 'choice';
    if (!type) continue;
    out.push({
      id: a.id, name: a.fieldName, type, rect: a.rect, readOnly: !!a.readOnly, multiLine: !!a.multiLine,
      buttonValue: a.buttonValue ?? undefined,
      options: Array.isArray(a.options) ? a.options.map((o: any) => ({ value: String(o.exportValue ?? o.displayValue ?? ''), label: String(o.displayValue ?? o.exportValue ?? '') })) : undefined,
      fontSize: a.defaultAppearanceData?.fontSize || undefined,
      maxLen: typeof a.maxLen === 'number' && a.maxLen > 0 ? a.maxLen : undefined,
    });
  }
  return out;
}

function initialValue(f: FieldWidget, a: any): FieldValue {
  if (f.type === 'checkbox') return a.fieldValue != null && a.fieldValue !== 'Off' && (a.exportValue == null || a.fieldValue === a.exportValue);
  if (f.type === 'radio') return typeof a.fieldValue === 'string' ? a.fieldValue : 'Off';
  if (Array.isArray(a.fieldValue)) return String(a.fieldValue[0] ?? '');
  return a.fieldValue == null ? '' : String(a.fieldValue);
}

interface Loaded {
  name: string;
  canEdit: boolean;
  lockedReason: string | null;
  editedFromName: string | null;
  original: Uint8Array;
  docs: PDFDocumentProxy[];
  pages: PDFPageProxy[][];
  fieldsByIndex: FieldWidget[][];
  initialFields: Record<string, FieldValue>;
}

export default function PdfViewer({ source: initialSource, onClose }: { source: PdfSource; onClose: () => void }) {
  const [source, setSource] = useState<PdfSource>(initialSource);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [added, setAdded] = useState<Uint8Array[]>([]);
  const [past, setPast] = useState<EditState[]>([]);
  const [state, setState] = useState<EditState>({ pages: [], placed: [], fields: {} });
  const [scale, setScale] = useState<number | 'fit'>('fit');
  const [tool, setTool] = useState<Tool>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [showPages, setShowPages] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [signMenu, setSignMenu] = useState(false);
  const [drawing, setDrawing] = useState<string | null>(null); // signature being drawn (data URL), null = pad closed
  const [savedSignature, setSavedSignature] = useState<string>('');
  const [armedSignature, setArmedSignature] = useState<{ dataUrl: string; w: number; h: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(900);

  // pdf.js documents for added pages live as long as the viewer.
  const docsRef = useRef<PDFDocumentProxy[]>([]);
  useEffect(() => { docsRef.current = loaded?.docs || []; }, [loaded]);
  useEffect(() => () => { docsRef.current.slice(1).forEach((d) => d.loadingTask.destroy()); }, []);

  const ref = source.ref;
  const editable = !!loaded?.canEdit && !loaded.lockedReason;
  const dirty = past.length > 0;

  // ── Load ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const docsToDestroy: PDFDocumentProxy[] = [];
    (async () => {
      setLoaded(null); setLoadError(null); setPast([]); setAdded([]); setSelectedId(null); setTool(null);
      try {
        let bytes: Uint8Array, name: string, canEdit = false, editedFromName: string | null = null;
        if (source.ref) {
          const r = await window.api.pdfViewer.load(source.ref);
          bytes = new Uint8Array(r.bytes); name = r.name; canEdit = r.canEdit; editedFromName = r.editedFromName;
        } else {
          bytes = source.bytes ? new Uint8Array(source.bytes) : base64ToBytes(source.base64 || '');
          name = source.name;
        }
        const doc = await loadPdf(bytes);
        docsToDestroy.push(doc);
        const pages: PDFPageProxy[] = [];
        for (let i = 1; i <= doc.numPages; i++) pages.push(await doc.getPage(i));
        const fieldsByIndex: FieldWidget[][] = [];
        const initialFields: Record<string, FieldValue> = {};
        if (canEdit) {
          for (const p of pages) {
            const annots = await p.getAnnotations({ intent: 'display' });
            const fields = readFields(annots);
            fieldsByIndex.push(fields);
            for (const f of fields) {
              const a = annots.find((x: any) => x.id === f.id);
              if (!(f.name in initialFields) || (f.type === 'radio' && initialFields[f.name] === 'Off')) initialFields[f.name] = initialValue(f, a);
            }
          }
        }
        const lockedReason = canEdit ? await checkEditable(bytes) : null;
        if (cancelled) return;
        setLoaded({ name, canEdit, lockedReason, editedFromName, original: bytes, docs: [doc], pages: [pages], fieldsByIndex, initialFields });
        setState({ pages: pages.map((_, i) => ({ key: `0:${i}`, doc: 0, index: i, rotate: 0 })), placed: [], fields: { ...initialFields } });
        setCurrent(0);
      } catch (e: any) {
        if (cancelled) return;
        const msg = String(e?.message || e);
        setLoadError(/password/i.test(msg) ? 'This PDF has a password, so it can\'t be shown here. Use "Open in another app".' : `Couldn't open this PDF. ${msg}`);
      }
    })();
    return () => { cancelled = true; docsToDestroy.forEach((d) => d.loadingTask.destroy()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  useEffect(() => { window.api.settings.get('signature_image').then((s: any) => setSavedSignature(s || '')).catch(() => {}); }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  // ── Edit history ─────────────────────────────────────────────────────────
  const record = useCallback(() => { setPast((p) => [...p.slice(-99), state]); }, [state]);
  const commit = (next: EditState) => { setPast((p) => [...p.slice(-99), state]); setState(next); };
  const undo = () => {
    if (!past.length) return;
    setState(past[past.length - 1]);
    setPast(past.slice(0, -1));
    setSelectedId(null);
  };

  const pageProxy = (item: PageItem) => loaded!.pages[item.doc][item.index];

  // ── Zoom ─────────────────────────────────────────────────────────────────
  const fitScale = useMemo(() => {
    if (!loaded || !state.pages.length) return 1;
    const widest = Math.max(...state.pages.map((it) => viewportFor(pageProxy(it), it, 1).width));
    return Math.max(0.3, Math.min(1.5, (containerWidth - 48) / widest));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, state.pages, containerWidth]);
  const effScale = scale === 'fit' ? fitScale : scale;
  // Keep the same spot in view when the zoom changes.
  const scrollRatio = useRef<number | null>(null);
  const prevScale = useRef(effScale);
  if (prevScale.current !== effScale && scrollRef.current) {
    const el = scrollRef.current;
    // At the very top, stay at the top. (Otherwise the first fit-to-width on opening, measured
    // before the pages are laid out, dropped a long PDF on a middle page.)
    scrollRatio.current = el.scrollHeight && el.scrollTop > 0 ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : null;
    prevScale.current = effScale;
  }
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && scrollRatio.current != null) {
      el.scrollTop = Math.max(0, scrollRatio.current * el.scrollHeight - el.clientHeight / 2);
      scrollRatio.current = null;
    }
  }, [effScale]);
  const zoom = (dir: 1 | -1) => {
    const cur = effScale;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setScale(next);
  };

  // ── Current page (for rotate/delete) follows scrolling ──────────────────
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const nodes = Array.from(el.querySelectorAll<HTMLElement>('[data-page-key]'));
    let best = 0, bestDist = Infinity;
    nodes.forEach((n, i) => {
      const r = n.getBoundingClientRect();
      const d = r.bottom < top + 80 ? Infinity : Math.abs(r.top - top);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    setCurrent(best);
  };
  const scrollToPage = (i: number) => {
    const el = scrollRef.current?.querySelectorAll<HTMLElement>('[data-page-key]')[i];
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setCurrent(i);
  };

  // ── Placing things ───────────────────────────────────────────────────────
  const place = (pageKey: string, at: { p0: { x: number; y: number }; right: { x: number; y: number }; down: { x: number; y: number } }) => {
    if (!editable || !tool) return;
    const id = newId();
    let item: Placed | null = null;
    if (tool === 'text') item = { id, pageKey, kind: 'text', ...at, w: 0, h: 0, text: '', fontSize: 11 };
    else if (tool === 'date') item = { id, pageKey, kind: 'text', ...at, w: 0, h: 0, text: today(), fontSize: 11 };
    else if (tool === 'check') {
      const s = 12;
      const p0 = { x: at.p0.x - (at.right.x + at.down.x) * s / 2, y: at.p0.y - (at.right.y + at.down.y) * s / 2 };
      item = { id, pageKey, kind: 'check', ...at, p0, w: s, h: s };
    } else if (tool === 'sign' && armedSignature) {
      const w = 140, h = (armedSignature.h / armedSignature.w) * w;
      const p0 = { x: at.p0.x - at.down.x * h * 0.8, y: at.p0.y - at.down.y * h * 0.8 }; // sit on the line that was clicked
      item = { id, pageKey, kind: 'image', ...at, p0, w, h, image: armedSignature.dataUrl };
    }
    if (!item) return;
    commit({ ...state, placed: [...state.placed, item] });
    setSelectedId(tool === 'check' ? null : id);
    if (tool !== 'check') setTool(null); // check marks stay on so several can be placed
  };
  const changePlaced = (id: string, patch: Partial<Placed>) =>
    setState((s) => ({ ...s, placed: s.placed.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const removePlaced = (id: string) => { commit({ ...state, placed: state.placed.filter((p) => p.id !== id) }); setSelectedId(null); };
  const selectPlaced = (id: string | null) => {
    // An empty text box that loses focus just goes away.
    const prev = state.placed.find((p) => p.id === selectedId);
    if (prev && prev.id !== id && prev.kind === 'text' && !(prev.text || '').trim()) {
      setState((s) => ({ ...s, placed: s.placed.filter((p) => p.id !== prev.id) }));
    }
    setSelectedId(id);
  };
  const setField = (name: string, value: FieldValue) => {
    setPast((p) => [...p.slice(-99), state]);
    setState((s) => ({ ...s, fields: { ...s.fields, [name]: value } }));
  };
  const selected = state.placed.find((p) => p.id === selectedId) || null;

  // ── Page tools ───────────────────────────────────────────────────────────
  const rotatePage = () => {
    const it = state.pages[current];
    if (!it) return;
    commit({ ...state, pages: state.pages.map((p, i) => (i === current ? { ...p, rotate: (p.rotate + 90) % 360 } : p)) });
  };
  const deletePage = () => {
    if (state.pages.length <= 1) { setNotice({ kind: 'error', text: 'A PDF needs at least one page.' }); return; }
    const it = state.pages[current];
    commit({ ...state, pages: state.pages.filter((_, i) => i !== current), placed: state.placed.filter((p) => p.pageKey !== it.key) });
    setCurrent(Math.min(current, state.pages.length - 2));
  };
  const addPages = async () => {
    if (!loaded) return;
    try {
      const picked = await window.api.pdfViewer.pickPdf();
      if (!picked) return;
      setBusy('Adding pages…');
      const bytes = new Uint8Array(picked.bytes);
      const doc = await loadPdf(bytes);
      const pages: PDFPageProxy[] = [];
      for (let i = 1; i <= doc.numPages; i++) pages.push(await doc.getPage(i));
      const d = loaded.docs.length;
      setLoaded({ ...loaded, docs: [...loaded.docs, doc], pages: [...loaded.pages, pages] });
      setAdded((a) => [...a, bytes]);
      const firstNew = state.pages.length;
      commit({ ...state, pages: [...state.pages, ...pages.map((_, i) => ({ key: `${d}:${i}:${newId()}`, doc: d, index: i, rotate: 0 }))] });
      setNotice({ kind: 'ok', text: `Added ${pages.length} page${pages.length === 1 ? '' : 's'} from ${picked.name} at the end.` });
      setTimeout(() => scrollToPage(firstNew), 100);
    } catch (e: any) {
      setNotice({ kind: 'error', text: `Couldn't add that PDF. ${e?.message || e}` });
    } finally { setBusy(null); }
  };

  // ── Signature ────────────────────────────────────────────────────────────
  const armSignature = async (dataUrl: string) => {
    const t = await trimSignature(dataUrl);
    setArmedSignature(t);
    setTool('sign');
    setSignMenu(false);
    setDrawing(null);
  };

  // ── Output ───────────────────────────────────────────────────────────────
  const currentBytes = async (): Promise<Uint8Array> => {
    if (!loaded) throw new Error('Not loaded');
    if (!dirty) return loaded.original;
    return applyEdits(loaded.original, added, state, loaded.initialFields);
  };

  const saveToChart = async () => {
    if (!ref || !editable) return;
    setBusy('Saving…');
    try {
      const bytes = await currentBytes();
      const row = await window.api.pdfViewer.saveEdited({ ref, bytes });
      if ('onSaved' in source && source.onSaved) source.onSaved(row);
      const where = ref.kind === 'client' ? 'the chart' : ref.kind === 'vault' ? 'the vault' : 'this partner\'s documents';
      setSource({ ref: { kind: ref.kind, id: row.id }, onSaved: 'onSaved' in source ? source.onSaved : undefined });
      setNotice({ kind: 'ok', text: `Saved to ${where} as "${row.original_name}". The original is unchanged.` });
    } catch (e: any) {
      setNotice({ kind: 'error', text: `Couldn't save. ${e?.message || e}` });
    } finally { setBusy(null); }
  };

  const saveCopy = async () => {
    if (!loaded) return;
    setBusy('Preparing…');
    try {
      const bytes = await currentBytes();
      const path = await window.api.pdfViewer.saveCopy({ ref: ref ?? null, bytes, name: loaded.name });
      if (path) setNotice({ kind: 'ok', text: `Saved a copy to ${path}` });
    } catch (e: any) {
      setNotice({ kind: 'error', text: `Couldn't save a copy. ${e?.message || e}` });
    } finally { setBusy(null); }
  };

  const openElsewhere = async () => {
    try {
      if (ref) await window.api.pdfViewer.openExternal(ref);
      else if (loaded) await window.api.cms1500.openPreview({ base64Pdf: bytesToBase64(loaded.original), filename: loaded.name });
    } catch (e: any) {
      setNotice({ kind: 'error', text: `Couldn't open another app. ${e?.message || e}` });
    }
  };

  const print = async () => {
    if (!loaded) return;
    setBusy('Getting pages ready to print…');
    let printDoc: PDFDocumentProxy | null = null;
    try {
      const bytes = await currentBytes();
      printDoc = await loadPdf(bytes);
      const imgs: { src: string; w: number; h: number }[] = [];
      for (let i = 1; i <= printDoc.numPages; i++) {
        const page = await printDoc.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 2 }); // ~144 dpi
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp, intent: 'print' } as any).promise;
        imgs.push({ src: c.toDataURL('image/png'), w: vp1.width / 72, h: vp1.height / 72 });
      }
      const sizes = Array.from(new Set(imgs.map((im) => `${im.w.toFixed(3)}x${im.h.toFixed(3)}`)));
      const css = sizes.map((s, i) => { const [w, h] = s.split('x'); return `@page s${i} { size: ${w}in ${h}in; margin: 0; }`; }).join('\n');
      const body = imgs.map((im) => {
        const s = sizes.indexOf(`${im.w.toFixed(3)}x${im.h.toFixed(3)}`);
        return `<div style="page: s${s}; break-after: page; width:${im.w}in; height:${im.h}in;"><img src="${im.src}" style="width:100%;height:100%;display:block"></div>`;
      }).join('');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.appendChild(frame);
      const fd = frame.contentDocument!;
      fd.open();
      fd.write(`<!DOCTYPE html><html><head><title>${loaded.name.replace(/[<>&"]/g, '')}</title><style>${css}\nhtml,body{margin:0;padding:0}</style></head><body>${body}</body></html>`);
      fd.close();
      await Promise.all(Array.from(fd.images).map((im) => im.decode().catch(() => {})));
      if (ref) window.api.pdfViewer.logPrint(ref).catch(() => {});
      setBusy(null);
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
      setTimeout(() => frame.remove(), 1000);
    } catch (e: any) {
      setNotice({ kind: 'error', text: `Couldn't print. ${e?.message || e}` });
    } finally {
      setBusy(null);
      printDoc?.loadingTask.destroy();
    }
  };

  // ── Close & keys ─────────────────────────────────────────────────────────
  const requestClose = () => { if (dirty) setConfirmClose(true); else onClose(); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName || '');
      if (e.key === 'Escape') {
        if (drawing !== null) { setDrawing(null); return; }
        if (signMenu) { setSignMenu(false); return; }
        if (tool) { setTool(null); return; }
        if (selectedId) { selectPlaced(null); return; }
        requestClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault(); undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault(); print();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !typing) {
        e.preventDefault(); removePlaced(selectedId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ── Render ───────────────────────────────────────────────────────────────
  const toolBtn = (t: Tool, icon: React.ReactNode, label: string, onClick?: () => void) => (
    <button
      type="button"
      className={`btn-sm gap-1.5 ${tool === t && t ? 'btn-primary' : 'btn-secondary'}`}
      onClick={onClick || (() => setTool(tool === t ? null : t))}
      data-testid={`pdf-tool-${t}`}
    >
      {icon}{label}
    </button>
  );

  const hint =
    tool === 'text' ? 'Click the page where the text goes' :
    tool === 'date' ? `Click where the date goes (${today()})` :
    tool === 'check' ? 'Click to place check marks · Esc when done' :
    tool === 'sign' ? 'Click the signature line' : '';

  const title = loaded?.name || ('name' in source && source.name) || 'PDF';
  // Not a stored document: something made to look at, print or save a copy of.
  const preview = !source.ref;

  return (
    <div
      className={preview ? 'fixed inset-0 z-[150] flex bg-black/45 p-6 pt-12' : 'contents'}
      onPointerDown={(e) => { if (preview && e.target === e.currentTarget) requestClose(); }}
    >
    <div
      className={preview
        ? 'flex-1 min-w-0 flex flex-col bg-[var(--color-bg)] rounded-xl overflow-hidden shadow-2xl border border-[var(--color-border)]'
        : 'fixed inset-0 z-[150] flex flex-col bg-[var(--color-bg)]'}
      role="dialog" aria-label={`PDF: ${title}`} data-testid="pdf-viewer"
    >
      {/* Top bar */}
      <div className="flex items-center gap-2 px-3 py-2 bg-[var(--color-surface)] border-b border-[var(--color-border)]">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm truncate text-[var(--color-text)]" title={title}>{title}</div>
          {loaded?.editedFromName && <div className="text-xs text-[var(--color-text-secondary)] truncate">Edited copy of “{loaded.editedFromName}”</div>}
        </div>
        <div className="flex items-center gap-1 text-sm text-[var(--color-text-secondary)]">
          <button type="button" className="btn-ghost btn-sm" onClick={() => zoom(-1)} title="Zoom out"><ZoomOut size={16} /></button>
          <span className="w-12 text-center tabular-nums">{Math.round(effScale * 100)}%</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => zoom(1)} title="Zoom in"><ZoomIn size={16} /></button>
          <button type="button" className={`btn-sm ${scale === 'fit' ? 'btn-secondary' : 'btn-ghost'}`} onClick={() => setScale('fit')}>Fit width</button>
          <button type="button" className={`btn-sm ${showPages ? 'btn-secondary' : 'btn-ghost'}`} onClick={() => setShowPages(!showPages)}>Pages</button>
        </div>
        <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={print} disabled={!loaded} data-testid="pdf-print"><Printer size={15} />Print</button>
        <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={saveCopy} disabled={!loaded} data-testid="pdf-save-copy"><Download size={15} />Save a copy…</button>
        <button type="button" className="btn-ghost btn-sm gap-1.5" onClick={openElsewhere} title="Open in your computer's PDF app"><ExternalLink size={15} />Open in another app</button>
        <button type="button" className="btn-primary btn-sm gap-1.5" onClick={requestClose} title="Close (Esc)" data-testid="pdf-close"><X size={16} />{preview ? 'Close Preview' : 'Close'}</button>
      </div>

      {/* Edit tools */}
      {loaded && loaded.canEdit && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--color-surface)] border-b border-[var(--color-border)] flex-wrap">
          {loaded.lockedReason ? (
            <span className="text-sm text-[var(--color-text-secondary)] flex items-center gap-1.5"><AlertTriangle size={15} className="text-[var(--color-warning)]" />{loaded.lockedReason}</span>
          ) : (
            <>
              {toolBtn('text', <Type size={14} />, 'Add text')}
              {toolBtn('check', <Check size={14} />, 'Check mark')}
              <div className="relative">
                {toolBtn('sign', <PenLine size={14} />, 'Sign', () => { if (tool === 'sign') setTool(null); else setSignMenu(!signMenu); })}
                {signMenu && (
                  <div className="absolute left-0 top-full mt-1 z-10 w-64 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-lg p-2 text-sm">
                    {savedSignature ? (
                      <button type="button" className="w-full text-left rounded-md p-2 hover:bg-[var(--color-hover)]" onClick={() => armSignature(savedSignature)} data-testid="pdf-sign-saved">
                        <div className="font-medium mb-1">Use my saved signature</div>
                        <img src={savedSignature} alt="" className="h-10 bg-white rounded border border-[var(--color-border)]" />
                      </button>
                    ) : (
                      <div className="p-2 text-xs text-[var(--color-text-secondary)]">No saved signature yet (Settings → signature).</div>
                    )}
                    <button type="button" className="w-full text-left rounded-md p-2 hover:bg-[var(--color-hover)] font-medium" onClick={() => { setSignMenu(false); setDrawing(''); }}>
                      Draw one now
                    </button>
                  </div>
                )}
              </div>
              {toolBtn('date', <CalendarDays size={14} />, "Today's date")}
              <span className="w-px h-5 bg-[var(--color-border)] mx-1" />
              <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={rotatePage} title={`Turn page ${current + 1} a quarter turn`} data-testid="pdf-rotate"><RotateCw size={14} />Rotate</button>
              <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={deletePage} title={`Delete page ${current + 1}`} data-testid="pdf-delete-page"><Trash2 size={14} />Delete page</button>
              <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={addPages} title="Add the pages of another PDF at the end" data-testid="pdf-add-pages"><FilePlus2 size={14} />Add pages…</button>
              <span className="w-px h-5 bg-[var(--color-border)] mx-1" />
              <button type="button" className="btn-ghost btn-sm gap-1.5" onClick={undo} disabled={!dirty} title="Undo (Ctrl+Z)"><Undo2 size={14} />Undo</button>
              {selected?.kind === 'text' && (
                <span className="flex items-center gap-1 text-sm ml-2 text-[var(--color-text-secondary)]">
                  Size
                  <button type="button" className="btn-ghost btn-sm px-2" onClick={() => { record(); changePlaced(selected.id, { fontSize: Math.max(6, (selected.fontSize || 11) - 1) }); }}>−</button>
                  <span className="tabular-nums w-5 text-center">{selected.fontSize || 11}</span>
                  <button type="button" className="btn-ghost btn-sm px-2" onClick={() => { record(); changePlaced(selected.id, { fontSize: Math.min(36, (selected.fontSize || 11) + 1) }); }}>+</button>
                </span>
              )}
              <span className="ml-auto text-sm text-[var(--color-text-secondary)]">{hint}</span>
            </>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex flex-1 min-h-0">
        {showPages && loaded && (
          <div className="w-36 shrink-0 overflow-y-auto bg-[var(--color-surface)] border-r border-[var(--color-border)] p-3 space-y-3" data-testid="pdf-thumbnails">
            {state.pages.map((it, i) => (
              <button key={it.key} type="button" onClick={() => scrollToPage(i)} className="block w-full text-center">
                <div className={`inline-block bg-white rounded-sm overflow-hidden ${i === current ? 'ring-2 ring-[var(--color-primary)]' : 'ring-1 ring-[var(--color-border)]'}`}>
                  <PageCanvas page={pageProxy(it)} item={it} scale={96 / viewportFor(pageProxy(it), it, 1).width} forms={false} />
                </div>
                <div className="text-xs text-[var(--color-text-secondary)] mt-1">{i + 1}</div>
              </button>
            ))}
          </div>
        )}
        <div ref={scrollRef} className="flex-1 overflow-auto" onScroll={onScroll}>
          {!loaded && !loadError && (
            <div className="h-full flex items-center justify-center text-[var(--color-text-secondary)] gap-2"><Loader2 className="animate-spin" size={18} />Opening…</div>
          )}
          {loadError && (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-[var(--color-text)]">
              <AlertTriangle className="text-[var(--color-warning)]" />
              <p className="max-w-md text-center text-sm">{loadError}</p>
              <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={openElsewhere}><ExternalLink size={15} />Open in another app</button>
            </div>
          )}
          {loaded && (
            <div className="py-6 px-6 space-y-6 w-max min-w-full">
              {state.pages.map((it) => (
                <PageView
                  key={it.key}
                  page={pageProxy(it)}
                  item={it}
                  scale={effScale}
                  editable={editable}
                  fields={it.doc === 0 ? (loaded.fieldsByIndex[it.index] || []) : []}
                  values={state.fields}
                  placed={state.placed.filter((p) => p.pageKey === it.key)}
                  tool={editable ? tool : null}
                  selectedId={selectedId}
                  onFieldChange={setField}
                  onPlace={place}
                  onSelect={selectPlaced}
                  onBeginChange={record}
                  onChangePlaced={changePlaced}
                  onRemovePlaced={removePlaced}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer: only when there is something to save */}
      {(editable && dirty) || notice || busy ? (
        <div className="flex items-center gap-3 px-3 py-2 bg-[var(--color-surface)] border-t border-[var(--color-border)] text-sm">
          {busy ? (
            <span className="flex items-center gap-2 text-[var(--color-text-secondary)]"><Loader2 className="animate-spin" size={15} />{busy}</span>
          ) : notice ? (
            <span className={notice.kind === 'error' ? 'text-[var(--color-danger)]' : 'text-[var(--color-text)]'} data-testid="pdf-notice">
              {notice.text} <button type="button" className="underline ml-1 text-[var(--color-text-secondary)]" onClick={() => setNotice(null)}>OK</button>
            </span>
          ) : null}
          {editable && dirty && !busy && (
            <>
              <span className="ml-auto text-[var(--color-text-secondary)]">The original stays as it is.</span>
              <button type="button" className="btn-secondary btn-sm" onClick={() => { setState(past[0]); setPast([]); setSelectedId(null); }}>Discard changes</button>
              <button type="button" className="btn-primary btn-sm" onClick={saveToChart} data-testid="pdf-save-to-chart">
                {ref?.kind === 'client' ? 'Save to chart' : 'Save as new document'}
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* Draw a signature */}
      {drawing !== null && (
        <div className="fixed inset-0 z-[160] bg-black/40 flex items-center justify-center" onPointerDown={(e) => { if (e.target === e.currentTarget) setDrawing(null); }}>
          <div className="bg-[var(--color-surface)] rounded-xl shadow-xl p-4 w-[560px] space-y-3">
            <div className="font-semibold text-[var(--color-text)]">Draw your signature</div>
            <SignaturePad value={drawing} onChange={setDrawing} />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => setDrawing(null)}>Cancel</button>
              <button type="button" className="btn-primary btn-sm" disabled={!drawing} onClick={() => drawing && armSignature(drawing)}>Use this signature</button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved changes */}
      {confirmClose && (
        <div className="fixed inset-0 z-[160] bg-black/40 flex items-center justify-center">
          <div className="bg-[var(--color-surface)] rounded-xl shadow-xl p-5 w-[420px] space-y-4">
            <div className="font-semibold text-[var(--color-text)]">Close without saving your changes?</div>
            <p className="text-sm text-[var(--color-text-secondary)]">The PDF itself hasn't been changed either way.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmClose(false)}>Keep editing</button>
              <button type="button" className="btn-secondary btn-sm text-[var(--color-danger)]" onClick={onClose}>Close without saving</button>
              {ref && editable && (
                <button type="button" className="btn-primary btn-sm" onClick={async () => { setConfirmClose(false); await saveToChart(); }}>Save first</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}
