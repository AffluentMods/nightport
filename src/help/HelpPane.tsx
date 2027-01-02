// Help: the guide (electron/shared/guide.ts), searchable. Every topic says what it is for, the steps with
// the labels as the screen has them, and a button that goes there with the steps still showing (GuideCard).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { GUIDE, GUIDE_TOPICS, type GuideTopic, SHORTCUTS, searchGuide } from '../../electron/shared/guide';
import { wordAsked } from '../../electron/shared/words';
import { Icon } from '../components/Icon';
import { asBound, useKeybindings } from '../keybindings';
import { QUICK_KEYS, quickKeyList } from '../quickKeys';
import { isRemote } from '../remote/bridge';
import { useMedia } from '../remote/useNarrow';
import { GuideWords } from './GuideWords';
import { WordMeaning } from './WordMeaning';
import './help.css';

/** The list of all topics, with none of them picked. */
export const ALL_TOPICS = 'all';
/** One at a time below this: the list, or the topic in its place (help.css has the same number). */
const ONE_AT_A_TIME = '(max-width: 900px)';

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="help-steps">
      {steps.map((s) => (
        <li key={s}>
          <span>
            <GuideWords text={s} />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Every key, by where it works. */
function Shortcuts() {
  const bound = useKeybindings();
  return (
    <div className="help-keys" data-testid="help-shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.title}>
          <h2>{g.title}</h2>
          <dl>
            {g.keys.map((k) => (
              <div key={k.keys}>
                <dt>{k.does}</dt>
                <dd>
                  {/* The app's own keys take Ctrl on every system; this one is the system's to give. */}
                  {(k.keys === QUICK_KEYS ? quickKeyList() : asBound(k.keys, bound).split('+')).map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function HelpPane({
  topicId,
  onTopic,
  onHome,
  onGo,
  onTour,
  onSetup,
  onAsk,
}: {
  topicId: string | null;
  onTopic(id: string): void;
  /** The page with the one box and what people often want. */
  onHome(): void;
  onGo(topic: GuideTopic): void;
  onTour(): void;
  /** Get started again: which AIs, which folder, what I build. */
  onSetup(): void;
  /** Ask Nightport, with what I was looking for already in its box. */
  onAsk(words?: string): void;
}) {
  const keysTab = topicId === 'shortcuts';
  const [query, setQuery] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const article = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pane = useRef<HTMLElement>(null);
  const small = useMedia(ONE_AT_A_TIME);
  const found = useMemo(() => (query.trim() ? searchGuide(query, 40) : null), [query]);
  const word = useMemo(() => wordAsked(query), [query]);
  const asked = GUIDE_TOPICS.find((t) => t.id === topicId) ?? null;
  // While searching, the best match shows without a click, until I pick another.
  const topic = found?.length && !(asked && found.includes(asked)) ? found[0]! : (asked ?? GUIDE_TOPICS[0]!);
  useEffect(() => {
    // Not returned: scrollTo gives a promise, which React would take for the effect's cleanup.
    void article.current?.scrollTo({ top: 0 });
  }, [topic.id]);

  // In a small window the topic takes the place of the list, and the keyboard's place goes with it.
  const reading = small && asked !== null;
  const before = useRef<string | null>(null);
  useEffect(() => {
    if (keysTab) return;
    const last = before.current;
    before.current = small ? (asked?.id ?? null) : null;
    if (reading) {
      void pane.current?.scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    } else if (small && last) pane.current?.querySelector<HTMLElement>(`[data-testid="help-topic-${last}"]`)?.focus();
    else if (!pane.current?.contains(document.activeElement)) box.current?.focus();
  }, [reading, keysTab, asked?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const row = (t: GuideTopic) => (
    <li key={t.id}>
      <button
        type="button"
        className={`help-link${t === topic && !small ? ' active' : ''}`}
        aria-current={t === topic && !small ? 'page' : undefined}
        onClick={() => onTopic(t.id)}
        data-testid={`help-topic-${t.id}`}
      >
        {t.title}
      </button>
    </li>
  );

  return (
    <section ref={pane} className="help-pane" aria-label="Help" data-testid="help-pane">
      <header className="help-head">
        <div className="help-head-row">
          <h1>Help</h1>
          <button type="button" className="ghost" onClick={() => onHome()} data-testid="help-home">
            <Icon name="chevronLeft" size={14} />
            Start of Help
          </button>
          <div className="segmented" role="group" aria-label="Help">
            <button
              type="button"
              aria-pressed={!keysTab}
              onClick={() => keysTab && onTopic(ALL_TOPICS)}
              data-testid="help-tab-guides"
            >
              Guides
            </button>
            <button
              type="button"
              aria-pressed={keysTab}
              onClick={() => onTopic('shortcuts')}
              data-testid="help-tab-shortcuts"
            >
              Shortcuts
            </button>
          </div>
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onSetup} data-testid="help-setup">
            Set up again
          </button>
          <button type="button" className="secondary" onClick={onTour} data-testid="help-tour">
            <Icon name="play" size={14} />
            Take the one minute tour
          </button>
        </div>
        {!keysTab && !reading && (
          <label className="help-search">
            <Icon name="search" size={16} />
            <span className="visually-hidden">Search the guide</span>
            <input
              ref={box}
              type="search"
              value={query}
              placeholder="What do you want to do?"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && found?.length) onTopic(found[0]!.id);
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
              data-testid="help-search"
            />
          </label>
        )}
      </header>

      {keysTab ? (
        <Shortcuts />
      ) : (
        <div className="help-split">
          <nav className="help-list" aria-label="Topics" hidden={reading}>
            {word && <WordMeaning word={word} />}
            {found === null ? (
              GUIDE.map((g) => (
                <section key={g.id}>
                  <h2>{g.title}</h2>
                  <ul>{g.topics.map(row)}</ul>
                </section>
              ))
            ) : found.length ? (
              <section>
                <h2 role="status">
                  {found.length} {found.length === 1 ? 'topic' : 'topics'}
                </h2>
                <ul>{found.map(row)}</ul>
              </section>
            ) : (
              <div className="help-none" role="status" data-testid="help-none">
                <p>Nothing here for "{query.trim()}". Try one plain word, or ask.</p>
                <button type="button" className="secondary small" onClick={() => onAsk(query.trim())}>
                  Ask Nightport
                </button>
              </div>
            )}
          </nav>

          <article ref={article} className="help-topic" hidden={small && !reading} data-testid="help-topic">
            {reading && (
              <button type="button" className="ghost" onClick={() => onTopic(ALL_TOPICS)} data-testid="help-back">
                <Icon name="chevronLeft" size={14} />
                Back to the topics
              </button>
            )}
            <h2 ref={heading} tabIndex={-1}>
              {topic.title}
            </h2>
            <p className="help-what">
              <GuideWords text={topic.what} />
            </p>
            <Steps steps={topic.steps} />
            {topic.go && !(isRemote && 'do' in topic.go && topic.go.do === 'workspace') && (
              <button type="button" className="primary" onClick={() => onGo(topic)} data-testid="help-go">
                {topic.goLabel ?? 'Take me there'}
                <Icon name="arrowRight" size={15} />
              </button>
            )}
            {topic.notes && (
              <div className="help-notes">
                <h3>Good to know</h3>
                <ul>
                  {topic.notes.map((n) => (
                    <li key={n}>
                      <GuideWords text={n} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="help-foot">
              Still stuck?{' '}
              <button type="button" className="link-button" onClick={() => onAsk()} data-testid="help-ask">
                Ask Nightport
              </button>{' '}
              in your own words.
            </p>
          </article>
        </div>
      )}
    </section>
  );
}

/**
 * The steps of the topic I came from, kept beside the page they are about until I put them away. The page moves over
 * for them (help.css); where there is no room for both, they lie over its foot and fold down to their title.
 */
export function GuideCard({ topic, onBack, onClose }: { topic: GuideTopic; onBack(): void; onClose(): void }) {
  const [open, setOpen] = useState(true);
  const steps = useId();
  return (
    <aside className="guide-card" aria-label={`Steps: ${topic.title}`} data-testid="guide-card">
      <header>
        <strong>{topic.title}</strong>
        <button
          type="button"
          className="ghost icon-only guide-card-fold"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={steps}
          aria-label={open ? 'Fold these steps' : 'Show these steps'}
          title={open ? 'Fold these steps' : 'Show these steps'}
          data-testid="guide-card-fold"
        >
          <Icon name={open ? 'chevronDown' : 'chevronUp'} size={15} />
        </button>
        <button
          type="button"
          className="ghost icon-only"
          onClick={onClose}
          aria-label="Close these steps"
          title="Close these steps"
          data-testid="guide-card-close"
        >
          <Icon name="x" size={15} />
        </button>
      </header>
      <div id={steps} hidden={!open}>
        <Steps steps={topic.steps} />
        <button type="button" className="link-button" onClick={onBack} data-testid="guide-card-back">
          Back to Help
        </button>
      </div>
    </aside>
  );
}
