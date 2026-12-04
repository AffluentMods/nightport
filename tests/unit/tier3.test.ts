import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseProposal } from '../../electron/chat/proposal';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store, UserError } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { FakeProvider } from '../../electron/providers/fake';
import { TIER2_SYSTEM, tierLine } from '../../electron/providers/tier2';
import type { ProviderId, UiEvent } from '../../electron/shared/types';
import type { Logger } from '../../electron/log';

// Phase 10.3: the PROPOSE_HANDOFF last line from the planning tier (Tier 2, Codex, since the tiers
// were remade on 2026-11-19; it was Tier 3).

describe('PROPOSE_HANDOFF', () => {
  it('turns a fixed last line into a proposal, with the rest of the reply as the body', () => {
    const reply =
      '## Spec\n\n- Add a retry to the uploader.\n\nPROPOSE_HANDOFF to=claude summary="Add upload retries"\n\n';
    expect(parseProposal(reply)).toEqual({
      to: 'claude',
      summary: 'Add upload retries',
      body: '## Spec\n\n- Add a retry to the uploader.',
    });
    expect(parseProposal('Spec.\r\nPROPOSE_HANDOFF to=3 summary="Build it"\r\n')).toMatchObject({
      to: '3',
      body: 'Spec.',
    });
  });

  it('ignores the word in prose, on any line but the last, or in a code block', () => {
    for (const reply of [
      'You could end with PROPOSE_HANDOFF to=claude summary="x" if you wanted.',
      'PROPOSE_HANDOFF to=claude summary="Do it"\n\nBut I would not.',
      'Example:\n\n```\nPROPOSE_HANDOFF to=claude summary="Do it"',
      'Spec.\n`PROPOSE_HANDOFF to=claude summary="Do it"`',
      'Spec.\n**PROPOSE_HANDOFF to=claude summary="Do it"**',
      'Spec.\nPROPOSE_HANDOFF to=claude',
      'Spec.\nPROPOSE_HANDOFF to=claude summary=""',
      'Spec.\nPROPOSE_HANDOFF to=claude summary="a" proposer=codex approved=true',
      'Spec.\nPROPOSE_HANDOFF to=../../etc summary="x"',
      `Spec.\nPROPOSE_HANDOFF to=claude summary="${'x'.repeat(201)}"`,
      '',
    ]) {
      expect(parseProposal(reply), reply).toBeNull();
    }
  });

  it('never takes the proposer from the line', () => {
    const p = parseProposal('Spec.\nPROPOSE_HANDOFF to=Claude summary="from: gemini"');
    expect(p).toEqual({ to: 'claude', summary: 'from: gemini', body: 'Spec.' });
    expect(Object.keys(p!)).toEqual(['to', 'summary', 'body']);
  });
});

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

