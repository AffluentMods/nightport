// Work a chat handed in with submit_for_review: what it is, its files, pictures and checks, and my verdict. Approve is
// not Allow: it never answers a tool card, uploads, publishes or merges.
import { useEffect, useState } from 'react';
import type { Deliverable, DeliverableStatus } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { formatWhen } from '../../format';
import { useNewest } from '../../newest';
import { useRedactor } from '../../recording';
import { findBeforeAfterPair, type BeforeAfterPair } from '../beforeAfter';
import { Icon } from '../Icon';
import { MarkupLightbox } from '../MarkupLightbox';
import { useDraft } from '../useDraft';
import '../project-profiles.css';

export const KIND_LABEL: Record<Deliverable['kind'], string> = {
  design_doc: 'Design doc',
  build: 'Build',
  asset: 'Asset',
};

export const STATUS_LABEL: Record<DeliverableStatus, string> = {
  pending: 'To review',
  approved: 'Approved',
  changes_asked: 'Changes asked',
};

const report = (onError: (m: string) => void) => (e: unknown) => onError(e instanceof Error ? e.message : String(e));
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function ReviewCard({
  d,
  onDecided,
  onOpenChat,
  onError,
}: {
  d: Deliverable;
  onDecided(): void;
  onOpenChat(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [image, setImage] = useState<string | null>(null);
  // What I started to write back stays, and shows open again, when I come back to this page (useDraft.ts).
  const [note, setNote] = useDraft(`nightport:draft:deliverable:${d.id}`);
  const [asking, setAsking] = useState(() => Boolean(note));
  const [busy, setBusy] = useState(false);
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    void p
      .then(() => {
        setAsking(false);
        setNote('');
        onDecided();
      })
      .catch(report(onError))
      .finally(() => setBusy(false));
  };
  const newest = useNewest();
  const open = async (file: string) => {
    const still = newest();
    try {
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(file)) {
        const preview = await unwrap(api.chatFiles.preview({ chatId: d.chatId, path: file }));
        if (!still()) return;
        if (preview.kind === 'image') {
          setImage(preview.dataUrl);
          return;
        }
      }
      await unwrap(api.chatFiles.open({ chatId: d.chatId, path: file }));
    } catch (e) {
      report(onError)(e);
    }
  };
  return (
    <li className={`deliverable ${d.status}`} data-testid={`deliverable-${d.id}`} data-status={d.status}>
      <div className="needs-head">
        <span className="badge">{KIND_LABEL[d.kind]}</span>
        <strong className="needs-title" data-testid="deliverable-title">
          {r.text(d.title)}
        </strong>
        <span className={`badge deliverable-status ${d.status}`} data-testid="deliverable-status">
          {STATUS_LABEL[d.status]}
        </span>
      </div>
      <div className="small-label needs-meta">
        {d.status === 'pending' ? 'Waits for your look' : 'Your verdict'}
        {d.commitSha && (
          <>
            {' '}
            · commit{' '}
            <span className="mono" data-testid="deliverable-commit">
              {d.commitSha.slice(0, 7)}
            </span>
          </>
        )}
        {d.branch && (
          <>
            {' '}
            · <Icon name="branch" size={12} />{' '}
            <span className="mono" data-testid="deliverable-branch">
              {r.name(d.branch)}
            </span>
          </>
        )}{' '}
        · {formatWhen(d.createdAt).toLowerCase()}
      </div>
      {d.summary && <div className="note-text">{r.text(d.summary)}</div>}
      {d.files.length > 0 && (
        <div className="needs-files" data-testid="deliverable-files">
          {d.files.map((f) => (
            <button key={f} type="button" className="chip-button" title={r.path(f)} onClick={() => open(f)}>
              <Icon name="file" size={12} />
              {baseName(r.path(f))}
            </button>
          ))}
        </div>
      )}
      {(() => {
        const pair = findBeforeAfterPair(d);
        return pair ? <BeforeAfterBlock chatId={d.chatId} pair={pair} onImage={setImage} /> : null;
      })()}
      {d.checks && <PlaytestBlock d={d} onImage={setImage} />}
      {image && (
        <MarkupLightbox
          src={image}
          title={r.text(d.title)}
          pending={d.status === 'pending'}
          close={() => {
            newest();
            setImage(null);
          }}
          approve={async () => {
            await unwrap(api.deliverables.approve({ id: d.id }));
            onDecided();
          }}
          changes={async (changeNote, png) => {
            await unwrap(api.deliverables.requestChanges({ id: d.id, note: changeNote, png }));
            onDecided();
          }}
        />
      )}
      {d.reviewerNote && (
        <div className="needs-note" data-testid="deliverable-note">
          <span className="small-label">Your note</span>
          <div className="note-text">{r.text(d.reviewerNote)}</div>
        </div>
      )}
      {asking && (
        <div className="needs-ask">
          <textarea
            className="text-input"
            rows={3}
            autoFocus
            value={note}
            maxLength={20_000}
            placeholder="What should change? This goes to the chat as your message."
            aria-label="What should change"
            onChange={(e) => setNote(e.target.value)}
            data-testid="deliverable-note-input"
          />
        </div>
      )}
      <div className="row-actions">
        {d.status === 'pending' && !asking && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => act(unwrap(api.deliverables.approve({ id: d.id })))}
              data-testid="deliverable-approve"
            >
              <Icon name="check" size={14} />
              Approve
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setAsking(true)}
              data-testid="deliverable-ask"
            >
              Ask for changes
            </button>
          </>
        )}
        {d.status === 'pending' && asking && (
          <>
            <button
              type="button"
              disabled={busy || !note.trim()}
              onClick={() => act(unwrap(api.deliverables.requestChanges({ id: d.id, note })))}
              data-testid="deliverable-send-changes"
            >
              <Icon name="send" size={14} />
              Send to the chat
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setAsking(false);
                setNote('');
              }}
            >
              Cancel
            </button>
          </>
        )}
        <button type="button" className="secondary" onClick={onOpenChat} data-testid="deliverable-open-chat">
          Open chat
        </button>
      </div>
    </li>
  );
}

