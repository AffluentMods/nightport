// "Undo to an earlier point": points named after what I asked, and what going back to each one does, before it does it.
// With the store of saved copies (undoCalls.ts) a point covers every later turn and can be taken back. Messages from
// before there was one have the points from then: a chat's own copy, and the ones Claude keeps itself.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Chat, HistoryItem, RewindPreview } from '../../../electron/shared/types';
import { UNDO_OWN } from '../../../electron/undo/types';
import { api, unwrap } from '../../api';
import { formatWhen } from '../../format';
import { useRedactor } from '../../recording';
import { Button, ChoiceCard, Dialog, FailedState, LoadingState, Notice } from '../../ui';
import {
  askWords,
  beforeWords,
  lastUndo,
  otherCopies,
  pointsOf,
  undoCalls,
  whyNotKept,
  type NotKept,
  type UndoFile,
  type UndoPoint,
  type UndoResult,
} from './undoCalls';
import './changes.css';

interface Point {
  key: string;
  kind: 'turn' | 'copy' | 'message';
  id: number;
  at: number;
  label: string;
  files: number | null;
  /** The message it is before, where it is one. */
  messageId: number | null;
}

/** What is known of going back to a point. */
type Plan =
  | { kind: 'turn'; files: UndoFile[]; beyond: string[] }
  | { kind: 'copy' }
  | { kind: 'message'; preview: RewindPreview };

interface Done {
  words: string;
  undone: UndoResult | null;
  /** The undo that was taken back: a yes to what that asks can still follow. */
  broughtBack?: number;
}

