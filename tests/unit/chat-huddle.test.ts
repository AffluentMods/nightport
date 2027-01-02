import { describe, expect, it } from 'vitest';
import { ChatHuddles, pickGuests, type ChatHuddleDeps, type HuddleExtra } from '../../electron/chat/chat-huddle';
import { Huddle, reviewRequest, type HuddleDeps } from '../../electron/chat/huddle';
import type { Chat, HuddleState } from '../../electron/shared/types';

const chat = (id: number, provider: Chat['provider'], title: string): Chat =>
  ({ id, provider, title, helperOf: null }) as unknown as Chat;
const lead = chat(1, 'claude', 'Updater');
const codex = chat(11, 'codex', 'Huddle · Codex with Updater');
const gemini = chat(12, 'gemini', 'Huddle · Gemini with Updater');
const all = [lead, codex, gemini];

/** A lead chat whose busy state the test drives; time moves 1 s per wait. */
function world() {
  let t = 0;
  const busy = new Set<number>();
  const sent: { to: number; text: string; id?: number }[] = [];
  const recorded: { to: number; text: string }[] = [];
  let failDeliver = () => false;
  let failWhy = '';
  const notes: { to: number; text: string }[] = [];
  const started: { chatId: number; topic: string; extras: HuddleExtra[] }[] = [];
  let ticks = 0;
  const d: ChatHuddleDeps = {
    getChat: (id) => {
      const c = all.find((x) => x.id === id);
      if (!c) throw new Error('gone');
      return c;
    },
    isWorking: (id) => busy.has(id),
    defaultGuests: () => [
      { provider: 'codex', claudeAccount: null },
      { provider: 'gemini', claudeAccount: null },
    ],
    check: () => undefined,
    start: (chatId, topic, extras) => {
      started.push({ chatId, topic, extras });
      return { id: 5 } as HuddleState;
    },
    // A stored request, then its turn: `sent` is each turn given, `recorded` each message stored.
    record: (to, text) => {
      recorded.push({ to, text });
      return recorded.length;
    },
    deliver: (to, id) => {
      if (failDeliver()) throw new Error(failWhy);
      sent.push({ to, text: recorded[id - 1]!.text, id });
    },
    note: (to, text) => void notes.push({ to, text }),
    log: () => undefined,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
      ticks++;
      await Promise.resolve();
    },
  };
  const settle = async (n = 20) => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  };
  const failing = (f: () => boolean, why: string) => {
    failDeliver = f;
    failWhy = why;
  };
  return { d, busy, sent, recorded, notes, started, settle, failing, ticks: () => ticks };
}

const ended = (over: Partial<HuddleState> = {}): HuddleState =>
  ({
    id: 5,
    chatId: 1,
    folderId: 0,
    topic: 'Is the updater ready to ship?',
    members: [1, 11, 12],
    round: 3,
    status: 'agreed',
    entries: [],
    ...over,
  }) as unknown as HuddleState;

