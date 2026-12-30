// Dictation by chat: the message box, its mic and what a recording becomes, with the real code of the page
// (Dictation.tsx, voiceSession.ts, useDraft.ts). The microphone, the sound and the main process are played here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));

type Input = { engine: string; mime: string; runId: string; data: Uint8Array };
interface Try extends Input {
  say(words: string): void;
  fail(why: string): void;
}
/** The main process: each try waits for the test, and Stop ends the one it names. */
const main = vi.hoisted(() => ({
  settings: { engine: 'local', problem: null } as { engine: string; problem: { message: string; at: string } | null },
  tries: [] as unknown[],
  stops: [] as string[],
  /** What `chats.drafted` holds, which is what keeps an empty chat at the next start. */
  drafted: new Set<number>(),
  gone: new Set<number>(),
  started: new Set<number>(),
  /** While this is a list, asking for a chat waits in it for the test. */
  asked: null as (() => void)[] | null,
}));
const tries = main.tries as Try[];
vi.mock('../../src/api', () => {
  const ok = (data: unknown) => Promise.resolve({ ok: true, data });
  const no = (error: string) => ({ ok: false, error });
  return {
    api: {
      voice: {
        get: () => ok(main.settings),
        transcribe: (input: Input) =>
          new Promise((resolve) =>
            main.tries.push({
              ...input,
              say: (data: string) => resolve({ ok: true, data }),
              fail: (why: string) => resolve(no(why)),
            }),
          ),
        stop: ({ runId }: { runId: string }) => {
          main.stops.push(runId);
          (main.tries as Try[]).find((t) => t.runId === runId)?.fail('Transcribing was stopped.');
          return ok(null);
        },
      },
      chats: {
        snapshot: async ({ chatId }: { chatId: number }) => {
          if (main.asked) await new Promise<void>((r) => main.asked!.push(r));
          return main.gone.has(chatId)
            ? no('That chat no longer exists.')
            : ok({ items: main.started.has(chatId) ? [{}] : [] });
        },
        setDraft: ({ id, draft }: { id: number; draft: boolean }) => {
          if (draft) main.drafted.add(id);
          else main.drafted.delete(id);
          return ok(null);
        },
      },
    },
    unwrap: async (call: Promise<{ ok: boolean; data: unknown; error: string }>) => {
      const r = await call;
      if (!r.ok) throw new Error(r.error);
      return r.data;
    },
  };
});

// React first, so that it and `draw` have the same hooks however often the page is loaded anew.
import 'react';
import { draw } from '../fakes/page-hooks';

type Dictating = typeof import('../../src/components/Dictation');
type Drafts = typeof import('../../src/components/useDraft');
let d: Dictating;
let drafts: Drafts;
let stored: Map<string, string>;
/** The microphones opened, and the ones that wait for the test to let them open. */
let mics: { live: boolean }[];
let opening: (() => void)[] | null;
let recorders: { stop(): void }[];
/** What fails once the microphone is open; and what was begun for it and not ended. */
let breaks: string | null;
let contexts: { open: boolean }[];
let timers: Set<unknown>;
let frames: Set<number>;

const A = 1;
const B = 2;
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};

/** A chat's message box: its draft, with the words put at its end as in Composer.tsx. */
function box(chatId: number) {
  const seen = { now: null as unknown as ReturnType<Dictating['useDictation']>, text: '', errors: [] as string[] };
  const part = draw(
    (p: { chatId: number }) => {
      const [text, setText] = drafts.useDraft(drafts.chatDraftKey(p.chatId));
      seen.text = text;
      seen.now = d.useDictation(
        (words) => setText(d.insertDictation(seen.text, seen.text.length, words).text),
        (m) => seen.errors.push(m),
        p.chatId,
      );
      return { props: { type: setText } };
    },
    { chatId },
  );
  const settle = async () => {
    await flush();
    await part.settle();
  };
  return {
    seen,
    settle,
    close: part.close,
    show: async (id: number) => {
      part.props({ chatId: id });
      await settle();
    },
    type: async (text: string) => {
      (part.find(() => true)!.type as (t: string) => void)(text);
      await settle();
    },
    /** Records a moment, and stops: its words are on the way. */
    say: async () => {
      seen.now.toggle();
      await settle();
      expect(seen.now.state).toBe('recording');
      seen.now.toggle();
      await settle();
      expect(seen.now.state).toBe('working');
    },
  };
}
const draftOf = (chatId: number) => {
  drafts.flushDraft();
  return stored.get(`nightport:draft:${chatId}`) ?? '';
};
const load = async () => {
  // The page anew, as after a restart: what is in memory is gone, what is stored is not.
  vi.resetModules();
  d = await import('../../src/components/Dictation');
  drafts = await import('../../src/components/useDraft');
};

