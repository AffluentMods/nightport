import { useEffect, useRef, useState } from 'react';
import type { Chat, ChatPermissionMode, ExternalSession, Project, ProviderId } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { chatPageOf } from '../../chat/page';
import { useRedactor } from '../../recording';
import { FolderPromiseLine } from '../FolderPromise';
import { ChoiceCard } from '../../ui';
import { Icon, type IconName } from '../Icon';
import { changeDraft, chatDraftKey } from '../useDraft';
import { ProjectPickerPopover } from './ChatPopups';
import { activePermissionOption, aiDisplayName, aiPermissionSpec } from './aiPermissions';

const WAYS: readonly { id: string; icon: IconName; title: string; subtitle: string; prefix: string }[] = [
  {
    id: 'make',
    icon: 'sparkle',
    title: 'Make something new',
    subtitle: 'An app, a page, a small tool',
    prefix: 'Make me a ',
  },
  {
    id: 'change',
    icon: 'pencil',
    title: 'Change something I have',
    subtitle: 'Pick a folder, say what to change',
    prefix: 'In my folder, change ',
  },
  {
    id: 'fix',
    icon: 'search',
    title: 'Find out why it is broken',
    subtitle: 'Paste the error or describe it',
    prefix: 'This is broken: ',
  },
  {
    id: 'talk',
    icon: 'opinion',
    title: 'Talk it through first',
    subtitle: 'No files are touched',
    prefix: 'Do not change files yet. Help me think about ',
  },
];

/**
 * 2.0 New chat start surface (d-new): four plain-word ways to begin, a "Working in" project chip
 * opening Pick a project (d-pop-project), and a quiet note on what the chosen AI can do.
 */
export function NewChatStart({
  chat,
  project,
  cwd,
  simpleView = false,
  permissionMode,
  onChanged,
  onOpenChat,
  onError,
}: {
  chat: Chat;
  project: Project;
  cwd: string;
  /** Picking up a session of another program is in the full view. */
  simpleView?: boolean;
  permissionMode: ChatPermissionMode;
  onChanged(chat: Chat): void;
  onOpenChat(projectId: number, chatId: number): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [projects, setProjects] = useState<Project[]>([project]);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [sessions, setSessions] = useState<ExternalSession[] | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const projBtnRef = useRef<HTMLButtonElement>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const loadProjects = () =>
    unwrap(api.projects.list())
      .then(setProjects)
      .catch(() => undefined);

  useEffect(() => {
    void loadProjects();
  }, []);
  useEffect(() => setSessions(null), [chat.projectId]);

  const retarget = (input: { projectId?: number; provider?: ProviderId }) =>
    unwrap(api.chats.retarget({ chatId: chat.id, ...input }))
      .then(onChanged)
      .catch(report);

  const pickFolder = async () => {
    try {
      const dir = await unwrap(api.projects.pickFolder());
      if (!dir) return;
      const added = await unwrap(api.projects.add({ path: dir }));
      await loadProjects();
      await retarget({ projectId: added.id });
    } catch (e) {
      report(e);
    }
  };

  const selectNoProject = async () => {
    try {
      const gen = await unwrap(api.projects.general());
      await loadProjects();
      await retarget({ projectId: gen.id });
    } catch (e) {
      report(e);
    }
  };

  const pickWay = (prefix: string) => {
    changeDraft(chatDraftKey(chat.id), (was) => (was.trim() ? was : prefix));
    const box = chatPageOf(rootRef.current)?.querySelector<HTMLTextAreaElement>('[data-testid="composer"]');
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  };

  const currentProject = projects.find((p) => p.id === chat.projectId) ?? project;
  const projectLabel = currentProject.general ? 'No project' : r.name(currentProject.name);
  const spec = aiPermissionSpec(chat.provider);
  const perm = activePermissionOption(chat.provider, permissionMode);

  return (
    <div ref={rootRef} className="chat20-new" data-testid="new-chat-start">
      <h1 className="chat20-new-title">What do you want done?</h1>
      <p className="chat20-new-sub">Write it like you would to a person. Or begin with one of these.</p>
      <div className="chat20-new-grid" role="group" aria-label="Ways to begin">
        {WAYS.map((w) => (
          <ChoiceCard
            key={w.id}
            leading={
              <span className="chat20-starter-icon" aria-hidden="true">
                <Icon name={w.icon} size={17} />
              </span>
            }
            title={w.title}
            subtitle={w.subtitle}
            onClick={() => pickWay(w.prefix)}
            testId={`new-way-${w.id}`}
          />
        ))}
      </div>

      <div className="chat20-new-workin">
        <span>Working in</span>
        <span className="chat20-chip-wrap">
          <button
            ref={projBtnRef}
            type="button"
            className="chat20-chip"
            aria-haspopup="dialog"
            aria-expanded={projectMenuOpen}
            title={r.path(cwd)}
            onClick={() => setProjectMenuOpen((v) => !v)}
            data-testid="new-chat-project-chip"
          >
            <Icon name={currentProject.general ? 'opinion' : 'folder'} size={15} />
            <span className="chat20-chip-label">{projectLabel}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {projectMenuOpen && (
            <ProjectPickerPopover
              anchor={projBtnRef.current}
              projects={projects}
              currentProjectId={chat.projectId}
              onSelectProject={(id) => void retarget({ projectId: id })}
              onSelectNoProject={() => void selectNoProject()}
              onAddFolder={() => void pickFolder()}
              onClose={(giveBack) => {
                setProjectMenuOpen(false);
                if (giveBack) projBtnRef.current?.focus();
              }}
            />
          )}
        </span>
      </div>

      <p className="chat20-new-mode-note" data-testid="setup-mode">
        <strong>
          {aiDisplayName(chat.provider)} ({perm.label}):
        </strong>{' '}
        {perm.detail}. {spec.readOnly ? '' : 'Change this under the message box.'}
      </p>
      <FolderPromiseLine chatId={chat.id} of={`${chat.projectId} ${chat.provider} ${cwd}`} />

      {!simpleView && chat.provider === 'claude' && !chat.worktreePath && sessions === null && (
        <div className="chat20-new-advanced">
          <div>
            <button
              type="button"
              className="ghost small setup-import"
              onClick={() =>
                void unwrap(api.claude.sessions({ projectId: chat.projectId }))
                  .then(setSessions)
                  .catch(report)
              }
              data-testid="setup-import"
            >
              <Icon name="importIcon" size={14} />
              Pick up a Claude Code session from this folder
            </button>
          </div>
        </div>
      )}

      {sessions && (
        <ul className="setup-sessions" data-testid="setup-sessions">
          {sessions.length === 0 && <li className="hint">No other Claude Code sessions for this folder.</li>}
          {sessions.map((s) => (
            <li key={s.sessionId}>
              <button
                type="button"
                className="ghost small"
                title={`Last used ${new Date(s.lastModified).toLocaleString()}${s.gitBranch ? `, branch ${s.gitBranch}` : ''}`}
                onClick={() =>
                  void unwrap(api.claude.importSession({ projectId: chat.projectId, sessionId: s.sessionId }))
                    .then((imported) => onOpenChat(imported.projectId, imported.id))
                    .catch(report)
                }
              >
                <span className="label">{r.name(s.title)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
