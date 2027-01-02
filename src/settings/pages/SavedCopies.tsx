// Settings, Storage and backup: the saved copies behind undo. How much room they take, how long they are kept, and
// the ways to delete them.
import { useCallback, useEffect, useState } from 'react';
import type { Result, SavedCopies, SavedCopiesOf } from '../../../electron/shared/types';
import { UNDO_DAYS, UNDO_GB } from '../../../electron/undo/keep';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { roomWords } from '../../room';
import { Button, confirmDialog, Row, Section, Select } from '../../ui';
import { Setting, wordsOf } from '../parts';

const SHOWN = 5;
const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
const daysWords = (d: number) => (d === 365 ? 'A year' : count(d, 'day'));
/** What is set stays on the list, also when it is none of the usual ones. */
const withNow = (list: readonly number[], now: number) =>
  list.includes(now) ? list : [...list, now].sort((a, b) => a - b);

export interface SavedCopiesState {
  copies: SavedCopies | null;
  /** Why there are none to show. */
  failed: string | null;
  /** True when it went through. */
  run(work: () => Promise<Result<SavedCopies>>): Promise<boolean>;
  busy: boolean;
}

/** `here`: on this computer. A browser elsewhere isn't told of them. */
export function useSavedCopies(here: boolean, onError: (e: unknown) => void): SavedCopiesState {
  const [copies, setCopies] = useState<SavedCopies | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!here) return;
    let live = true;
    unwrap(api.undo.space()).then(
      (c) => live && setCopies(c),
      (e: unknown) => live && setFailed(wordsOf(e)),
    );
    return () => {
      live = false;
    };
  }, [here]);
  const run = useCallback(
    async (work: () => Promise<Result<SavedCopies>>) => {
      setBusy(true);
      try {
        setCopies(await unwrap(work()));
        setFailed(null);
        return true;
      } catch (e) {
        onError(e);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onError],
  );
  return { copies, failed, run, busy };
}

