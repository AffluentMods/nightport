// Everything they said, round by round: one sender's messages in a row share a header, older rounds fold, and
// Ctrl+F looks through all of it. The vote lines are read (huddle-stand.ts) and shown as words, never as they are.
import { useEffect, useRef, useState } from 'react';
import type { HuddleEntry } from '../../../electron/shared/types';
import { useFind } from '../../chat/find';
import { FindBar } from '../../components/FindBar';
import { Markdown } from '../../components/Markdown';
import { LinkChatContext } from '../../components/snippetContext';
import { useSmartScroll } from '../../components/useSmartScroll';
import { foldedUpTo, parseHuddleReply } from '../../huddle-stand';
import { useProfile } from '../../profile';
import { Icon, Tag } from '../../ui';
import { CopyText } from './CopyText';
import { Face } from './Face';
import { noteWords } from './talk-words';
import type { Talk } from './useTalk';

/** Messages from one sender this close together share one header. */
const GROUP_MS = 10 * 60_000;
const OPEN_KEY = 'nightport:talk-log-open';

type LogRow =
  | { kind: 'line'; key: number; label: string; round?: number }
  | { kind: 'answer'; key: number; e: HuddleEntry }
  | { kind: 'group'; key: number; from: number | 'me'; items: { e: HuddleEntry; i: number }[] };

/** The log's rows: one line for each round, whoever was asked first in it, and the messages in groups. */
export function rowsOf(entries: readonly HuddleEntry[], plan: boolean): LogRow[] {
  const rows: LogRow[] = [];
  const rounds = new Set<number>();
  entries.forEach((e, i) => {
    if (e.kind === 'outcome') rows.push({ kind: 'answer', key: i, e });
    else if (e.kind === 'outcome-ask')
      rows.push({ kind: 'line', key: i, label: plan ? 'The plan is written up' : 'The answer is written' });
    else if (e.from === 'nightport') {
      if (e.to === undefined) rows.push({ kind: 'line', key: i, label: noteWords(e.text) });
      else if (!rounds.has(e.round)) {
        rounds.add(e.round);
        rows.push({ kind: 'line', key: i, label: `Round ${e.round}`, round: e.round });
      }
    } else {
      const from = e.from === 'affluent' ? 'me' : e.from;
      const last = rows.at(-1);
      if (last?.kind === 'group' && last.from === from && e.at - last.items.at(-1)!.e.at < GROUP_MS)
        last.items.push({ e, i });
      else rows.push({ kind: 'group', key: i, from, items: [{ e, i }] });
    }
  });
  return rows;
}

/** "Today at 9:47 PM", or the date before yesterday. */
function whenOf(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = new Date();
  if (d.toDateString() === day.toDateString()) return `Today at ${time}`;
  day.setDate(day.getDate() - 1);
  if (d.toDateString() === day.toDateString()) return `Yesterday at ${time}`;
  return `${d.toLocaleDateString()} ${time}`;
}

