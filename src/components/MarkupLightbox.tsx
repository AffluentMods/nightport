// Image review lightbox with simple markup tools (Pin, Box, Arrow, Pen) and explicit review actions.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { Icon } from './Icon';
import { useSafeClose } from './useSafeClose';
import { useRedactor } from '../recording';

type Tool = 'Pin' | 'Box' | 'Arrow' | 'Pen';
type Point = { x: number; y: number };
type Mark = { tool: Tool; points: Point[]; note: string };

function paint(ctx: CanvasRenderingContext2D, image: HTMLImageElement, marks: Mark[]) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const size = Math.max(10, Math.min(width, height) / 48);
  ctx.strokeStyle = '#d94c5b';
  ctx.lineWidth = Math.max(2, size / 4);
  ctx.lineCap = 'round';
  let pin = 0;
  for (const m of marks) {
    const pts = m.points.map((p) => ({ x: p.x * width, y: p.y * height }));
    const first = pts[0],
      last = pts[pts.length - 1];
    if (!first || !last) continue;
    ctx.beginPath();
    if (m.tool === 'Pin') {
      ctx.fillStyle = '#b43242';
      ctx.arc(first.x, first.y, size, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold ' + size * 1.45 + 'px sans-serif';
      ctx.fillText(String(++pin), first.x, first.y);
    } else if (m.tool === 'Box') {
      ctx.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
    } else {
      ctx.moveTo(first.x, first.y);
      for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
      if (m.tool === 'Arrow') {
        const angle = Math.atan2(last.y - first.y, last.x - first.x);
        for (const delta of [-0.5, 0.5]) {
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(last.x - size * 1.5 * Math.cos(angle + delta), last.y - size * 1.5 * Math.sin(angle + delta));
        }
      }
      ctx.stroke();
    }
  }
}

const loc = (p: Point) => Math.round(p.x * 100) + '%, ' + Math.round(p.y * 100) + '%';

