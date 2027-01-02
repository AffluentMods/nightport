// Every chat of a project with what it is for: its role, what it does now, where it works, and which one leads.
import { useEffect, useState } from 'react';
import type { Chat, ChatUsage, OrchestratorRole } from '../../../electron/shared/types';
import { quietWords } from '../../../electron/shared/activity-words';
import { agentLabel } from '../../agentLabel';
import { api, unwrap } from '../../api';
import { useProfilesStore } from '../../public-ui/profilesStore';
import { useRedactor } from '../../recording';
import { Button, Card, Menu, Notice, Row, Select, Tag, type MenuItem } from '../../ui';
import { Face } from './Face';
import type { TeamWorkPageProps } from './TeamWorkPage';
import { aiName } from './names';
import { listed } from './talk-words';

/** At most this many chats have their context read (one snapshot each), so a big project stays quick. */
const CONTEXT_READS = 12;

const fullness = (u: ChatUsage | undefined): number | null =>
  u?.contextUsed && u.contextMax ? Math.min(100, Math.round((u.contextUsed / u.contextMax) * 100)) : null;

export function ProjectChats({
  project,
  chats,
  activity,
  lead,
  onSetLead,
  onOpenChat,
  onChanged,
}: Pick<TeamWorkPageProps, 'project' | 'chats' | 'activity' | 'lead' | 'onSetLead' | 'onOpenChat' | 'onChanged'>) {
  const rec = useRedactor();
  const { profileById } = useProfilesStore();
  const [usage, setUsage] = useState<Record<number, ChatUsage>>({});
  const [roles, setRoles] = useState<OrchestratorRole[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void unwrap(api.orchestrator.state())
      .then((st) => setRoles(st.roles))
      .catch(() => setRoles([]));
  }, []);
  // Read again when the set of chats changes, not on every step one takes.
  const ids = chats.map((c) => c.id).join(',');
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of ids.split(',').filter(Boolean).map(Number).slice(0, CONTEXT_READS)) {
        try {
          const snap = await unwrap(api.chats.snapshot({ chatId: id, tail: 1 }));
          if (!alive) return;
          setUsage((cur) => ({ ...cur, [id]: snap.usage }));
        } catch {
          // Nothing to show for this one.
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [ids]);
  const setRole = async (chat: Chat, roleId: string) => {
    const role = roles.find((x) => x.id === roleId) ?? null;
    setError(null);
    try {
      await unwrap(
        api.chats.setTeamRole({
          chatId: chat.id,
          role: role ? { name: role.name.slice(0, 40), instruction: role.instruction.slice(0, 600) } : null,
        }),
      );
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  if (!chats.length)
    return (
      <p className="tu-hint" data-testid="crew-empty">
        No chats in this project yet. New chat in the sidebar starts one.
      </p>
    );
  /** The one that leads on top. */
  const rows = lead ? [...chats].sort((a, b) => Number(b.id === lead.id) - Number(a.id === lead.id)) : chats;
  const nobody = roles.filter((role) => !chats.some((c) => c.teamRoleName === role.name.slice(0, 40)));
  const leadItems = (c: Chat): MenuItem[] => {
    if (!onSetLead || chats.length < 2) return [];
    if (lead?.id === c.id)
      return project.leadChatId === c.id
        ? [
            {
              id: 'stop',
              label: 'Stop leading the project',
              icon: 'x',
              testId: 'crew-lead-clear',
              run: () => onSetLead(null),
            },
          ]
        : [];
    return c.helperOf
      ? []
      : [
          {
            id: 'lead',
            label: 'Let it lead the project',
            icon: 'star',
            testId: `crew-make-lead-${c.id}`,
            run: () => onSetLead(c.id),
          },
        ];
  };
  return (
    <div className="work-folds">
      {onSetLead && chats.length > 1 && (
        <p className="tu-hint" data-testid="crew-lead">
          {lead
            ? `${rec.name(lead.title)} leads this project: the project's row in the sidebar opens it, and it hears what the others finish.`
            : 'No chat leads this project yet. The one you pick opens from the project in the sidebar, and hears what the others finish.'}
        </p>
      )}
      {error && <Notice tone="danger" message={error} onDismiss={() => setError(null)} />}
      <Card>
        {rows.map((c) => {
          const a = activity[c.id];
          const state = c.pausedAt
            ? 'Paused'
            : a?.waiting
              ? 'Waits for you'
              : a?.quiet
                ? quietWords(a.quiet)
                : a?.busy
                  ? 'Working'
                  : 'Nothing to do';
          const full = fullness(usage[c.id]);
          const label = rec.name(agentLabel(c, [project.name], aiName(c, profileById)).text.replace(' · ', ', '));
          const items = leadItems(c);
          const custom = c.teamRoleName && !roles.some((x) => x.name.slice(0, 40) === c.teamRoleName);
          return (
            <Row
              key={c.id}
              className="tu-choice"
              leading={<Face who={c} />}
              title={
                <>
                  {label}{' '}
                  {lead?.id === c.id && chats.length > 1 && <Tag testId={`crew-leads-${c.id}`}>Leads the project</Tag>}
                </>
              }
              subtitle={
                <>
                  <span data-testid={`crew-status-${c.id}`}>{state}</span>
                  {c.worktreePath && c.branch ? `. In its own copy, ${rec.name(c.branch)}` : '. In the project folder'}
                  {full !== null && `. Its memory is ${full}% full`}
                </>
              }
              trailing={
                <span className="work-side">
                  {roles.length > 0 && (
                    <Select
                      value={roles.find((x) => x.name.slice(0, 40) === c.teamRoleName)?.id ?? ''}
                      aria-label={`Role of ${label}`}
                      onChange={(e) => void setRole(c, e.target.value)}
                      data-testid={`crew-role-pick-${c.id}`}
                    >
                      <option value="">{custom ? c.teamRoleName : 'No role'}</option>
                      {roles.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </Select>
                  )}
                  <Button size="sm" onClick={() => onOpenChat(c.id)} testId={`crew-open-${c.id}`}>
                    Open chat
                  </Button>
                  {items.length > 0 && <Menu label={`More for ${label}`} items={items} testId={`crew-menu-${c.id}`} />}
                </span>
              }
              testId={`crew-card-${c.id}`}
            />
          );
        })}
      </Card>
      {roles.length > 0 && (
        <p className="tu-hint" data-testid="crew-roles">
          {nobody.length ? `Roles nobody has yet: ${listed(nobody.map((x) => x.name))}.` : 'Every role is taken.'} A
          chat works to its role from its next message.
        </p>
      )}
    </div>
  );
}
