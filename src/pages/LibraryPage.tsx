// The Library (d-library): one door to what they remember, skills, guides and the map, with one search over all four.
import { useState, type ReactNode } from 'react';
import type { GraphNode } from '../../electron/shared/types';
import { trustWords } from '../brain/knowledge-words';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { Button, Card, ChoiceCard, Page, SearchField, type IconName } from '../ui';
import { OpenRow } from './library/OpenRow';
import { useLibrarySearch, type LibraryFound } from './library/useLibrarySearch';
import './LibraryPage.css';

export interface LibraryPageProps {
  /** The project open in the shell: its guides answer. */
  projectId: number | null;
  /** All facts, or one of them. */
  onOpenMemory(factId?: number): void;
  /** All skills, or one of them. */
  onOpenSkills(name?: string): void;
  onOpenGuides(): void;
  onOpenGuide(id: string): void;
  onOpenMap(): void;
  /** A project, chat, note or file the map knows. */
  onOpenThing(node: GraphNode): void;
  /** The same words, in chats and notes. */
  onSearch(query: string): void;
}

/** What I searched for, kept while the app is open: Back from a result finds it again. */
let asked = '';

const THING: Record<GraphNode['type'], { icon: IconName; word: string }> = {
  project: { icon: 'folder', word: 'Project' },
  chat: { icon: 'opinion', word: 'Chat' },
  doc: { icon: 'file', word: 'File of a project' },
  note: { icon: 'notes', word: 'Note' },
  file: { icon: 'file', word: 'File' },
  memory: { icon: 'pin', word: 'Fact' },
  tag: { icon: 'pin', word: 'Tag' },
  folder: { icon: 'folder', word: 'Folder in the sidebar' },
};

function Group({
  title,
  total,
  shown,
  children,
  testId,
}: {
  title: string;
  total: number;
  shown: number;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section aria-label={title} data-testid={testId}>
      <h2 className="library-group">
        {title}
        {total > shown && <span className="library-more">{` the best ${shown} of ${total}`}</span>}
      </h2>
      <Card>
        <ul className="lib-rows">{children}</ul>
      </Card>
    </section>
  );
}

function Found({ found, ...props }: { found: LibraryFound } & LibraryPageProps) {
  const r = useRedactor();
  const { facts, skills, guides, things, missed } = found;
  const count = facts.list.length + skills.list.length + guides.list.length + things.list.length;
  return (
    <div className="library-found" data-testid="library-found" data-asked={found.asked}>
      <p className={count ? 'visually-hidden' : 'library-none'} role="status" data-testid="library-said">
        {count
          ? `${count} ${count === 1 ? 'result' : 'results'} for "${found.asked}"`
          : `Nothing in the Library matches "${found.asked}".`}
      </p>
      {facts.list.length > 0 && (
        <Group title="What they remember" total={facts.total} shown={facts.list.length} testId="library-found-memory">
          {facts.list.map((n) => (
            <OpenRow
              key={n.id}
              icon="notes"
              title={r.text(n.text)}
              sub={`${n.projectName ? r.name(n.projectName) : 'Every project'}${n.status === 'pending' ? '. Waits for your yes' : ''}`}
              onOpen={() => props.onOpenMemory(n.id)}
            />
          ))}
        </Group>
      )}
      {skills.list.length > 0 && (
        <Group title="Skills" total={skills.total} shown={skills.list.length} testId="library-found-skills">
          {skills.list.map((s) => (
            <OpenRow
              key={s.name}
              icon="sparkle"
              title={s.title}
              sub={s.description}
              onOpen={() => props.onOpenSkills(s.name)}
            />
          ))}
        </Group>
      )}
      {guides.list.length > 0 && (
        <Group
          title={guides.unsure ? 'Guides that only touch on it' : 'Guides'}
          total={guides.total}
          shown={guides.list.length}
          testId="library-found-guides"
        >
          {guides.list.map((g) => (
            <OpenRow
              key={g.id}
              icon="book"
              title={g.title}
              sub={`${g.summary} ${trustWords(g).text}`}
              onOpen={() => props.onOpenGuide(g.id)}
            />
          ))}
        </Group>
      )}
      {things.list.length > 0 && (
        <Group title="On the map" total={things.total} shown={things.list.length} testId="library-found-map">
          {things.list.map((n) => (
            <OpenRow
              key={n.id}
              icon={THING[n.type].icon}
              title={n.label}
              sub={n.path && n.path !== n.label ? `${THING[n.type].word}, ${n.path}` : THING[n.type].word}
              onOpen={() => props.onOpenThing(n)}
            />
          ))}
        </Group>
      )}
      {missed.length > 0 && (
        <p className="lib-line lib-warn" role="alert">
          Not searched, because it could not be read: {missed.join(', ')}.
        </p>
      )}
      <div className="library-wider">
        <p className="lib-line">
          {count ? 'Not what you meant? Search inside your chats and notes too.' : 'It may be inside a chat or a note.'}
          {isRemote && ' Guides are only on your computer.'}
        </p>
        <Button size="sm" icon="search" onClick={() => props.onSearch(found.asked)} testId="library-wider">
          Search chats and notes
        </Button>
      </div>
    </div>
  );
}

export function LibraryPage(props: LibraryPageProps) {
  const [query, setQueryState] = useState(asked);
  const setQuery = (q: string) => {
    asked = q;
    setQueryState(q);
  };
  const found = useLibrarySearch(query, props.projectId);
  /** The last answer stays while the next is read, so the page doesn't jump. */
  const [last, setLast] = useState<LibraryFound | null>(null);
  if (found && found !== last) setLast(found);
  const searching = query.trim() !== '';
  const shown = found ?? last;

  return (
    <Page title="Library" subtitle="What your AIs know, and what they can do." testId="library-page">
      <SearchField
        value={query}
        onChange={setQuery}
        label="Search the library"
        placeholder="Search everything here"
        testId="library-search"
      />
      {searching ? (
        <div aria-busy={!found}>
          {shown ? (
            <Found found={shown} {...props} />
          ) : (
            <p className="lib-empty" role="status">
              Searching...
            </p>
          )}
        </div>
      ) : (
        <div className="library-page-grid">
          <ChoiceCard
            icon="notes"
            title="What they remember"
            subtitle="Facts about you and your work"
            chevron
            onClick={() => props.onOpenMemory()}
            testId="library-memory"
          />
          <ChoiceCard
            icon="sparkle"
            title="Skills"
            subtitle="Ready-made ways to do a job well"
            chevron
            onClick={() => props.onOpenSkills()}
            testId="library-skills"
          />
          <ChoiceCard
            icon="book"
            title="Guides"
            subtitle="How to build, test and ship, with examples"
            chevron
            onClick={props.onOpenGuides}
            testId="library-guides"
          />
          <ChoiceCard
            icon="globe"
            title="Map of your work"
            subtitle="How projects, chats and files connect"
            chevron
            onClick={props.onOpenMap}
            testId="library-map"
          />
        </div>
      )}
    </Page>
  );
}
