import { describe, expect, it } from 'vitest';
import type { Chat } from '../../electron/shared/types';
import {
  Huddle,
  firstMessage,
  huddleGuests,
  huddleMembers,
  toggleGuest,
  roundMessage,
  verdictOf,
  isUsageLimit,
  isBare,
  planHandout,
  type HuddleDeps,
} from '../../electron/chat/huddle';

const chat = (id: number, provider: Chat['provider'], title: string): Chat =>
  ({ id, provider, title, helperOf: null }) as unknown as Chat;
const claude = chat(1, 'claude', 'DemoApp 1');
const gemini = chat(2, 'gemini', 'DemoApp');
const codex = chat(3, 'codex', 'DemoApp');

/** Members that answer by script: replies[chatId][round - 1]. Time moves 10 s per wait. */
function world(replies: Record<number, string[]>, limitMs = 300_000) {
  let t = 0;
  const sent: { to: number; text: string; files: number[] }[] = [];
  const counts: Record<number, number> = {};
  const interrupted: number[] = [];
  const deps: HuddleDeps = {
    getChat: (id) => [claude, gemini, codex].find((c) => c.id === id)!,
    isBusy: () => false,
    send: (to, text, files) => {
      sent.push({ to, text, files });
      counts[to] = (counts[to] ?? 0) + 1;
      return { id: sent.length, ord: sent.length * 10 };
    },
    replyAfter: (id) => replies[id]?.[(counts[id] ?? 1) - 1] ?? null,
    interrupt: async (id) => {
      interrupted.push(id);
    },
    changed: () => undefined,
    now: () => t,
    sleep: async (ms) => {
      t += Math.max(ms, 10_000);
    },
    limitMs,
  };
  return { deps, sent, interrupted };
}