const MOST = 30;
const when = (ms: number) => formatWhen(new Date(ms).toISOString().slice(0, 19).replace('T', ' '));
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function UndoDialog({
  chat,
  items,
  busy,
  before,
  onClose,
  onDone,
}: {
  chat: Chat;
  /** The chat's messages: Claude keeps a point before each of mine. */
  items: readonly HistoryItem[];
  busy: boolean;
  /** Opened from this message: the point before it is picked. */
  before?: number | null;
  onClose(): void;
  /** The files moved: what shows them reads again. */
  onDone(): void;
}) {
  const rec = useRedactor();
  const calls = undoCalls();
  const [points, setPoints] = useState<Point[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planFailed, setPlanFailed] = useState<string | null>(null);
  /** Files that only go back on a yes, and got one. */
  const [yes, setYes] = useState<ReadonlySet<string>>(new Set());
  const [notKept, setNotKept] = useState<{ name: string; why: NotKept }[]>([]);
  /** Why there is nothing from the saved copies. */
  const [noStore, setNoStore] = useState<string | null>(null);
  /** The folder is Nightport's own data: no point of any kind. */
  const [own, setOwn] = useState(false);
  /** The last undo, as long as nothing came after it. */
  const [recent, setRecent] = useState<UndoPoint | null>(null);
  /** An undo that was cut off halfway. */
  const [halfway, setHalfway] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const itemsNow = useRef(items);
  itemsNow.current = items;

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const store = undoCalls();
      const list: Point[] = [];
      let turns: UndoPoint[] = [];
      /** Messages with a turn of their own in the store: what Claude keeps of those is less. */
      const held = new Set<number>();
      if (store) {
        const r = await store.turns({ chatId: chat.id, limit: 500 });
        setNoStore(r.ok ? null : r.error);
        setOwn(!r.ok && r.code === UNDO_OWN);
        if (!r.ok && r.code === UNDO_OWN) return setPoints([]);
        turns = r.ok ? r.data : [];
        setHalfway(turns.find((t) => t.halfway)?.turn ?? null);
        setRecent(lastUndo(turns));
        for (const t of turns) if (t.undoes === null) held.add(t.messageId);
        for (const t of pointsOf(turns))
          list.push({
            key: `turn-${t.turn}`,
            kind: 'turn',
            id: t.turn,
            at: t.at,
            label: beforeWords(t.label),
            files: t.files,
            messageId: t.messageId,
          });
        if (r.ok) void store.notKept({ chatId: chat.id }).then((n) => n.ok && setNotKept(n.data));
      }
      const copies = chat.worktreePath ? await unwrap(api.git.checkpoints({ chatId: chat.id })) : [];
      for (const s of otherCopies(copies, turns))
        list.push({
          key: `copy-${s.id}`,
          kind: 'copy',
          id: s.id,
          at: s.id,
          label: s.label,
          files: null,
          messageId: null,
        });
      if (chat.provider === 'claude')
        for (const i of itemsNow.current) {
          if (i.type !== 'message' || i.author !== 'affluent' || !i.providerMessageId || held.has(i.id)) continue;
          const words = i.text.replace(/\s+/g, ' ').trim();
          list.push({
            key: `message-${i.id}`,
            kind: 'message',
            id: i.id,
            at: Date.parse(`${i.createdAt.replace(' ', 'T')}Z`) || 0,
            label: `Before "${words.length > 48 ? `${words.slice(0, 48)}...` : words}"`,
            files: null,
            messageId: i.id,
          });
        }
      list.sort((a, b) => b.at - a.at);
      // From a message that changed nothing itself: the first one after it that did is the same point.
      const asked = before == null ? undefined : list.findLast((p) => p.messageId !== null && p.messageId >= before);
      const newest = list.slice(0, MOST);
      if (asked && !newest.includes(asked)) newest.push(asked);
      setPoints(newest);
      setPicked((was) => was ?? (before == null ? newest[0] : asked)?.key ?? null);
    } catch (e) {
      setFailed(errorText(e));
    }
  }, [chat.id, chat.provider, chat.worktreePath, before]);
  useEffect(() => void load(), [load]);

  const point = points?.find((p) => p.key === picked) ?? null;
  const pointKind = point?.kind;
  const pointId = point?.id;
  useEffect(() => {
    if (pointKind === undefined || pointId === undefined) return;
    let here = true;
    setPlan(null);
    setPlanFailed(null);
    setYes(new Set());
    const look = async (): Promise<Plan> => {
      if (pointKind === 'copy') return { kind: 'copy' };
      const store = undoCalls();
      if (pointKind === 'turn' && store) {
        const of = { chatId: chat.id, turn: pointId };
        const [files, beyond] = await Promise.all([unwrap(store.planTo(of)), store.beyond(of)]);
        return { kind: 'turn', files, beyond: beyond.ok ? beyond.data : [] };
      }
      return {
        kind: 'message',
        preview: await unwrap(api.chats.rewind({ chatId: chat.id, messageId: pointId, dryRun: true })),
      };
    };
    // Another point picked meanwhile: this answer is not about it.
    look().then(
      (p) => here && setPlan(p),
      (e: unknown) => here && setPlanFailed(errorText(e)),
    );
    return () => {
      here = false;
    };
  }, [chat.id, pointKind, pointId]);

  const act = async (fn: () => Promise<Done>) => {
    setWorking(true);
    setProblem(null);
    try {
      setDone(await fn());
      setYes(new Set());
      setHalfway(null);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setWorking(false);
      onDone();
    }
  };

  const undo = () =>
    point &&
    act(async () => {
      const before = `Your files are back to how they were ${rec.text(point.label).replace(/^Before/, 'before')}.`;
      if (point.kind === 'turn' && calls) {
        const undone = await unwrap(calls.undoTo({ chatId: chat.id, turn: point.id, also: [...yes] }));
        return { words: before, undone };
      }
      if (point.kind === 'copy') {
        await unwrap(api.git.restorePoint({ chatId: chat.id, id: point.id }));
        return { words: `${before} How they were a moment ago is the newest point in this list now.`, undone: null };
      }
      const r = await unwrap(api.chats.rewind({ chatId: chat.id, messageId: point.id, dryRun: false }));
      if (!r.canRewind) throw new Error(r.error ?? 'There is nothing to take back after that message.');
      return { words: before, undone: null };
    });

  const back = (turn: number, how: 'bringBack' | 'finish') =>
    calls &&
    act(async () => ({
      words: how === 'finish' ? 'The undo is finished now.' : 'Your files are back to how they were before the undo.',
      undone: await unwrap(calls[how]({ chatId: chat.id, undo: turn })),
      broughtBack: how === 'bringBack' ? turn : undefined,
    }));
  /** The files that asked, after all. The others are as they were wanted already. */
  const alsoThese = () =>
    done?.broughtBack !== undefined &&
    calls &&
    act(async () => ({
      ...done,
      undone: await unwrap(calls.bringBack({ chatId: chat.id, undo: done.broughtBack!, also: [...yes] })),
    }));

  if (done) {
    const moved = done.undone?.files.some((f) => f.done) === true;
    const again = done.broughtBack !== undefined;
    const asks = again ? (done.undone?.files.filter((f) => !f.done && f.what === 'ask') ?? []) : [];
    const left = done.undone?.files.filter((f) => !f.done && f.what !== 'same' && !asks.includes(f)) ?? [];
    return (
      <Dialog
        title="Done"
        subtitle={done.undone && !moved ? 'No file was changed.' : done.words}
        onClose={onClose}
        testId="undo-dialog"
        footer={
          <>
            {moved && !again && (
              <Button
                disabled={working}
                onClick={() => void back(done.undone!.turn, 'bringBack')}
                testId="undo-bring-back"
              >
                Bring it back
              </Button>
            )}
            {asks.length > 0 && (
              <Button disabled={working || !yes.size} onClick={() => void alsoThese()} testId="undo-also">
                Put these back too
              </Button>
            )}
            <Button kind="main" onClick={onClose} testId="undo-close">
              Close
            </Button>
          </>
        }
      >
        <Asks files={asks} yes={yes} onYes={setYes} name={(f) => rec.path(f, true)} />
        {left.length > 0 && (
          <div data-testid="undo-left">
            <p>{count(left.length, 'file')} stayed as now:</p>
            <ul className="change-names">
              {left.map((f) => (
                <li key={f.file}>
                  {rec.path(f.name, true)}
                  {f.why in CANNOT ? `, because ${whyNotKept(f.why as NotKept)}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {problem && <Notice tone="danger" message={problem} />}
      </Dialog>
    );
  }

  const goes = (f: UndoFile) => f.what === 'back' || (f.what === 'ask' && yes.has(f.file));
  const nothing = plan?.kind === 'message' ? !plan.preview.canRewind : plan?.kind === 'turn' && !plan.files.some(goes);
  const ready = point !== null && plan !== null && !nothing && !working && !busy;
  const subtitle =
    calls && !noStore
      ? 'Your files go back to how they were then. You can come forward again.'
      : 'Your files go back to how they were then. The chat itself stays.';

  return (
    <Dialog
      title="Undo to an earlier point"
      subtitle={own ? undefined : subtitle}
      onClose={onClose}
      danger={point?.kind === 'message'}
      testId="undo-dialog"
      footer={
        <>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
          <Button
            kind={point?.kind === 'message' ? 'danger' : 'main'}
            disabled={!ready}
            title={busy ? 'Wait until the chat has finished its turn' : undefined}
            onClick={() => void undo()}
            testId="undo-go"
          >
            {working ? 'Going back...' : 'Undo to here'}
          </Button>
        </>
      }
    >
      {failed ? (
        <FailedState title="Could not read the points" body={failed} onRetry={() => void load()} />
      ) : points === null ? (
        <LoadingState title="Looking for points to go back to" />
      ) : (
        <>
          {noStore && <p data-testid="undo-no-store">{noStore}</p>}
          {recent && calls && halfway === null && (
            <div className="undo-halfway" data-testid="undo-recent">
              <p>
                You went back {recent.label ? `to before "${rec.text(recent.label)}"` : 'to an earlier point'}.{' '}
                {when(recent.at)}.
              </p>
              <div className="change-actions">
                <Button
                  size="sm"
                  disabled={working || busy}
                  onClick={() => void back(recent.turn, 'bringBack')}
                  testId="undo-recent-back"
                >
                  Bring it back
                </Button>
              </div>
            </div>
          )}
          {halfway !== null && calls && (
            <div className="undo-halfway">
              <p>An undo was cut off halfway, so some files went back and some did not.</p>
              <div className="change-actions">
                <Button size="sm" disabled={working} onClick={() => void back(halfway, 'finish')} testId="undo-finish">
                  Finish it
                </Button>
                <Button size="sm" kind="quiet" disabled={working} onClick={() => void back(halfway, 'bringBack')}>
                  Bring it back
                </Button>
              </div>
            </div>
          )}
          {points.length === 0 && !own && (
            <p data-testid="undo-none">
              There is no point to go back to in this chat{recent || halfway !== null ? ' now' : ' yet'}.
            </p>
          )}
          {points.length > 0 && picked === null && (
            <p>Nothing was saved for that message, or no file changed after it. Pick another point.</p>
          )}
          <div className="undo-points" role="group" aria-label="Points">
            {points.map((p) => (
              <ChoiceCard
                key={p.key}
                title={rec.text(p.label)}
                subtitle={`${when(p.at)}${p.files ? `. Changed ${count(p.files, 'file')}` : ''}`}
                selected={p.key === picked}
                disabled={working}
                onClick={() => setPicked(p.key)}
                testId={`undo-point-${p.key}`}
              />
            ))}
          </div>
          <div className="undo-plan" aria-live="polite" data-testid="undo-plan">
            {planFailed ? (
              <p className="is-bad">{planFailed}</p>
            ) : point && plan === null ? (
              <p>Looking at the files...</p>
            ) : null}
            {plan?.kind === 'copy' && (
              <p>How your files are now is saved as a point first, so you can come forward again.</p>
            )}
            {plan?.kind === 'message' &&
              (plan.preview.canRewind ? (
                <>
                  <p>
                    Takes back {count(plan.preview.filesChanged.length, 'file')}. This point is one of Claude&apos;s
                    own: it only knows what its file tools changed, and Nightport can&apos;t bring back what it takes
                    away.
                  </p>
                  <Names files={plan.preview.filesChanged.map((f) => rec.path(f, true))} />
                </>
              ) : (
                <p>{plan.preview.error ?? 'No file changed after that message.'}</p>
              ))}
            {plan?.kind === 'turn' && (
              <TurnPlan files={plan.files} yes={yes} onYes={setYes} name={(f) => rec.path(f, true)} />
            )}
            {plan?.kind === 'turn' && plan.beyond.map((words) => <p key={words}>{words}</p>)}
          </div>
          {points.length > 0 && notKept.length > 0 && (
            <p className="undo-not-kept" data-testid="undo-not-kept">
              {notKept
                .slice(0, 3)
                .map((n) => `Not in the saved copies: ${rec.path(n.name, true)}, because ${whyNotKept(n.why)}.`)
                .join(' ')}
              {notKept.length > 3 && ` And ${notKept.length - 3} more.`}
            </p>
          )}
        </>
      )}
      {problem && <Notice tone="danger" message={problem} testId="undo-problem" />}
    </Dialog>
  );
}

function Names({ files }: { files: readonly string[] }) {
  return (
    <ul className="change-names">
      {files.slice(0, 8).map((f) => (
        <li key={f}>{f}</li>
      ))}
      {files.length > 8 && <li>and {files.length - 8} more</li>}
    </ul>
  );
}

/** What goes back, what only goes back on a yes (mine is kept until I say so), and what can't. */
function TurnPlan({
  files,
  yes,
  onYes,
  name,
}: {
  files: readonly UndoFile[];
  yes: ReadonlySet<string>;
  onYes(next: ReadonlySet<string>): void;
  name(file: string): string;
}) {
  const back = files.filter((f) => f.what === 'back');
  const cannot = files.filter((f) => f.what === 'cannot');
  return (
    <>
      <p>{back.length ? `Takes back ${count(back.length, 'file')}.` : 'Nothing goes back by itself here.'}</p>
      {back.length > 0 && <Names files={back.map((f) => name(f.name))} />}
      <Asks files={files.filter((f) => f.what === 'ask')} yes={yes} onYes={onYes} name={name} />
      {cannot.map((f) => (
        <p key={f.file}>
          {name(f.name)} can&apos;t go back{f.why in CANNOT ? `, because ${whyNotKept(f.why as NotKept)}` : ''}.
        </p>
      ))}
    </>
  );
}

/** A question for each file that isn't only this chat's work any more. Mine stays until I say so. */
function Asks({
  files,
  yes,
  onYes,
  name,
}: {
  files: readonly UndoFile[];
  yes: ReadonlySet<string>;
  onYes(next: ReadonlySet<string>): void;
  name(file: string): string;
}) {
  const rec = useRedactor();
  const answer = (file: string, take: boolean) => {
    const next = new Set(yes);
    if (take) next.add(file);
    else next.delete(file);
    onYes(next);
  };
  return (
    <>
      {files.map((f) => (
        <fieldset key={f.file} className="undo-ask">
          <legend>{askWords({ ...f, file: name(f.name), chats: f.chats.map((c) => rec.name(c)) })}</legend>
          <label>
            <input
              type="radio"
              name={`undo-${f.file}`}
              checked={!yes.has(f.file)}
              onChange={() => answer(f.file, false)}
            />
            {f.why === 'made' ? 'Leave it out' : 'Keep mine'}
          </label>
          <label>
            <input
              type="radio"
              name={`undo-${f.file}`}
              checked={yes.has(f.file)}
              onChange={() => answer(f.file, true)}
            />
            {f.does === 'delete' ? 'Delete it' : f.why === 'made' ? 'Put it back' : 'Put back the old one'}
          </label>
        </fieldset>
      ))}
    </>
  );
}

const CANNOT: Partial<Record<UndoFile['why'], true>> = {
  secret: true,
  online: true,
  big: true,
  open: true,
  closed: true,
  slow: true,
  later: true,
  unseen: true,
  full: true,
  whole: true,
  again: true,
  git: true,
  link: true,
  taken: true,
  gone: true,
};
