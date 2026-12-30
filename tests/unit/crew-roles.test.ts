import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Huddle, firstMessage, type HuddleDeps } from '../../electron/chat/huddle';
import { formatTeamRole, normalizeTeamRole } from '../../electron/chat/roles';
import { CREW_ROLE_INSTRUCTION_MAX, CREW_ROLE_NAME_MAX } from '../../electron/shared/profiles';
import type { Chat } from '../../electron/shared/types';
import { bundledMigrations, migrate } from '../../electron/store/db';
import { Profiles } from '../../electron/store/profiles';
import { Store } from '../../electron/store/repo';
import { ChatManager } from '../../electron/chat/manager';
import { History } from '../../electron/store/history';
import { MessageQueue } from '../../electron/store/queue';
import type { Provider, ProviderSession, StartOptions } from '../../electron/providers/types';

function openDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, bundledMigrations());
  return db;
}

describe('crew roles and saved teams', () => {
  it('formats a team role with an explicit non-permission note and normalizes bounds', () => {
    expect(formatTeamRole(null, null)).toBe('');
    expect(formatTeamRole('  ', '  ')).toBe('');
    const formatted = formatTeamRole('Builder', 'Write Luau files in the repo.');
    expect(formatted).toContain('Your role on this team: Builder.');
    expect(formatted).toContain('Write Luau files in the repo.');
    expect(formatted).toContain('grants no extra permissions');

    expect(normalizeTeamRole({ name: '  ', instruction: '  ' })).toBeNull();
    const capped = normalizeTeamRole({
      name: 'A'.repeat(CREW_ROLE_NAME_MAX + 10),
      instruction: 'B'.repeat(CREW_ROLE_INSTRUCTION_MAX + 25),
    });
    expect(capped?.name.length).toBe(CREW_ROLE_NAME_MAX);
    expect(capped?.instruction.length).toBe(CREW_ROLE_INSTRUCTION_MAX);
  });

  it('persists crew member roles and optional lead, enforces limits, and cleans up on profile removal', () => {
    const db = openDb();
    const ps = new Profiles(db, 'private', () => false);
    const conn = ps.addConnection({ kind: 'ollama', label: 'Local', baseUrl: 'http://127.0.0.1:11434' });
    const p1 = ps.addProfile({
      name: 'Lead Model',
      connectionId: conn.id,
      model: 'm1',
      icon: 'asterisk',
      color: '#d97757',
      effort: null,
    });
    const p2 = ps.addProfile({
      name: 'Build Model',
      connectionId: conn.id,
      model: 'm2',
      icon: 'hexagon',
      color: '#10a37f',
      effort: null,
    });

    const saved = ps.saveCrew({
      name: 'Game Team',
      profileIds: [p1.id, p2.id],
      leadProfileId: p1.id,
      roles: {
        [p1.id]: { name: 'Lead', instruction: 'Split the work and summarize.' },
        [p2.id]: { name: 'Builder', instruction: 'Write the Luau scripts in git.' },
      },
    });
    expect(saved.leadProfileId).toBe(p1.id);
    expect(saved.roles?.[p1.id]).toEqual({ name: 'Lead', instruction: 'Split the work and summarize.' });
    expect(saved.roles?.[p2.id]).toEqual({ name: 'Builder', instruction: 'Write the Luau scripts in git.' });

    // Rejects instruction over 600 chars
    expect(() =>
      ps.saveCrew({
        id: saved.id,
        name: 'Game Team',
        profileIds: [p1.id, p2.id],
        roles: { [p1.id]: { name: 'Lead', instruction: 'x'.repeat(601) } },
      }),
    ).toThrow(/600/);

    // Rejects lead not in profileIds
    expect(() =>
      ps.saveCrew({
        id: saved.id,
        name: 'Game Team',
        profileIds: [p2.id],
        leadProfileId: p1.id,
      }),
    ).toThrow(/lead/i);

    // Removing the lead profile clears leadProfileId and strips its role entry
    ps.removeProfile(p1.id);
    const after = ps.listCrews().find((c) => c.id === saved.id)!;
    expect(after.profileIds).toEqual([p2.id]);
    expect(after.leadProfileId).toBeUndefined();
    expect(after.roles?.[p1.id]).toBeUndefined();
    expect(after.roles?.[p2.id]?.name).toBe('Builder');
  });

  it('delivers each member only its own role in a huddle first message', async () => {
    const builder = {
      id: 1,
      provider: 'claude',
      title: 'Alpha',
      helperOf: null,
      teamRoleName: 'Builder',
      teamRolePrompt: 'Write Luau files in src/ and run checks.',
    } as unknown as Chat;
    const reviewer = {
      id: 2,
      provider: 'codex',
      title: 'Beta',
      helperOf: null,
      teamRoleName: 'Reviewer',
      teamRolePrompt: 'Audit diffs for exploits and remote event validation.',
    } as unknown as Chat;

    const m1 = firstMessage(builder, [reviewer], 'Build Stack Market', 30);
    const m2 = firstMessage(reviewer, [builder], 'Build Stack Market', 30);
    expect(m1).toContain('Your role on this team: Builder.');
    expect(m1).toContain('Write Luau files in src/ and run checks.');
    expect(m1).not.toContain('Your role on this team: Reviewer');
    expect(m1).not.toContain('Audit diffs for exploits');

    expect(m2).toContain('Your role on this team: Reviewer.');
    expect(m2).toContain('Audit diffs for exploits and remote event validation.');
    expect(m2).not.toContain('Your role on this team: Builder');
    expect(m2).not.toContain('Write Luau files in src/');

    // Full huddle run checks the exact round-1 messages dispatched
    let t = 0;
    const sent: { to: number; text: string }[] = [];
    const deps: HuddleDeps = {
      getChat: (id) => (id === 1 ? builder : reviewer),
      isBusy: () => false,
      send: (to, text) => {
        sent.push({ to, text });
        return { id: sent.length, ord: sent.length * 10 };
      },
      replyAfter: () => 'Looks good.\nAGREE',
      interrupt: async () => undefined,
      changed: () => undefined,
      now: () => t,
      sleep: async (ms) => {
        t += Math.max(ms, 10_000);
      },
      limitMs: 300_000,
    };
    const end = await new Huddle(deps, { id: 9, folderId: 3, topic: 'Slice check', memberIds: [1, 2] }).run();
    expect(end.status).toBe('agreed');
    const firstToBuilder = sent.find((s) => s.to === 1)!;
    const firstToReviewer = sent.find((s) => s.to === 2)!;
    expect(firstToBuilder.text).toContain('Your role on this team: Builder.');
    expect(firstToBuilder.text).not.toContain('Audit diffs for exploits');
    expect(firstToReviewer.text).toContain('Your role on this team: Reviewer.');
    expect(firstToReviewer.text).not.toContain('Write Luau files in src/');
  });

  it('remembers team role on a chat outside a huddle and never widens permissions', () => {
    const db = openDb();
    const store = new Store(db);
    const project = store.addProject('/tmp/demo-game', 'Demo Game');
    const chat = store.createChat(project.id, 'Reviewer', 'claude', {
      teamRole: { name: 'Reviewer', instruction: 'Check diffs for exploits only.' },
    });
    expect(chat.teamRoleName).toBe('Reviewer');
    expect(chat.teamRolePrompt).toBe('Check diffs for exploits only.');
    // Explicitly restrict chat to default permission mode
    store.setChatOptions(chat.id, { permissionMode: 'default' });
    // Even if given a "Lead" or "Admin" role later, permissionMode stays untouched
    const updated = store.setChatTeamRole(chat.id, { name: 'Lead', instruction: 'Coordinate the team.' });
    expect(updated.permissionMode).toBe('default');
    expect(updated.teamRoleName).toBe('Lead');

    let captured: StartOptions | null = null;
    const fakeSession: ProviderSession = {
      alive: true,
      send: () => undefined,
      interrupt: async () => undefined,
      close: () => undefined,
      answerPermission: () => false,
      setModel: async () => undefined,
      setEffort: async () => undefined,
      setPermissionMode: async () => undefined,
      rewind: async () => ({ canRewind: false, filesChanged: [], insertions: 0, deletions: 0, error: null }),
    };
    const provider: Provider = {
      id: 'claude',
      start: (opts) => {
        captured = opts;
        return fakeSession;
      },
      models: async () => [],
    };
    const mgr = new ChatManager({
      store,
      history: new History(db),
      queue: new MessageQueue(db),
      providers: { claude: provider },
      log: { file: '', info: () => undefined, warn: () => undefined, error: () => undefined },
      denyRules: () => [],
      preamble: () => '',
      emit: () => undefined,
      notify: () => undefined,
      reviewDiff: async () => '',
    });
    mgr.send(chat.id, 'Hello');
    expect(captured).not.toBeNull();
    expect(captured!.teamRoleNote!({ tools: true, chats: true })).toContain('Your role on this team: Lead.');
    expect(captured!.teamRoleNote!({ tools: true, chats: true })).toContain('Coordinate the team.');
    expect(captured!.permissionMode).toBe('default');
  });
});