describe('huddles', () => {
  it('reads AGREE and DISAGREE from the last line, past formatting', () => {
    expect(verdictOf('Fine by me.\n\n**AGREE**')).toBe('agree');
    expect(verdictOf('No.\nDISAGREE: keep the cache')).toBe('disagree');
    expect(verdictOf('I agree with most of it.\nLet us see.')).toBeNull();
  });

  it("runs rounds until everyone agrees, passing each one the others' answers", async () => {
    const w = world({
      1: ['Use a queue.\nDISAGREE: no locks', 'Queue, no locks.\nAGREE'],
      2: ['Locks are fine.\nDISAGREE: add locks', 'OK, no locks.\nAGREE'],
    });
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 'How to sync?', memberIds: [1, 2] }).run();
    expect(end.status).toBe('agreed');
    expect(end.round).toBe(2);
    expect(w.sent[0]!.text).toContain('From Nightport (management) → Claude:');
    expect(w.sent[0]!.text).toContain('How to sync?');
    // Round 2: Claude hears Gemini's round-1 answer, not its own.
    const r2claude = w.sent.find((s, i) => i >= 2 && s.to === 1)!;
    expect(r2claude.text).toContain('Gemini ("DemoApp") said:');
    expect(r2claude.text).toContain('Locks are fine.');
    expect(r2claude.text).not.toContain('Use a queue.');
    expect(end.entries.at(-1)!.text).toBe('Everyone agreed in round 2.');
  });

  it('a member out of usage leaves with a line saying so; the rest go on and can agree without it', async () => {
    const w = world({
      1: ['Use a queue.\nDISAGREE', 'Queue it is.\nAGREE'],
      2: ['Agreed on a queue.\nDISAGREE', 'Yes.\nAGREE'],
    });
    // Codex's first turn ends with its plan's limit reached.
    w.deps.usageError = (id) => (id === 3 ? "You've hit your usage limit. Try again at 3:40 PM." : null);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Sync?', memberIds: [1, 2, 3] }).run();
    expect(end.status).toBe('agreed');
    expect(end.out).toEqual({ 3: "You've hit your usage limit. Try again at 3:40 PM." });
    expect(end.entries.some((e) => e.from === 'nightport' && /Codex \("DemoApp"\) is out of usage/.test(e.text))).toBe(
      true,
    );
    // It was only sent round 1; the others never hear about it as a voice.
    expect(w.sent.filter((s) => s.to === 3)).toHaveLength(1);
    expect(w.sent.filter((s, i) => i >= 3).every((s) => !s.text.includes('Codex ("DemoApp") said'))).toBe(true);
  });

  it('when only one model has usage left, the huddle ends and says why', async () => {
    const w = world({ 1: ['Mine.\nDISAGREE'] });
    w.deps.usageError = (id) => (id === 2 ? "Gemini: your plan's limit is reached for now (quota)." : null);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('stopped');
    expect(end.entries.at(-1)!.text).toBe('Only Claude ("DemoApp 1") has usage left, so the huddle ended.');
  });

  it("knows a usage limit from the tools' own words, and not from other errors", () => {
    for (const e of [
      'Claude usage limit reached. Your limit will reset at 5pm.',
      "You've hit your usage limit.",
      "Gemini: your plan's limit is reached for now (RESOURCE_EXHAUSTED quota).",
      'Rate limit exceeded (429).',
      'Your credit balance is too low to access the Anthropic API.',
    ])
      expect(isUsageLimit(e)).toBe(true);
    for (const e of ['Gemini: stopped with an error.', 'Codex could not start: ENOENT', 'Timeout after 4290 ms'])
      expect(isUsageLimit(e)).toBe(false);
  });

  it('a wrong topic (2+2=5) is settled in round 2: they agree with each other that it is wrong', async () => {
    const w = world({
      1: ['No, 2+2 is 4.', 'We all say 4.\nAGREE'],
      2: ['That is false: 2+2=4.', 'Same: 4.\nAGREE'],
    });
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: '2+2=5', memberIds: [1, 2] }).run();
    expect(end.status).toBe('agreed');
    expect(end.round).toBe(2);
    // Round 1 asks for no vote and says a wrong topic is an answer, not a fight.
    expect(w.sent[0]!.text).toContain('no AGREE or DISAGREE line yet');
    expect(w.sent[0]!.text).toContain('false premise');
    // From round 2 the vote is about the others, not about my topic.
    expect(w.sent[2]!.text).toContain("about the others, not about the user's topic");
  });

  it('round 1 never ends it, even if everyone writes AGREE before reading the others', async () => {
    const w = world({ 1: ['AGREE', 'AGREE'], 2: ['AGREE', 'AGREE'] });
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('agreed');
    expect(end.round).toBe(2);
  });

  it('Pause holds it before the next round with the clock stopped; Resume carries on', async () => {
    const w = world({ 1: ['Hmm.', 'AGREE'], 2: ['Hmm.', 'AGREE'] });
    const sleep = w.deps.sleep!;
    let waits = 0;
    let sentWhilePaused = -1;
    w.deps.sleep = async (ms) => {
      waits++;
      if (waits === 1) h.pause(); // during round 1
      if (waits === 30) {
        // Long after the 5-minute limit would have passed: still paused, nothing new sent.
        sentWhilePaused = w.sent.length;
        h.resume();
      }
      await sleep(ms);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    const limit = h.state.endsAt;
    const end = await h.run();
    expect(sentWhilePaused).toBe(2); // round 1 only
    expect(end.status).toBe('agreed');
    expect(end.round).toBe(2);
    // The paused time was given back to the clock.
    expect(end.endsAt).toBeGreaterThan(limit);
    expect(end.entries.map((e) => e.text)).toEqual(
      expect.arrayContaining(['Paused by the user: no new round until Resume.', 'Resumed by the user.']),
    );
  });

  it('Stop while paused ends it', async () => {
    const w = world({ 1: ['Hmm.'], 2: ['Hmm.'] });
    const sleep = w.deps.sleep!;
    let waits = 0;
    w.deps.sleep = async (ms) => {
      waits++;
      if (waits === 1) h.pause();
      if (waits === 5) h.stop();
      await sleep(ms);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    const end = await h.run();
    expect(end.status).toBe('stopped');
    expect(end.paused).toBe(false);
    expect(w.sent.length).toBe(2);
  });

  it('stops at the time limit and never starts a round after it', async () => {
    const w = world({ 1: Array(9).fill('Hmm.\nDISAGREE: x'), 2: Array(9).fill('Hmm.\nDISAGREE: y') }, 25_000);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('timeout');
    expect(end.round).toBeLessThanOrEqual(3);
    expect(w.sent.length).toBe(end.round * 2);
  });

  it('in its last 5 minutes it can be given a fresh 30, and more rounds; not before', async () => {
    // Too early: 10 minutes left.
    const early = world({}, 10 * 60_000);
    expect(new Huddle(early.deps, { id: 2, folderId: 7, topic: 't', memberIds: [1, 2] }).extend()).toBe(false);

    // 2 minutes (inside the last 5): given more in round 7, it goes past the usual 8 rounds.
    const w = world({ 1: Array(30).fill('Hmm.\nDISAGREE: x'), 2: Array(30).fill('Hmm.\nDISAGREE: y') }, 2 * 60_000);
    const sleep = w.deps.sleep!;
    const tries: boolean[] = [];
    w.deps.sleep = async (ms) => {
      if (h.state.round === 7 && tries.length === 0) tries.push(h.extend());
      await sleep(ms);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    const end = await h.run();
    expect(tries).toEqual([true]);
    expect(end.entries.map((e) => e.text)).toContain('the user gave it another 2 minutes.');
    expect(end.round).toBeGreaterThan(8);
    expect(end.status).toBe('timeout');
    // Once it has ended, there is nothing to extend.
    expect(h.extend()).toBe(false);
  });

  it('a paused huddle can be extended, and the pause still does not count', () => {
    const w = world({}, 60_000);
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    h.pause();
    expect(h.extend()).toBe(true);
    expect(h.state.endsAt).toBe(60_000);
  });

  it('a member still answering long past the limit is interrupted', async () => {
    const w = world({}, 20_000);
    w.deps.isBusy = (id) => id === 2;
    w.deps.replyAfter = (id) => (id === 1 ? 'AGREE' : null);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('timeout');
    expect(w.interrupted).toEqual([2]);
  });

  it("time's up ends it even when a member's reply can't be stopped", async () => {
    const w = world({}, 20_000);
    w.deps.isBusy = (id) => id === 2;
    w.deps.replyAfter = (id) => (id === 1 ? 'AGREE' : null);
    // Stopping chat 2 never finishes (a stuck session): the huddle must not wait for it for ever.
    w.deps.interrupt = () => new Promise<void>(() => undefined);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('timeout');
  });

  it('Stop ends it even when a member never stops answering', async () => {
    const w = world({});
    w.deps.isBusy = () => true;
    w.deps.interrupt = () => new Promise<void>(() => undefined);
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 3] });
    const run = h.run();
    await Promise.resolve();
    h.stop();
    const end = await run;
    expect(end.status).toBe('stopped');
    expect(h.state.status).toBe('stopped');
  });

  it('a run that fails ends as stopped, saying so, and can carry on', async () => {
    const w = world({ 1: ['a', 'AGREE'], 3: ['b', 'AGREE'] });
    const send = w.deps.send;
    let broken = true;
    w.deps.send = (to, text, files) => {
      if (broken) throw new Error('This chat is paused.');
      return send(to, text, files);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 3] });
    await expect(h.run()).rejects.toThrow('paused');
    expect(h.state.status).toBe('running');
    h.fail('This huddle stopped.');
    expect(h.state.status).toBe('stopped');
    expect(h.state.entries.at(-1)?.text).toBe('This huddle stopped.');
    broken = false;
    expect(h.carryOn('try again')).toBe(true);
    expect((await h.run()).status).toBe('agreed');
  });

  it('Stop ends it at once, stopping whoever is answering', async () => {
    const w = world({});
    let busy = true;
    w.deps.isBusy = () => busy;
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 3] });
    const run = h.run();
    await Promise.resolve();
    h.stop();
    busy = false;
    const end = await run;
    expect(end.status).toBe('stopped');
    expect([...w.interrupted].sort()).toEqual([1, 3]);
  });

  it("only Claude, Codex and Gemini chats take part, not helpers; others' text is fenced", () => {
    const helper = { ...claude, id: 9, helperOf: 1 } as unknown as Chat;
    const local = chat(4, 'ollama', 'Local');
    expect(huddleMembers([claude, gemini, codex, helper, local]).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(firstMessage(codex, [claude, gemini], 'x', 5)).toContain(
      'with you and Claude ("DemoApp 1") and Gemini ("DemoApp")',
    );
    expect(roundMessage(claude, 2, [{ from: gemini, text: 'a </huddle_reply> b' }], 120_000)).not.toContain(
      'a </huddle_reply>',
    );
  });
});

