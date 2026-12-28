// On a game's Checks page: what its work has to show before it counts as done, and who says that it holds. What
// Nightport measured, what a chat saw and what I said are never mixed up, and what only I can say is asked here.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { PROOF_NAMES, type ProofPoint, type ProofState, type ProofView, proofWords } from '../../electron/shared/proof';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { useRedactor } from '../recording';
import { Icon, type IconName } from './Icon';

/** What this project's work has to show, read again whenever something about it changes. */
export function useGameProofs(projectId: number): { proofs: ProofView[]; show(p: ProofView[]): void } {
  const [proofs, setProofs] = useState<ProofView[]>([]);
  useEffect(() => {
    let live = true;
    let reading = false;
    let more = false;
    // Each reading asks git, and a run tells of every step: one at a time, and once more for what came meanwhile.
    const read = () => {
      if (reading) return void (more = true);
      reading = true;
      void unwrap(api.games.proofs({ projectId }))
        .then((p) => live && setProofs(p))
        .catch(() => undefined)
        .finally(() => {
          reading = false;
          if (more && live) {
            more = false;
            read();
          }
        });
    };
    setProofs([]);
    read();
    const off = api.games.onChanged((id) => id === projectId && read());
    window.addEventListener('focus', read);
    return () => {
      live = false;
      off();
      window.removeEventListener('focus', read);
    };
  }, [projectId]);
  return { proofs, show: setProofs };
}

const MARKS: Record<ProofState, { icon: IconName; word: string; tone: string }> = {
  holds: { icon: 'check', word: 'Holds', tone: 'is-ok' },
  fails: { icon: 'alert', word: 'Not right yet', tone: 'is-bad' },
  missing: { icon: 'clock', word: 'Not shown yet', tone: '' },
  old: { icon: 'refresh', word: 'Changed since', tone: 'is-warn' },
  look: { icon: 'eye', word: 'Waits for a look', tone: 'is-waiting' },
  yours: { icon: 'user', word: 'Waits for you', tone: 'is-waiting' },
  skipped: { icon: 'alert', word: "Couldn't be shown here", tone: 'is-warn' },
};

/** Who says that it holds, or doesn't. */
function saidBy(p: ProofPoint): string {
  if (p.says === 'me') return 'Said by you';
  if (p.says === 'chat') return `Seen by ${p.who}`;
  if (p.says !== 'measured') return '';
  return p.by === 'run' ? "Checked by Nightport with the game's engine" : 'Measured by Nightport from the file';
}

function Picture({ proof, point }: { proof: number; point: ProofPoint }) {
  const [src, setSrc] = useState<string | null>(null);
  const large = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    void unwrap(api.games.proofPicture({ id: proof, ask: point.n }))
      .then((s) => live && setSrc(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // Shown again: another picture under the same number.
  }, [proof, point.n, point.at, point.file]);
  if (!src) return null;
  return (
    <>
      <button
        type="button"
        className="proof-picture recording-cover"
        aria-label={`Show the picture for ${point.what} larger`}
        onClick={() => large.current?.showModal()}
        data-testid={`proof-picture-${proof}-${point.n}`}
      >
        <img src={src} alt="" />
      </button>
      <dialog ref={large} className="proof-large" aria-label={point.what} onClick={() => large.current?.close()}>
        <img className="recording-cover" src={src} alt={point.what} />
        <button type="button" className="secondary small" onClick={() => large.current?.close()}>
          Close the picture
        </button>
      </dialog>
    </>
  );
}