beforeEach(async () => {
  main.settings = { engine: 'local', problem: null };
  tries.length = 0;
  main.stops.length = 0;
  main.drafted.clear();
  main.gone.clear();
  main.started.clear();
  main.asked = null;
  stored = new Map();
  mics = [];
  opening = null;
  recorders = [];
  breaks = null;
  contexts = [];
  timers = new Set();
  frames = new Set();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
  vi.stubGlobal('window', {
    setInterval: (run: () => void, ms: number) => {
      const timer = setInterval(run, ms);
      timers.add(timer);
      return timer;
    },
    clearInterval: (timer: ReturnType<typeof setInterval>) => {
      timers.delete(timer);
      clearInterval(timer);
    },
    addEventListener: () => undefined,
  });
  let frame = 0;
  vi.stubGlobal('requestAnimationFrame', () => {
    frames.add(++frame);
    return frame;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => void frames.delete(n));
  const fails = (what: string) => {
    if (breaks === what) throw new Error(`Failed to execute ${what}`);
  };
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => {
        if (opening) await new Promise<void>((r) => opening!.push(r));
        const mic = { live: true };
        mics.push(mic);
        return { getTracks: () => [{ stop: () => (mic.live = false) }] };
      },
    },
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      mine = { open: true };
      constructor() {
        fails('AudioContext');
        contexts.push(this.mine);
      }
      createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: () => undefined });
      createMediaStreamSource = () => {
        fails('createMediaStreamSource');
        return { connect: () => undefined };
      };
      close = () => {
        this.mine.open = false;
        // As a browser may: letting go must not depend on it.
        return breaks ? Promise.reject(new Error('Already closed.')) : Promise.resolve();
      };
    },
  );
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = () => Promise.resolve({ getChannelData: () => new Float32Array(16) });
    },
  );
  vi.stubGlobal(
    'MediaRecorder',
    class {
      static isTypeSupported = () => {
        fails('isTypeSupported');
        return true;
      };
      state = 'inactive';
      mimeType = 'audio/webm;codecs=opus';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor() {
        fails('MediaRecorder');
        recorders.push(this);
      }
      start() {
        fails('start');
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        // The last of it and the end come after the call, as in a browser.
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob(['sound']) });
          this.onstop?.();
        }, 0);
      }
    },
  );
  await load();
});
afterEach(() => vi.unstubAllGlobals());