export function SavedCopiesSection({ state: { copies, failed, run, busy } }: { state: SavedCopiesState }) {
  const r = useRedactor();
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const limits = async (days: number, gb: number) => {
    if (!copies) return;
    const less = days < copies.days || gb < copies.gb;
    if (
      less &&
      !(await confirmDialog({
        title: 'Keep less?',
        body: `What is older than ${daysWords(days).toLowerCase()} or over ${gb} GB goes now, the oldest first. Messages without their copies can't be undone any more. Your files stay as they are.`,
        confirm: 'Keep less',
        danger: true,
      }))
    )
      return;
    setSaid(null);
    await run(() => api.undo.setLimits({ days, gb }));
  };

  const remove = async (row: SavedCopiesOf | 'all') => {
    const name = row === 'all' ? '' : r.name(row.name);
    const ok = await confirmDialog({
      title: row === 'all' ? 'Delete all saved copies?' : `Delete the saved copies of "${name}"?`,
      body: "Your files stay as they are. What AIs changed in them until now can't be undone any more. The next message in a folder makes a new first copy.",
      confirm: 'Delete saved copies',
      danger: true,
    });
    if (!ok) return;
    setSaid(null);
    const before = copies?.bytes ?? 0;
    const done = await run(async () => {
      const a = await api.undo.forget({ projectId: row === 'all' ? 'all' : row.projectId });
      if (a.ok) {
        const freed = before - a.data.bytes;
        setSaid(
          `Deleted the saved copies${name && ` of ${name}`}.${freed > 1024 ? ` Freed ${roomWords(freed)}.` : ''}`,
        );
      }
      return a;
    });
    if (!done) setSaid(null);
  };

  const free = async () => {
    if (!copies) return;
    const { files, bytes } = copies.big;
    const ok = await confirmDialog({
      title: `Let go of ${count(files, 'big file')}?`,
      body: `${files === 1 ? 'It was' : 'They were'} deleted from ${files === 1 ? 'its' : 'their'} folder. Undo can still bring ${files === 1 ? 'it' : 'them'} back now, and can't after this. It frees ${roomWords(bytes)}.`,
      confirm: 'Free the room',
      danger: true,
    });
    if (!ok) return;
    setSaid(null);
    if (await run(() => api.undo.freeBig())) setSaid(`Freed ${roomWords(bytes)}.`);
  };

  const rows = copies?.projects ?? [];
  const shown = all ? rows : rows.slice(0, SHOWN);

  return (
    <div id="settings-saved-copies" data-testid="saved-copies">
      <Section
        title="Saved copies for undo"
        description="Before an AI changes files, Nightport saves a copy of them on this computer, encrypted. Undo puts them back from there."
        card
      >
        {!copies ? (
          <Row title={failed ?? 'Measuring the saved copies'} testId="saved-copies-none" />
        ) : (
          <>
            <Setting
              id="set-copies-space"
              icon="undo"
              title={
                <span data-testid="saved-copies-space">{`${roomWords(copies.bytes)} of ${copies.gb} GB used`}</span>
              }
              subtitle={
                copies.fits
                  ? 'For all your projects together'
                  : 'Your folders as they are now take more than that. Only the newest message in each can be undone'
              }
              trailing={
                <Button
                  size="sm"
                  disabled={busy || rows.length === 0}
                  onClick={() => void remove('all')}
                  testId="saved-copies-delete-all"
                >
                  Delete all
                </Button>
              }
            />
            <Setting
              title="Keep them for"
              subtitle="Older ones go by themselves"
              trailing={
                <Select
                  id="set-copies-days"
                  aria-label="Keep saved copies for"
                  value={String(copies.days)}
                  disabled={busy}
                  onChange={(e) => void limits(Number(e.target.value), copies.gb)}
                  data-testid="saved-copies-days"
                >
                  {withNow(UNDO_DAYS, copies.days).map((d) => (
                    <option key={d} value={String(d)}>
                      {daysWords(d)}
                    </option>
                  ))}
                </Select>
              }
            />
            <Setting
              title="Use at most"
              subtitle="When it is full, the oldest go first"
              trailing={
                <Select
                  id="set-copies-room"
                  aria-label="Room for saved copies"
                  value={String(copies.gb)}
                  disabled={busy}
                  onChange={(e) => void limits(copies.days, Number(e.target.value))}
                  data-testid="saved-copies-room"
                >
                  {withNow(UNDO_GB, copies.gb).map((g) => (
                    <option key={g} value={String(g)}>
                      {g} GB
                    </option>
                  ))}
                </Select>
              }
            />
            {copies.big.files > 0 && (
              <Setting
                title={`${count(copies.big.files, 'deleted big file')} still ${copies.big.files === 1 ? 'takes' : 'take'} ${roomWords(copies.big.bytes)}`}
                subtitle="Undo can bring them back as long as they are here"
                trailing={
                  <Button size="sm" disabled={busy} onClick={() => void free()} testId="saved-copies-free">
                    Free the room
                  </Button>
                }
              />
            )}
            {shown.map((p) => (
              <div key={p.projectId ?? 'none'} data-testid={`saved-copies-of-${p.projectId ?? 'none'}`}>
                <Setting
                  title={r.name(p.name)}
                  subtitle={`${count(p.files, 'file')} saved. ${p.messages ? `${count(p.messages, 'message')} can be undone` : 'Nothing to undo now'}`}
                  trailing={
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void remove(p)}
                      aria-label={`Delete the saved copies of ${r.name(p.name)}`}
                      testId={`saved-copies-delete-${p.projectId ?? 'none'}`}
                    >
                      Delete
                    </Button>
                  }
                />
              </div>
            ))}
            {rows.length > SHOWN && (
              <Row
                title={all ? `All ${rows.length} projects` : `And ${rows.length - SHOWN} more projects`}
                trailing={
                  <Button size="sm" onClick={() => setAll(!all)} testId="saved-copies-more">
                    {all ? 'Show fewer' : 'Show all'}
                  </Button>
                }
              />
            )}
          </>
        )}
      </Section>
      {said && (
        <p className="sp-note" role="status" data-testid="saved-copies-said">
          {said}
        </p>
      )}
    </div>
  );
}