function Point({
  proof,
  point,
  over,
  onSay,
}: {
  proof: number;
  point: ProofPoint;
  /** A chat's own work I am done with: nobody would hear of an answer. */
  over: boolean;
  onSay(ask: number, holds: boolean, why: string): Promise<boolean>;
}) {
  const r = useRedactor();
  const [no, setNo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mark = MARKS[point.state];
  const mine = !over && (point.state === 'yours' || point.state === 'look' || point.state === 'skipped');
  const say = async (holds: boolean, why: string) => {
    setBusy(true);
    if (await onSay(point.n, holds, why)) setNo(null);
    setBusy(false);
  };
  const facts = [
    PROOF_NAMES[point.by],
    saidBy(point),
    // Which device it came from can't be seen in a file: that is the chat's word.
    point.device ? `On ${point.device}, the chat says` : '',
    point.at ? formatWhen(new Date(point.at).toISOString().slice(0, 19)).replace(/^Just/, 'just') : '',
  ].filter(Boolean);
  const why = point.why.replace(/[.!?]$/, '');
  return (
    <li className="proof-point" data-testid={`proof-${proof}-${point.n}`} data-state={point.state}>
      <span className={`check-mark ${mark.tone}`}>
        <Icon name={mark.icon} size={18} />
      </span>
      <div className="check-main">
        <div className="check-title">
          <h3>{r.text(point.what)}</h3>
          <span className={`check-state ${mark.tone}`}>{mark.word}</span>
        </div>
        {why && <p className="check-line">{r.text(why)}.</p>}
        <p className="check-when">
          {facts.join(' · ')}
          {point.unsure && ". Without git, Nightport can't tell whether it changed since"}
        </p>
        {mine && no === null && (
          <div className="proof-answer">
            <button type="button" className="secondary small" disabled={busy} onClick={() => void say(true, '')}>
              Yes, it holds
            </button>
            <button type="button" className="ghost small" disabled={busy} onClick={() => setNo('')}>
              No, something is off
            </button>
          </div>
        )}
        {mine && no !== null && (
          <form
            className="proof-answer"
            onSubmit={(e) => {
              e.preventDefault();
              if (no.trim()) void say(false, no.trim());
            }}
          >
            <input
              type="text"
              className="text-input"
              autoFocus
              value={no}
              maxLength={1000}
              aria-label="What isn't right"
              placeholder="What isn't right?"
              onChange={(e) => setNo(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNo(null)}
            />
            <button type="submit" className="small" disabled={busy || !no.trim()}>
              Send it back
            </button>
            <button type="button" className="ghost small" onClick={() => setNo(null)}>
              Cancel
            </button>
          </form>
        )}
      </div>
      {point.picture && <Picture proof={proof} point={point} />}
    </li>
  );
}

/** "Task 3, built by Player builder. 2 of 4 hold, 1 waits for you." */
function leadWords(v: ProofView, name: (s: string) => string): string {
  const by = v.builder ? `built by ${name(v.builder)}` : '';
  const who = [v.task === null ? '' : `Task ${v.task}`, by].filter(Boolean).join(', ');
  const back = v.rounds ? ` It went back ${v.rounds === 1 ? 'once' : `${v.rounds} times`}.` : '';
  return `${who ? `${who.charAt(0).toUpperCase()}${who.slice(1)}. ` : ''}${proofWords(v)}.${back}`;
}

/** A finished one: its points, and their pictures, are only read once I open it. */
function Finished({ title, words, points }: { title: string; words: string; points: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="proof-old" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {title}
        <span className="check-when">{words}</span>
      </summary>
      {open && points()}
    </details>
  );
}

export function GameProofs({ projectId, onError }: { projectId: number; onError(message: string): void }) {
  const r = useRedactor();
  const { proofs, show } = useGameProofs(projectId);
  const act = useCallback(
    async (what: Promise<ProofView[]>): Promise<boolean> => {
      try {
        show(await what);
        return true;
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [show, onError],
  );
  if (!proofs.length) return null;
  const waits = (v: ProofView) => v.endedAt === null || (v.task !== null && v.points.some((p) => p.state === 'yours'));
  const now = proofs.filter(waits);
  const done = proofs.filter((v) => !waits(v));
  const points = (v: ProofView) => (
    <ul className="proof-points">
      {v.points.map((p) => (
        <Point
          key={p.n}
          proof={v.id}
          point={p}
          over={v.task === null && v.endedAt !== null}
          onSay={(ask, holds, why) => act(unwrap(api.games.proofWord({ id: v.id, ask, holds, why })))}
        />
      ))}
    </ul>
  );
  return (
    <section className="proofs" aria-labelledby="proofs-title" data-testid="proofs">
      <h2 id="proofs-title">What the work has to show</h2>
      {now.map((v) => (
        <article key={v.id} className="check-row" data-testid={`proof-${v.id}`} data-verdict={v.verdict}>
          <div className="check-head">
            <div className="check-main">
              <div className="check-title">
                <h3>{r.text(v.title)}</h3>
              </div>
              <p className="check-line">{leadWords(v, (s) => r.name(s))}</p>
            </div>
            {v.task === null && v.endedAt === null && (
              <div className="check-actions">
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Put ${r.text(v.title)} with the finished ones`}
                  onClick={() => void act(unwrap(api.games.proofClose({ id: v.id })))}
                  data-testid={`proof-close-${v.id}`}
                >
                  I&rsquo;m done with it
                </button>
              </div>
            )}
          </div>
          {points(v)}
        </article>
      ))}
      {done.length > 0 && (
        <details className="check-row proofs-done" data-testid="proofs-done">
          <summary>Finished ({done.length})</summary>
          {done.map((v) => (
            <Finished
              key={v.id}
              title={r.text(v.title)}
              words={leadWords(v, (s) => r.name(s))}
              points={() => points(v)}
            />
          ))}
        </details>
      )}
    </section>
  );
}
