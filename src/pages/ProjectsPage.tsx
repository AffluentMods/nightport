// Projects: every folder I added, the ones that need me first.
import { useEffect, useMemo, useState } from 'react';
import type { Chat, Project, ProjectFolderState } from '../../electron/shared/types';
import type { ChatActivity } from '../components/Sidebar';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { Button, Card, EmptyState, Page, Row, SearchField, StateMark, Tag } from '../ui';
import { ago, aiName, count, lastUsed } from './project/words';

/** From so many projects on there is a box to find one. */
const SEARCH_FROM = 9;

export interface ProjectsPageProps {
  projects: readonly Project[];
  chats: Readonly<Record<number, Chat[]>>;
  activity: Readonly<Record<number, ChatActivity>>;
  onOpenProject(projectId: number): void;
  /** Absent on the phone's page: the folders are on the computer. */
  onAddProject?(): void;
}

export function ProjectsPage({ projects, chats, activity, onOpenProject, onAddProject }: ProjectsPageProps) {
  const rec = useRedactor();
  const { profileById } = useProfilesStore();
  const [folders, setFolders] = useState<ReadonlyMap<number, ProjectFolderState>>(new Map());
  const [query, setQuery] = useState('');
  useEffect(() => {
    let alive = true;
    const look = () =>
      void unwrap(api.projects.folders())
        .then((all) => alive && setFolders(new Map(all.map((f) => [f.projectId, f]))))
        .catch(() => undefined);
    look();
    window.addEventListener('focus', look);
    return () => {
      alive = false;
      window.removeEventListener('focus', look);
    };
  }, [projects.length]);

  const rows = useMemo(
    () =>
      projects
        .filter((p) => !p.general)
        .map((project) => {
          const list = chats[project.id] ?? [];
          const waiting = list.filter((c) => (activity[c.id]?.waiting ?? 0) > 0);
          const working = list.filter(
            (c) => activity[c.id]?.busy && !activity[c.id]?.waiting && !activity[c.id]?.quiet,
          );
          const quiet = list.filter((c) => activity[c.id]?.quiet && !activity[c.id]?.waiting);
          const used = Math.max(0, ...list.map((c) => lastUsed(c) ?? 0));
          return { project, list, waiting, working, quiet, used };
        })
        .sort(
          (a, b) =>
            Number(b.waiting.length > 0) - Number(a.waiting.length > 0) ||
            Number(b.quiet.length > 0) - Number(a.quiet.length > 0) ||
            Number(b.working.length > 0) - Number(a.working.length > 0) ||
            b.used - a.used,
        ),
    [projects, chats, activity],
  );
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((x) => `${x.project.name}\n${x.project.path}`.toLowerCase().includes(q)) : rows;

  const add = (testId: string) =>
    onAddProject && (
      <Button kind="main" icon="plus" onClick={onAddProject} testId={testId}>
        Add a folder
      </Button>
    );
  const line = ({ project, list, waiting, working, quiet, used }: (typeof rows)[number]): string => {
    if (folders.get(project.id)?.state === 'gone') return "Its folder isn't there";
    if (waiting.length === 1 && !working.length && !quiet.length) {
      const c = waiting[0]!;
      return `${aiName(c, c.profileId ? profileById.get(c.profileId)?.name : null)} waits for your answer`;
    }
    if (waiting.length || working.length || quiet.length)
      return [
        quiet.length ? `${count(quiet.length, 'chat')} with nothing new for long` : null,
        working.length ? `${count(working.length, 'chat')} working` : null,
        waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'needs' : 'need'} you` : null,
      ]
        .filter(Boolean)
        .join(', ');
    if (!list.length) return 'No chats yet';
    return used
      ? `Nothing running. Last used ${ago(used)}`
      : `Nothing running. ${count(list.length, 'chat')}, not used yet`;
  };

  return (
    <Page
      title="Projects"
      subtitle={`A project is a folder on this computer.${rows.length ? '' : ' You have none yet.'}`}
      actions={rows.length > 0 && add('projects-add-folder')}
      testId="projects-page"
    >
      {rows.length === 0 ? (
        <EmptyState
          icon="folder"
          title="You do not need one to ask questions"
          body="Add one when an AI should work on your files."
          action={add('projects-add-folder')}
        />
      ) : (
        <>
          {rows.length >= SEARCH_FROM && (
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder={`Find one of your ${rows.length} projects`}
              label="Find a project"
              testId="projects-search"
            />
          )}
          {shown.length === 0 ? (
            <EmptyState
              icon="search"
              title="No project has that in its name"
              action={<Button onClick={() => setQuery('')}>Show all of them</Button>}
              testId="projects-no-match"
            />
          ) : (
            <Card>
              {shown.map((x) => (
                <Row
                  key={x.project.id}
                  icon="folder"
                  title={rec.name(x.project.name)}
                  subtitle={line(x)}
                  trailing={
                    x.waiting.length ? (
                      <StateMark state="waiting" label="Needs you" />
                    ) : x.quiet.length ? (
                      <StateMark state="silent" />
                    ) : x.working.length ? (
                      <StateMark state="working" label="Working" />
                    ) : folders.get(x.project.id)?.state === 'gone' ? (
                      <Tag tone="warn" icon="alert">
                        Folder missing
                      </Tag>
                    ) : undefined
                  }
                  chevron
                  onClick={() => onOpenProject(x.project.id)}
                  testId={`projects-row-${x.project.id}`}
                />
              ))}
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
