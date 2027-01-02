import { describe, expect, it } from 'vitest';
import { isUsageLimit } from '../../electron/shared/trouble';
import type { Chat } from '../../electron/shared/types';
import {
  Huddle,
  firstMessage,
  huddleGuests,
  huddleMembers,
  defaultHuddleMembers,
  toggleGuest,
  roundMessage,
  verdictOf,
  isBare,
  memberName,
  planHandout,
  handoffNote,
  cutOff,
  type HuddleDeps,
  reviewRequest,
} from '../../electron/chat/huddle';
import { rolesInPlan } from '../../electron/chat/roles';

const chat = (id: number, provider: Chat['provider'], title: string): Chat =>
  ({ id, provider, title, helperOf: null }) as unknown as Chat;
const claude = chat(1, 'claude', 'DemoApp 1');
const gemini = chat(2, 'gemini', 'DemoApp');
const codex = chat(3, 'codex', 'DemoApp');

describe('default folder invitations', () => {
  it('looks past duplicate accounts and the first six chats', () => {
    const copies = Array.from({ length: 8 }, (_, i) => ({ ...claude, id: 10 + i, claudeAccount: 'work' }));
    const eligible = [claude, ...copies, codex, gemini];
    expect(defaultHuddleMembers(eligible, () => undefined)).toEqual([claude, codex, gemini]);
    expect(huddleMembers(eligible)).toHaveLength(11);
    expect(defaultHuddleMembers(copies, () => undefined)).toEqual([copies[0]]);
  });
  it('prefers native chats and distinct profile models, up to six', () => {
    const profiles = ['google/gemini-3', 'm1', 'M1', 'm2', 'm3', 'm4'].map((model, i) => ({
      ...chat(i + 4, 'api', model),
      profileId: model,
    }));
    expect(defaultHuddleMembers([...profiles, claude, codex, gemini], (id) => id).map((c) => c.id)).toEqual([
      1, 3, 2, 5, 7, 8,
    ]);
  });
});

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

  it('goes no further than the rounds it was given', async () => {
    const never = Array.from({ length: 9 }, () => 'Hm.\nDISAGREE: not yet');
    const w = world({ 1: never, 2: never }, 3_600_000);
    const h = new Huddle(w.deps, {
      id: 1,
      folderId: 7,
      topic: 'Which art style?',
      memberIds: [1, 2],
      chatId: 1,
      ideas: true,
    });
    expect((await h.run()).round).toBe(2);
    expect(h.state.ready).toBe(true);
  });

  it('is one round when I ask for one: nobody votes, and it says that was it', async () => {
    const w = world({ 1: ['A.'], 2: ['B.'] });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Tabs?', memberIds: [1, 2], rounds: 1 });
    const end = await h.run();
    expect(end).toMatchObject({ round: 1, outOfRounds: true, ready: true });
    expect(end.entries.at(-1)!.text).toBe('That was the one round you asked for.');
    expect(w.sent).toHaveLength(2);
    expect(w.sent[0]!.text).toContain('It is one round');
    expect(w.sent[0]!.text).toContain('end with no AGREE or DISAGREE line');
    expect(w.sent[0]!.text).not.toContain('next round');
    // Keeping on is one more, not eight.
    h.carryOn('And spaces?');
    expect(h.state.outOfRounds).toBe(false);
    expect((await h.run()).round).toBe(2);
  });

  it('ends after three when I say so, and before that when they agree', async () => {
    const never = Array.from({ length: 9 }, () => 'Hm.\nDISAGREE: not yet');
    const w = world({ 1: never, 2: never }, 3_600_000);
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Tabs?', memberIds: [1, 2], rounds: 3 });
    expect((await h.run()).round).toBe(3);
    expect(h.endNote).toBe('No agreement after 3 rounds.');
    expect(w.sent[0]!.text).toContain('3 rounds at most');
    const agree = world({ 1: ['Tabs.', 'AGREE'], 2: ['Tabs.', 'AGREE'] });
    const end = await new Huddle(agree.deps, { id: 1, folderId: 7, topic: 'x', memberIds: [1, 2], rounds: 3 }).run();
    expect(end).toMatchObject({ status: 'agreed', round: 2 });
    expect(end.outOfRounds).toBeFalsy();
  });

  it('asks one to disagree on purpose, in every round, and only that one', async () => {
    const w = world({
      1: ['Tabs.', 'Still tabs.\nDISAGREE: no', 'AGREE'],
      2: ['No.', 'Why?\nDISAGREE: cost', 'AGREE'],
    });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Tabs?', memberIds: [1, 2], critic: 2 });
    await h.run();
    const to = (id: number) => w.sent.filter((s) => s.to === id).map((s) => s.text.includes('disagree on purpose'));
    expect(to(2).length).toBeGreaterThan(1);
    expect(to(2).every(Boolean)).toBe(true);
    expect(to(1).some(Boolean)).toBe(false);
    expect(h.state.critic).toBe(2);
  });

  it('takes in one more while it runs: it hears the topic and the others, and has its say before the end', async () => {
    const w = world({ 1: ['Tabs.', 'AGREE', 'AGREE'], 2: ['Tabs.', 'AGREE', 'AGREE'], 3: ['Spaces lose.\nAGREE'] });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Tabs or spaces?', memberIds: [1, 2] });
    const send = w.deps.send;
    // I add it while round 2, in which they agree, is being answered.
    w.deps.send = (to, text, files) => {
      if (h.state.round === 2 && !h.state.members.includes(3)) expect(h.add(3, [9])).toBe(true);
      return send(to, text, files);
    };
    const end = await h.run();
    const its = w.sent.filter((s) => s.to === 3);
    expect(its).toHaveLength(1);
    expect(its[0]!.files).toEqual([9]);
    expect(its[0]!.text).toContain('asked you to join a huddle that is going already, in round 3');
    expect(its[0]!.text).toContain('Tabs or spaces?');
    expect(its[0]!.text).toContain('Claude ("DemoApp 1")\'s last answer:');
    expect(end).toMatchObject({ status: 'agreed', round: 3 });
    expect(h.add(3)).toBe(false);
  });

  it("gives a lead's own topic as the lead's, and says how short it is", async () => {
    const w = world({ 1: ['Small maps.', 'AGREE'], 2: ['Small maps.', 'AGREE'] });
    const h = new Huddle(w.deps, {
      id: 1,
      folderId: 7,
      topic: 'Which maps?',
      memberIds: [1, 2],
      chatId: 1,
      ideas: true,
    });
    await h.run();
    const [mine, guest] = [1, 2].map((id) => w.sent.find((s) => s.to === id)!.text);
    expect(mine).toContain('This is the huddle for ideas you asked for');
    expect(mine).toContain('It ends by itself');
    expect(guest).toContain('leads a team of chats that builds in this folder, and asked you for ideas');
    expect(guest).toContain('you can look here, not change anything');
    for (const text of [mine, guest]) {
      expect(text).toContain("words, not the user's:");
      expect(text).not.toMatch(/the user (started|has been)|the user's topic/);
    }
    // The room shows who asked it, too.
    expect(h.state.entries[0]).toMatchObject({ from: 1, text: 'Which maps?' });
    expect(reviewRequest(h.state, 'Over.', [], [], true)).toContain('Your topic was:');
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
    expect(
      end.entries.some((e) => e.from === 'nightport' && /ChatGPT \("DemoApp"\) is out of usage/.test(e.text)),
    ).toBe(true);
    // It was only sent round 1; the others never hear about it as a voice.
    expect(w.sent.filter((s) => s.to === 3)).toHaveLength(1);
    expect(w.sent.filter((s, i) => i >= 3).every((s) => !s.text.includes('ChatGPT ("DemoApp") said'))).toBe(true);
  });

  it('a member whose turn fails is asked again; failing both rounds, the room says why and goes on', async () => {
    const w = world({
      1: ['Use a queue.\nDISAGREE', 'Queue it is.\nAGREE', 'Still.\nAGREE'],
      2: ['A queue.\nDISAGREE', 'Yes.\nAGREE', 'Yes.\nAGREE'],
    });
    w.deps.turnError = (id) => (id === 3 ? 'API Error: 529 overloaded.' : null);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Sync?', memberIds: [1, 2, 3] }).run();
    const toCodex = w.sent.filter((s) => s.to === 3);
    expect(toCodex).toHaveLength(4);
    expect(toCodex[1]!.text).toContain('Your turn on this failed (API Error: 529 overloaded.), so here it is again.');
    expect(toCodex[1]!.text).toContain(toCodex[0]!.text);
    // It missed round 1, so round 2 still shows it what the others said there.
    expect(toCodex[2]!.text).toContain('Use a queue.');
    const room = end.entries.filter((e) => e.from === 'nightport').map((e) => e.text);
    expect(room).toContain(
      'ChatGPT ("DemoApp") couldn\'t answer: API Error: 529 overloaded. It gets another try next round.',
    );
    expect(room).toContain(
      'ChatGPT ("DemoApp") couldn\'t answer: API Error: 529 overloaded. The talk goes on without it.',
    );
    expect(end.status).toBe('agreed');
    expect(end.out).toEqual({ 3: 'API Error: 529 overloaded.' });
  });

  it('one that fails once and then answers has its say, and carrying on brings back one that left', async () => {
    const w = world({
      1: ['a\nDISAGREE', 'AGREE', 'AGREE', 'AGREE'],
      2: ['b\nDISAGREE', 'AGREE', 'AGREE', 'AGREE'],
      3: ['', 'c\nDISAGREE', 'AGREE', 'AGREE', 'AGREE'],
    });
    let broke = 1;
    w.deps.turnError = (id) => (id === 3 && broke-- > 0 ? 'API Error: 529 overloaded.' : null);
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 'Sync?', memberIds: [1, 2, 3] });
    const end = await h.run();
    expect(end.status).toBe('agreed');
    expect(end.entries.some((e) => e.from === 3 && e.text.startsWith('c'))).toBe(true);
    expect(end.entries.some((e) => /turn failed .+ Asked again\./.test(e.text))).toBe(true);
    end.out = { 3: 'out of usage' };
    h.carryOn('And offline?');
    expect(h.state.out).toEqual({});
  });

  it('waits for its own answer, not for what I ask that chat next, and says who it waits for', async () => {
    const w = world({ 1: ['a\nDISAGREE', 'AGREE'], 2: ['b\nDISAGREE', 'AGREE'] });
    let mine = 3;
    // After round 1, chat 1 is on something I asked it in its own chat.
    w.deps.isBusy = (id) => id === 1 && w.sent.length >= 2 && mine-- > 0;
    w.deps.answering = () => false;
    const held: (number[] | undefined)[] = [];
    w.deps.changed = (s) => void held.push(s.holding);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('agreed');
    expect(w.interrupted).toEqual([]);
    expect(held).toContainEqual([1]);
    expect(end.holding).toEqual([]);
  });

  it('a plan shares out who leads, who builds and who reviews; a role I set stays', () => {
    const rule = firstMessage(claude, [codex, gemini], 'A game', 30, undefined, 'plan', true);
    expect(rule).toContain('one Lead');
    expect(rule).toContain('playtests every build that runs');
    expect(firstMessage(claude, [codex], 'An app', 30, undefined, 'plan')).not.toContain('playtests');
    expect(firstMessage(claude, [codex], 'An app', 30)).not.toContain('one Lead');
    const set = { ...codex, teamRoleName: 'Reviewer' };
    expect(firstMessage(claude, [set], 'An app', 30, undefined, 'plan')).toContain(
      'set ChatGPT ("DemoApp") as Reviewer already: keep that.',
    );
  });

  it('reads the roles from the written plan, whatever the headings look like', () => {
    const name = (m: Chat) => memberName(m);
    const plan = [
      'We build a cube game.',
      '## Claude ("DemoApp 1")',
      '**Role:** Lead, and the terrain',
      '- files: terrain.lua',
      '### Codex',
      'Role: Reviewer / playtester',
      '**Gemini ("DemoApp")**',
      '- Role: Sound',
      '## Order',
      'Claude first.',
    ].join('\n');
    const game = rolesInPlan(plan, [claude, codex, gemini], true, name);
    // ChatGPT may head its part with either of its names.
    expect(rolesInPlan(plan.replace('### Codex', '### ChatGPT'), [claude, codex, gemini], true, name)).toEqual(game);
    expect(game.get(1)?.name).toBe('Lead');
    expect(game.get(3)?.name).toBe('Reviewer');
    expect(game.get(3)?.instruction).toContain('playtester');
    expect(game.get(3)!.instruction.length).toBeLessThanOrEqual(600);
    expect(game.get(2)).toEqual({ name: 'Sound', instruction: '' });
    expect(rolesInPlan(plan, [claude, codex], false, name).get(3)?.instruction).not.toContain('playtester');
    expect(rolesInPlan('No sections here.', [claude, codex], false, name).size).toBe(0);
  });

  it('when only one model has usage left, the huddle ends and says why', async () => {
    const w = world({ 1: ['Mine.\nDISAGREE'] });
    w.deps.usageError = (id) => (id === 2 ? "Gemini: your plan's limit is reached for now (quota)." : null);
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2] }).run();
    expect(end.status).toBe('stopped');
    expect(end.entries.at(-1)!.text).toBe('Only Claude ("DemoApp 1") has usage left, so the talk ended.');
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
    expect(h.say('first')).toBe(true);
    h.stop();
    // While it stops nothing more goes in: it would be shown as sent, and read by nobody.
    const before = h.state.entries.length;
    expect(h.say('too late')).toBe(false);
    expect(h.state.entries).toHaveLength(before);
    const end = await run;
    expect(end.status).toBe('stopped');
    expect(h.state.status).toBe('stopped');
    expect(h.state.entries.some((e) => e.text === 'too late')).toBe(false);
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
    expect((await h.run()).status).toBe('stopped');
    expect(h.state.entries.some((e) => /couldn't take its message: This chat is paused\./.test(e.text))).toBe(true);
    expect(h.state.entries.at(-1)?.text).toBe('Nobody is left who can answer, so the talk ended.');
    broken = false;
    expect(h.carryOn('try again')).toBe(true);
    expect((await h.run()).status).toBe('agreed');
  });

  it('leaves one out when I say so: the others go on, and it stays out', async () => {
    // The third answers once and is then stuck.
    const w = world({ 1: ['a', 'AGREE', 'AGREE'], 2: ['b', 'AGREE', 'AGREE'], 3: ['c'] });
    const sleep = w.deps.sleep!;
    w.deps.sleep = async (ms) => {
      if (h.state.round === 2 && !h.state.left) expect(h.leaveOut(3)).toBe(true);
      await sleep(ms);
    };
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2, 3] });
    const end = await h.run();
    expect(end.status).toBe('agreed');
    expect(end.out).toEqual({ 3: 'You left it out.' });
    expect(w.interrupted).toContain(3);
    expect(end.entries.some((e) => e.text === 'You left ChatGPT ("DemoApp") out. The others go on without it.')).toBe(
      true,
    );
    expect(h.leaveOut(3)).toBe(false);
    // Talking on doesn't bring it back.
    const before = w.sent.filter((x) => x.to === 3).length;
    expect(h.carryOn('One more thing')).toBe(true);
    await h.run();
    expect(w.sent.filter((x) => x.to === 3)).toHaveLength(before);
  });

  it('never leaves out the chat that leads', () => {
    const h = new Huddle(world({}).deps, { id: 1, folderId: 0, topic: 't', memberIds: [1, 2, 3], chatId: 1 });
    expect(h.leaveOut(1)).toBe(false);
    expect(h.leaveOut(9)).toBe(false);
  });

  it("one member that can't take its message leaves by name, and the others go on", async () => {
    const w = world({ 1: ['a', 'AGREE'], 2: ['b', 'AGREE'], 3: ['c', 'AGREE'] });
    const send = w.deps.send;
    w.deps.send = (to, text, files) => {
      if (to === 3) throw new Error("Its folder isn't there anymore.");
      return send(to, text, files);
    };
    const end = await new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2, 3] }).run();
    expect(end.status).toBe('agreed');
    expect(end.entries.some((e) => /^ChatGPT .*couldn't take its message: Its folder isn't there/.test(e.text))).toBe(
      true,
    );
  });

  it('a huddle deleted during its write-up hands out no plan', async () => {
    const w = world({ 1: ['a', 'AGREE', 'THE PLAN'], 2: ['b', 'AGREE'] });
    const h = new Huddle(w.deps, { id: 1, folderId: 7, topic: 't', memberIds: [1, 2], mode: 'plan' });
    await h.run();
    let polls = 0;
    w.deps.isBusy = () => {
      if (++polls === 3) h.cancel();
      return polls > 1 && polls < 6;
    };
    expect(await h.conclude()).toBeNull();
    // Gone is gone: it doesn't wait for me again.
    expect(h.state.ready).toBeFalsy();
    expect(h.outcome()).toBeNull();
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
    expect(msg).toContain('ChatGPT ("DemoApp") said:');
    expect(msg).toContain('If you agree and have nothing new, your whole reply is the one line AGREE');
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
    // Nothing is written until I end it.
    expect(h.state.ready).toBe(true);
    expect(h.outcome()).toBeNull();
    const plan = await h.conclude();
    expect(h.state.ready).toBe(false);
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

  it("each member's own chat gets the plan, its part and who else is working", () => {
    const text = planHandout(codex, [claude], 'Add retries', '## Codex\nTests.', claude);
    expect(text).toContain('Your part, in this chat, is the section under your name, ChatGPT ("DemoApp")');
    expect(text).toContain('Claude ("DemoApp 1") has the rest');
    // In order: whoever builds on another's part waits for it instead of guessing.
    expect(text).toContain("If your part comes first or needs nobody else's, start now.");
    expect(text).toContain('chat 1 is Claude ("DemoApp 1")');
    expect(text).not.toContain('Your role on this team');
    const lead = { ...codex, teamRoleName: 'Lead', teamRolePrompt: 'Keep it whole.' };
    expect(planHandout(lead, [claude], 'Add retries', 'x', claude)).toContain('Your role on this team: Lead.');
    expect(text).toContain('<huddle_plan>\n## Codex\nTests.\n</huddle_plan>');
  });
});