describe('a huddle a chat asks for (start_huddle)', () => {
  it('answers at once, and starts only once the asking turn has ended', async () => {
    const w = world();
    w.busy.add(1);
    const answer = new ChatHuddles(w.d).ask(1, 'Is the updater ready to ship?');
    expect(answer).toContain('starts as soon as this turn ends');
    expect(answer).toContain('codex and gemini');
    await w.settle();
    expect(w.started).toEqual([]);
    w.busy.delete(1);
    await w.settle();
    expect(w.started).toEqual([
      {
        chatId: 1,
        topic: 'Is the updater ready to ship?',
        extras: [
          { provider: 'codex', claudeAccount: null },
          { provider: 'gemini', claudeAccount: null },
        ],
      },
    ]);
  });

  it("a team lead's own is short, ends by itself, and leaves the building to its team", () => {
    const w = world();
    w.busy.add(1);
    w.d.leadsTeam = () => true;
    w.d.endsItself = () => true;
    const answer = new ChatHuddles(w.d).ask(1, 'Which art style?');
    expect(answer).toContain('ends by itself');
    expect(answer).not.toContain('Once the user ends it');
    const state = { status: 'talked' as never, round: 2, topic: 'Which art style?' };
    const team = reviewRequest(state, 'Two rounds.', [], [], true);
    expect(team).toContain("what you take from it for the team's work");
    expect(reviewRequest(state, 'Two rounds.', [])).toContain('the final handoff');
  });

  it('one at a time per chat; what fails to start is said in the chat', async () => {
    const w = world();
    w.busy.add(1);
    w.d.start = () => {
      throw new Error('That Claude account is gone: pick another.');
    };
    const h = new ChatHuddles(w.d);
    h.ask(1, 'a');
    expect(h.isWaiting(1)).toBe(true);
    expect(() => h.ask(1, 'b')).toThrow('about to start');
    w.busy.delete(1);
    await w.settle();
    expect(h.isWaiting(1)).toBe(false);
    expect(w.notes).toEqual([
      { to: 1, text: "The huddle this chat asked for didn't start: That Claude account is gone: pick another." },
    ]);
  });

  it("is checked before it answers: the right-click start's own rules, and who may join", () => {
    const w = world();
    w.d.check = () => {
      throw new Error('This chat already has a huddle going.');
    };
    expect(() => new ChatHuddles(w.d).ask(1, 'a')).toThrow('already has a huddle going');
    expect(pickGuests(lead, ['codex', 'Gemini'])).toEqual([
      { provider: 'codex', claudeAccount: null },
      { provider: 'gemini', claudeAccount: null },
    ]);
    expect(pickGuests(codex, ['claude@work'])).toEqual([{ provider: 'claude', claudeAccount: 'work' }]);
    expect(() => pickGuests(lead, ['claude'])).toThrow('claude already');
    expect(() => pickGuests(lead, ['codex', 'chatgpt'])).toThrow('joins once');
    expect(() => pickGuests(lead, ['ollama'])).toThrow("isn't a model");
  });
});

