// Help: one box for my own words and the five things people look for most. A topic of the guide opens beside the list
// of all of them (help/HelpPane.tsx).
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import type { AppInfo } from '../../electron/shared/types';
import { GUIDE_TOPICS, searchGuide } from '../../electron/shared/guide';
import { wordAsked } from '../../electron/shared/words';
import { api, unwrap } from '../api';
import { ALL_TOPICS, HelpPane } from '../help/HelpPane';
import { WordMeaning } from '../help/WordMeaning';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Over } from '../settings/parts';
import { ReportDialog } from '../settings/popups/ReportDialog';
import { WordsDialog } from '../settings/popups/WordsDialog';
import { Card, Icon, Row, Section } from '../ui';
import './HelpPage.css';

export type HelpPageProps = Omit<ComponentProps<typeof HelpPane>, 'onHome'> & {
  /** Help without a topic: the page with the box. */
  onHome(): void;
  onOpenPractice(): void;
  onOpenShortcuts(): void;
};

/** What people often want, and the topic that says how. */
const OFTEN: readonly (readonly [string, string])[] = [
  ['Undo something an AI did', 'changes'],
  ['Use a folder I already have', 'projects'],
  ['Decide what an AI may do', 'permissions'],
  ['Use Nightport on my phone', 'phone'],
  ['Pay less, or use a free AI', 'free-ai'],
];

export function HelpPage({ onOpenPractice, onOpenShortcuts, ...pane }: HelpPageProps) {
  if (pane.topicId)
    return (
      <div className="help-page-host" data-testid="help-page">
        <HelpPane {...pane} />
      </div>
    );
  return (
    <div className="help-page-host" data-testid="help-page">
      <Front
        onTopic={pane.onTopic}
        onAsk={pane.onAsk}
        onOpenPractice={onOpenPractice}
        onOpenShortcuts={onOpenShortcuts}
      />
    </div>
  );
}

function Front({
  onTopic,
  onAsk,
  onOpenPractice,
  onOpenShortcuts,
}: Pick<HelpPageProps, 'onTopic' | 'onAsk' | 'onOpenPractice' | 'onOpenShortcuts'>) {
  const [query, setQuery] = useState('');
  const [popup, setPopup] = useState<'words' | 'report' | null>(null);
  const asked = query.trim();
  const found = useMemo(() => (asked ? searchGuide(asked, 6) : []), [asked]);
  const word = useMemo(() => wordAsked(asked), [asked]);

  return (
    <section className="help-front" aria-label="Help" data-testid="help-front">
      <header>
        <h1>Help</h1>
        <p>Ask in your own words, or pick what you want to do.</p>
      </header>
      <label className="help-ask-box">
        <Icon name="sparkle" size={16} />
        <span className="visually-hidden">What do you want to do?</span>
        <input
          type="search"
          value={query}
          // The page is opened to ask something.
          autoFocus
          placeholder="How do I undo a change?"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && asked) {
              if (found[0]) onTopic(found[0].id);
              else onAsk(asked);
            }
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
          data-testid="help-search"
        />
      </label>

      {asked ? (
        <div data-testid="help-found">
          {word && <WordMeaning word={word} />}
          <p className="help-found-count" role="status">
            {found.length ? 'This may help' : word ? 'More about it' : `Nothing in Help is about "${asked}"`}
          </p>
          <Card>
            {found.map((t) => (
              <Row
                key={t.id}
                title={t.title}
                subtitle={t.what}
                chevron
                onClick={() => onTopic(t.id)}
                testId={`help-topic-${t.id}`}
              />
            ))}
            <Row
              icon="sparkle"
              title="Ask Nightport"
              subtitle="It answers in words, and can do most things for you"
              chevron
              onClick={() => onAsk(asked)}
              testId="help-ask"
            />
          </Card>
        </div>
      ) : (
        <>
          <Section
            title="People often want to"
            card
            actions={
              <button
                type="button"
                className="help-front-link"
                onClick={() => onTopic(ALL_TOPICS)}
                data-testid="help-all"
              >
                All {GUIDE_TOPICS.length} topics
              </button>
            }
          >
            {OFTEN.map(([want, topic]) => (
              <Row key={topic} title={want} chevron onClick={() => onTopic(topic)} testId={`help-often-${topic}`} />
            ))}
          </Section>
          <div className="help-pair">
            <Card>
              <Row
                icon="play"
                title="Practice again"
                subtitle="One minute, made-up files"
                onClick={onOpenPractice}
                testId="help-practice"
              />
            </Card>
            <Card>
              <Row
                icon="book"
                title="What the words mean"
                subtitle="Project, skill, token, API key"
                onClick={() => setPopup('words')}
                testId="help-words"
              />
            </Card>
          </div>
        </>
      )}

      <footer className="help-front-foot">
        <span>
          Something broken?{' '}
          <button
            type="button"
            className="help-front-link"
            onClick={() => setPopup('report')}
            data-testid="help-report"
          >
            Report a problem
          </button>
        </span>
        <button type="button" className="help-front-link" onClick={onOpenShortcuts} data-testid="help-shortcuts-open">
          Keyboard shortcuts
        </button>
      </footer>

      {popup && (
        <Over>
          {popup === 'words' ? (
            <WordsDialog onClose={() => setPopup(null)} />
          ) : (
            <Report onClose={() => setPopup(null)} />
          )}
        </Over>
      )}
    </section>
  );
}

/** What the report needs is only asked for once somebody wants one. */
function Report({ onClose }: { onClose(): void }) {
  const store = useProfilesStore();
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void store.refresh();
    // Without it the report says the version isn't known.
    void unwrap(api.app.info()).then(setInfo, () => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <ReportDialog store={store} info={info} onClose={onClose} />;
}
