// The lists on the Guides page: what a question found, and a topic's guides. What the search is unsure of, it says.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { KnowledgeCard } from '../../../electron/knowledge/catalog';
import type { KnowledgeSearch } from '../../../electron/knowledge/retrieve';
import type { WorkspaceId } from '../../../electron/shared/workspace';
import { api, unwrap } from '../../api';
import { guides, subjectTitle, topicTitle, trustWords } from '../../brain/knowledge-words';
import { Button, Card, Icon } from '../../ui';
import { wordsOf } from './guideState';

const SEARCH_WAIT_MS = 180;
const RESULTS = 10;
/** How many come under the best answer before I ask for more. */
const CLOSE = 3;

/** The arrows go from one guide in the lists to the next; up from the first one goes back to the question. */
export function moveRow(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-guide]')];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const to = at + (e.key === 'ArrowDown' ? 1 : -1);
  if (to < 0) document.querySelector<HTMLElement>('[data-testid="knowledge-search"]')?.focus();
  else rows[Math.min(to, rows.length - 1)]!.focus();
}

/** Tells the page once that the list is there, so the row I came back from can have the keyboard. */
function useShown(shown: boolean, onShown: () => void) {
  useEffect(() => {
    if (shown) onShown();
  }, [shown, onShown]);
}

function GuideRow({
  card,
  where,
  best = false,
  onRead,
}: {
  card: Pick<KnowledgeCard, 'id' | 'title' | 'summary' | 'evidence' | 'freshness' | 'reviewed'>;
  /** Its subject and topic, where the list has more than one. */
  where?: string;
  best?: boolean;
  onRead(id: string): void;
}) {
  const trust = trustWords(card);
  return (
    <button type="button" className="lib-row-open gd-row" data-guide={card.id} onClick={() => onRead(card.id)}>
      {best && (
        <span className="ui-row-icon" aria-hidden="true">
          <Icon name="book" size={17} />
        </span>
      )}
      <span className="ui-row-text">
        <span className="ui-row-title">{card.title}</span>
        <span className={best ? 'gd-answer' : 'ui-row-sub'}>{card.summary}</span>
        <span className={`ui-row-sub${trust.careful ? ' is-careful' : ''}`}>
          {where && `${where}. `}
          {trust.text}
        </span>
      </span>
      <Icon name="chevronRight" size={16} className="lib-row-go" />
    </button>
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
  onPick(subject: WorkspaceId, topic: string): void;
  onShown(): void;
}) {
  const [found, setFound] = useState<{ asked: string; answer: KnowledgeSearch } | null>(null);
  const [failed, setFailed] = useState('');
  /** The question whose other answers I asked to see in full. */
  const [allOf, setAllOf] = useState<string | null>(null);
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
  const where = (h: { workspace: WorkspaceId; topic: string }) =>
    `${subjectTitle(h.workspace)}, ${topicTitle(h.topic)}`;
  // A guide that only touches on the question is not its best answer.
  const best = gap ? undefined : answer?.hits[0];
  const others = best ? answer!.hits.slice(1) : (answer?.hits ?? []);
  const rest = best && allOf !== found!.asked ? others.slice(0, CLOSE) : others;
  return (
    <div
      className="gd-results"
      data-testid="knowledge-results"
      data-asked={found?.asked ?? ''}
      data-gap={gap?.level ?? ''}
      aria-busy={!found && !failed}
      onKeyDown={moveRow}
    >
      <h2 className={gap || failed ? 'gd-said' : 'visually-hidden'} role="status" data-testid="knowledge-said">
        {said}
      </h2>
      {failed && (
        <p className="lib-line" role="alert">
          The search didn't work. {failed}
        </p>
      )}
      {gap && (
        <p className="gd-gap" data-testid="knowledge-gap">
          {missing.length > 0 && `Not mentioned in any guide: ${missing.join(', ')}. `}
          {gap.level === 'weak'
            ? 'The guides below only touch on what you asked, so check the official documentation too.'
            : missing.length > 0
              ? 'The official documentation is the place to look.'
              : 'Try the main words of what you want to know.'}
        </p>
      )}
      {best && (
        <section aria-label="Best answer" data-testid="knowledge-best">
          <h3 className="gd-label">Best answer</h3>
          <Card>
            <GuideRow card={best} where={where(best)} best onRead={onRead} />
          </Card>
        </section>
      )}
      {rest.length > 0 && (
        <section aria-label={best ? 'Also close' : 'The closest guides'}>
          <h3 className="gd-label">{best ? 'Also close' : 'The closest guides'}</h3>
          <Card>
            <ul className="lib-rows">
              {rest.map((h) => (
                <li key={h.id} className="lib-row">
                  <GuideRow card={h} where={where(h)} onRead={onRead} />
                </li>
              ))}
            </ul>
          </Card>
          {others.length > rest.length && (
            <Button size="sm" className="gd-more" onClick={() => setAllOf(found!.asked)} testId="knowledge-more">
              Show {others.length - rest.length} more
            </Button>
          )}
        </section>
      )}
      {gap && gap.nearest.length > 0 && (
        <section data-testid="knowledge-nearest" aria-labelledby="gd-nearest">
          <h3 className="gd-label" id="gd-nearest">
            Topics with guides
          </h3>
          <div className="lib-chips">
            {gap.nearest.map((n) => (
              <button
                key={`${n.workspace}/${n.topic}`}
                type="button"
                className="lib-chip"
                onClick={() => onPick(n.workspace, n.topic)}
              >
                {subjectTitle(n.workspace)}: {topicTitle(n.topic)}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function TopicGuides({
  projectId,
  subject,
  topic,
  again,
  onRead,
  onShown,
}: {
  projectId: number | null;
  subject: WorkspaceId;
  topic: string;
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
        const page = await unwrap(api.knowledge.topics({ projectId, workspace: subject, topic, offset }));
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
    [projectId, subject, topic],
  );
  useEffect(() => {
    void load(0);
    return () => {
      turn.current++;
    };
  }, [load, again]);
  // The guides come into view when their topic is picked, however long the list of topics over them is.
  const box = useRef<HTMLElement>(null);
  const read = list !== null;
  useEffect(() => {
    if (read) box.current?.scrollIntoView({ block: 'nearest' });
  }, [read]);
  useShown(read, onShown);
  return (
    <section
      ref={box}
      className="gd-topic"
      aria-label={`Guides on ${topicTitle(topic)}`}
      data-testid="knowledge-topic"
      aria-busy={!list && !failed}
      onKeyDown={moveRow}
    >
      <h3 className="gd-label">
        {subjectTitle(subject)}, {topicTitle(topic)}
      </h3>
      {failed && (
        <p className="lib-line" role="alert">
          This topic couldn't be read. {failed}
        </p>
      )}
      {list && list.cards.length === 0 && <p className="lib-empty">There is no guide on this topic any more.</p>}
      {list && list.cards.length > 0 && (
        <Card>
          <ul className="lib-rows">
            {list.cards.map((c) => (
              <li key={c.id} className="lib-row">
                <GuideRow card={c} onRead={onRead} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {list && list.next !== null && (
        <div>
          <Button size="sm" onClick={() => void load(list.next!)}>
            Show {list.total - list.cards.length} more
          </Button>
        </div>
      )}
    </section>
  );
}
