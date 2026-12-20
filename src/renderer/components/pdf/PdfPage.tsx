/**
 * One page of the built-in PDF viewer: the pdf.js drawing, the PDF's own fill-in boxes as live
 * inputs, and anything placed on the page (text, ticks, signatures).
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { pdfjs, type PDFPageProxy, type PageViewport } from './pdfjs';
import { boxFontSize, TEXT_LINE_HEIGHT, TEXT_PAD, type FieldValue, type PageItem, type Placed, type Vec } from './pdfEdits';

/** A fill-in box read from the PDF (pdf.js widget annotation). */
export interface FieldWidget {
  id: string;
  name: string;
  type: 'text' | 'checkbox' | 'radio' | 'choice';
  rect: number[];
  readOnly: boolean;
  multiLine: boolean;
  /** Radio: the value this button stands for. */
  buttonValue?: string;
  options?: { value: string; label: string }[];
  fontSize?: number;
  maxLen?: number;
}

export type Tool = null | 'text' | 'check' | 'sign' | 'date';

const TEXT_FONT = 'Helvetica, Arial, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, px: number) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx!.font = `${px}px ${TEXT_FONT}`;
  return Math.max(...text.split('\n').map((l) => measureCtx!.measureText(l || ' ').width));
}

export function viewportFor(page: PDFPageProxy, item: PageItem, scale: number): PageViewport {
  return page.getViewport({ scale, rotation: (page.rotate + item.rotate) % 360 });
}

/** Draws a page into a canvas once it scrolls near the view. */
export function PageCanvas({ page, item, scale, forms, className }: {
  page: PDFPageProxy; item: PageItem; scale: number; forms: boolean; className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const vp = viewportFor(page, item, scale);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !ref.current) return;
    const canvas = ref.current;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    const task = page.render({
      canvas,
      canvasContext: canvas.getContext('2d')!,
      viewport: vp,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      annotationMode: forms ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE,
    } as any);
    task.promise.catch((e: any) => { if (e?.name !== 'RenderingCancelledException') console.warn('[pdf] render failed', e); });
    return () => task.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, page, scale, item.rotate, forms]);

  return <canvas ref={ref} className={className} style={{ width: vp.width, height: vp.height, display: 'block' }} />;
}

interface PageViewProps {
  page: PDFPageProxy;
  item: PageItem;
  scale: number;
  editable: boolean;
  fields: FieldWidget[];
  values: Record<string, FieldValue>;
  placed: Placed[];
  tool: Tool;
  selectedId: string | null;
  onFieldChange: (name: string, value: FieldValue) => void;
  onPlace: (pageKey: string, at: { p0: Vec; right: Vec; down: Vec }) => void;
  onSelect: (id: string | null) => void;
  /** Start of a move/resize/typing: the viewer records an undo step. */
  onBeginChange: () => void;
  onChangePlaced: (id: string, patch: Partial<Placed>) => void;
  onRemovePlaced: (id: string) => void;
}

export function PageView(props: PageViewProps) {
  const { page, item, scale, editable, fields, values, placed, tool, selectedId } = props;
  const vp = viewportFor(page, item, scale);
  const layerRef = useRef<HTMLDivElement>(null);

  const toPdf = (vx: number, vy: number): Vec => {
    const [x, y] = vp.convertToPdfPoint(vx, vy);
    return { x, y };
  };
  const norm = (v: Vec): Vec => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };

  const handleLayerDown = (e: React.PointerEvent) => {
    if (e.target !== layerRef.current) return;
    if (!tool) { props.onSelect(null); return; }
    const r = layerRef.current!.getBoundingClientRect();
    const vx = e.clientX - r.left, vy = e.clientY - r.top;
    const p0 = toPdf(vx, vy);
    const pr = toPdf(vx + 10, vy), pd = toPdf(vx, vy + 10);
    props.onPlace(item.key, { p0, right: norm({ x: pr.x - p0.x, y: pr.y - p0.y }), down: norm({ x: pd.x - p0.x, y: pd.y - p0.y }) });
    e.preventDefault();
  };

  return (
    <div className="paper relative bg-white shadow-md mx-auto" style={{ width: vp.width, height: vp.height }} data-page-key={item.key}>
      <PageCanvas page={page} item={item} scale={scale} forms={editable && item.doc === 0} />
      <div
        ref={layerRef}
        className="absolute inset-0"
        style={{ cursor: tool ? 'crosshair' : 'default' }}
        onPointerDown={handleLayerDown}
      >
        {editable && fields.map((f) => (
          <FieldInput key={f.id} field={f} vp={vp} scale={scale} value={values[f.name]} onChange={props.onFieldChange} />
        ))}
        {placed.map((p) => (
          <PlacedView key={p.id} item={p} vp={vp} scale={scale} selected={p.id === selectedId} editable={editable}
            onSelect={props.onSelect} onBeginChange={props.onBeginChange} onChange={props.onChangePlaced} onRemove={props.onRemovePlaced} />
        ))}
      </div>
    </div>
  );
}

