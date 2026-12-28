// Ship / Store: a release checklist for a Mobile app or Game / Steam project. Every item is one I
// tick myself; Nightport doesn't claim to have checked any of them. Kept per project on this PC.
import { useEffect, useState } from 'react';
import type { Project } from '../../electron/shared/types';
import type { ProjectProfileId } from '../../electron/shared/project-profiles';
import { useRedactor } from '../recording';
import './studio.css';

interface Item {
  id: string;
  title: string;
  detail: string;
}

const MOBILE: Item[] = [
  { id: 'icon', title: 'App icon', detail: 'Every size the stores ask for, and the Android adaptive layers.' },
  { id: 'shots', title: 'Store screenshots', detail: 'Phone and tablet sizes for both stores, from a real build.' },
  { id: 'listing', title: 'Store listing', detail: 'Name, short and full description, category, keywords.' },
  { id: 'privacy-url', title: 'Privacy policy', detail: 'A public page, linked from both store listings.' },
  {
    id: 'privacy-labels',
    title: 'Privacy answers',
    detail: "Apple's privacy labels and Google Play's data safety form match what the app collects.",
  },
  { id: 'manifest', title: 'iOS privacy manifest', detail: 'PrivacyInfo.xcprivacy with the required API reasons.' },
  { id: 'rating', title: 'Age rating', detail: 'The questionnaire done in both stores.' },
  { id: 'purchases', title: 'Purchases tested', detail: 'Buying, restoring and cancelling, in the sandbox.' },
  { id: 'device', title: 'Tried on real phones', detail: 'At least one Android and one iPhone, release build.' },
  { id: 'release', title: 'Signed release builds', detail: 'An AAB for Google Play and an IPA for App Store Connect.' },
];

const GAME: Item[] = [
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
  { id: 'saves', title: 'Saves and cloud saves', detail: 'A save survives quitting, updating and another PC.' },
  {
    id: 'build',
    title: 'Release build uploaded',
    detail: 'On the default branch, launched once from the store client.',
  },
  { id: 'notes', title: 'Release notes', detail: 'What changed, ready to post on launch day.' },
];

const helpWords = (it: Item, profile: ProjectProfileId) =>
  `Help me with one step before this ${profile === 'game' ? 'game goes on Steam' : 'app goes to the stores'}: ` +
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

/** How far a project's Ship / Store checklist is, for its Overview: the next item not done, too. */
export function shipProgress(
  projectId: number,
  profile: ProjectProfileId,
): { done: number; total: number; next: string | null } {
  const items = profile === 'game' ? GAME : MOBILE;
  const done = load(projectId);
  return {
    done: items.filter((i) => done.has(i.id)).length,
    total: items.length,
    next: items.find((i) => !done.has(i.id))?.title ?? null,
  };
}

type Show = 'all' | 'left' | 'done';

export function ShipPane({
  project,
  profile,
  onHelp,
}: {
  project: Project;
  profile: ProjectProfileId;
  /** A new chat in this project with these words waiting in its box: I read them and send. */
  onHelp(words: string): void;
}) {
  const [show, setShow] = useState<Show>('all');
  const r = useRedactor();
  const items = profile === 'game' ? GAME : MOBILE;
  const [done, setDone] = useState<Set<string>>(() => load(project.id));
  useEffect(() => setDone(load(project.id)), [project.id]);
  const toggle = (id: string) =>
    setDone((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(key(project.id), JSON.stringify([...next]));
      return next;
    });
  const count = items.filter((i) => done.has(i.id)).length;
  const shown = items.filter((i) => show === 'all' || done.has(i.id) === (show === 'done'));
  const pct = Math.round((count / items.length) * 100);
  return (
    <section className="studio-page ship-page" data-testid="ship-pane">
      <header className="studio-page-head">
        <h1>
          {r.name(project.name)}
          <span className="studio-page-sub">{profile === 'game' ? 'Ship to Steam' : 'Ship to the stores'}</span>
        </h1>
        <span className="ship-count" data-testid="ship-count">
          {count} of {items.length} done
        </span>
      </header>
      <div className="ship-progress" aria-label={`${pct}% of the checklist done`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="ship-bar">
        <p className="studio-note">You tick these yourself. Nightport checks and uploads nothing for you.</p>
        <div className="segmented" role="group" aria-label="Which steps">
          {(
            [
              ['all', `All (${items.length})`],
              ['left', `Left (${items.length - count})`],
              ['done', `Done (${count})`],
            ] as [Show, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={show === id}
              onClick={() => setShow(id)}
              data-testid={`ship-show-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 && (
        <p className="studio-note">{show === 'left' ? 'Every step is done.' : 'Nothing is done yet.'}</p>
      )}
      <ul className="ship-list">
        {shown.map((it) => (
          <li key={it.id} className={`ship-item${done.has(it.id) ? ' done' : ''}`}>
            <div className="ship-text">
              <span className="ship-title">{it.title}</span>
              <span className="ship-detail">{it.detail}</span>
            </div>
            {!done.has(it.id) && (
              <button
                type="button"
                className="secondary small"
                title="Opens a new chat in this project with the question ready to send"
                onClick={() => onHelp(helpWords(it, profile))}
                data-testid={`ship-help-${it.id}`}
              >
                Help with this
              </button>
            )}
            <input
              type="checkbox"
              className="switch"
              checked={done.has(it.id)}
              onChange={() => toggle(it.id)}
              aria-label={it.title}
              title={done.has(it.id) ? 'Done' : 'Not done yet'}
              data-testid={`ship-${it.id}`}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
