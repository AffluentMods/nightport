// Guides (d-guides): ask in my own words and read the best answer, or look by subject. They come with Nightport and
// are read on this computer. The main process works out from the project what it may see (the Roblox guides only
// while Roblox support is on for the game that is there now), so this page asks again whenever that may have changed
// and closes what is no longer there.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KnowledgeMap, MapWorkspace, TopicCount } from '../../electron/knowledge/catalog';
import type { Project } from '../../electron/shared/types';
import type { WorkspaceId } from '../../electron/shared/workspace';
import { api, unwrap } from '../api';
import { isTyping } from '../brain/keys';
import { SUBJECT_ORDER, guides, subjectTitle, topicTitle } from '../brain/knowledge-words';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { Button, EmptyState, FailedState, Fold, Icon, Page, Section } from '../ui';
import { Chips } from './library/Chips';
import { Results, TopicGuides } from './guides/GuideLists';
import { WebDemos } from './guides/WebDemos';
import { keepPlace, placeOf, useGuidesChanged, wordsOf, type GuidePlace } from './guides/guideState';
import './GuidesPage.css';

const TITLE = 'Guides';
const SUBTITLE = 'Checked know-how your AIs use. You can read it too.';

export interface GuidesPageProps {
  /** The project in front: its kinds of work come first. */
  project: Project | null;
  onOpenGuide(id: string): void;
  /** Opens the project's setup, where its kinds of work are chosen. */
  onSetUp?(): void;
  onOpenHelp(): void;
}

export function GuidesPage(props: GuidesPageProps) {
  if (isRemote)
    return (
      <Page title={TITLE} subtitle={SUBTITLE} testId="guides-page">
        <EmptyState
          icon="book"
          title="Guides are on your computer"
          body="Open Nightport there to read them, or open Help here."
          action={
            <Button size="sm" onClick={props.onOpenHelp}>
              Open Help
            </Button>
          }
        />
      </Page>
    );
  // Another project starts anew: nothing of the last one's stays on screen.
  return <Guides key={props.project?.id ?? 'none'} {...props} />;
}