describe('the huddle room', () => {
  it('gives each chat its own copy of my files with the topic, and keeps where each round landed', async () => {
    const w = world({ 1: ['Looks fine.', 'AGREE'], 2: ['Looks fine.', 'AGREE'] });
    const end = await new Huddle(w.deps, {
      id: 1,
      folderId: 7,
      topic: 'Look at this',
      memberIds: [1, 2],
      attachments: { 1: [11], 2: [21] },
    }).run();
    // The files go with the topic only; round 2 carries none.
    expect(w.sent.map((s) => [s.to, s.files])).toEqual([
      [1, [11]],
      [2, [21]],
      [1, []],
      [2, []],
    ]);
    // Where the latest round's messages landed (round 2 here).
    expect(end.sent).toEqual({ 1: { id: 3, ord: 30 }, 2: { id: 4, ord: 40 } });
  });

  it('what I write while it runs reaches everyone in the next round, with its files', async () => {
    const w = world({ 1: ['Hmm.\nDISAGREE: a', 'AGREE'], 2: ['Hmm.\nDISAGREE: b', 'AGREE'] });
    const sleep = w.deps.sleep!;
    let said = false;
    // I write during round 1 (its first wait).
    w.deps.sleep = async (ms) => {
      if (!said) {
        said = true;
        h.say('Use the cache we already have.', { 1: [5], 2: [6] });
      }
      await sleep(ms);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    const end = await h.run();
    expect(end.status).toBe('agreed');
    const round2 = w.sent.slice(2);
    expect(
      round2.every((s) => s.text.includes('the user says:') && s.text.includes('Use the cache we already have.')),
    ).toBe(true);
    expect(round2.map((s) => s.files)).toEqual([[5], [6]]);
    expect(end.entries.filter((e) => e.from === 'affluent').map((e) => e.text)).toEqual([
      't',
      'Use the cache we already have.',
    ]);
  });

  it('shows the earlier huddles of the room above a new one; the limit is 30 minutes', () => {
    const w = world({});
    const h = new Huddle(w.deps, {
      id: 2,
      folderId: 7,
      topic: 'Again',
      memberIds: [1, 2],
      history: [{ from: 'affluent', round: 0, text: 'Before', at: 0 }],
    });
    expect(h.state.entries.map((e) => e.text)).toEqual(['Before', 'Again']);
    expect(
      new Huddle({ ...w.deps, limitMs: undefined }, { id: 3, folderId: 7, topic: 'x', memberIds: [1, 2] }).state.endsAt,
    ).toBe(30 * 60_000);
  });
});

describe("a chat's huddle", () => {
  const accounts = [
    { id: 'default', name: 'Personal', isDefault: true },
    { id: 'work', name: 'Work', isDefault: false },
  ];
  const work = accounts[1]!;
  const on = (g: ReturnType<typeof huddleGuests>) => g.filter((x) => x.on).map((x) => x.key);

  it('a Claude chat, on either account, gets fresh Codex and Gemini and no other Claude', () => {
    for (const lead of [claude, { ...claude, claudeAccount: 'work' }]) {
      const g = huddleGuests(lead, accounts, work);
      expect(g.map((x) => x.key)).toEqual(['codex', 'gemini']);
      expect(on(g)).toEqual(['codex', 'gemini']);
    }
  });

  it('a Gemini or Codex chat gets the other one and Claude personal; Claude work is offered but off', () => {
    const g = huddleGuests(gemini, accounts, work);
    expect(g.map((x) => x.key)).toEqual(['codex', 'claude-personal', 'claude-work']);
    expect(on(g)).toEqual(['codex', 'claude-personal']);
    expect(g.find((x) => x.key === 'claude-work')).toMatchObject({ provider: 'claude', claudeAccount: 'work' });
    expect(g.find((x) => x.key === 'claude-personal')).toMatchObject({ claudeAccount: null });
    expect(huddleGuests(codex, accounts, work).map((x) => x.key)).toEqual(['gemini', 'claude-personal', 'claude-work']);
    // No work account: only personal.
    expect(huddleGuests(codex, accounts.slice(0, 1), null).map((x) => x.key)).toEqual(['gemini', 'claude-personal']);
  });

  it('turning Claude work on turns personal off (one Claude in all), and either can be left out', () => {
    let g = huddleGuests(gemini, accounts, work);
    g = toggleGuest(g, 'claude-work');
    expect(on(g)).toEqual(['codex', 'claude-work']);
    g = toggleGuest(g, 'claude-personal');
    expect(on(g)).toEqual(['codex', 'claude-personal']);
    g = toggleGuest(g, 'claude-personal');
    expect(on(g)).toEqual(['codex']);
    g = toggleGuest(g, 'codex');
    expect(on(g)).toEqual([]);
  });

  it('the chat itself is told it leads with its context; the fresh ones that it has it', () => {
    const lead = firstMessage(gemini, [codex], 'Ship it?', 20, gemini);
    expect(lead).toContain('You are the chat the user has been working in');
    const fresh = firstMessage(codex, [gemini], 'Ship it?', 20, gemini);
    expect(fresh).toContain('Gemini ("DemoApp") is the chat the user has been working in');
    expect(firstMessage(codex, [gemini], 'Ship it?', 20)).not.toContain('working in');
  });

  it('runs with the chat as a member and records it', async () => {
    const w = world({ 2: ['Yes.', 'Yes.\nAGREE'], 3: ['Yes.', 'Same.\nAGREE'] });
    const end = await new Huddle(w.deps, {
      id: 1,
      folderId: 0,
      chatId: 2,
      topic: 'Ship it?',
      memberIds: [2, 3],
    }).run();
    expect(end).toMatchObject({ status: 'agreed', chatId: 2, folderId: 0 });
    expect(w.sent[0]!.text).toContain('You are the chat the user has been working in');
    expect(w.sent[1]!.text).toContain('is the chat the user has been working in');
  });
});

describe('carry on', () => {
  it('an ended huddle picks back up: same members, my message and the last answers, a fresh clock', async () => {
    const w = world({
      1: ['Use a queue.', 'Queue.\nAGREE', 'Add retries too.\nAGREE'],
      2: ['A queue.', 'Queue.\nAGREE', 'Retries, yes.\nAGREE'],
    });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'How to sync?', memberIds: [1, 2] });
    const first = await h.run();
    expect(first).toMatchObject({ status: 'agreed', round: 2 });
    expect(h.carryOn('What about retries?')).toBe(true);
    expect(h.state.status).toBe('running');
    const end = await h.run();
    expect(end).toMatchObject({ status: 'agreed', round: 3 });
    // Round 3 went to the same chats, with my message and the other one's last answer.
    const third = w.sent.slice(-2);
    expect(third.map((m) => m.to)).toEqual([1, 2]);
    expect(third[0]!.text).toContain('round 3');
    expect(third[0]!.text).toContain('What about retries?');
    // Its last answer was only AGREE: one line, not the whole answer again.
    expect(third[0]!.text).toContain('Gemini ("DemoApp") agrees and has nothing new to add.');
    expect(third[0]!.text).not.toContain('started a huddle');
    // The room shows it all, one conversation.
    expect(end.entries.filter((e) => e.from === 'affluent').map((e) => e.text)).toEqual([
      'How to sync?',
      'What about retries?',
    ]);
    expect(end.entries.at(-1)!.text).toBe('Everyone agreed in round 3.');
  });

  it("can't carry on one that's still running, and a stopped one carries on too", async () => {
    const w = world({ 1: ['a', 'b', 'c\nAGREE'], 2: ['a', 'b', 'c\nAGREE'] });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'x', memberIds: [1, 2] });
    expect(h.carryOn('too soon')).toBe(false);
    h.stop();
    expect((await h.run()).status).toBe('stopped');
    expect(h.carryOn('again')).toBe(true);
    const end = await h.run();
    expect(end.status).not.toBe('stopped');
    expect(end.round).toBeGreaterThanOrEqual(1);
  });
});

