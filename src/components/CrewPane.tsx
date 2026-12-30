// Crew: one project's chats as its specialists, a row each: who answers, what it's doing now
// (working, waiting for me, paused or idle, from the same activity the sidebar shows), where it
// works (its branch or the project), and how full its context is when the model has said so.
// Over them the team's roles, with who fills each; a row picks its role, and the agent works to it
// from its next message.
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
import './crew-pane.css';
import { Select } from './Select';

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
  lead = null,
  onSetLead,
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
  /** The chat that leads the project, picked here or by its team or workspace. */
  lead?: Chat | null;
  /** Which chat leads it (null: none I picked). */
  onSetLead?(chatId: number | null): void;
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
  /** The one that leads on top. */
  const listed = lead ? [...chats].sort((a, b) => Number(b.id === lead.id) - Number(a.id === lead.id)) : chats;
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
      <section className="crew-who" aria-labelledby="crew-who-head">
        <div className="crew-who-head">
          <h2 id="crew-who-head">Who is on it</h2>
        </div>
        {onSetLead && chats.length > 1 && (
          <div className={`crew-lead ${lead ? '' : 'is-open'}`} data-testid="crew-lead">
            <p>
              {lead ? (
                <>
                  <strong>{r.name(lead.title)}</strong> leads this project. The project's row in the sidebar opens it,
                  and it hears what the others finish.
                </>
              ) : (
                <>
                  <strong>No chat leads this project yet.</strong> Pick the one that knows it best with Make lead. The
                  project's row in the sidebar then opens it, and it hears what the others finish.
                </>
              )}
            </p>
          </div>
        )}
        {roleError && (
          <p className="crew-role-error" role="alert">
            {roleError}
          </p>
        )}
        {chats.length === 0 ? (
          <p className="studio-empty" data-testid="crew-empty">
            No chats in this project yet. Add agent in the sidebar starts one, and each chat is one specialist here.
          </p>
        ) : (
          <ul className="crew-list">
            {listed.map((c) => {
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
                <li key={c.id} className="crew-row" data-testid={`crew-card-${c.id}`}>
                  <span className="crew-model" aria-hidden="true">
                    {profile ? (
                      <ProfileGlyph icon={profile.icon} color={profile.color} size={18} />
                    ) : (
                      <ModelIcon provider={c.provider} account={c.claudeAccount} size={18} />
                    )}
                  </span>
                  <span className="crew-row-main">
                    <span className="crew-name">
                      <span className="crew-title" title={r.name(c.title)}>
                        {r.name(label)}
                      </span>
                      {lead?.id === c.id && chats.length > 1 && (
                        <span className="crew-tag" data-testid={`crew-leads-${c.id}`}>
                          Leads the project
                        </span>
                      )}
                    </span>
                    <span className="crew-meta">
                      <span className={`crew-status is-${status.key}`} data-testid={`crew-status-${c.id}`}>
                        {status.label}
                      </span>
                      {profile && (
                        <span>
                          {r.name(profile.name)} ({profile.model})
                        </span>
                      )}
                      <span>
                        {c.worktreePath && c.branch ? `Its own copy, ${r.name(c.branch)}` : 'In the project folder'}
                      </span>
                      {pct !== null && (
                        <span
                          className={pct >= 80 ? 'is-full' : ''}
                          title="How much of what it can keep in mind is used"
                        >
                          Context {pct}% full
                        </span>
                      )}
                    </span>
                  </span>
                  {roles.length > 0 && (
                    <Select
                      value={roles.find((x) => x.name.slice(0, 40) === c.teamRoleName)?.id ?? ''}
                      aria-label={`Role of ${r.name(label)}`}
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
                    </Select>
                  )}
                  {/* The place is kept on a row without the button, so the roles stand in one line. */}
                  {onSetLead && chats.length > 1 && (
                    <span className="crew-lead-slot">
                      {lead?.id === c.id && project.leadChatId === c.id && (
                        <button
                          type="button"
                          className="ghost small"
                          onClick={() => onSetLead(null)}
                          data-testid="crew-lead-clear"
                        >
                          Stop leading
                        </button>
                      )}
                      {lead?.id !== c.id && !c.helperOf && (
                        <button
                          type="button"
                          className={`${lead ? 'ghost' : 'secondary'} small`}
                          onClick={() => onSetLead(c.id)}
                          aria-label={`Make ${r.name(label)} lead the project`}
                          data-testid={`crew-make-lead-${c.id}`}
                        >
                          Make lead
                        </button>
                      )}
                    </span>
                  )}
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => onOpenChat(c.id)}
                    data-testid={`crew-open-${c.id}`}
                  >
                    Open chat
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {roles.length > 0 && chats.length > 0 && (
        <section className="crew-who crew-jobs" aria-labelledby="crew-jobs-head">
          <div className="crew-who-head">
            <h2 id="crew-jobs-head">Roles</h2>
            <p className="crew-roles-lead">
              {roles.filter((x) => holder(x)).length} of {roles.length} filled. Pick a role on a chat's row above: it
              works to it from its next message.
            </p>
          </div>
          <ul className="crew-role-list" aria-label="Roles on this team" data-testid="crew-roles">
            {roles.map((role) => {
              const c = holder(role);
              const profile = c?.profileId ? profiles.find((x) => x.id === c.profileId) : undefined;
              return (
                <li key={role.id} className={`crew-role${c ? ' filled' : ''}`} data-testid={`crew-role-${role.id}`}>
                  {c && <Icon name="check" size={13} />}
                  <span className="crew-role-name">{role.name}</span>
                  <span className="crew-role-who">
                    {c ? agentLabel({ ...c, teamRoleName: null }, [project.name], profile?.name).model : 'Open'}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
