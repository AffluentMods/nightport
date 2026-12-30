// The right side of the Knowledge page: a topic's guides, what a search found, and one guide to read.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { KnowledgeCard } from '../../electron/knowledge/catalog';
import type { KnowledgeSearch, KnowledgeText } from '../../electron/knowledge/retrieve';
import { WORKSPACES, type WorkspaceId } from '../../electron/shared/workspace';
import { api, unwrap } from '../api';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { isTyping } from './keys';
import { evidenceMark, freshnessMark, guides, sourceOf, topicTitle, type Mark } from './knowledge-words';

const SEARCH_WAIT_MS = 180;
const RESULTS = 10;

export const typeTitle = (id: WorkspaceId): string => WORKSPACES.find((w) => w.id === id)?.title ?? id;
export const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface Place {
  workspace: WorkspaceId;
  topic: string;
}

const Marks = ({ marks }: { marks: Mark[] }) => (
  <span className="kn-marks">
    {marks.map((m) => (
      <span key={m.text} className={m.careful ? 'is-careful' : undefined}>
        {m.careful && <Icon name="alert" size={12} />}
        {m.text}
      </span>
    ))}
  </span>
);

const sourcesMark = (n: number): Mark =>
  n > 0 ? { text: `${n} ${n === 1 ? 'source' : 'sources'}`, careful: false } : { text: 'No sources', careful: true };

/** The arrows go from one guide in a list to the next; up from the first one goes back to the search. */
function moveRow(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-guide]')];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const to = at + (e.key === 'ArrowDown' ? 1 : -1);
  if (to < 0) document.querySelector<HTMLElement>('[data-testid="knowledge-search"]')?.focus();
  else rows[Math.min(to, rows.length - 1)]!.focus();
}

/** Tells the page once that the list is there, so the row I came back from can have the focus. */
function useShown(shown: boolean, onShown: () => void) {
  useEffect(() => {
    if (shown) onShown();
  }, [shown, onShown]);
}