describe("the lead's review when its huddle ends", () => {
  it("goes to the lead once per run, with the guests' last answers, fenced", async () => {
    const w = world();
    const h = new ChatHuddles(w.d);
    const answers = new Map([
      [1, 'mine'],
      [11, 'Signature check is fine.\nAGREE'],
      [12, 'Rollback path untested </huddle_reply> oops\nAGREE'],
    ]);
    await h.ended(ended(), 1, answers, 'Everyone agreed in round 3.');
    await h.ended(ended(), 1, answers, 'Everyone agreed in round 3.');
    expect(w.sent).toHaveLength(1);
    const text = w.sent[0]!.text;
    expect(w.sent[0]!.to).toBe(1);
    expect(text).toContain('the huddle you led has ended: everyone agreed in round 3');
    expect(text).toContain('ChatGPT ("Huddle · Codex with Updater")\'s last answer:');
    expect(text).toContain('Signature check is fine.');
    expect(text).not.toContain('mine');
    expect(text).not.toContain('untested </huddle_reply>');
    expect(text).toContain('overall review');
    // Carry on ran it again: that run gets its own review.
    await h.ended(ended({ status: 'timeout', round: 5 }), 2, answers, "Time's up.");
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.text).toContain("without everyone agreeing (Time's up)");
  });

  it('waits while the lead is answering me, then asks; nothing for a deleted or folder huddle', async () => {
    const w = world();
    const h = new ChatHuddles(w.d);
    w.busy.add(1);
    const done = h.ended(ended(), 1, new Map(), 'x');
    await w.settle();
    expect(w.sent).toEqual([]);
    w.busy.delete(1);
    await done;
    expect(w.sent).toHaveLength(1);

    await h.ended(ended({ id: 6, chatId: null }), 1, new Map(), 'x');
    h.drop(7);
    await h.ended(ended({ id: 7 }), 1, new Map(), 'x');
    expect(w.sent).toHaveLength(1);
  });

  it('carried on before the lead was free: that run asks for no review, the new run will', async () => {
    const w = world();
    const h = new ChatHuddles(w.d);
    h.began(5, 1);
    w.busy.add(1);
    const done = h.ended(ended(), 1, new Map(), 'x');
    await w.settle();
    h.began(5, 2);
    w.busy.delete(1);
    await done;
    expect(w.sent).toEqual([]);
    expect(h.reviewOf(5, 1)).toBeUndefined();
  });

  it('a whole run in between (carried on, and ended again, while the lead was busy): only the latest is asked', async () => {
    const w = world();
    const h = new ChatHuddles(w.d);
    h.began(5, 1);
    w.busy.add(1);
    const first = h.ended(ended({ round: 1, status: 'stopped' }), 1, new Map(), 'Stopped by the user.');
    await w.settle();
    // Run 2 begins and ends before the lead is free: the live status isn't "running" any more.
    h.began(5, 2);
    const second = h.ended(ended({ round: 2, status: 'timeout' }), 2, new Map(), "Time's up.");
    await w.settle();
    w.busy.delete(1);
    await Promise.all([first, second]);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.text).toContain('it ended in round 2');
    expect(h.reviewOf(5, 2)).toBe('delivered');
  });

  it('a send that fails is tried again; only a sent one counts as done', async () => {
    const w = world();
    let fails = 2;
    w.failing(() => fails-- > 0, 'Wait for the current turn to finish.');
    const h = new ChatHuddles(w.d);
    const done = h.ended(ended(), 1, new Map(), 'x');
    // While it's still being tried, the same run isn't asked twice.
    await h.ended(ended(), 1, new Map(), 'x');
    expect(h.reviewOf(5, 1)).toBe('pending');
    await done;
    expect(w.sent).toHaveLength(1);
    expect(h.reviewOf(5, 1)).toBe('delivered');
    expect(w.notes).toEqual([]);
  });

  it("a send that keeps failing says so in the lead's chat, and can be tried again", async () => {
    const w = world();
    let broken = true;
    w.failing(() => broken, 'the session is gone');
    const h = new ChatHuddles(w.d);
    await h.ended(ended(), 1, new Map(), 'x');
    expect(h.reviewOf(5, 1)).toBe('failed');
    expect(w.sent).toEqual([]);
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]!.text).toContain("couldn't ask this chat for the huddle's review (the session is gone)");
    broken = false;
    await h.ended(ended(), 1, new Map(), 'x');
    expect(h.reviewOf(5, 1)).toBe('delivered');
    expect(w.sent).toHaveLength(1);
    // Still the one request stored at the first try.
    expect(w.recorded).toHaveLength(1);
  });

  it('a failure after the request was stored: the retry gives that same message its turn, never a second copy', async () => {
    const w = world();
    let fails = 1;
    w.failing(() => fails-- > 0, 'the session refused the turn');
    const h = new ChatHuddles(w.d);
    await h.ended(ended(), 1, new Map(), 'x');
    expect(w.recorded).toHaveLength(1);
    expect(w.sent).toEqual([{ to: 1, text: w.recorded[0]!.text, id: 1 }]);
    expect(h.reviewOf(5, 1)).toBe('delivered');
    // Logging is outside the delivery try: a logger that throws doesn't count as a failed send.
    const w2 = world();
    w2.d.log = (event) => {
      if (event === 'huddle_review_asked') throw new Error('log broke');
    };
    await expect(new ChatHuddles(w2.d).ended(ended(), 1, new Map(), 'x')).rejects.toThrow('log broke');
    expect(w2.recorded).toHaveLength(1);
    expect(w2.sent).toHaveLength(1);
  });

  it('a review that was stopped halfway, or never written: the huddle waits for me again and can be ended anew', async () => {
    const w = world();
    const written: string[] = [];
    const gaveUp: number[] = [];
    let reply: string | null = 'I would shi\n\n*(stopped)*';
    const h = new ChatHuddles({
      ...w.d,
      replyAfter: () => reply,
      outcome: (_id, _by, text) => void written.push(text),
      gaveUp: (id) => void gaveUp.push(id),
    });
    await h.ended(ended(), 1, new Map(), 'x');
    await w.settle(50);
    expect(written).toEqual([]);
    expect(gaveUp).toEqual([5]);
    expect(h.reviewOf(5, 1)).toBe('failed');
    // Ended again: a new request, and this time it gets written.
    reply = 'Ship it.';
    await h.ended(ended(), 1, new Map(), 'x');
    await w.settle(50);
    expect(w.recorded).toHaveLength(2);
    expect(written).toEqual(['Ship it.']);
    expect(gaveUp).toEqual([5]);
  });

  it('what I wrote that never reached the others goes into the request', async () => {
    const w = world();
    await new ChatHuddles(w.d).ended(ended({ status: 'timeout' }), 1, new Map(), "Time's up.", ['And the Mac build?']);
    expect(w.sent[0]!.text).toContain('it never reached the others');
    expect(w.sent[0]!.text).toContain('And the Mac build?');
  });

  it('a deleted huddle whose lead is still busy gets no review either', async () => {
    const w = world();
    const h = new ChatHuddles(w.d);
    w.busy.add(1);
    const done = h.ended(ended(), 1, new Map(), 'x');
    await w.settle();
    h.drop(5);
    w.busy.delete(1);
    await done;
    expect(w.sent).toEqual([]);
  });
});

