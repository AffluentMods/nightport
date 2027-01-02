// "An AI on this computer" as a dialog (the approved picture d-pop-local), and the row that opens it. The dialog shows
// what is next: picking a size, the download, a problem, or what there is.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FreeAiSize, FreeAiStatus } from '../../electron/shared/free-ai';
import { FreeAiProblemPart, FreeAiProgress, FreeAiReady, FreeAiSizes, FreeAiWhatComes } from './FreeAiParts';
import { useFreeAi } from './useFreeAi';
import { firstPick, shortState } from './words';

type Shows = 'pick' | 'runs' | 'failed' | 'ready';

const showsOf = (s: FreeAiStatus | null, picking: boolean): Shows => {
  if (!s || s.state === 'idle') return 'pick';
  if (s.state === 'ready') return picking ? 'pick' : 'ready';
  return s.state === 'failed' && s.problem ? 'failed' : 'runs';
};

const headingOf = (s: FreeAiStatus | null, shows: Shows): { title: string; text: string } => {
  if (shows === 'failed') return { title: s?.problem?.title ?? '', text: '' };
  if (shows === 'ready')
    return {
      title: 'Your private AI is ready',
      text: 'It works with no internet. It reads and answers, and never changes your files.',
    };
  if (shows === 'pick')
    return {
      title: 'An AI on this computer',
      text: 'Free, private and works with no internet. Good for writing and questions, weaker on big coding jobs.',
    };
  return s?.state === 'removing'
    ? { title: 'Removing your private AI', text: '' }
    : {
        title: 'Getting your private AI',
        text: 'It is saved on this computer. After this it works with no internet.',
      };
};

export function FreeAiDialog({ onClose }: { onClose(): void }) {
  const { status, busy, error, act } = useFreeAi();
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [picked, setPicked] = useState<FreeAiSize | null>(null);
  const [picking, setPicking] = useState(false);

  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  const size = picked ?? firstPick(status?.choices ?? []);
  const choice = status?.choices.find((c) => c.size === size);
  const shows = showsOf(status, picking);
  const heading = headingOf(status, shows);

  // The button that was pressed is gone with what it was on: the heading says what there is now.
  const before = useRef(shows);
  useEffect(() => {
    if (before.current === shows) return;
    before.current = shows;
    title.current?.focus();
    if (shows === 'runs') setPicking(false);
  }, [shows]);

  return (
    <dialog
      ref={ref}
      className="modal-dialog freeai-dialog"
      aria-labelledby="freeai-title"
      onClose={(e) => {
        // Close events of dialogs inside or around this one aren't its own.
        if (e.target === ref.current) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      data-testid="freeai-dialog"
    >
      <div className="modal-card">
        <div>
          <h2 id="freeai-title" ref={title} tabIndex={-1}>
            {heading.title}
          </h2>
          {heading.text && <p className="freeai-text">{heading.text}</p>}
        </div>
        {!status && !error && (
          <p className="freeai-quiet" role="status">
            Looking at this computer...
          </p>
        )}
        {status && shows === 'pick' && (
          <>
            <FreeAiSizes status={status} value={size} onChange={setPicked} />
            <FreeAiWhatComes status={status} size={size} />
          </>
        )}
        {status && shows === 'runs' && <FreeAiProgress status={status} busy={busy} act={act} />}
        {status && shows === 'failed' && <FreeAiProblemPart status={status} busy={busy} act={act} />}
        {status && shows === 'ready' && <FreeAiReady status={status} busy={busy} act={act} />}
        {error && (
          <p className="freeai-error" role="alert">
            {error}
          </p>
        )}
        <div className="freeai-foot">
          {shows === 'pick' ? (
            <>
              <button type="button" className="ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !choice || choice.installed || choice.fit === 'weak' || choice.fit === 'room'}
                onClick={() => size && act.get(size)}
                data-testid="freeai-get"
              >
                Download and set up
              </button>
            </>
          ) : (
            <>
              {shows === 'ready' && status?.choices.some((c) => !c.installed) && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setPicked(status.choices.find((c) => !c.installed && c.fit !== 'weak')?.size ?? null);
                    setPicking(true);
                  }}
                >
                  See the other size
                </button>
              )}
              {shows === 'failed' && status?.problem?.code !== 'notRemoved' && status?.problem?.code !== 'changed' && (
                <button type="button" className="ghost" disabled={busy} onClick={act.cancel} data-testid="freeai-drop">
                  Give up and delete it
                </button>
              )}
              <button type="button" className="secondary" onClick={onClose} data-testid="freeai-close">
                {shows === 'runs' ? 'Look around meanwhile' : shows === 'failed' ? 'Not now' : 'Close'}
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** One row beside the other AIs: how it stands, and the button that opens the dialog. */
export function FreeAiRow({ onReady }: { onReady?(): void }) {
  const { status, error } = useFreeAi();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const ready = status?.state === 'ready';
  const was = useRef<boolean | null>(null);
  useEffect(() => {
    if (!status) return;
    // A list beside this row has the AI from now on.
    if (was.current !== null && was.current !== ready) onReady?.();
    was.current = ready;
  }, [status, ready, onReady]);
  return (
    <div className="connect-row freeai-row" data-testid="freeai-row">
      <div className="connect-row-main">
        <strong>An AI on this computer</strong>
        <small className="muted">{status ? shortState(status) : (error ?? 'Looking at this computer...')}</small>
      </div>
      <div className="connect-row-end">
        <button
          ref={button}
          type="button"
          className="secondary small freeai-open"
          onClick={() => setOpen(true)}
          data-testid="freeai-open"
        >
          {!status || status.state === 'idle' ? 'Set up' : ready ? 'More' : 'Show'}
          <span className="visually-hidden">: an AI on this computer</span>
        </button>
      </div>
      {open && (
        <FreeAiDialog
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}
