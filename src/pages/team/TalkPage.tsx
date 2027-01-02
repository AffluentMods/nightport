// "Talk it over": the question and who joins, then the talk, then its answer, all on one page.
import { useState } from 'react';
import type { Chat, Project, ProjectFolder } from '../../../electron/shared/types';
import { LoadingState, Page } from '../../ui';
import { TalkLive } from './TalkLive';
import { TalkSetup } from './TalkSetup';
import { useTalk, type TalkStart } from './useTalk';
import './team.css';
import './talk.css';

export interface TalkPageProps {
  /** Where a new one starts; null for one from the list whose chat is not open here. */
  start: TalkStart | null;
  /** One that is there already. */
  talkId: number | null;
  projects: readonly Project[];
  chats: readonly Chat[];
  folders: readonly ProjectFolder[];
  /** `from`: where it was started, which can have changed on the page. */
  onStarted(id: number, lead: Chat | null, from: TalkStart | null): void;
  /** It went from going to over, was paused or was written up: the list says so at once. */
  onChanged(): void;
  onNew(): void;
  onOpenChat(chatId: number): void;
  onSearchAll?(): void;
  onConnect?(): void;
  onBack?(): void;
  onError(message: string): void;
}

export function TalkPage({
  start: from,
  talkId,
  projects,
  chats,
  folders,
  onStarted,
  onChanged,
  onNew,
  onOpenChat,
  onSearchAll,
  onConnect,
  onBack,
  onError,
}: TalkPageProps) {
  const [start, setStart] = useState(from);
  // The words stay when a chat is brought along: the box belongs to the page, not to who joins.
  const [draftKey] = useState(
    () =>
      `nightport:draft:huddle:${
        from?.kind === 'folder'
          ? `f${from.folder.id}`
          : from?.kind === 'chat'
            ? `c${from.chat.id}`
            : talkId
              ? `t${talkId}`
              : 'new'
      }`,
  );
  const t = useTalk({
    start,
    talkId,
    draftKey,
    onStarted: (id, lead) => onStarted(id, lead, start),
    onChanged,
    onOpenChat,
    onError,
  });

  if (t.state) return <TalkLive t={t} state={t.state} onNew={onNew} onSearchAll={onSearchAll} onBack={onBack} />;
  if (talkId !== null || !start)
    return (
      <Page title="Talk it over" testId="huddle" {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}>
        {t.asked ? <p>That talk is gone. They last until Nightport closes.</p> : <LoadingState />}
      </Page>
    );
  const projectId = start.kind === 'fresh' ? start.projectId : null;
  const bring = (value: string) => {
    const id = Number(value.slice(1));
    const chat = value.startsWith('c') ? chats.find((c) => c.id === id) : undefined;
    const folder = value.startsWith('f') ? folders.find((f) => f.id === id) : undefined;
    if (chat) setStart({ kind: 'chat', chat });
    else if (folder) setStart({ kind: 'folder', folder });
    else if (!value)
      setStart({
        kind: 'fresh',
        projectId: start.kind === 'chat' ? start.chat.projectId : projectId,
      });
  };
  return (
    <TalkSetup
      t={t}
      projects={projects}
      chats={chats}
      folders={folders}
      projectId={projectId}
      {...(start.kind === 'fresh' ? { onProject: (id) => setStart({ kind: 'fresh', projectId: id }) } : {})}
      bring={start.kind === 'chat' ? `c${start.chat.id}` : start.kind === 'folder' ? `f${start.folder.id}` : ''}
      onBring={bring}
      onConnect={onConnect}
      onBack={onBack}
    />
  );
}