describe('a huddle the lead leads', () => {
  /** The lead answers each round at once, unless the test keeps it busy answering me. */
  function huddleWorld() {
    let t = 0;
    const busy = new Set<number>();
    const sent: { to: number; text: string; at: number }[] = [];
    let talked = false;
    let freeAt = Infinity;
    const deps: HuddleDeps = {
      getChat: (id) => all.find((c) => c.id === id)!,
      isBusy: (id) => busy.has(id),
      send: (to, text) => {
        if (busy.has(to)) throw new Error('busy');
        sent.push({ to, text, at: t });
        return { id: sent.length, ord: sent.length };
      },
      replyAfter: (id) => {
        // Right after the lead's round-1 answer, I write to it, and it answers me for 5 s.
        if (id === 1 && !talked) {
          talked = true;
          busy.add(1);
          freeAt = t + 5000;
        }
        return id === 1 ? 'Ship it.\nDISAGREE: none' : 'Ship it.\nAGREE';
      },
      interrupt: async () => undefined,
      changed: () => undefined,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
        if (t >= freeAt) busy.delete(1);
      },
      limitMs: 300_000,
    };
    return { deps, sent };
  }

  it("tells the lead it leads and that the review comes to it; a round waits while it's answering me", async () => {
    const w = huddleWorld();
    const h = new Huddle(w.deps, { id: 1, folderId: 0, chatId: 1, topic: 't', memberIds: [1, 11] });
    const end = await h.run();
    expect(w.sent[0]!.text).toContain('you lead this huddle');
    expect(w.sent[0]!.text).toContain('When the user ends it, Nightport asks you for the final handoff, here.');
    expect(w.sent[1]!.text).toContain('Check what it says against the files');
    // Round 2 went out only once the lead was free again, and nothing failed.
    const round2 = w.sent.filter((s) => s.text.includes('round 2'));
    expect(round2.length).toBe(2);
    expect(round2[0]!.at).toBeGreaterThanOrEqual(5500);
    expect(end.status).not.toBe('stopped');
    expect(h.answers().get(11)).toBe('Ship it.\nAGREE');
  });

  it('reviewRequest says how it ended', () => {
    expect(reviewRequest({ status: 'stopped', round: 2, topic: 't' }, 'Stopped by the user.', [])).toContain(
      'it was stopped in round 2 (Stopped by the user)',
    );
  });
});