describe('one chat', () => {
  it('puts the words after what I typed, and each try has an id of its own', async () => {
    const a = box(A);
    await a.type('Hey,');
    await a.say();
    expect(a.seen.now.stoppable).toBe(true);
    expect(tries[0]).toMatchObject({ engine: 'local', mime: 'audio/wav' });
    tries[0]!.say(' look at this. ');
    await a.settle();
    expect(a.seen.text).toBe('Hey, look at this.');
    expect(a.seen.now.state).toBe('idle');
    await a.say();
    expect(tries[1]!.runId).not.toBe(tries[0]!.runId);
    expect(tries[1]!.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(mics.every((m) => !m.live)).toBe(true);
  });

  it('starts one recording and one try, however often it is pressed', async () => {
    const a = box(A);
    a.seen.now.toggle();
    a.seen.now.toggle();
    await a.settle();
    expect(mics).toHaveLength(1);
    a.seen.now.toggle();
    a.seen.now.toggle();
    a.seen.now.toggle();
    await a.settle();
    a.seen.now.toggle();
    a.seen.now.retry();
    await a.settle();
    expect(mics).toHaveLength(1);
    expect(tries).toHaveLength(1);
  });

  it('keeps a recording that failed, and tries that one again', async () => {
    const a = box(A);
    await a.say();
    tries[0]!.fail('The speech program stopped.');
    await a.settle();
    expect(a.seen.now).toMatchObject({ state: 'idle', failed: 'The speech program stopped.' });
    a.seen.now.retry();
    a.seen.now.retry();
    await a.settle();
    expect(tries).toHaveLength(2);
    expect(a.seen.now).toMatchObject({ state: 'working', failed: null });
    tries[1]!.say('Second time.');
    await a.settle();
    expect(a.seen.text).toBe('Second time.');
    expect(d.dictationWaits(A)).toBe(false);
  });

  it('lets it go when I delete it, and says when nothing was heard', async () => {
    const a = box(A);
    await a.say();
    tries[0]!.fail('No.');
    await a.settle();
    a.seen.now.dismiss();
    await a.settle();
    expect(a.seen.now.failed).toBeNull();
    expect(d.dictationWaits(A)).toBe(false);
    await a.say();
    tries[1]!.say('  ');
    await a.settle();
    expect(a.seen.errors).toEqual(['No words were heard in that recording.']);
  });

  it('turns a recording that ended by itself into words', async () => {
    const a = box(A);
    a.seen.now.toggle();
    await a.settle();
    recorders[0]!.stop();
    await a.settle();
    expect(a.seen.now.state).toBe('working');
    expect(tries).toHaveLength(1);
  });

  it('ignores what still comes of a try I stopped, also after the next one began', async () => {
    const a = box(A);
    await a.say();
    const first = tries[0]!;
    a.seen.now.stop();
    await a.settle();
    expect(main.stops).toEqual([first.runId]);
    expect(a.seen.now).toMatchObject({ state: 'idle', failed: 'Transcribing was stopped.' });
    a.seen.now.retry();
    await a.settle();
    first.say('Old words.');
    await a.settle();
    expect(a.seen.now.state).toBe('working');
    expect(a.seen.text).toBe('');
    tries[1]!.say('New words.');
    await a.settle();
    expect(a.seen.text).toBe('New words.');
  });
});

describe('a recording that cannot start', () => {
  /** Nothing of a recording is left: no microphone, timer, picture frame or sound. */
  const allLetGo = () => {
    expect(mics.every((m) => !m.live)).toBe(true);
    expect(contexts.every((c) => !c.open)).toBe(true);
    expect([timers.size, frames.size]).toEqual([0, 0]);
  };

  for (const what of ['isTypeSupported', 'MediaRecorder', 'AudioContext', 'createMediaStreamSource', 'start'])
    it(`lets the microphone go when ${what} fails, says so, and can be tried again`, async () => {
      const a = box(A);
      await a.type('Typed.');
      breaks = what;
      a.seen.now.toggle();
      await a.settle();
      expect(mics).toHaveLength(1);
      allLetGo();
      expect(a.seen.now).toMatchObject({ state: 'idle', failed: null, problem: null });
      expect(a.seen.errors).toEqual(["The recording couldn't start. Press the microphone to try again."]);
      expect(d.dictationWaits(A)).toBe(false);

      breaks = null;
      await a.say();
      tries[0]!.say('Now it works.');
      await a.settle();
      expect(a.seen.text).toBe('Typed. Now it works.');
      expect(mics).toHaveLength(2);
      allLetGo();
    });

  it('says nothing in the chat I went to meanwhile', async () => {
    opening = [];
    breaks = 'start';
    const one = box(A);
    one.seen.now.toggle();
    await one.settle();
    await one.show(B);
    opening[0]!();
    await one.settle();
    allLetGo();
    expect(one.seen.errors).toEqual([]);
    expect(one.seen.now.state).toBe('idle');
  });

  it('leaves nothing behind after one that went well, or was dropped', async () => {
    const a = box(A);
    await a.say();
    allLetGo();
    tries[0]!.say('Words.');
    await a.settle();
    a.seen.now.toggle();
    await a.settle();
    expect(mics[1]!.live).toBe(true);
    a.seen.now.cancel();
    await a.settle();
    allLetGo();
  });
});

describe('two chats', () => {
  it('stops the one I stopped, and the other goes on', async () => {
    const a = box(A);
    const b = box(B);
    await a.say();
    await b.say();
    b.seen.now.stop();
    await a.settle();
    await b.settle();
    expect(main.stops).toEqual([tries[1]!.runId]);
    expect(a.seen.now.state).toBe('working');
    expect(b.seen.now).toMatchObject({ state: 'idle', failed: 'Transcribing was stopped.' });
    tries[0]!.say('For A.');
    await a.settle();
    expect(a.seen.text).toBe('For A.');
    expect(draftOf(B)).toBe('');
  });

  it('shows the work again, with its Stop, when I come back to a new box', async () => {
    const first = box(A);
    await first.say();
    first.close();
    const b = box(B);
    expect(b.seen.now.state).toBe('idle');
    b.close();
    const again = box(A);
    expect(again.seen.now).toMatchObject({ state: 'working', stoppable: true });
    again.seen.now.toggle();
    await again.settle();
    expect(mics).toHaveLength(1);
    tries[0]!.say('Here they are.');
    await again.settle();
    expect(again.seen).toMatchObject({ text: 'Here they are.' });
    expect(again.seen.now.state).toBe('idle');
  });

  it('keeps each chat to itself when one box shows another chat', async () => {
    const one = box(A);
    await one.type('Typed in A.');
    await one.say();
    await one.show(B);
    expect(one.seen.now).toMatchObject({ state: 'idle', stoppable: false, failed: null });
    await one.type('Typed in B.');
    tries[0]!.say('Said in A.');
    await one.settle();
    expect(one.seen.text).toBe('Typed in B.');
    expect(draftOf(A)).toBe('Typed in A. Said in A.');
    await one.show(A);
    expect(one.seen.text).toBe('Typed in A. Said in A.');
  });

  it("gives words that are ready at the very change to their own chat's draft", async () => {
    const one = box(A);
    await one.say();
    tries[0]!.say('Said in A.');
    void one.show(B);
    await one.settle();
    expect(one.seen.text).toBe('');
    expect(draftOf(A)).toBe('Said in A.');
  });

  it('never records in the chat I went to with the microphone I opened in the last one', async () => {
    opening = [];
    const one = box(A);
    one.seen.now.toggle();
    await one.settle();
    const letOpen = opening[0]!;
    opening = null;
    await one.show(B);
    one.seen.now.toggle();
    await one.settle();
    expect(one.seen.now.state).toBe('recording');
    letOpen();
    await one.settle();
    expect(mics.map((m) => m.live).sort()).toEqual([false, true]);
    expect(one.seen.now.state).toBe('recording');
    one.close();
    await flush();
    expect(mics.every((m) => !m.live)).toBe(true);
    expect(tries).toHaveLength(0);
  });

  it('keeps a recording I ended just before I left, and drops one that still ran', async () => {
    const one = box(A);
    one.seen.now.toggle();
    await one.settle();
    one.seen.now.toggle();
    await one.show(B);
    expect(tries).toHaveLength(1);
    one.seen.now.toggle();
    await one.settle();
    await one.show(A);
    expect(tries).toHaveLength(1);
    expect(one.seen.now.state).toBe('working');
    expect(d.dictationWaits(B)).toBe(false);
  });
});

describe('words that are ready while I am away, and not in the draft yet', () => {
  /** A's words are ready and its draft is being looked up; I am back in A by then. */
  const back = async () => {
    const first = box(A);
    await first.type('Typed.');
    await first.say();
    first.close();
    main.asked = [];
    tries[0]!.say('Hello.');
    await flush();
    expect(main.asked).toHaveLength(1);
    return box(A);
  };

  it('come once when I stop them and try again, also when I leave again', async () => {
    const a = await back();
    expect(a.seen.now).toMatchObject({ state: 'working', stoppable: true });
    a.seen.now.stop();
    await a.settle();
    a.seen.now.retry();
    await a.settle();
    expect(tries).toHaveLength(2);
    a.close();
    tries[1]!.say('Hello.');
    await flush();
    const [old, now] = main.asked!;
    old!();
    await flush();
    expect(draftOf(A)).toBe('Typed.');
    expect(d.dictationWaits(A)).toBe(true);
    now!();
    await flush();
    expect(draftOf(A)).toBe('Typed. Hello.');
    expect(d.dictationWaits(A)).toBe(false);
  });

  it('do not come at all when I stop them: the recording is kept', async () => {
    const a = await back();
    a.seen.now.stop();
    main.asked![0]!();
    await a.settle();
    expect(a.seen.text).toBe('Typed.');
    expect(draftOf(A)).toBe('Typed.');
    expect([...main.drafted]).toEqual([]);
    expect(a.seen.now).toMatchObject({ state: 'idle', failed: 'Transcribing was stopped.' });
  });

  it('go into the box when I am back in it, after what I typed there meanwhile', async () => {
    const a = await back();
    await a.type('Typed more.');
    main.asked![0]!();
    await a.settle();
    expect(a.seen.text).toBe('Typed more. Hello.');
    expect(draftOf(A)).toBe('Typed more. Hello.');
    expect(a.seen.now.state).toBe('idle');
  });
});

describe('a new chat with nothing in it yet', () => {
  it('counts as one in use while its words are on the way, and keeps them', async () => {
    const a = box(A);
    await a.say();
    a.close();
    expect(d.dictationWaits(A)).toBe(true);
    tries[0]!.say('First words.');
    await flush();
    expect(draftOf(A)).toBe('First words.');
    expect(d.dictationWaits(A)).toBe(false);
    expect([...main.drafted]).toEqual([A]);
  });

  it('is not kept for ever by a failure I was away for: after a restart it is empty again', async () => {
    const a = box(A);
    await a.say();
    a.close();
    tries[0]!.fail('Out of memory.');
    await flush();
    // While Nightport is open the recording waits there.
    expect(d.dictationWaits(A)).toBe(true);
    const back = box(A);
    expect(back.seen.now.failed).toBe('Out of memory.');
    back.close();
    expect([...main.drafted]).toEqual([]);
    await load();
    expect(d.dictationWaits(A)).toBe(false);
    expect(box(A).seen.now.failed).toBeNull();
  });

  it('keeps what I typed there through that failure and a restart', async () => {
    const a = box(A);
    main.drafted.add(A); // As Composer.tsx says it once something is typed in a new chat.
    await a.type('Mine.');
    await a.say();
    a.close();
    tries[0]!.fail('No.');
    await flush();
    await load();
    expect(box(A).seen.text).toBe('Mine.');
    expect([...main.drafted]).toEqual([A]);
  });

  it('writes nothing for a chat that was deleted meanwhile, and marks none that has messages', async () => {
    main.gone.add(A);
    main.started.add(B);
    const a = box(A);
    const b = box(B);
    await a.say();
    await b.say();
    a.close();
    b.close();
    tries[0]!.say('Gone.');
    tries[1]!.say('Kept.');
    await flush();
    expect(draftOf(A)).toBe('');
    expect(draftOf(B)).toBe('Kept.');
    expect([...main.drafted]).toEqual([]);
  });
});

describe('a connection', () => {
  it('gets the recording as it is, with an id, and offers no Stop', async () => {
    main.settings = { engine: 'connection', problem: null };
    const a = box(A);
    await a.say();
    expect(tries[0]).toMatchObject({ engine: 'connection', mime: 'audio/webm' });
    expect(tries[0]!.runId).toBeTruthy();
    expect(a.seen.now.stoppable).toBe(false);
    main.settings = { engine: 'local', problem: null };
    tries[0]!.fail('Offline.');
    await a.settle();
    a.seen.now.retry();
    await a.settle();
    expect(a.seen.now.failed).toContain('Restore the original setting');
    expect(tries).toHaveLength(1);
  });

  it('says what is missing before it records, only in the chat I asked in', async () => {
    main.settings = { engine: 'local', problem: { message: 'It needs its voice model first.', at: 'voice-settings' } };
    const one = box(A);
    one.seen.now.toggle();
    await one.settle();
    expect(one.seen.now.problem?.message).toContain('voice model');
    expect(mics).toHaveLength(0);
    await one.show(B);
    expect(one.seen.now.problem).toBeNull();
  });
});
