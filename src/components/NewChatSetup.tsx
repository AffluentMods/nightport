import { useEffect, useRef, useState } from 'react';
import type { Chat, ExternalSession, Project, ProviderId } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useClaudeAccounts, useProviderAccounts } from '../claudeAccounts';
import { useRedactor } from '../recording';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Icon } from './Icon';

// A new chat, before its first message: who answers, and the folder it works in (any folder on
// this PC; git is used where the folder has it). Supports both subscription providers (private)
// and saved model profiles (public + private).

const OTHERS: { id: ProviderId; name: string }[] = [
  { id: 'codex', name: 'Codex (OpenAI)' },
  { id: 'gemini', name: 'Gemini (Google)' },
  { id: 'ollama', name: 'Ollama (local)' },
];

export function NewChatSetup({
  chat,
  cwd,
  onChanged,
  onOpenChat,
  onError,
}: {
  chat: Chat;
  cwd: string;
  /** The chat after a change; where it works may be another project now. */
  onChanged(chat: Chat): void;
  onOpenChat(projectId: number, chatId: number): void;
  onError(message: string): void;
}) {
  const accounts = useClaudeAccounts();
  const codexAccounts = useProviderAccounts().filter((a) => a.provider === 'codex');
  const r = useRedactor();
  const { profiles } = useProfilesStore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<ExternalSession[] | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const loadProjects = () =>
    unwrap(api.projects.list())
      .then(setProjects)
      .catch(() => undefined);
  useEffect(() => {
    void loadProjects();
  }, []);
  useEffect(() => setSessions(null), [chat.projectId]);

  const defaultAccount = accounts.find((a) => a.isDefault)?.id ?? null;
  const who =
    chat.provider === 'api' && chat.profileId
      ? `profile:${chat.profileId}`
      : chat.provider === 'claude' && accounts.length > 1
        ? `claude@${chat.claudeAccount ?? defaultAccount}`
        : chat.provider === 'codex' && codexAccounts.length > 1
          ? `codex@${chat.codexAccount ?? codexAccounts.find((a) => a.builtIn)?.id ?? ''}`
          : chat.provider;

  const retarget = (input: {
    projectId?: number;
    provider?: ProviderId;
    claudeAccount?: string | null;
    codexAccount?: string | null;
  }) =>
    unwrap(api.chats.retarget({ chatId: chat.id, ...input }))
      .then(onChanged)
      .catch(report);

  /** False once I've gone to another page: the chat this one turns into then doesn't take me off it. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const pickProfile = async (profileId: string) => {
    try {
      if (chat.provider === 'api') {
        const updated = await unwrap(api.chats.setProfile({ id: chat.id, profileId }));
        onChanged(updated);
      } else {
        const created = await unwrap(api.chats.create({ projectId: chat.projectId, profileId }));
        if (chat.listFolderId !== null) {
          await unwrap(api.chats.setListFolder({ chatId: created.id, folderId: chat.listFolderId }));
        }
        if (here.current) onOpenChat(created.projectId, created.id);
        // The fresh chat it replaces goes, so no empty "New chat" is left behind.
        await unwrap(api.chats.discardIfEmpty({ id: chat.id })).catch(() => undefined);
      }
    } catch (e) {
      report(e);
    }
  };

  const pickFolder = async () => {
    try {
      const dir = await unwrap(api.projects.pickFolder());
      if (!dir) return;
      const project = await unwrap(api.projects.add({ path: dir }));
      await loadProjects();
      await retarget({ projectId: project.id });
    } catch (e) {
      report(e);
    }
  };

  return (
    <div className="new-chat-setup" data-testid="new-chat-setup">
      <label className="setup-field">
        <span className="setup-label">Who answers</span>
        <select
          value={who}
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith('profile:')) void pickProfile(v.slice(8));
            else if (v.startsWith('claude@')) void retarget({ provider: 'claude', claudeAccount: v.slice(7) });
            else if (v.startsWith('codex@')) void retarget({ provider: 'codex', codexAccount: v.slice(6) });
            else void retarget({ provider: v as ProviderId });
          }}
          data-testid="setup-provider"
        >
          {profiles.length > 0 && (
            <optgroup label="Model profiles">
              {profiles.map((p) => (
                <option key={p.id} value={`profile:${p.id}`}>
                  {p.name} ({p.model})
                </option>
              ))}
            </optgroup>
          )}
          {chat.provider !== 'api' && (
            <optgroup label="Subscriptions & local">
              {accounts.length > 1 ? (
                accounts.map((a) => (
                  <option key={a.id} value={`claude@${a.id}`}>
                    Claude ({r.name(a.name)})
                  </option>
                ))
              ) : (
                <option value="claude">Claude (Anthropic)</option>
              )}
              {OTHERS.flatMap((o) =>
                o.id === 'codex' && codexAccounts.length > 1
                  ? codexAccounts.map((a) => (
                      <option key={a.id} value={`codex@${a.id}`}>
                        Codex ({r.name(a.name)})
                      </option>
                    ))
                  : [
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>,
                    ],
              )}
            </optgroup>
          )}
        </select>
      </label>
      <label className="setup-field">
        <span className="setup-label">Works in</span>
        <select
          value={String(chat.projectId)}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'pick') {
              e.target.value = String(chat.projectId);
              void pickFolder();
            } else void retarget({ projectId: Number(v) });
          }}
          title={r.path(cwd)}
          data-testid="setup-folder"
        >
          {projects.map((p) => (
            <option key={p.id} value={String(p.id)} title={r.path(p.path)}>
              {r.name(p.name)}
            </option>
          ))}
          <option value="pick">Choose a folder...</option>
        </select>
      </label>
      <p className="setup-path mono" title={r.path(cwd)}>
        {r.path(cwd)}
      </p>
      {chat.provider === 'claude' && sessions === null && (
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
                    .then((c) => onOpenChat(c.projectId, c.id))
                    .catch(report)
                }
                data-testid={`import-${s.sessionId}`}
              >
                {r.name(s.title)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