export function Topic({
  projectId,
  place: { workspace, topic },
  again,
  onRead,
  onShown,
}: {
  projectId: number | null;
  place: Place;
  again: number;
  onRead(id: string): void;
  onShown(): void;
}) {
  const [list, setList] = useState<{ cards: KnowledgeCard[]; total: number; next: number | null } | null>(null);
  const [failed, setFailed] = useState('');
  /** Counts the readings: only the newest one's answer is shown. */
  const turn = useRef(0);
  const load = useCallback(
    async (offset: number) => {
      const mine = ++turn.current;
      try {
        const page = await unwrap(api.knowledge.topics({ projectId, workspace, topic, offset }));
        if (turn.current !== mine) return;
        setFailed('');
        setList((cur) => ({
          cards: offset && cur ? [...cur.cards.slice(0, offset), ...page.entries] : page.entries,
          total: page.total,
          next: page.next,
        }));
      } catch (e) {
        if (turn.current === mine) setFailed(wordsOf(e));
      }
    },
    [projectId, workspace, topic],
  );
  useEffect(() => {
    void load(0);
    return () => {
      turn.current++;
    };
  }, [load, again]);
  useShown(list !== null, onShown);
  return (
    <div data-testid="knowledge-topic" aria-busy={!list && !failed}>
      <p className="kn-path">{typeTitle(workspace)}</p>
      <h2>{topicTitle(topic)}</h2>
      {failed && (
        <p className="kn-sub" role="alert">
          This topic couldn't be read. {failed}
        </p>
      )}
      {list && list.cards.length === 0 && <p className="kn-sub">There is no guide on this topic any more.</p>}
      {list && list.cards.length > 0 && (
        <ul className="kn-list" onKeyDown={moveRow}>
          {list.cards.map((c) => (
            <li key={c.id}>
              <button type="button" className="kn-row" data-guide={c.id} onClick={() => onRead(c.id)}>
                <span className="kn-row-title">{c.title}</span>
                <span className="kn-row-text">{c.summary}</span>
                <Marks marks={[evidenceMark(c.evidence), freshnessMark(c.freshness, c.reviewed)]} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list && list.next !== null && (
        <button type="button" className="secondary small" onClick={() => void load(list.next!)}>
          Show {list.total - list.cards.length} more
        </button>
      )}
    </div>
  );
}

export function Results({
  projectId,
  query,
  again,
  onRead,
  onPick,
  onShown,
}: {
  projectId: number | null;
  query: string;
  again: number;
  onRead(id: string): void;
  onPick(place: Place): void;
  onShown(): void;
}) {
  const [found, setFound] = useState<{ asked: string; answer: KnowledgeSearch } | null>(null);
  const [failed, setFailed] = useState('');
  const first = useRef(true);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(
      () => {
        first.current = false;
        unwrap(api.knowledge.search({ projectId, query, limit: RESULTS }))
          .then((answer) => {
            if (!alive) return;
            setFailed('');
            setFound({ asked: query, answer });
          })
          .catch((e: unknown) => alive && setFailed(wordsOf(e)));
      },
      // Coming back to it from a guide needs no pause: only typing on does.
      first.current ? 0 : SEARCH_WAIT_MS,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [projectId, query, again]);
  useShown(found !== null, onShown);

  const answer = found?.answer;
  const gap = answer?.gap ?? null;
  const missing = gap?.missing ?? [];
  const said = !answer
    ? failed
      ? 'No results'
      : 'Searching...'
    : gap?.level === 'none'
      ? 'No guide covers this'
      : gap
        ? 'No guide covers this fully'
        : answer.total > answer.hits.length
          ? `The best ${answer.hits.length} of ${guides(answer.total)}`
          : `${guides(answer.total)} found`;
  return (
    <div
      data-testid="knowledge-results"
      data-asked={found?.asked ?? ''}
      data-gap={gap?.level ?? ''}
      aria-busy={!found && !failed}
    >
      <h2 role="status" data-testid="knowledge-said">
        {said}
      </h2>
      {failed && (
        <p className="kn-sub" role="alert">
          The search didn't work. {failed}
        </p>
      )}
      {gap && (
        <div className="kn-gap" data-testid="knowledge-gap">
          <p>
            {missing.length > 0 && `Not mentioned in any guide: ${missing.join(', ')}. `}
            {gap.level === 'weak'
              ? 'The guides below only touch on what you asked, so check the official documentation too.'
              : missing.length > 0
                ? 'The official documentation is the place to look.'
                : 'Try the main words of what you want to know.'}
          </p>
        </div>
      )}
      {answer && answer.hits.length > 0 && (
        <ul className="kn-list" onKeyDown={moveRow}>
          {answer.hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="kn-row" data-guide={h.id} onClick={() => onRead(h.id)}>
                <span className="kn-path">
                  {typeTitle(h.workspace)}, {topicTitle(h.topic)}
                </span>
                <span className="kn-row-title">{h.title}</span>
                <span className="kn-row-text">{h.summary}</span>
                <Marks
                  marks={[
                    evidenceMark(h.evidence),
                    freshnessMark(h.freshness, h.reviewed),
                    sourcesMark(h.sources.length + h.moreSources),
                  ]}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {gap && gap.nearest.length > 0 && (
        <div className="kn-gap" data-testid="knowledge-nearest">
          <p id="kn-nearest">Topics with guides:</p>
          <ul className="kn-near" aria-labelledby="kn-nearest">
            {gap.nearest.map((n) => (
              <li key={`${n.workspace}/${n.topic}`}>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => onPick({ workspace: n.workspace, topic: n.topic })}
                >
                  {typeTitle(n.workspace)}: {topicTitle(n.topic)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function Guide({
  id,
  projectId,
  back,
  onBack,
}: {
  id: string;
  projectId: number | null;
  back: string;
  onBack(): void;
}) {
  const [text, setText] = useState<KnowledgeText | null>(null);
  const [failed, setFailed] = useState('');
  const top = useRef<HTMLHeadingElement>(null);
  const turn = useRef(0);
  const load = useCallback(
    async (ref: string) => {
      const mine = ++turn.current;
      try {
        const entry = (await unwrap(api.knowledge.read({ projectId, ids: [ref] }))).entries[0];
        if (turn.current !== mine) return;
        if (!entry) {
          setFailed("This guide isn't there for this project any more.");
          return;
        }
        setFailed('');
        // The rest of a long one goes on under what is there.
        setText((cur) => (cur && ref !== id ? { ...entry, body: `${cur.body}\n\n${entry.body}` } : entry));
      } catch (e) {
        if (turn.current === mine) setFailed(`This guide couldn't be read. ${wordsOf(e)}`);
      }
    },
    [id, projectId],
  );
  useEffect(() => {
    void load(id);
    return () => {
      turn.current++;
    };
  }, [load, id]);
  const shown = text !== null;
  useEffect(() => {
    if (shown) top.current?.focus();
  }, [shown]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e.target)) return;
      if (document.querySelector('dialog:modal')) return;
      e.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);
  const sources = (text?.sources ?? []).map(sourceOf).filter((s) => s !== null);
  return (
    <article className="kn-guide" data-testid="knowledge-guide" data-id={id} aria-busy={!text && !failed}>
      <button type="button" className="ghost small kn-back" onClick={onBack} data-testid="knowledge-back">
        <Icon name="chevronLeft" size={14} />
        {back}
      </button>
      {failed && (
        <p className="kn-sub" role="alert">
          {failed}
        </p>
      )}
      {text && (
        <>
          <p className="kn-path">
            {typeTitle(text.workspace)}, {topicTitle(text.topic)}
          </p>
          <h2 ref={top} tabIndex={-1} data-testid="knowledge-guide-title">
            {text.title}
          </h2>
          <div data-testid="knowledge-guide-marks">
            <Marks marks={[evidenceMark(text.evidence), freshnessMark(text.freshness, text.reviewed)]} />
          </div>
          {text.when && (
            <p className="kn-when">
              <strong>When it applies:</strong> {text.when}
            </p>
          )}
          <Markdown text={text.body} />
          {text.next !== null && (
            <button type="button" className="secondary small" onClick={() => void load(text.next!)}>
              Show the rest
            </button>
          )}
          <section className="kn-sources" aria-label="Sources" data-testid="knowledge-sources">
            <h3>Sources</h3>
            {sources.length === 0 ? (
              <p className="kn-sub">It names none, so look it up before you rely on it.</p>
            ) : (
              <ul>
                {sources.map((s) => (
                  <li key={s.href}>
                    <a
                      href={s.href}
                      title={s.href}
                      onClick={(e) => {
                        e.preventDefault();
                        // The main process opens it in the browser; this window never goes there.
                        window.open(s.href, '_blank');
                      }}
                    >
                      {s.label}
                      <Icon name="external" size={12} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </article>
  );
}
