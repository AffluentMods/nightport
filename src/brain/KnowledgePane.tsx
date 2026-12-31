// Knowledge: the development guides that come with Nightport, to read and search. Kinds of work on the
// left, each with its topics; on the right a topic's guides, what a search found, or the guide itself.
// The main process works out from the project what it may see (the Roblox guides only while Roblox
// support is on for the game that is there now), so this page asks again whenever that may have changed
// and closes what is no longer there. All of it is on this computer.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KnowledgeMap, MapWorkspace, TopicCount } from '../../electron/knowledge/catalog';
import type { Project } from '../../electron/shared/types';
import type { WorkspaceId } from '../../electron/shared/workspace';
import { api, unwrap } from '../api';
import { Icon } from '../components/Icon';
import { useRedactor } from '../recording';
import { isTyping } from './keys';
import { Guide, Results, Topic, typeTitle, wordsOf, type Place } from './KnowledgeGuides';
import { guides, topicTitle } from './knowledge-words';
import './knowledge.css';

export function KnowledgePane({
  project,
  onClose,
  onSetUp,
}: {
  project: Project | null;
  onClose(): void;
  /** Opens the project's workspace setup, where its kinds of work are chosen. */
  onSetUp?(): void;
}) {
  const r = useRedactor();
  const projectId = project?.id ?? null;
  const [map, setMap] = useState<KnowledgeMap | null>(null);
  const [failed, setFailed] = useState('');
  /** Counts the times what may be seen could have changed: what is on screen is asked for again. */
  const [again, setAgain] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<WorkspaceId> | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [query, setQuery] = useState('');
  const [guide, setGuide] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  /** The guide I came back from: its row gets the focus again. */
  const cameFrom = useRef<string | null>(null);

  useEffect(() => {
    const more = () => setAgain((n) => n + 1);
    const mine = (id: number) => {
      if (id === projectId) more();
    };
    window.addEventListener('focus', more);
    const offs = [api.games.onChanged(mine), api.gameStudio.onChanged(mine)];
    return () => {
      window.removeEventListener('focus', more);
      offs.forEach((off) => off());
    };
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    unwrap(api.knowledge.map({ projectId }))
      .then((m) => {
        if (!alive) return;
        const has = (id: string) => m.workspaces.some((w) => w.id === id);
        setFailed('');
        setMap(m);
        // The project's own kinds of work start open; what I opened or closed stays that way.
        setOpen((cur) => cur ?? new Set(m.workspaces.filter((w) => w.own).map((w) => w.id)));
        setPlace((cur) => (cur && has(cur.workspace) ? cur : null));
        setGuide((cur) => (cur && has(cur.split('/')[0]!) ? cur : null));
      })
      .catch((e: unknown) => alive && setFailed(wordsOf(e)));
    return () => {
      alive = false;
    };
  }, [projectId, again]);

  // Keep Ctrl+K for the global command palette; "/" focuses local guide search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector('dialog:modal, [aria-modal="true"]:not([data-testid="settings-pane"])')
      )
        return;
      if (e.key !== '/' || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const read = (id: string) => {
    cameFrom.current = id;
    setGuide(id);
  };
  const ask = (text: string) => {
    cameFrom.current = null;
    setGuide(null);
    setQuery(text);
  };
  const leaveGuide = useCallback(() => setGuide(null), []);
  const settled = useCallback(() => {
    const id = cameFrom.current;
    cameFrom.current = null;
    if (id) mainRef.current?.querySelector<HTMLElement>(`[data-guide="${CSS.escape(id)}"]`)?.focus();
    // In a narrow window a topic's guides are under the list it was picked from.
    else mainRef.current?.querySelector('[data-guide]')?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    if (!guide && !place && !query.trim() && cameFrom.current) settled();
  }, [guide, place, query, settled]);
  const pick = (next: Place) => {
    cameFrom.current = null;
    setQuery('');
    setGuide(null);
    setPlace(next);
    setOpen((cur) => new Set([...(cur ?? []), next.workspace]));
    // The topic on the page already, picked again: nothing loads that would bring its guides into view.
    if (!guide && !query.trim() && place?.workspace === next.workspace && place.topic === next.topic) settled();
  };
  const toggle = (id: WorkspaceId) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const own = map?.workspaces.filter((w) => w.own) ?? [];
  const others = map?.workspaces.filter((w) => !w.own) ?? [];
  const asked = query.trim();

  const list = (all: MapWorkspace[]) => (
    <ul className="kn-types">
      {all.map((w) => (
        <TypeRow
          key={w.id}
          type={w}
          projectId={projectId}
          open={open?.has(w.id) ?? false}
          onToggle={() => toggle(w.id)}
          at={!asked && place?.workspace === w.id ? place.topic : null}
          onPick={(topic) => pick({ workspace: w.id, topic })}
        />
      ))}
    </ul>
  );

  return (
    <section className="kn-pane" data-testid="knowledge-pane" aria-label="Knowledge">
      <div className="kn-page">
        <header className="kn-head">
          <div className="kn-head-row">
            <button type="button" className="secondary small" onClick={onClose} data-testid="knowledge-close">
              <Icon name="chevronLeft" size={14} />
              Back to the Brain
            </button>
            <h1>Knowledge</h1>
            <div className="kn-search">
              <Icon name="search" size={14} />
              <input
                ref={searchRef}
                type="search"
                value={query}
                maxLength={500}
                placeholder="Search every kind of work"
                aria-label="Search the guides"
                aria-keyshortcuts="/"
                title="Search the guides (press /)"
                style={!query ? { paddingRight: 34 } : undefined}
                data-testid="knowledge-search"
                onChange={(e) => ask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    mainRef.current?.querySelector<HTMLElement>('[data-guide]')?.focus();
                  } else if (e.key === 'Escape' && query) {
                    e.preventDefault();
                    ask('');
                  }
                }}
              />
              {!query && (
                <kbd
                  aria-hidden="true"
                  data-testid="knowledge-search-hint"
                  style={{
                    position: 'absolute',
                    right: 9,
                    top: '50%',
                    translate: '0 -50%',
                    padding: '1px 5px',
                    border: '1px solid var(--color-border-subtle)',
                    borderRadius: 4,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--color-text-3)',
                    pointerEvents: 'none',
                  }}
                >
                  /
                </kbd>
              )}
            </div>
          </div>
          <p className="kn-lead" data-testid="knowledge-lead">
            {map ? `${guides(map.entries)} on building software` : 'Guides on building software'}, kept on this
            computer. Your searches stay here too.
          </p>
        </header>

        {failed && (
          <div className="kn-failed" role="alert">
            <p>The guides couldn't be read. {r.text(failed)}</p>
            <button type="button" className="secondary small" onClick={() => setAgain((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}

        <div className={`kn-body${guide || asked ? ' is-reading' : ''}`}>
          <nav
            className="kn-nav"
            aria-label="Kinds of work and topics"
            data-testid="knowledge-nav"
            aria-busy={!map && !failed}
          >
            {project && own.length > 0 && (
              <>
                <div className="kn-nav-head">
                  <h2 data-testid="knowledge-own">{r.name(project.name)}</h2>
                  {onSetUp && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={onSetUp}
                      title="Choose what kinds of work this project is"
                      data-testid="knowledge-set-up"
                    >
                      Change
                    </button>
                  )}
                </div>
                {list(own)}
              </>
            )}
            {others.length > 0 && (
              <>
                <div className="kn-nav-head">
                  <h2>{own.length > 0 ? 'Other kinds of work' : 'Kinds of work'}</h2>
                </div>
                {list(others)}
              </>
            )}
            {map && map.empty.length > 0 && (
              <p className="kn-none-yet" data-testid="knowledge-empty-types">
                No guides yet for {map.empty.map(typeTitle).join(', ')}.
              </p>
            )}
          </nav>

          <div className="kn-main" ref={mainRef} data-testid="knowledge-main">
            {place && !guide && !asked && (
              <button
                className="ghost small kn-back"
                data-testid="knowledge-explore"
                onClick={() => {
                  setPlace(null);
                  searchRef.current?.focus();
                }}
              >
                <Icon name="chevronLeft" size={14} />
                Explore topics
              </button>
            )}
            {guide ? (
              <Guide
                key={guide}
                id={guide}
                projectId={projectId}
                back={asked ? 'Back to the results' : place ? `Back to ${topicTitle(place.topic)}` : 'Back'}
                onBack={leaveGuide}
              />
            ) : asked ? (
              <Results
                projectId={projectId}
                query={asked}
                again={again}
                onRead={read}
                onPick={pick}
                onShown={settled}
              />
            ) : place ? (
              <Topic
                key={`${place.workspace}/${place.topic}`}
                projectId={projectId}
                place={place}
                again={again}
                onRead={read}
                onShown={settled}
              />
            ) : (
              map && <Start map={map} onPick={pick} onRead={read} />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Pick from the permitted map only. No guide bodies are loaded until requested. */
function Start({ map, onPick, onRead }: { map: KnowledgeMap; onRead(id: string): void; onPick(place: Place): void }) {
  const [compact, setCompact] = useState(false);
  const topics = map.workspaces.flatMap((w) =>
    w.topics.map((t) => ({ ...t, workspace: w.id, title: w.title, own: w.own })),
  );
  const featured = topics.filter((t) => t.workspace === 'web' && ['ui', 'accessibility', 'testing'].includes(t.topic));
  const suggested = map.workspaces
    .flatMap((w) => w.topics.slice(0, w.own ? 3 : 1).map((t) => ({ ...t, workspace: w.id, title: w.title })))
    .filter((t) => !featured.some((f) => f.workspace === t.workspace && f.topic === t.topic))
    .slice(0, 6);
  return (
    <div className="kn-start" data-testid="knowledge-start">
      {featured.length > 0 && (
        <section className="kn-lab">
          <div className="kn-demo" aria-hidden="true">
            <div className={compact ? 'kn-device compact' : 'kn-device'}>
              <div className="kn-bar">
                <i />
                <i />
                <i />
              </div>
              <div className="kn-wire">
                <div />
                <div />
                <div />
              </div>
            </div>
          </div>
          <div className="kn-caption">
            <button
              className="secondary small"
              aria-pressed={compact}
              onClick={() => setCompact(!compact)}
              data-testid="knowledge-resize"
            >
              Narrow preview
            </button>
            <h2>Design for smaller screens</h2>
            <p>
              {compact
                ? 'Stack the panels in reading order. Keep the primary action within reach.'
                : 'Try a narrower window to see how a two-column layout can fit a phone.'}
            </p>
            <div className="kn-links">
              {featured.map((t) => (
                <button
                  className="ghost small"
                  key={t.topic}
                  onClick={() => onPick({ workspace: t.workspace, topic: t.topic })}
                >
                  {topicTitle(t.topic)} <Icon name="arrowRight" size={13} />
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      {map.workspaces.some((w) => w.id === 'web') && <ContrastDemo onRead={onRead} />}
      {suggested.length > 0 && (
        <>
          <h2>Explore topics</h2>
          <div className="kn-picks">
            {suggested.map((t) => (
              <button key={t.workspace + t.topic} onClick={() => onPick({ workspace: t.workspace, topic: t.topic })}>
                <span>
                  <small>{t.title}</small>
                  {topicTitle(t.topic)}
                </span>
                <Count n={t.entries} />
                <Icon name="chevronRight" size={14} />
              </button>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>How to read the evidence labels</summary>
        <dl>
          <dt>Tested</dt>
          <dd>Check the guide for which examples ran and which checks still need a device or service.</dd>
          <dt>From its sources, not run</dt>
          <dd>The guide was checked against its sources.</dd>
          <dt>Draft, not checked</dt>
          <dd>Verify the advice before relying on it.</dd>
        </dl>
      </details>
    </div>
  );
}

function TypeRow({
  type,
  projectId,
  open,
  onToggle,
  at,
  onPick,
}: {
  type: MapWorkspace;
  projectId: number | null;
  open: boolean;
  onToggle(): void;
  /** The topic that is shown now, when it is one of these. */
  at: string | null;
  onPick(topic: string): void;
}) {
  const id = useId();
  /** All of its topics, once asked for: the map has room for the first ones only. */
  const [all, setAll] = useState<TopicCount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const more = async () => {
    setFailed(false);
    try {
      const got: TopicCount[] = [];
      for (let offset: number | null = 0; offset !== null; ) {
        const page: { topics: TopicCount[]; next: number | null } = await unwrap(
          api.knowledge.topics({ projectId, workspace: type.id, offset }),
        );
        got.push(...page.topics);
        offset = page.next;
      }
      setAll(got);
    } catch {
      setFailed(true);
    }
  };
  return (
    <li>
      <button
        type="button"
        className="kn-type"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        data-testid={`knowledge-type-${type.id}`}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        <span className="kn-type-name">{type.title}</span>
        <Count n={type.entries} />
      </button>
      <ul id={id} className="kn-topics" hidden={!open}>
        {(all ?? type.topics).map((t) => (
          <li key={t.topic}>
            <button
              type="button"
              className="kn-topic"
              aria-current={at === t.topic ? 'true' : undefined}
              onClick={() => onPick(t.topic)}
              data-testid={`knowledge-topic-${type.id}-${t.topic}`}
            >
              <span className="kn-type-name">{topicTitle(t.topic)}</span>
              <Count n={t.entries} />
            </button>
          </li>
        ))}
        {!all && type.moreTopics > 0 && (
          <li>
            <button type="button" className="kn-topic is-more" onClick={() => void more()}>
              {failed ? "Couldn't read them. Try again" : `Show ${type.moreTopics} more topics`}
            </button>
          </li>
        )}
      </ul>
    </li>
  );
}

/** A number on its own says little when it is read out. */
const Count = ({ n }: { n: number }) => (
  <span className="kn-count">
    {n}
    <span className="kn-said"> {n === 1 ? 'guide' : 'guides'}</span>
  </span>
);

/** WCAG relative luminance for an opaque sRGB gray on white. */
function ContrastDemo({ onRead }: { onRead(id: string): void }) {
  const [gray, setGray] = useState(118);
  const channel = gray / 255;
  const luminance = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  const ratio = 1.05 / (luminance + 0.05);
  const hex = '#' + gray.toString(16).padStart(2, '0').repeat(3);
  return (
    <section className="kn-lab" data-testid="knowledge-contrast">
      <div className="kn-demo" aria-hidden="true">
        <div className="kn-swatch" style={{ color: hex }}>
          <strong>Aa</strong>
          <span>Read the fine print</span>
        </div>
      </div>
      <div className="kn-caption">
        <h2>Try text contrast</h2>
        <label className="kn-tone">
          Gray on white
          <input
            type="range"
            min="0"
            max="255"
            value={gray}
            aria-valuetext={hex}
            onChange={(e) => setGray(e.currentTarget.valueAsNumber)}
          />
          <code>{hex}</code>
        </label>
        <p>
          <output>
            {ratio.toFixed(3)}:1 &middot; {ratio >= 4.5 ? 'Meets' : 'Below'} WCAG AA for normal text
          </output>
        </p>
        <div className="kn-links">
          <button
            className="ghost small"
            data-guide="web/color/steps-by-contrast"
            onClick={() => onRead('web/color/steps-by-contrast')}
          >
            Build a color scale <Icon name="arrowRight" size={13} />
          </button>
          <button
            className="ghost small"
            data-guide="web/contrast/text-on-pictures-and-glass"
            onClick={() => onRead('web/contrast/text-on-pictures-and-glass')}
          >
            Text over images <Icon name="arrowRight" size={13} />
          </button>
        </div>
      </div>
    </section>
  );
}