describe('only what is new', () => {
  it('a reply that is only AGREE is a line, not a quote', () => {
    expect(isBare('AGREE')).toBe(true);
    expect(isBare('Fine.\n\n**AGREE**')).toBe(true);
    expect(isBare('The retry needs a cap of 3, or a stuck upload loops for ever.\nAGREE')).toBe(false);
    expect(isBare('DISAGREE: no locks')).toBe(false);
    const msg = roundMessage(
      claude,
      3,
      [
        { from: gemini, text: 'AGREE' },
        { from: codex, text: 'Cap retries at 3, or a stuck upload loops for ever.\nAGREE' },
      ],
      60_000,
    );
    expect(msg).toContain('Gemini ("DemoApp") agrees and has nothing new to add.');
    expect(msg).toContain('Codex ("DemoApp") said:');
    expect(msg).toContain('if you have nothing new, your whole reply is the one line AGREE');
  });

  it('a member that agreed gets no round with nothing new for it; one that disagreed hears back', async () => {
    // Round 2: Claude and Gemini just agree, Codex raises a point. Round 3: the two answer Codex's
    // point (Codex sat out: nothing new for it yet). Round 4: only Codex, who now agrees.
    const w = world({
      1: ['Use a queue.', 'AGREE', 'Fine with no locks.\nAGREE'],
      2: ['A queue.', 'AGREE', 'AGREE'],
      3: [
        'A queue, with locks.',
        'Locks are needed: two writers can race on the same row.\nDISAGREE: add locks',
        'AGREE',
      ],
    });
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Sync?', memberIds: [1, 2, 3] }).run();
    expect(end.status).toBe('agreed');
    expect(end.round).toBe(4);
    const turns = (round: number) =>
      end.entries.filter((e) => e.from === 'nightport' && e.round === round && e.to !== undefined).map((e) => e.to);
    expect(turns(2)).toEqual([1, 2, 3]);
    expect(turns(3)).toEqual([1, 2]);
    expect(turns(4)).toEqual([3]);
    // 9 messages, not 12.
    expect(w.sent).toHaveLength(9);
  });

  it('ends when nobody has anything new to answer, even without agreement', async () => {
    const w = world({
      1: ['Queue.', 'DISAGREE: queue'],
      2: ['Locks.', 'DISAGREE: locks'],
    });
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Sync?', memberIds: [1, 2] }).run();
    // Round 3 carries each one's round-2 point to the other; they answer nothing (none scripted),
    // so round 4 would have nothing new in it for anyone: it ends there, not after 8 rounds.
    expect(end.status).toBe('timeout');
    expect(end.round).toBe(3);
    expect(end.entries.at(-1)!.text).toBe("Nobody had anything new to add, and they didn't all agree.");
  });
});