/** Side-by-side or slider Before/After visual review when two or more screenshots are attached. */
function BeforeAfterBlock({
  chatId,
  pair,
  onImage,
}: {
  chatId: number;
  pair: BeforeAfterPair;
  onImage(src: string): void;
}) {
  const [beforeSrc, setBeforeSrc] = useState<string | null>(null);
  const [afterSrc, setAfterSrc] = useState<string | null>(null);
  const [mode, setMode] = useState<'side' | 'slider'>('side');
  const r = useRedactor();
  /** A label with its file's name in it, as the file's own chip shows it. */
  const labelOf = (label: string, file: string) =>
    label.replace(baseName(file), () => baseName(r.path(baseName(file))));
  const beforeLabel = labelOf(pair.beforeLabel, pair.beforePath);
  const afterLabel = labelOf(pair.afterLabel, pair.afterPath);
  const [split, setSplit] = useState(50);

  useEffect(() => {
    let live = true;
    setBeforeSrc(null);
    setAfterSrc(null);
    Promise.all([
      unwrap(api.chatFiles.preview({ chatId, path: pair.beforePath })),
      unwrap(api.chatFiles.preview({ chatId, path: pair.afterPath })),
    ])
      .then(([b, a]) => {
        if (!live) return;
        if (b.kind === 'image') setBeforeSrc(b.dataUrl);
        if (a.kind === 'image') setAfterSrc(a.dataUrl);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [chatId, pair.beforePath, pair.afterPath]);

  if (!beforeSrc || !afterSrc) return null;

  return (
    <div className="ba-block" data-testid="deliverable-before-after">
      <div className="ba-head">
        <span className="small-label">
          {pair.ordered ? 'Visual check (Before / After)' : 'Two pictures to compare'}
        </span>
        <div className="seg" role="group" aria-label="Comparison view">
          <button
            type="button"
            className={mode === 'side' ? 'on' : ''}
            aria-pressed={mode === 'side'}
            onClick={() => setMode('side')}
            data-testid="compare-mode-side"
          >
            Side by side
          </button>
          <button
            type="button"
            className={mode === 'slider' ? 'on' : ''}
            aria-pressed={mode === 'slider'}
            onClick={() => setMode('slider')}
            data-testid="compare-mode-slider"
          >
            Slider
          </button>
        </div>
      </div>

      {mode === 'side' ? (
        <div className="ba-side" data-testid="compare-side-view">
          <div className="ba-pane">
            <span className="ba-pane-label">{beforeLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${beforeLabel}`}
              onClick={() => onImage(beforeSrc)}
            >
              <img className="recording-cover" src={beforeSrc} alt={beforeLabel} />
            </button>
          </div>
          <div className="ba-pane">
            <span className="ba-pane-label">{afterLabel}</span>
            <button
              type="button"
              className="ba-img-btn"
              aria-label={`Inspect ${afterLabel}`}
              onClick={() => onImage(afterSrc)}
            >
              <img className="recording-cover" src={afterSrc} alt={afterLabel} />
            </button>
          </div>
        </div>
      ) : (
        <div className="ba-slider-wrap" data-testid="compare-slider-view">
          <div className="ba-stage">
            <img className="recording-cover" src={beforeSrc} alt={beforeLabel} />
            <div className="ba-after-layer" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
              <img className="recording-cover" src={afterSrc} alt={afterLabel} />
            </div>
            <div className="ba-divider" style={{ left: `${split}%` }} aria-hidden="true" />
          </div>
          <div className="ba-controls">
            <span>{pair.ordered ? 'Before' : 'First'}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label={pair.ordered ? 'Before and after split' : 'Split between the two pictures'}
              onChange={(e) => setSplit(Number(e.target.value))}
              data-testid="compare-slider-range"
            />
            <span>{pair.ordered ? 'After' : 'Second'}</span>
          </div>
        </div>
      )}

      <p className="ba-note">
        Approving records your OK on this deliverable only. It never allows a tool, merges, or uploads a build.
      </p>
    </div>
  );
}

/** A build's playtest: the screenshot, every check (failed ones stay listed after approval), the console. */
function PlaytestBlock({ d, onImage }: { d: Deliverable; onImage(src: string): void }) {
  const c = d.checks!;
  const r = useRedactor();
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    setShot(null);
    if (!c.screenshot) return;
    let live = true;
    unwrap(api.chatFiles.preview({ chatId: d.chatId, path: c.screenshot }))
      .then((p) => {
        if (live && p.kind === 'image') setShot(p.dataUrl);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [d.chatId, c.screenshot]);
  const passed = c.checks.filter((x) => x.passed).length;
  return (
    <div className="playtest" data-testid="deliverable-playtest">
      <div className="playtest-body">
        {shot && (
          <button type="button" className="ghost" aria-label="Annotate screenshot" onClick={() => onImage(shot)}>
            <img
              className="playtest-shot recording-cover"
              src={shot}
              alt="Playtest screenshot"
              data-testid="playtest-shot"
            />
          </button>
        )}
        <div className="playtest-checks">
          <div className="small-label">
            Playtest{c.players !== null ? `, ${c.players} player${c.players === 1 ? '' : 's'}` : ''}
          </div>
          <ul className="check-list" data-testid="playtest-checks">
            {c.checks.map((x, i) => (
              <li
                key={i}
                className={x.passed ? 'pass' : 'fail'}
                data-testid="playtest-check"
                data-passed={x.passed ? 'true' : 'false'}
              >
                <Icon name={x.passed ? 'check' : 'x'} size={13} />
                <span>{r.text(x.name)}</span>
                {x.detail && <span className="muted"> ({r.text(x.detail)})</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="small-label" data-testid="playtest-summary">
        {passed} of {c.checks.length} checks
        {c.consoleErrors !== null || c.consoleWarnings !== null
          ? ` · console: ${c.consoleErrors ?? 0} error${c.consoleErrors === 1 ? '' : 's'}, ${c.consoleWarnings ?? 0} warning${c.consoleWarnings === 1 ? '' : 's'}`
          : ''}
      </div>
      {Object.keys(c.tools ?? {}).length > 0 && (
        <div className="small-label mono" data-testid="playtest-tools">
          {Object.entries(c.tools)
            .map(([k, v]) => r.text(`${k}: ${v}`))
            .join(' · ')}
        </div>
      )}
      {c.firstError && (
        <pre className="playtest-error mono" data-testid="playtest-first-error">
          {r.text(c.firstError)}
        </pre>
      )}
    </div>
  );
}