function Guides({ project, onOpenGuide, onSetUp }: GuidesPageProps) {
  const r = useRedactor();
  const projectId = project?.id ?? null;
  const [place, setPlaceState] = useState(() => placeOf(projectId));
  const setPlace = (next: Partial<GuidePlace>) => {
    const now = { ...placeOf(projectId), from: null, ...next };
    keepPlace(projectId, now);
    setPlaceState(now);
  };
  const [map, setMap] = useState<KnowledgeMap | null>(null);
  const [failed, setFailed] = useState('');
  const [again, askAgain] = useGuidesChanged(projectId);
  const searchRef = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    unwrap(api.knowledge.map({ projectId }))
      .then((m) => {
        if (!alive) return;
        setFailed('');
        setMap(m);
        const now = placeOf(projectId);
        if (now.subject && !m.workspaces.some((w) => w.id === now.subject)) {
          const next = { ...now, subject: null, topic: null };
          keepPlace(projectId, next);
          setPlaceState(next);
        }
      })
      .catch((e: unknown) => alive && setFailed(wordsOf(e)));
    return () => {
      alive = false;
    };
  }, [projectId, again]);

  // Ctrl+K stays the app's own search; "/" goes to the question here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      if (e.key !== '/' || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const read = (id: string) => {
    keepPlace(projectId, { ...placeOf(projectId), from: id });
    onOpenGuide(id);
  };
  const settled = useCallback(() => {
    const now = placeOf(projectId);
    if (!now.from) return;
    keepPlace(projectId, { ...now, from: null });
    body.current?.querySelector<HTMLElement>(`[data-guide="${CSS.escape(now.from)}"]`)?.focus();
  }, [projectId]);

  const asked = place.query.trim();
  const order = (w: MapWorkspace) => (w.own ? 0 : 100) + SUBJECT_ORDER.indexOf(w.id);
  const subjects = [...(map?.workspaces ?? [])].sort((a, b) => order(a) - order(b));
  const own = subjects.filter((w) => w.own);
  const subject = asked
    ? undefined
    : subjects.find((w) => w.id === (place.subject === undefined ? own[0]?.id : place.subject));
  // Opened from a demo under a subject: nothing else there to wait for.
  useEffect(() => {
    if (map && !asked && !place.topic) settled();
  }, [map, asked, place.topic, settled]);

  return (
    <Page title={TITLE} subtitle={SUBTITLE} testId="guides-page">
      <div className="gd" ref={body} data-testid="knowledge-pane">
        <div className="gd-ask">
          <input
            ref={searchRef}
            type="search"
            className="ui-field-input"
            value={place.query}
            maxLength={500}
            placeholder="Ask in your own words, for example: my app is slow on phones"
            aria-label="Ask the guides in your own words"
            aria-keyshortcuts="/"
            title="Ask the guides (press /)"
            data-testid="knowledge-search"
            onChange={(e) => setPlace({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                body.current?.querySelector<HTMLElement>('[data-guide]')?.focus();
              } else if (e.key === 'Escape' && place.query) {
                e.preventDefault();
                setPlace({ query: '' });
              }
            }}
          />
          {place.query ? (
            <button
              type="button"
              className="ui-search-clear gd-ask-end"
              aria-label="Clear the question"
              onClick={() => {
                setPlace({ query: '' });
                searchRef.current?.focus();
              }}
            >
              <Icon name="x" size={14} />
            </button>
          ) : (
            <kbd className="gd-ask-end" aria-hidden="true" data-testid="knowledge-search-hint">
              /
            </kbd>
          )}
        </div>

        {failed && <FailedState title="The guides could not be read" body={r.text(failed)} onRetry={askAgain} />}

        {asked && (
          <Results
            projectId={projectId}
            query={asked}
            again={again}
            onRead={read}
            onPick={(w, topic) => setPlace({ query: '', subject: w, topic })}
            onShown={settled}
          />
        )}

        {map && (
          <Section
            title="By subject"
            testId="knowledge-nav"
            actions={
              project && onSetUp && own.length > 0 ? (
                <span className="gd-own" data-testid="knowledge-own">
                  <span>
                    {r.name(project.name)}: {own.map((w) => subjectTitle(w.id)).join(', ')}
                  </span>
                  <Button
                    kind="quiet"
                    size="sm"
                    onClick={onSetUp}
                    title="Choose what kinds of work this project is"
                    testId="knowledge-set-up"
                  >
                    Change
                  </Button>
                </span>
              ) : undefined
            }
          >
            <Chips<WorkspaceId>
              label="Subjects"
              items={subjects.map((w) => ({
                id: w.id,
                label: subjectTitle(w.id),
                title: guides(w.entries),
                testId: `knowledge-type-${w.id}`,
              }))}
              value={subject?.id ?? null}
              onPick={(id) => setPlace({ query: '', subject: subject?.id === id ? null : id, topic: null })}
            />
            {subject && (
              <Subject
                key={subject.id}
                subject={subject}
                projectId={projectId}
                topic={place.topic}
                onPick={(topic) => setPlace({ topic: topic === place.topic ? null : topic })}
              />
            )}
            {subject && place.topic && (
              <TopicGuides
                key={`${subject.id}/${place.topic}`}
                projectId={projectId}
                subject={subject.id}
                topic={place.topic}
                again={again}
                onRead={read}
                onShown={settled}
              />
            )}
            {subject?.id === 'web' && !place.topic && (
              <WebDemos
                has={(t) => subject.topics.some((x) => x.topic === t)}
                onTopic={(topic) => setPlace({ topic })}
                onRead={read}
              />
            )}
            {map.empty.length > 0 && (
              <p className="lib-line" data-testid="knowledge-empty-types">
                No guides yet for {map.empty.map(subjectTitle).join(', ')}.
              </p>
            )}
          </Section>
        )}

        <div>
          <p className="lib-line" data-testid="knowledge-lead">
            {map ? `${guides(map.entries)} on building software` : 'Guides on building software'}, kept on this
            computer. What you ask stays here too.
          </p>
          <Fold summary="What the small line under a guide means" testId="knowledge-legend">
            <dl className="gd-legend">
              <dt>Example was run</dt>
              <dd>The guide says which examples ran, and what still needs a device or a service to check.</dd>
              <dt>From its sources, not run</dt>
              <dd>The guide was checked against its sources.</dd>
              <dt>Draft, not checked</dt>
              <dd>Check the advice before you rely on it.</dd>
            </dl>
          </Fold>
        </div>
      </div>
    </Page>
  );
}

/** A subject's topics. The map has room for the first ones only; the rest come when asked for. */
function Subject({
  subject,
  projectId,
  topic,
  onPick,
}: {
  subject: MapWorkspace;
  projectId: number | null;
  topic: string | null;
  onPick(topic: string): void;
}) {
  const [all, setAll] = useState<TopicCount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const more = async () => {
    setFailed(false);
    try {
      const got: TopicCount[] = [];
      for (let offset: number | null = 0; offset !== null; ) {
        const page: { topics: TopicCount[]; next: number | null } = await unwrap(
          api.knowledge.topics({ projectId, workspace: subject.id, offset }),
        );
        got.push(...page.topics);
        offset = page.next;
      }
      setAll(got);
    } catch {
      setFailed(true);
    }
  };
  const topics = all ?? subject.topics;
  // The one I came back to may be among those not shown yet.
  const shown =
    topic && !topics.some((t) => t.topic === topic) ? [...topics, { topic, entries: 0 } as TopicCount] : topics;
  return (
    <div className="gd-topics">
      <h3 className="gd-label">Topics in {subjectTitle(subject.id)}</h3>
      <Chips
        label={`Topics in ${subjectTitle(subject.id)}`}
        items={shown.map((t) => ({
          id: t.topic,
          label: topicTitle(t.topic),
          ...(t.entries ? { count: t.entries } : {}),
          testId: `knowledge-topic-${subject.id}-${t.topic}`,
        }))}
        value={topic}
        onPick={onPick}
      />
      {!all && subject.moreTopics > 0 && (
        <div>
          <Button kind="quiet" size="sm" onClick={() => void more()} testId="knowledge-more-topics">
            {failed ? "Couldn't read them. Try again" : `Show ${subject.moreTopics} more topics`}
          </Button>
        </div>
      )}
    </div>
  );
}