describe('plan, then work', () => {
  it('tells everyone to plan only and split the work, every round', () => {
    const first = firstMessage(claude, [gemini], 'Add retries', 30, undefined, 'plan');
    expect(first).toContain('This huddle is for planning only.');
    expect(first).toContain("don't edit files, run builds or start the work");
    expect(first).toContain('who does which part');
    expect(roundMessage(claude, 2, [], 60_000, [], 'plan')).toContain('planning only');
    expect(firstMessage(claude, [gemini], 'Add retries', 30)).not.toContain('planning only');
    // Led by a chat: only that chat carries on afterwards.
    expect(firstMessage(gemini, [claude], 'Add retries', 30, claude, 'plan')).toContain(
      'only Claude ("DemoApp 1") carries on and does it',
    );
  });

  it("ends with one member (Claude) writing the plan up for the room, with each member's part", async () => {
    const w = world({
      1: ['Split it.', 'AGREE', '## Plan\nClaude: parser. Gemini: tests.'],
      2: ['Split it too.', 'AGREE'],
    });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Add retries', memberIds: [2, 1], mode: 'plan' });
    const end = await h.run();
    expect(end.status).toBe('agreed');
    const plan = await h.conclude(end.entries.at(-1)!.text);
    expect(plan).toBe('## Plan\nClaude: parser. Gemini: tests.');
    const ask = w.sent.at(-1)!;
    expect(ask.to).toBe(1);
    expect(ask.text).toContain('the huddle has ended: everyone agreed in round 2');
    expect(ask.text).toContain('a section headed with each member\'s name (Gemini ("DemoApp"), Claude ("DemoApp 1"))');
    expect(ask.text).toContain('Gemini ("DemoApp")\'s last answer:');
    expect(h.outcome()).toEqual({ by: 1, text: '## Plan\nClaude: parser. Gemini: tests.' });
    expect(h.state.entries.at(-1)).toMatchObject({ from: 'nightport', kind: 'outcome', by: 1 });
    expect(h.state.concluding).toBe(false);
  });

  it('a stopped huddle gets no write-up', async () => {
    const w = world({ 1: ['a'], 2: ['b'] });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] });
    h.stop();
    await h.run();
    expect(await h.conclude('Stopped.')).toBeNull();
  });

  it("each member's own chat gets the plan, its part and who else is working", () => {
    const text = planHandout(codex, [claude], 'Add retries', '## Codex\nTests.', claude);
    expect(text).toContain('Start on your part now, in this chat');
    expect(text).toContain('the section under your name, Codex ("DemoApp")');
    expect(text).toContain('Claude ("DemoApp 1") is working on theirs');
    expect(text).toContain('<huddle_plan>\n## Codex\nTests.\n</huddle_plan>');
  });
});
