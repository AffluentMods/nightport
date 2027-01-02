import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import {
  ASSISTANT_MODELS,
  AssistantError,
  ask,
  spentThisMonth,
  statusSnapshot,
  type AssistantClient,
  type LiveState,
} from '../../electron/brain/assistant';

let db: DatabaseSync;
let parser: number;
let review: number;
const MONTH = '2000-01-01 00:00:00';

beforeEach(() => {
  db = openDatabase(':memory:');
  const store = new Store(db);
  const history = new History(db);
  const p = store.addProject('C:\\code\\sky', 'Skylark');
  parser = store.createChat(p.id, 'Skylark 1', 'claude').id;
  review = store.createChat(p.id, 'Skylark', 'codex').id;
  history.addMessage({ chatId: parser, author: 'affluent', kind: 'text', text: 'Fix reconnect' });
  history.addMessage({
    chatId: parser,
    author: 'claude',
    kind: 'text',
    text: 'Reconnect now backs off exponentially.',
  });
  history.addMessage({ chatId: review, author: 'codex', kind: 'text', text: 'The backoff looks right.' });
});
afterEach(() => db.close());

const live = (over: Partial<LiveState> = {}): LiveState => ({
  isBusy: (id) => id === parser,
  waiting: () => [{ chatId: review, count: 2 }],
  huddles: () => [
    { folder: 'Skylark', round: 2, minutesLeft: 14, members: ['Skylark 1', 'Skylark'], status: 'running' },
  ],
  graphMap: () => 'Projects (1): Skylark',
  ...over,
});

/** A stand-in for the API: records what it was sent, answers with what it's told. */
function fake(reply: { text?: string; stop?: string; model?: string } = {}) {
  const sent: Parameters<AssistantClient['create']>[0][] = [];
  const client = (): AssistantClient => ({
    create: async (p) => {
      sent.push(p);
      return {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: reply.model ?? p.model,
        stop_reason: reply.stop ?? 'end_turn',
        content: [{ type: 'text', text: reply.text ?? 'Skylark 1 is fixing reconnect.' }],
        usage: { input_tokens: 2000, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      } as never;
    },
  });
  return { sent, client };
}

const base = { history: [], budget: { spent: 0, cap: null } };

describe("The Brain's assistant", () => {
  it('the snapshot says who is working, who is waiting, the huddles, the latest replies and the map', () => {
    const s = statusSnapshot(db, live());
    expect(s).toContain('Working right now (1):\n- "Skylark 1" (Claude, project Skylark)');
    expect(s).toContain('Waiting for the user\'s OK (1):\n- "Skylark" (ChatGPT, project Skylark): 2 request(s)');
    expect(s).toContain('folder Skylark: running, round 2, 14 min left');
    expect(s).toContain('"Reconnect now backs off exponentially."');
    expect(s).toContain('Projects (1): Skylark');
  });

  it('asks Haiku by default (Sonnet when picked), with the status in the question, and records the spend', async () => {
    const f = fake();
    const a = await ask({
      ...base,
      db,
      live: live(),
      key: 'sk-ant-x',
      client: f.client,
      question: 'What is going on?',
      model: 'haiku',
    });
    expect(f.sent[0]!.model).toBe(ASSISTANT_MODELS.haiku);
    expect(f.sent[0]!.sonnet).toBe(false);
    const last = f.sent[0]!.messages.at(-1)!;
    expect(String(last.content)).toContain('<nightport_status>');
    expect(String(last.content)).toMatch(/What is going on\?$/);
    expect(a.text).toBe('Skylark 1 is fixing reconnect.');
    // Haiku 5.5: $0.10 in and $0.50 out per million tokens.
    expect(a.costUsd).toBeCloseTo((2000 * 0.1 + 60 * 0.5) / 1e6, 10);
    expect(spentThisMonth(db, MONTH)).toBeCloseTo(a.costUsd, 10);
    const s = fake();
    await ask({ ...base, db, live: live(), key: 'k', client: s.client, question: 'q', model: 'sonnet' });
    expect(s.sent[0]).toMatchObject({ model: ASSISTANT_MODELS.sonnet, sonnet: true });
  });

  it('needs a key, stops at the cap, and says so on a refusal', async () => {
    await expect(ask({ ...base, db, live: live(), key: null, question: 'q', model: 'haiku' })).rejects.toThrow(
      AssistantError,
    );
    await expect(
      ask({
        ...base,
        db,
        live: live(),
        key: 'k',
        client: fake().client,
        question: 'q',
        model: 'haiku',
        budget: { spent: 5, cap: 5 },
      }),
    ).rejects.toThrow(/cap/);
    // What the Brain spent is in the total already: it isn't counted a second time against the cap.
    db.prepare(
      "INSERT INTO assistant_usage (model, input_tokens, output_tokens, cost_usd) VALUES ('x', 1, 1, 3)",
    ).run();
    const half = fake();
    const a = await ask({
      ...base,
      db,
      live: live(),
      key: 'k',
      client: half.client,
      question: 'q',
      model: 'haiku',
      budget: { spent: 3, cap: 5 },
    });
    expect(half.sent).toHaveLength(1);
    // What it says was spent is what the cap counts, all of it.
    expect(a.spentThisMonth).toBeCloseTo(3 + a.costUsd, 10);
    const r = await ask({
      ...base,
      db,
      live: live(),
      key: 'k',
      client: fake({ stop: 'refusal' }).client,
      question: 'q',
      model: 'haiku',
    });
    expect(r.text).toBe("I can't help with that one.");
  });

  it('keeps the last eight turns of the conversation', async () => {
    const f = fake();
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
      text: `t${i}`,
    }));
    await ask({ ...base, history, db, live: live(), key: 'k', client: f.client, question: 'q', model: 'haiku' });
    expect(f.sent[0]!.messages).toHaveLength(9);
    expect(f.sent[0]!.messages[0]!.content).toBe('t4');
  });
});
