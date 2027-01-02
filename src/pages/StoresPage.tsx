// Ready for the stores: the steps before a phone app goes to the stores or a game to Steam, with the next one first.
// Every step is one I tick myself: Nightport doesn't claim to have checked any of them. Kept per project on this PC.
import { useEffect, useState } from 'react';
import type { Project } from '../../electron/shared/types';
import { useRedactor } from '../recording';
import { Button, Card, EmptyState, Page, Row, Segments, Switch, Tag } from '../ui';
import './StoresPage.css';

interface Step {
  id: string;
  title: string;
  detail: string;
}

const MOBILE: readonly Step[] = [
  { id: 'icon', title: 'App icon', detail: 'Every size the stores ask for, and the Android adaptive layers.' },
  {
    id: 'shots',
    title: 'Pictures for the store page',
    detail: 'Phone and tablet sizes for both stores, from a real build.',
  },
  { id: 'listing', title: 'Words for the store page', detail: 'Name, short and full description, category, keywords.' },
  { id: 'privacy-url', title: 'Privacy policy', detail: 'A public page, linked from both store pages.' },
  {
    id: 'privacy-labels',
    title: 'Privacy answers',
    detail: "Apple's privacy labels and Google Play's data safety form match what the app collects.",
  },
  { id: 'manifest', title: 'iOS privacy manifest', detail: 'PrivacyInfo.xcprivacy with the required API reasons.' },
  { id: 'rating', title: 'Age rating', detail: 'One form for each store.' },
  { id: 'purchases', title: 'Purchases tested', detail: 'Buying, restoring and cancelling, in the sandbox.' },
  { id: 'device', title: 'Tried on real phones', detail: 'At least one Android and one iPhone, release build.' },
  { id: 'release', title: 'Signed release builds', detail: 'An AAB for Google Play and an IPA for App Store Connect.' },
];

const GAME: readonly Step[] = [
  { id: 'capsules', title: 'Store page art', detail: 'Header, capsules, library assets and screenshots.' },
  { id: 'trailer', title: 'Trailer', detail: 'Uploaded and set to show first on the store page.' },
  { id: 'listing', title: 'Store page text', detail: 'Short and long description, tags, system requirements.' },
  { id: 'rating', title: 'Content ratings', detail: 'The age rating questionnaire done.' },
  {
    id: 'controller',
    title: 'Controller support',
    detail: 'Played start to end on a controller, if the page says so.',
  },
  { id: 'achievements', title: 'Achievements', detail: 'Each one unlocked once in a test build.' },
  { id: 'saves', title: 'Saves and cloud saves', detail: 'A save survives quitting, updating and another computer.' },
  {
    id: 'build',
    title: 'Release build uploaded',
    detail: 'On the default branch, launched once from the store client.',
  },
  { id: 'notes', title: 'Release notes', detail: 'What changed, ready to post on launch day.' },
];

export type StoreKind = 'mobile' | 'game';
const stepsOf = (kind: StoreKind) => (kind === 'game' ? GAME : MOBILE);

const helpWords = (it: Step, kind: StoreKind) =>
  `Help me with one step before this ${kind === 'game' ? 'game goes on Steam' : 'app goes to the stores'}: ` +
  `${it.title}. ${it.detail}\n\nLook at what the project has already, say what is missing, and do what you can here. ` +
  "Tell me what only I can do. Don't upload or publish anything.";

const key = (projectId: number) => `nightport.ship.${projectId}`;

function load(projectId: number): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(key(projectId)) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** How far a project is, for its page: the next step not done, too. */
export function shipProgress(projectId: number, kind: StoreKind): { done: number; total: number; next: string | null } {
  const steps = stepsOf(kind);
  const done = load(projectId);
  return {
    done: steps.filter((i) => done.has(i.id)).length,
    total: steps.length,
    next: steps.find((i) => !done.has(i.id))?.title ?? null,
  };
}

type Show = 'all' | 'left' | 'done';

export function StoresPage({
  project,
  kind,
  onBack,
  onHelp,
}: {
  project: Project;
  kind: StoreKind;
  onBack(): void;
  /** A new chat in this project with these words waiting in its box: I read them and send. */
  onHelp(words: string): void;
}) {
  const r = useRedactor();
  const [show, setShow] = useState<Show>('all');
  const steps = stepsOf(kind);
  const [done, setDone] = useState<Set<string>>(() => load(project.id));
  useEffect(() => setDone(load(project.id)), [project.id]);
  const toggle = (id: string) => {
    const next = new Set(done);
    if (!next.delete(id)) next.add(id);
    localStorage.setItem(key(project.id), JSON.stringify([...next]));
    setDone(next);
  };
  const count = steps.filter((i) => done.has(i.id)).length;
  const next = steps.find((i) => !done.has(i.id))?.id ?? null;
  const shown = steps.filter((i) => show === 'all' || done.has(i.id) === (show === 'done'));
  return (
    <Page
      title={`Get ${r.name(project.name)} ready for ${kind === 'game' ? 'Steam' : 'the stores'}`}
      subtitle="An AI helps with each step, and you tick what is done. Nightport never uploads anything by itself."
      back={{ label: r.name(project.name), onClick: onBack }}
      testId="ship-pane"
    >
      <Card padded className="st-progress">
        <b data-testid="ship-count">
          {count} of {steps.length} done
        </b>
        <progress value={count} max={steps.length} aria-label="Steps done" />
      </Card>
      <Segments
        className="st-steps"
        label="Which steps"
        value={show}
        onChange={(v) => setShow(v as Show)}
        options={[
          { value: 'all', label: 'All', count: steps.length, testId: 'ship-show-all' },
          { value: 'left', label: 'Left', count: steps.length - count, testId: 'ship-show-left' },
          { value: 'done', label: 'Done', count, testId: 'ship-show-done' },
        ]}
      />
      {shown.length === 0 ? (
        <EmptyState
          icon="check"
          title={show === 'left' ? 'Every step is done' : 'Nothing is done yet'}
          body={show === 'left' ? 'Uploading it is yours to do, in the stores themselves.' : undefined}
        />
      ) : (
        <Card>
          {shown.map((it) => (
            <Row
              key={it.id}
              title={it.title}
              subtitle={it.detail}
              trailing={
                <>
                  {it.id === next && <Tag tone="brand">Next</Tag>}
                  {done.has(it.id) ? (
                    <Tag tone="ok" icon="check">
                      Done
                    </Tag>
                  ) : (
                    <Button
                      size="sm"
                      kind={it.id === next ? 'main' : 'plain'}
                      title="Opens a new chat in this project with the question ready to send"
                      aria-label={`${it.id === next ? 'Do it with me' : 'Help me'}: ${it.title}`}
                      onClick={() => onHelp(helpWords(it, kind))}
                      testId={`ship-help-${it.id}`}
                    >
                      {it.id === next ? 'Do it with me' : 'Help me'}
                    </Button>
                  )}
                  <Switch
                    checked={done.has(it.id)}
                    onChange={() => toggle(it.id)}
                    label={`${it.title} is done`}
                    testId={`ship-${it.id}`}
                  />
                </>
              }
            />
          ))}
        </Card>
      )}
    </Page>
  );
}