function FieldInput({ field, vp, scale, value, onChange }: {
  field: FieldWidget; vp: PageViewport; scale: number; value: FieldValue | undefined; onChange: (name: string, v: FieldValue) => void;
}) {
  const [x1, y1] = vp.convertToViewportPoint(field.rect[0], field.rect[1]);
  const [x2, y2] = vp.convertToViewportPoint(field.rect[2], field.rect[3]);
  const box: React.CSSProperties = {
    position: 'absolute', left: Math.min(x1, x2), top: Math.min(y1, y2),
    width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
  };
  const fill = 'rgba(13,148,136,0.08)';
  const border = '1px solid rgba(13,148,136,0.45)';
  const title = field.readOnly ? 'This box is locked in the PDF' : undefined;

  if (field.type === 'checkbox' || field.type === 'radio') {
    const on = field.type === 'checkbox' ? value === true : value === field.buttonValue;
    const size = Math.min(box.width as number, box.height as number);
    return (
      <button
        type="button"
        title={title}
        disabled={field.readOnly}
        onClick={() => onChange(field.name, field.type === 'checkbox' ? !on : (on ? 'Off' : field.buttonValue!))}
        style={{ ...box, background: fill, border, borderRadius: field.type === 'radio' ? '50%' : 2, padding: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#111', fontSize: size * 0.85, lineHeight: 1, cursor: 'pointer' }}
        data-testid="pdf-field-check"
      >
        {on ? (field.type === 'radio' ? '●' : '✓') : ''}
      </button>
    );
  }

  const h = box.height as number;
  // "Auto" sized boxes come back with a size fitted to the box height (huge for big note boxes): cap it.
  const fontPx = boxFontSize(field.fontSize, h / scale, field.multiLine) * scale;
  const style: React.CSSProperties = {
    ...box, background: fill, border, borderRadius: 2, padding: '0 3px', margin: 0,
    fontSize: fontPx, fontFamily: TEXT_FONT, color: '#111', outline: 'none', boxSizing: 'border-box',
  };

  if (field.type === 'choice') {
    return (
      <select title={title} disabled={field.readOnly} value={typeof value === 'string' ? value : ''} style={style}
        onChange={(e) => onChange(field.name, e.target.value)}>
        <option value=""></option>
        {(field.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  if (field.multiLine) {
    return (
      <textarea title={title} readOnly={field.readOnly} value={typeof value === 'string' ? value : ''} maxLength={field.maxLen}
        style={{ ...style, resize: 'none', padding: '1px 3px' }} onChange={(e) => onChange(field.name, e.target.value)} />
    );
  }
  return (
    <input title={title} readOnly={field.readOnly} value={typeof value === 'string' ? value : ''} maxLength={field.maxLen}
      style={style} onChange={(e) => onChange(field.name, e.target.value)} data-testid="pdf-field-text" />
  );
}

function PlacedView({ item, vp, scale, selected, editable, onSelect, onBeginChange, onChange, onRemove }: {
  item: Placed; vp: PageViewport; scale: number; selected: boolean; editable: boolean;
  onSelect: (id: string | null) => void; onBeginChange: () => void;
  onChange: (id: string, patch: Partial<Placed>) => void; onRemove: (id: string) => void;
}) {
  const [x, y] = vp.convertToViewportPoint(item.p0.x, item.p0.y);
  const [qx, qy] = vp.convertToViewportPoint(item.p0.x + item.right.x, item.p0.y + item.right.y);
  const angle = Math.atan2(qy - y, qx - x);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number; recorded: boolean } | null>(null);
  const typingRecorded = useRef(false);

  const fs = (item.fontSize || 11) * scale;
  let w = item.w * scale, h = item.h * scale;
  if (item.kind === 'text') {
    const lines = (item.text || '').split('\n').length;
    w = Math.max(40, textWidth(item.text || '', fs) + TEXT_PAD * 2 * scale + 6);
    h = lines * fs * TEXT_LINE_HEIGHT;
  }

  useLayoutEffect(() => {
    if (selected && item.kind === 'text' && taRef.current && document.activeElement !== taRef.current) {
      taRef.current.focus();
      const len = taRef.current.value.length;
      taRef.current.setSelectionRange(len, len);
    }
    if (!selected) typingRecorded.current = false;
  }, [selected, item.kind]);

  const begin = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (!editable) return;
    e.stopPropagation();
    onSelect(item.id);
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, ox: x, oy: y, ow: item.w, oh: item.h, recorded: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.recorded) {
      if (Math.abs(dx) + Math.abs(dy) < 3) return; // a click, not a drag
      onBeginChange();
      d.recorded = true;
    }
    if (d.mode === 'move') {
      const [px, py] = vp.convertToPdfPoint(d.ox + dx, d.oy + dy);
      onChange(item.id, { p0: { x: px, y: py } });
    } else {
      const nw = Math.max(20, d.ow + dx / scale);
      onChange(item.id, { w: nw, h: (d.oh / d.ow) * nw });
    }
  };
  const end = () => { drag.current = null; };

  const wrap: React.CSSProperties = {
    position: 'absolute', left: x, top: y, width: w, height: h,
    transform: angle ? `rotate(${angle}rad)` : undefined, transformOrigin: '0 0',
    outline: selected ? '1.5px dashed var(--color-primary)' : editable ? '1px dashed rgba(13,148,136,0.35)' : 'none',
    cursor: editable ? 'move' : 'default',
  };

  return (
    <div style={wrap} onPointerDown={begin('move')} onPointerMove={move} onPointerUp={end} data-testid={`pdf-placed-${item.kind}`}>
      {item.kind === 'text' && (
        <textarea
          ref={taRef}
          value={item.text || ''}
          readOnly={!editable}
          spellCheck={false}
          onFocus={() => onSelect(item.id)}
          onChange={(e) => {
            if (!typingRecorded.current) { onBeginChange(); typingRecorded.current = true; }
            onChange(item.id, { text: e.target.value });
          }}
          onKeyDown={(e) => { if (e.key === 'Escape') { (e.target as HTMLTextAreaElement).blur(); onSelect(null); } }}
          style={{
            width: '100%', height: '100%', resize: 'none', overflow: 'hidden', border: 0, outline: 'none', background: 'transparent',
            padding: `0 ${TEXT_PAD * scale}px`, margin: 0, fontFamily: TEXT_FONT, fontSize: fs, lineHeight: TEXT_LINE_HEIGHT,
            color: '#111', whiteSpace: 'pre', cursor: 'text',
            // Until selected, a click or drag goes to the box (move); once selected you type into it.
            pointerEvents: selected ? 'auto' : 'none',
          }}
        />
      )}
      {item.kind === 'check' && (
        <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ display: 'block', pointerEvents: 'none' }}>
          <polyline points="15,55 42,85 88,15" fill="none" stroke="#111" strokeWidth={13} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {item.kind === 'image' && item.image && (
        <img src={item.image} alt="Signature" draggable={false} style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }} />
      )}
      {selected && editable && (
        <>
          <button
            type="button"
            title="Remove"
            onPointerDown={(e) => { e.stopPropagation(); }}
            onClick={(e) => { e.stopPropagation(); onRemove(item.id); }}
            className="absolute flex items-center justify-center rounded-full bg-[var(--color-danger)] text-white shadow"
            style={{ right: -10, top: -10, width: 18, height: 18 }}
            data-testid="pdf-placed-remove"
          >
            <X size={12} />
          </button>
          {item.kind === 'text' && (
            <div
              title="Drag to move"
              onPointerDown={begin('move')}
              onPointerMove={move}
              onPointerUp={end}
              className="absolute flex items-center justify-center rounded-full bg-[var(--color-primary)] text-white shadow"
              style={{ left: -10, top: -10, width: 18, height: 18, cursor: 'move', fontSize: 11, lineHeight: 1 }}
            >
              ✥
            </div>
          )}
          {item.kind === 'image' && (
            <div
              title="Drag to resize"
              onPointerDown={begin('resize')}
              onPointerMove={move}
              onPointerUp={end}
              className="absolute bg-[var(--color-primary)]"
              style={{ right: -5, bottom: -5, width: 10, height: 10, cursor: 'nwse-resize', borderRadius: 2 }}
            />
          )}
        </>
      )}
    </div>
  );
}