export function MarkupLightbox({
  src,
  title,
  pending,
  close,
  approve,
  changes,
}: {
  src: string;
  title: string;
  pending: boolean;
  close(): void;
  approve(): Promise<void>;
  changes(note: string, png?: Uint8Array): Promise<void>;
}) {
  const r = useRedactor();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [tool, setTool] = useState<Tool>('Pin');
  const [marks, setMarks] = useState<Mark[]>([]);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const { tryClose, dialogProps } = useSafeClose(dialog, {
    losing: pending && (marks.length > 0 || note.trim()) ? 'your marks and note' : null,
    busy: sending,
    close,
  });

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const img = new Image();
    img.onload = () => setImage(img);
    img.onerror = () => setError('Could not open this image.');
    img.src = src;
    return () => {
      img.onload = null;
      img.onerror = null;
      el.close();
    };
  }, [src]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !image) return;
    const scale = Math.min(1, 1920 / Math.max(image.width, image.height));
    ctx.canvas.width = Math.max(1, Math.round(image.width * scale));
    ctx.canvas.height = Math.max(1, Math.round(image.height * scale));
    paint(ctx, image, draft ? [...marks, draft] : marks);
  }, [image, marks, draft]);

  // The picture is covered while recording: a mark still being drawn would go on unseen.
  useEffect(() => {
    if (r.on) setDraft(null);
  }, [r.on]);

  function point(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
  }

  async function decide(action: 'approve' | 'changes') {
    if (!pending || busy.current || !image || draft) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      if (action === 'approve') await approve();
      else {
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.current!.toBlob((b) => (b ? resolve(b) : reject(Error('PNG export failed.'))), 'image/png'),
        );
        let pin = 0;
        const summary = marks.map((m) =>
          m.tool === 'Pin'
            ? 'Pin ' + ++pin + ' at ' + loc(m.points[0]!) + (m.note ? ': ' + m.note : '')
            : m.tool + ' from ' + loc(m.points[0]!) + ' to ' + loc(m.points[m.points.length - 1]!),
        );
        await changes(
          ['Changes requested.', note.trim(), ...summary].filter(Boolean).join('\n'),
          new Uint8Array(await blob.arrayBuffer()),
        );
      }
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Review action failed.');
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal-dialog markup-dialog"
      aria-label={'Review ' + title}
      {...dialogProps}
      onKeyDown={(e) => {
        dialogProps.onKeyDown(e);
        if (
          !e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.repeat ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        )
          return;
        const action = ({ a: 'approve', c: 'changes' } as const)[e.key.toLowerCase() as 'a' | 'c'];
        if (action) {
          e.preventDefault();
          e.stopPropagation();
          void decide(action);
        }
      }}
    >
      <div className="modal-card markup-card">
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="secondary small" disabled={sending} onClick={tryClose}>
            <Icon name="x" size={14} />
            Close (Esc)
          </button>
        </header>

        <div className="markup-toolbar" role="toolbar" aria-label="Markup tools">
          <div className="segmented">
            {(['Pin', 'Box', 'Arrow', 'Pen'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={tool === t ? 'on' : ''}
                aria-pressed={tool === t}
                onClick={() => setTool(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="markup-toolbar-actions">
            <button
              type="button"
              className="secondary small"
              disabled={!marks.length}
              onClick={() => setMarks((m) => m.slice(0, -1))}
            >
              Undo
            </button>
            <button type="button" className="secondary small" disabled={!marks.length} onClick={() => setMarks([])}>
              Clear
            </button>
          </div>
        </div>

        <div className="markup-stage">
          <canvas
            ref={canvas}
            className="markup-canvas recording-cover"
            aria-label="Image annotation surface"
            onPointerDown={(e) => {
              if (!image || !e.isPrimary || e.button !== 0 || sending || marks.length >= 80) return;
              const p = point(e);
              if (tool === 'Pin') setMarks((m) => [...m, { tool, points: [p], note: '' }]);
              else {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraft({ tool, points: [p], note: '' });
              }
            }}
            onPointerMove={(e) => {
              if (!draft || !e.isPrimary) return;
              const p = point(e);
              setDraft({ ...draft, points: tool === 'Pen' ? [...draft.points, p] : [draft.points[0]!, p] });
            }}
            onPointerUp={(e) => {
              if (!draft || !e.isPrimary) return;
              const p = point(e);
              setMarks((m) => [...m, { ...draft, points: [...draft.points, p] }]);
              setDraft(null);
            }}
            onPointerCancel={() => setDraft(null)}
          />
        </div>

        {r.on && (
          <div className="small-label" data-testid="markup-recording">
            Recording mode is on, so the picture is covered. Your answer is for the real one.
          </div>
        )}

        {marks.some((m) => m.tool === 'Pin') && (
          <div className="markup-pins">
            {marks
              .filter((m) => m.tool === 'Pin')
              .map((pin, i) => (
                <label key={i} className="markup-pin-row">
                  <span>Pin {i + 1}</span>
                  <input
                    className="text-input"
                    maxLength={120}
                    placeholder="Add a note for this pin..."
                    value={pin.note}
                    onChange={(e) => setMarks((ms) => ms.map((m) => (m === pin ? { ...m, note: e.target.value } : m)))}
                  />
                </label>
              ))}
          </div>
        )}

        {error && (
          <p className="create-job-error" role="alert">
            {r.text(error)}
          </p>
        )}

        {pending && (
          <footer className="modal-foot markup-foot">
            <input
              className="text-input markup-note-input"
              placeholder="Review note (optional)"
              aria-label="Review note"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              disabled={sending || !image}
              onClick={() => void decide('changes')}
            >
              Ask for changes (Alt+C)
            </button>
            <button
              type="button"
              className="primary"
              disabled={sending || !image}
              onClick={() => void decide('approve')}
            >
              Approve (Alt+A)
            </button>
          </footer>
        )}
      </div>
    </dialog>
  );
}