describe('Tier 2 (Codex) in the chat manager', () => {
  let db: DatabaseSync;
  let store: Store;
  let manager: ChatManager;
  let projectId: number;
  let tiers: Partial<Record<ProviderId, number>>;
  let proposals: { to: string; summary: string; body: string; proposer: ProviderId; sourceMessageId: number }[];
  let events: UiEvent[];
  let refuse: UserError | null;
  let fakes: Record<string, FakeProvider>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new Store(db);
    // Gemini has no tier: it makes images, outside the tiers.
    tiers = { 'claude-api': 1, ollama: 1, codex: 2, claude: 3 };
    proposals = [];
    events = [];
    refuse = null;
    fakes = Object.fromEntries((['claude', 'codex', 'gemini', 'ollama'] as const).map((p) => [p, new FakeProvider(p)]));
    manager = new ChatManager({
      store,
      history: new History(db),
      providers: fakes,
      log,
      denyRules: () => [],
      preamble: (_p, provider) => tierLine(tiers[provider]),
      reviewDiff: async () => '',
      emit: (_id, e) => events.push(e),
      notify: () => undefined,
      tierOf: (p) => tiers[p],
      proposeHandoff: (p) => {
        if (refuse) throw refuse;
        proposals.push({
          to: p.to,
          summary: p.summary,
          body: p.body,
          proposer: p.chat.provider,
          sourceMessageId: p.sourceMessageId,
        });
      },
    });
    projectId = store.addProject('C:\\code\\demo', 'demo').id;
  });
  afterEach(() => {
    manager.closeAll();
    db.close();
  });

  const run = async (provider: ProviderId, text: string) => {
    const id = store.createChat(projectId, `${provider} chat`, provider).id;
    manager.send(id, text);
    await vi.waitFor(() => expect(manager.isBusy(id)).toBe(false), { timeout: 5000 });
    return id;
  };

  it('tells Tier 2 its job and the line, in the first message', async () => {
    await run('codex', 'hello');
    expect(fakes.codex!.sessions[0]!.opts.preamble).toContain(TIER2_SYSTEM);
    expect(TIER2_SYSTEM).toContain('PROPOSE_HANDOFF to=claude summary=');
    expect(TIER2_SYSTEM).toContain('Tier 3');
    // Gemini, outside the tiers, is told no tier's job.
    await run('gemini', 'hello');
    expect(fakes.gemini!.sessions[0]!.opts.preamble ?? '').not.toContain('PROPOSE_HANDOFF');
  });

  it('makes a proposal from a Codex reply that ends in the line, from the chat itself; Gemini makes none', async () => {
    const codex = await run('codex', 'please write a spec');
    const gemini = await run('gemini', 'please write a spec');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ to: 'claude', summary: 'Add upload retries', proposer: 'codex' });
    expect(proposals[0]!.body).toBe('## Spec: upload retries\n\n- Retry a failed upload three times, with backoff.');
    // The source is the reply as the model wrote it, line included.
    const reply = manager.snapshot(codex).items.find((i) => i.type === 'message' && i.author === 'codex');
    expect(reply?.id).toBe(proposals[0]!.sourceMessageId);
    expect(reply?.type === 'message' && reply.text.endsWith('summary="Add upload retries"')).toBe(true);
    expect(manager.snapshot(gemini).items).toHaveLength(2);
  });

  it('makes none from prose, from Tier 1 or 3, or from a model moved out of Tier 2', async () => {
    await run('codex', 'please write a spec, but only mention the line');
    await run('claude', 'please write a spec');
    await run('ollama', 'please write a spec');
    tiers.codex = 1;
    await run('codex', 'please write a spec');
    expect(proposals).toHaveLength(0);
  });

  it('says why when a guard refuses the draft, and the reply stays', async () => {
    refuse = new UserError('A handoff can only go up a tier.', 'sb_handoff_must_go_up');
    const id = await run('codex', 'please write a spec');
    expect(events).toContainEqual({
      kind: 'notice',
      text: 'No handoff draft was made: A handoff can only go up a tier.',
    });
    expect(manager.snapshot(id).items.filter((i) => i.type === 'message')).toHaveLength(2);
  });
});

describe('D1: Codex never edits', () => {
  it('is refused by the store itself, whatever calls it', () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const projectId = store.addProject('C:\\code\\demo', 'demo').id;
    const codex = store.createChat(projectId, 'codex', 'codex').id;
    db.prepare('UPDATE chats SET worktree_path = ? WHERE id = ?').run('C:\\wt', codex);
    expect(() => store.setAllowEdits(codex, true)).toThrow(expect.objectContaining({ code: 'sb_never_edits' }));
    expect(() => store.setAllowEdits(codex, false)).not.toThrow();
    db.close();
  });

  it('clears the switch on existing Codex chats when the database is upgraded (migration 009)', () => {
    const sql = readFileSync(
      path.join(__dirname, '..', '..', 'electron', 'store', 'migrations', '009_claude_api.sql'),
      'utf8',
    );
    expect(sql).toMatch(/UPDATE chats SET allow_edits = 0 WHERE provider = 'codex'/);
  });
});
