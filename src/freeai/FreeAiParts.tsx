// The parts of the free AI on this computer: picking a size, the download, what went wrong, and what there is once it
// is ready. Each takes the status and the actions of useFreeAi, so any page can show them in its own frame.
import { useEffect, useId, useRef, useState } from 'react';
import type { FreeAiSize, FreeAiStatus } from '../../electron/shared/free-ai';
import type { FreeAiActions } from './useFreeAi';
import { SIZE_TITLE, aboutSize, fitTag, inGb, progressWords } from './words';
import './freeai.css';

const HERE = /Windows/.test(navigator.userAgent) ? 'PC' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'computer';

interface PartProps {
  status: FreeAiStatus;
  busy: boolean;
  act: FreeAiActions;
}

/** The two sizes, as a group of radio buttons: the arrow keys move between them. */
export function FreeAiSizes({
  status,
  value,
  onChange,
}: {
  status: FreeAiStatus;
  value: FreeAiSize | null;
  onChange(size: FreeAiSize): void;
}) {
  const name = useId();
  return (
    <fieldset className="freeai-sizes">
      <legend className="visually-hidden">Size</legend>
      {status.choices.map((c) => {
        const tag = fitTag(c, HERE);
        return (
          <label key={c.size} className="freeai-size" data-testid={`freeai-size-${c.size}`}>
            <input
              type="radio"
              name={name}
              checked={value === c.size}
              disabled={!c.installed && c.fit === 'weak'}
              onChange={() => onChange(c.size)}
            />
            <span className="freeai-size-text">
              <strong>{SIZE_TITLE[c.size]}</strong>
              <span className="freeai-quiet">{aboutSize(c)}</span>
            </span>
            <span className={`freeai-tag ${tag.tone}`}>{tag.text}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** What comes over the internet, by name, before anything is pressed. */
export function FreeAiWhatComes({ status, size }: { status: FreeAiStatus; size: FreeAiSize | null }) {
  const c = status.choices.find((x) => x.size === size);
  if (!c || c.installed) return null;
  return (
    <p className="freeai-quiet" data-testid="freeai-what">
      {status.program === 'none'
        ? `Downloads ${c.name}, and Ollama, the free program that runs it, from its maker.`
        : `Downloads ${c.name}. It uses the Ollama that is on this ${HERE} already.`}{' '}
      It reads and answers, and never changes your files.
    </p>
  );
}

/** A button that asks once more in its own place, because what it does can't be taken back. */
function Sure(p: {
  label: string;
  question: string;
  yes: string;
  no: string;
  disabled?: boolean;
  onYes(): void;
  testId: string;
}) {
  const [asked, setAsked] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (asked) keep.current?.focus();
    else if (was.current) first.current?.focus();
    was.current = asked;
  }, [asked]);
  if (!asked)
    return (
      <button
        ref={first}
        type="button"
        className="ghost"
        disabled={p.disabled}
        onClick={() => setAsked(true)}
        data-testid={p.testId}
      >
        {p.label}
      </button>
    );
  return (
    <div className="freeai-sure" role="group" aria-label={p.question}>
      <span>{p.question}</span>
      <button ref={keep} type="button" className="secondary" onClick={() => setAsked(false)}>
        {p.no}
      </button>
      <button
        type="button"
        className="secondary danger"
        disabled={p.disabled}
        onClick={() => {
          setAsked(false);
          p.onYes();
        }}
        data-testid={`${p.testId}-yes`}
      >
        {p.yes}
      </button>
    </div>
  );
}

/** The download: how far, how long, and pause, go on and stop. */
export function FreeAiProgress({ status, busy, act }: PartProps) {
  const words = progressWords(status);
  const { state } = status;
  const part = status.total ? Math.min(1, status.received / status.total) : 0;
  const byHand = state === 'byHand';
  const removing = state === 'removing';
  return (
    <div className="freeai-progress" data-testid="freeai-progress" data-state={state}>
      <div className="freeai-card">
        <div className="freeai-numbers">
          <strong>{words.left}</strong>
          <span>{words.right}</span>
        </div>
        {!byHand && !removing && (
          <div
            className="freeai-bar"
            role="progressbar"
            aria-label="Download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(part * 100)}
            aria-valuetext={[words.left, words.right].filter(Boolean).join(', ')}
          >
            <div style={{ inlineSize: `${part * 100}%` }} />
          </div>
        )}
        <p className="freeai-quiet">{words.note}</p>
      </div>
      {!removing && (
        <div className="freeai-actions">
          {byHand && (
            <button type="button" className="primary" onClick={act.openPage} data-testid="freeai-page">
              Open Ollama's page
            </button>
          )}
          {state === 'waiting' && (
            <button type="button" className="secondary" disabled={busy} onClick={act.resume} data-testid="freeai-now">
              Try now
            </button>
          )}
          {state === 'paused' && (
            <button type="button" className="primary" disabled={busy} onClick={act.resume} data-testid="freeai-resume">
              Go on
            </button>
          )}
          {(state === 'working' || state === 'waiting') && (
            <button type="button" className="secondary" disabled={busy} onClick={act.pause} data-testid="freeai-pause">
              Pause
            </button>
          )}
          <Sure
            label="Stop the download"
            question={
              status.received ? `Stop, and delete the ${inGb(status.received)} that is here?` : 'Stop the download?'
            }
            yes="Stop and delete"
            no="Keep going"
            disabled={busy}
            onYes={act.cancel}
            testId="freeai-stop"
          />
        </div>
      )}
    </div>
  );
}

/** What went wrong: one cause, one button. Its title is the heading of the page or dialog (`status.problem.title`). */
export function FreeAiProblemPart({ status, busy, act }: PartProps) {
  const p = status.problem;
  if (!p) return null;
  // Removing is done again; everything else is gone on with.
  const again = () => (p.code === 'notRemoved' && status.size ? act.remove(status.size) : act.resume());
  return (
    <div className="freeai-problem" data-testid="freeai-problem" data-code={p.code}>
      <p role="alert">{p.text}</p>
      <div className="freeai-actions">
        <button type="button" className="primary" disabled={busy} onClick={again} data-testid="freeai-again">
          {p.button}
        </button>
        {(p.code === 'missing' || p.code === 'notSigned' || p.code === 'tooOld') && (
          <button type="button" className="secondary" onClick={act.openPage}>
            Open Ollama's page
          </button>
        )}
      </div>
    </div>
  );
}

/** Ready: what it is, its update, and taking it away again. */
export function FreeAiReady({ status, busy, act }: PartProps) {
  const [looked, setLooked] = useState(false);
  return (
    <div className="freeai-ready" data-testid="freeai-ready">
      {status.choices
        .filter((c) => c.installed)
        .map((c) => (
          <div key={c.size} className="freeai-card">
            <strong>{SIZE_TITLE[c.size]}</strong>
            <span className="freeai-quiet">
              {c.name}. {aboutSize(c)}.
            </span>
            <div className="freeai-actions">
              <Sure
                label="Remove"
                question={`Delete it from this ${HERE}? You can download it again.`}
                yes="Delete it"
                no="Keep it"
                disabled={busy}
                onYes={() => act.remove(c.size)}
                testId={`freeai-remove-${c.size}`}
              />
            </div>
          </div>
        ))}
      {status.program === 'own' && (
        <div className="freeai-actions">
          <span className="freeai-quiet" role="status">
            {status.newer
              ? `Ollama ${status.newer} is out. This is ${status.version}.`
              : `Runs on Ollama ${status.version ?? ''}${looked && !busy ? ', the newest version' : ''}.`}
          </span>
          {status.newer ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={act.update}
              data-testid="freeai-update"
            >
              Update it
            </button>
          ) : (
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => {
                setLooked(true);
                act.checkNewer();
              }}
              data-testid="freeai-newer"
            >
              Look for a newer version
            </button>
          )}
        </div>
      )}
    </div>
  );
}
