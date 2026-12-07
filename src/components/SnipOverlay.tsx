import { useCallback, useEffect, useState } from 'react';
import type { QuickAskSnipData } from '../../electron/shared/types';
import { api, unwrap } from '../api';

interface DragState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

/**
 * Fullscreen region-selection overlay (?window=snip) shown during Quick-Ask screenshot capture.
 * Displays the frozen display capture so the user can drag any rectangle (or capture full screen).
 */
export function SnipOverlay() {
  const [data, setData] = useState<QuickAskSnipData | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  useEffect(() => {
    void unwrap(api.quickAsk.snipData())
      .then(setData)
      .catch(() => void api.quickAsk.snipComplete({ rect: null }));
  }, []);

  const cancel = useCallback(() => {
    void api.quickAsk.snipComplete({ rect: null });
  }, []);

  const captureFull = useCallback(() => {
    const w = data?.width ?? window.innerWidth;
    const h = data?.height ?? window.innerHeight;
    void api.quickAsk.snipComplete({ rect: { x: 0, y: 0, width: w, height: h } });
  }, [data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancel]);

  const rect = drag
    ? {
        x: Math.min(drag.startX, drag.curX),
        y: Math.min(drag.startY, drag.curY),
        width: Math.abs(drag.curX - drag.startX),
        height: Math.abs(drag.curY - drag.startY),
      }
    : null;

  return (
    <div
      className="snip-root"
      data-testid="snip-overlay"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest('.snip-toolbar')) return;
        setDrag({ startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY });
      }}
      onMouseMove={(e) => {
        if (!drag) return;
        setDrag((cur) => (cur ? { ...cur, curX: e.clientX, curY: e.clientY } : null));
      }}
      onMouseUp={() => {
        if (!rect) return;
        setDrag(null);
        if (rect.width >= 8 && rect.height >= 8) {
          void api.quickAsk.snipComplete({ rect });
        }
      }}
    >
      {data && <img src={data.dataUrl} alt="" className="snip-bg" draggable={false} />}
      {!rect && <div className="snip-scrim" />}
      {rect && (
        <div
          className="snip-selection"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          data-testid="snip-selection"
        >
          <span className="snip-dims">
            {Math.round(rect.width)} x {Math.round(rect.height)}
          </span>
        </div>
      )}
      <div className="snip-toolbar" role="toolbar" aria-label="Screenshot capture">
        <span className="snip-tip">Drag to capture a region</span>
        <button type="button" className="secondary small" onClick={captureFull} data-testid="snip-fullscreen">
          Full screen
        </button>
        <button type="button" className="ghost small" onClick={cancel} data-testid="snip-cancel">
          Cancel (Esc)
        </button>
      </div>
    </div>
  );
}