export function TalkLog({ t, onSearchAll }: { t: Talk; onSearchAll?(): void }) {
  const { state, entries, rec, nameOf, workIn } = t;
  const me = useProfile();
  const [open, setOpenState] = useState(() => localStorage.getItem(OPEN_KEY) === '1');
  const setOpen = (v: boolean) => {
    setOpenState(v);
    localStorage.setItem(OPEN_KEY, v ? '1' : '');
  };
  const scroll = useSmartScroll();
  const find = useFind({
    box: scroll.containerRef,
    selector: '[data-entry]',
    idOf: (el) => el.dataset.entry ?? '',
    follow: scroll.follow,
    version: entries.length,
    onError: t.report,
  });
  // Ctrl+F looks in what they said, so that is opened for it.
  const shown = open || find.open;

  /** Rounds up to this one are folded, and the ones I opened again. */
  const [foldTo, setFoldTo] = useState(0);
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
  const foldNow = foldedUpTo(entries);
  // Never under my eyes: older rounds fold while I follow the end of it, not while I read further up.
  useEffect(() => {
    if (scroll.isFollowing) setFoldTo(foldNow);
  }, [foldNow, scroll.isFollowing]);
  const before = useRef({ count: 0, shown: false });
  useEffect(() => {
    const prev = before.current;
    before.current = { count: entries.length, shown };
    if (!shown) return;
    if (!prev.shown) scroll.toLatest(false);
    else if (!scroll.followingRef.current) {
      if (entries.length > prev.count) scroll.markNew();
    } else scroll.syncScroll();
  }, [entries.length, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;
  const folds = (round: number) => round > 0 && round <= foldTo && !find.open;
  const isShut = (round: number) => folds(round) && !unfolded.has(round);
  const rows = rowsOf(entries, state.mode === 'plan').filter(
    (r) => !(r.kind === 'group' && r.from !== 'me' && isShut(r.items[0]!.e.round)),
  );
  const answersIn = (round: number) => entries.filter((e) => typeof e.from === 'number' && e.round === round).length;

  return (
    <section className="talk-log-part" aria-label="Everything they said">
      <button
        type="button"
        className="ui-fold-summary talk-log-toggle"
        aria-expanded={shown}
        onClick={() => setOpen(!shown)}
        data-testid="huddle-log-toggle"
      >
        <Icon name="chevronRight" size={14} className={`ui-fold-chevron${shown ? ' open' : ''}`} />
        <span>Everything they said, round by round</span>
      </button>
      <FindBar find={find} where="talk" onAllChats={onSearchAll} />
      <div
        className="room-log talk-log"
        hidden={!shown}
        data-testid="huddle-log"
        data-finding={find.open || undefined}
        ref={scroll.containerRef}
        {...scroll.scrollProps}
      >
        {rows.map((r) => {
          if (r.kind === 'answer') {
            const view = parseHuddleReply(r.e.text);
            return (
              <div key={r.key} className="talk-log-answer" data-entry={r.key}>
                <div className="talk-msg-head">
                  <strong>{state.mode === 'plan' ? 'The plan' : 'The answer'}</strong>
                  <span>written by {r.e.by !== undefined ? nameOf(r.e.by) : 'one of them'}</span>
                  <CopyText text={view.copyText} what="this answer" />
                </div>
                <LinkChatContext.Provider value={r.e.by !== undefined ? workIn(r.e.by) : state.chatId}>
                  <Markdown text={view.body || view.label || r.e.text} />
                </LinkChatContext.Provider>
              </div>
            );
          }
          if (r.kind === 'line') {
            const { round } = r;
            if (round === undefined || !folds(round))
              return (
                <p key={r.key} className="talk-log-line">
                  {r.label}
                </p>
              );
            const shut = isShut(round);
            const n = answersIn(round);
            return (
              <p key={r.key} className="talk-log-line">
                <button
                  type="button"
                  aria-expanded={!shut}
                  onClick={() =>
                    setUnfolded((cur) => {
                      const next = new Set(cur);
                      if (shut) next.add(round);
                      else next.delete(round);
                      return next;
                    })
                  }
                  data-testid={`huddle-round-${round}`}
                >
                  <Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} />
                  Round {round}, {n} {n === 1 ? 'answer' : 'answers'}
                </button>
              </p>
            );
          }
          const from = r.from === 'me' ? null : r.from;
          return (
            <div key={r.key} className={`talk-msg${from === null ? ' mine' : ''}`}>
              {from !== null && <Face who={t.byId.get(from)} />}
              <div className="talk-msg-main">
                <div className="talk-msg-head">
                  <strong>{from === null ? (me?.name ? rec.name(me.name) : 'You') : nameOf(from)}</strong>
                  <time dateTime={new Date(r.items[0]!.e.at).toISOString()}>{whenOf(r.items[0]!.e.at)}</time>
                </div>
                {r.items.map(({ e, i }) => {
                  if (from === null)
                    return (
                      <div key={i} className="talk-line" data-entry={i}>
                        <p className="room-plain">{rec.text(e.text)}</p>
                      </div>
                    );
                  const view = parseHuddleReply(e.text);
                  return (
                    <div key={i} className="talk-line" data-entry={i}>
                      {view.body && (
                        <LinkChatContext.Provider value={workIn(from)}>
                          <Markdown text={view.body} />
                        </LinkChatContext.Provider>
                      )}
                      <div className="talk-line-foot">
                        {view.verdict && (
                          <Tag
                            tone={view.verdict === 'agree' ? 'ok' : 'warn'}
                            icon={view.verdict === 'agree' ? 'check' : 'alert'}
                            testId="huddle-verdict"
                          >
                            {view.verdict === 'agree'
                              ? rec.text(view.label ?? 'Agrees')
                              : `Doesn't agree${view.point ? `: ${rec.text(view.point)}` : ''}`}
                          </Tag>
                        )}
                        <CopyText text={view.copyText} what="this message" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        <div ref={scroll.bottomRef} />
        {!scroll.isFollowing && (
          <button
            type="button"
            className={`jump-latest${scroll.hasNew ? ' has-new' : ''}`}
            onClick={() => scroll.toLatest(true)}
            aria-label={scroll.hasNew ? 'New messages, go to the end' : 'Go to the end'}
            data-testid="jump-latest"
            data-has-new={scroll.hasNew ? 'true' : undefined}
          >
            <Icon name="chevronDown" size={scroll.hasNew ? 15 : 18} />
            {scroll.hasNew && <span>New messages</span>}
          </button>
        )}
      </div>
    </section>
  );
}