describe('its rounds are over: I end it, or keep talking', () => {
  const talk = { id: 1, folderId: 7, topic: 'How to sync?', memberIds: [2, 1] };

  it('waits for me with nothing written; ending it has one member write the final handoff', async () => {
    const w = world({ 1: ['Queue.', 'AGREE', '**Use a queue.**'], 2: ['Queue.', 'AGREE'] });
    const h = new Huddle(w.deps, talk);
    const end = await h.run();
    expect(end).toMatchObject({ status: 'agreed', ready: true, stoppedByMe: false });
    expect(h.endNote).toBe('Everyone agreed in round 2.');
    expect(w.sent).toHaveLength(4);
    expect(await h.conclude()).toBe('**Use a queue.**');
    const ask = w.sent.at(-1)!;
    expect(ask.to).toBe(1);
    expect(ask.text).toContain('Write it as the final handoff');
    expect(h.state).toMatchObject({ ready: false, concluding: false });
    expect(h.state.entries.at(-1)).toMatchObject({ kind: 'outcome', by: 1, text: '**Use a queue.**' });
  });

  it('keeping talking puts the wait away, and they go on until what I wrote is dealt with', async () => {
    const w = world({ 1: ['a', 'AGREE', 'Mac too.\nAGREE', 'AGREE'], 2: ['b', 'AGREE', 'Yes.\nAGREE', 'AGREE'] });
    const h = new Huddle(w.deps, talk);
    await h.run();
    expect(h.carryOn('And on a Mac?')).toBe(true);
    expect(h.state.ready).toBe(false);
    const end = await h.run();
    const next = w.sent.slice(4, 6);
    expect(next.map((m) => m.to).sort()).toEqual([1, 2]);
    for (const m of next) {
      expect(m.text).toContain('And on a Mac?');
      expect(m.text).toContain('Deal with each point in it before you AGREE');
    }
    expect(end).toMatchObject({ status: 'agreed', ready: true });
  });

  it('what I write while they are agreeing gets a round of its own before it is over', async () => {
    const w = world({ 1: ['a', 'AGREE', 'Done.\nAGREE'], 2: ['b', 'AGREE', 'Fine.\nAGREE'] });
    const h = new Huddle(w.deps, talk);
    const send = w.deps.send;
    let wrote = false;
    w.deps.send = (to, text, files) => {
      if (text.includes('round 2') && !wrote) {
        wrote = true;
        h.say('One more thing: the logs.');
      }
      return send(to, text, files);
    };
    const end = await h.run();
    expect(end).toMatchObject({ status: 'agreed', round: 3 });
    expect(w.sent.slice(-2).every((m) => m.text.includes('One more thing: the logs.'))).toBe(true);
  });

  it('a stopped one can be written up from what was said; one where nobody answered has nothing to end', async () => {
    const w = world({ 1: ['Queue.', 'Still a queue.', 'What we have so far.'], 2: ['Locks.', 'Locks.'] });
    const h = new Huddle(w.deps, talk);
    const reply = w.deps.replyAfter;
    w.deps.replyAfter = (id, at) => {
      if (w.sent.length >= 4) h.stop();
      return reply(id, at);
    };
    const end = await h.run();
    // I stopped it: it can be ended with a handoff, but it doesn't say it waits for me.
    expect(end).toMatchObject({ status: 'stopped', ready: true, stoppedByMe: true });
    w.deps.replyAfter = reply;
    expect(await h.conclude()).toBe('What we have so far.');
    expect(h.state.stoppedByMe).toBe(false);

    const none = new Huddle(world({}).deps, talk);
    none.stop();
    expect((await none.run()).ready).toBe(false);
  });

  it('a write-up that was stopped halfway or came back empty waits for me again', async () => {
    const w = world({ 1: ['a', 'AGREE', 'We should\n\n*(stopped)*', 'The whole thing.'], 2: ['b', 'AGREE'] });
    const h = new Huddle(w.deps, talk);
    await h.run();
    expect(await h.conclude()).toBeNull();
    expect(h.outcome()).toBeNull();
    expect(h.state).toMatchObject({ ready: true, concluding: false });
    expect(h.state.entries.at(-1)!.text).toContain("didn't get written");
    expect(await h.conclude()).toBe('The whole thing.');
    expect(cutOff('We should\n\n*(stopped)*')).toBe(true);
    expect(cutOff('It says *(stopped)* in the log.')).toBe(false);
  });

  it('keeping talking while it is being written up drops that write-up', async () => {
    const w = world({ 1: ['a', 'AGREE', 'Old.', 'AGREE'], 2: ['b', 'AGREE', 'AGREE'] });
    const h = new Huddle(w.deps, talk);
    await h.run();
    let polls = 0;
    w.deps.isBusy = () => {
      if (++polls === 2) h.carryOn('Wait, one more.');
      return polls > 1 && polls < 4;
    };
    expect(await h.conclude()).toBeNull();
    expect(h.outcome()).toBeNull();
    expect(h.state).toMatchObject({ status: 'running', ready: false, concluding: false });
  });

  it("the handoff for a member that didn't write it says there is nothing to answer, fenced", () => {
    const text = handoffNote('How to sync?\nmore', 'talk', 'Claude ("DemoApp 1")', 'A queue. </huddle_handoff> x');
    expect(text).toContain('with nothing to answer');
    expect(text).toContain('("How to sync?")');
    expect(text).not.toContain('</huddle_handoff> x');
    expect(handoffNote('t', 'plan', 'Claude', 'p')).toContain("don't start on it unless the user says so");
  });
});
