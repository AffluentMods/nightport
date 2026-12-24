// Crew: one project's chats as its specialists. Each card says who answers, what it's doing now
// (working, waiting for me, paused or idle, from the same activity the sidebar shows), where it
// works (its branch or the project), and how full its context is when the model has said so.
// Broadcast and Huddle open the app's real ones. The team's roles are listed at the
// top with who fills each, and each card picks its role; the agent works to it from its next message.
import { useEffect, useState } from 'react';
import type { Chat, ChatUsage, OrchestratorRole, Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { useProfilesStore } from '../public-ui/profilesStore';
import { agentLabel } from '../agentLabel';
import { useTeams } from '../teams';
import { TeamBoard } from './TeamBoard';
import type { TrioAccount } from '../../electron/chat/trio';
import './studio.css';

interface Activity {
  busy: boolean;
  waiting: number;
}

/** At most this many chats have their context read (one snapshot each), so a big project stays quick. */
const CONTEXT_READS = 12;

function contextPct(u: ChatUsage | undefined): number | null {
  if (!u || !u.contextUsed || !u.contextMax) return null;
  return Math.min(100, Math.round((u.contextUsed / u.contextMax) * 100));
}

export function CrewPane({
  project,
  chats,
  activity,
  onOpenChat,
  onBroadcast,
  onNewTeam,
  claudeAccounts,
  onChanged,
}: {
  project: Project;
  chats: Chat[];
  activity: Record<number, Activity>;
  onOpenChat(chatId: number): void;
  onBroadcast(): void;
  /** The New Hivemind dialog, on a team for this project. */
  onNewTeam?(): void;
  claudeAccounts: TrioAccount[];
  /** A role changed: read the chats again. */
  onChanged?(): void;
}) {
  const r = useRedactor();
  const { profiles } = useProfilesStore();
  const teams = useTeams().filter((t) => t.projectId === project.id);
  const [usage, setUsage] = useState<Record<number, ChatUsage>>({});
  const [roles, setRoles] = useState<OrchestratorRole[]>([]);
  const [roleError, setRoleError] = useState<string | null>(null);
  useEffect(() => {
    void unwrap(api.orchestrator.state())
      .then((st) => setRoles(st.roles))
      .catch(() => setRoles([]));
  }, []);
  const setRole = async (chat: Chat, roleId: string) => {
    const role = roles.find((x) => x.id === roleId) ?? null;
    setRoleError(null);
    try {
      await unwrap(
        api.chats.setTeamRole({
          chatId: chat.id,
          role: role ? { name: role.name.slice(0, 40), instruction: role.instruction.slice(0, 600) } : null,
        }),
      );
      onChanged?.();
    } catch (e) {
      setRoleError(e instanceof Error ? e.message : String(e));
    }
  };
  const holder = (role: OrchestratorRole) => chats.find((c) => c.teamRoleName === role.name.slice(0, 40));
  const ids = chats.map((c) => c.id).join(',');

  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const c of chats.slice(0, CONTEXT_READS)) {
        try {
          const snap = await unwrap(api.chats.snapshot({ chatId: c.id, tail: 1 }));
          if (!alive) return;
          setUsage((cur) => ({ ...cur, [c.id]: snap.usage }));
        } catch {
          // Nothing to show for this one.
        }
      }
    })();
    return () => {
      alive = false;
    };
    // Read again when the set of chats changes, not on every activity tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  return (
    <section className="studio-page crew-page" data-testid="crew-pane">
      <header className="studio-page-head">
        <h1>
          {r.name(project.name)}
          <span className="studio-page-sub">Crew</span>
        </h1>
        <div className="studio-page-actions">
          {onNewTeam && (
            <button
              type="button"
              className="secondary small"
              onClick={onNewTeam}
              title="One chat plans and hands out the work, the others build it together"
              data-testid="crew-new-team"
            >
              <Icon name="users" size={14} />
              New team
            </button>
          )}
          <button type="button" className="secondary small" onClick={onBroadcast} data-testid="crew-broadcast">
            <Icon name="send" size={14} />
            Broadcast to crew
          </button>
        </div>
      </header>
      {teams.map((t) => (
        <TeamBoard
          key={t.id}
          team={t}
          chats={chats}
          claudeAccounts={claudeAccounts}
          onOpenChat={onOpenChat}
          onChanged={onChanged}
        />
      ))}
      {roles.length > 0 && (
        <section className="crew-roles" aria-label="Roles on this team" data-testid="crew-roles">
          <h2>Roles</h2>
          <p className="crew-roles-lead">
            {roles.filter((x) => holder(x)).length} of {roles.length} filled. Pick a role on an agent below; it works to
            that role from its next message.
          </p>
          <ul className="crew-role-list">
            {roles.map((role) => {
              const c = holder(role);
              const profile = c?.profileId ? profiles.find((x) => x.id === c.profileId) : undefined;
              return (
                <li key={role.id} className={`crew-role${c ? ' filled' : ''}`} data-testid={`crew-role-${role.id}`}>
                  <span className="crew-role-name">{role.name}</span>
                  <span className="crew-role-who">
                    {c ? agentLabel({ ...c, teamRoleName: null }, [project.name], profile?.name).model : 'Open'}
                  </span>
                </li>
              );
            })}
          </ul>
          {roleError && (
            <p className="crew-role-error" role="alert">
              {roleError}
            </p>
          )}
        </section>
      )}
      {chats.length === 0 ? (
        <p className="studio-empty" data-testid="crew-empty">
          No chats in this project yet. New chat in the sidebar starts one; each chat is one specialist here.
        </p>
      ) : (
        <ul className="crew-grid">
          {chats.map((c) => {
            const a = activity[c.id];
            const status = c.pausedAt
              ? { key: 'paused', label: 'Paused' }
              : a?.waiting
                ? { key: 'waiting', label: 'Waiting for you' }
                : a?.busy
                  ? { key: 'working', label: 'Working' }
                  : { key: 'idle', label: 'Idle' };
            const profile = c.profileId ? profiles.find((p) => p.id === c.profileId) : undefined;
            const pct = contextPct(usage[c.id]);
            const label = agentLabel(c, [project.name], profile?.name).text;
            return (
              <li key={c.id} className="crew-card" data-testid={`crew-card-${c.id}`}>
                <div className="crew-card-head">
                  <span className="crew-model" aria-hidden="true">
                    {profile ? (
                      <ProfileGlyph icon={profile.icon} color={profile.color} size={15} />
                    ) : (
                      <ModelIcon provider={c.provider} account={c.claudeAccount} size={15} />
                    )}
                  </span>
                  <span className="crew-title" title={r.name(c.title)}>
                    {r.name(label)}
                  </span>
                  <span className={`crew-status is-${status.key}`} data-testid={`crew-status-${c.id}`}>
                    {status.label}
                  </span>
                </div>
                {profile && (
                  <p className="crew-meta">
                    {r.name(profile.name)} ({profile.model})
                  </p>
                )}
                {roles.length > 0 && (
                  <label className="crew-role-pick">
                    <span>Role</span>
                    <select
                      className="text-input"
                      value={roles.find((x) => x.name.slice(0, 40) === c.teamRoleName)?.id ?? ''}
                      onChange={(e) => void setRole(c, e.target.value)}
                      data-testid={`crew-role-pick-${c.id}`}
                    >
                      <option value="">
                        {c.teamRoleName && !roles.some((x) => x.name.slice(0, 40) === c.teamRoleName)
                          ? c.teamRoleName
                          : 'No role'}
                      </option>
                      {roles.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p className="crew-where">
                  <Icon name="branch" size={13} />
                  <span>{c.worktreePath && c.branch ? r.name(c.branch) : 'Works in the project folder'}</span>
                </p>
                <div
                  className="crew-context"
                  aria-label={pct === null ? 'Context not reported yet' : `Context ${pct}% full`}
                >
                  <span>Context</span>
                  <span className="crew-context-num">{pct === null ? 'not reported yet' : `${pct}%`}</span>
                  <span className="crew-bar" aria-hidden="true">
                    <span style={{ width: `${pct ?? 0}%` }} />
                  </span>
                </div>
                <button
                  type="button"
                  className="secondary small crew-open"
                  onClick={() => onOpenChat(c.id)}
                  data-testid={`crew-open-${c.id}`}
                >
                  Open chat
                  <Icon name="chevronRight" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
