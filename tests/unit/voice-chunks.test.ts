// Long dictations on this computer, done in parts while they are recorded. The sound is made here: each word is a
// short tone whose loudness says which word it is, and the model played here reads them back. So a word that was
// cut, left out or said twice shows.
import { describe, expect, it, vi } from 'vitest';
import { WAV_RATE, wavSamples } from '../../electron/shared/voice';
import { ENOUGH, VoiceAhead, nextCut } from '../../src/components/voiceChunks';
import { type Capture, VoiceMic, VoiceSessions } from '../../src/components/voiceSession';

const s = (seconds: number) => Math.round(seconds * WAV_RATE);
const WORD = 0.3;
const level = (word: number) => 0.1 + word * 0.002;

/** Words with these pauses after them, in seconds. */
function speech(pauses: readonly number[], hiss = 0): Float32Array {
  const sound = new Float32Array(s(pauses.reduce((sum, p) => sum + WORD + p, 0)));
  for (let i = 0; i < sound.length; i++) sound[i] = i % 2 ? hiss : -hiss;
  let at = 0;
  pauses.forEach((p, word) => {
    for (let i = 0; i < s(WORD); i++) sound[s(at) + i] = i % 2 ? level(word) : -level(word);
    at += WORD + p;
  });
  return sound;
}
/** What the model played here hears. */
function read(wav: Uint8Array): string {
  const v = wavSamples(wav)!;
  const heard: string[] = [];
  let [run, sum] = [0, 0];
  for (let i = 0; i <= v.byteLength / 2; i++) {
    const loud = i < v.byteLength / 2 ? Math.abs(v.getInt16(i * 2, true)) / 32767 : 0;
    if (loud > 0.05) {
      run++;
      sum += loud;
    } else if (run) {
      const word = Math.round((sum / run - 0.1) / 0.002);
      heard.push(Math.abs(run - s(WORD)) <= 1 ? `w${word}` : `w${word}-clipped`);
      [run, sum] = [0, 0];
    }
  }
  return heard.join(' ');
}
const all = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
/** Sentences of eight words, with a pause after each. */
const sentences = (n: number, pause = 0.9) => Array.from({ length: n * 8 }, (_, i) => (i % 8 === 7 ? pause : 0.15));
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('where a long recording is cut', () => {
  it('waits for half a minute, then cuts in the middle of a pause', () => {
    const sound = speech(sentences(12));
    expect(nextCut(sound.subarray(0, ENOUGH - 1), 0)).toBeNull();
    const cut = nextCut(sound.subarray(0, ENOUGH), 0)!;
    expect(cut).toBeGreaterThan(s(12));
    expect(cut).toBeLessThanOrEqual(ENOUGH - s(5));
    // At least a quarter of a second of quiet on both sides.
    expect(sound.subarray(cut - s(0.25), cut + s(0.25)).every((v) => v === 0)).toBe(true);
    // The next one counts from there.
    expect(nextCut(sound.subarray(0, cut + ENOUGH - 1), cut)).toBeNull();
    expect(nextCut(sound, cut)).toBeGreaterThan(cut + s(12));
  });

  it('takes the longest pause near the end: a sentence ends there', () => {
    const pauses = sentences(12, 0.7);
    pauses[39] = 1.4;
    const sound = speech(pauses).subarray(0, s(31));
    const cut = nextCut(sound, 0)!;
    const at = pauses.slice(0, 39).reduce((sum, p) => sum + WORD + p, WORD);
    expect(Math.abs(cut - s(at + 0.7))).toBeLessThan(s(0.03));
  });

  it('never cuts speech that has no clear pause, however long it gets', () => {
    expect(nextCut(speech(Array<number>(400).fill(0.15)), 0)).toBeNull();
    expect(nextCut(speech(Array<number>(150).fill(0.5)), 0)).toBeNull();
    // The room is about as loud as a quiet voice.
    expect(nextCut(speech(sentences(12), 0.045), 0)).toBeNull();
  });

  it('hears a pause through the hiss of a quiet room', () => {
    expect(nextCut(speech(sentences(12), 0.008), 0)).toBeGreaterThan(s(12));
  });

  it('cuts nothing off that is only quiet: the model makes words up for that', () => {
    const [talk, none] = [speech(sentences(5)), new Float32Array(s(40))];
    const together = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));
    expect(nextCut(together(talk, none), 0)).toBeLessThan(talk.length);
    expect(nextCut(together(talk.subarray(0, s(11)), none), 0)).toBeNull();
    expect(nextCut(together(none, speech([0.1, 0.1])), 0)).toBeNull();
    expect(nextCut(none, 0)).toBeNull();
  });
});

interface Asked {
  runId: string;
  heard: string;
  seconds: number;
  say(words?: string): void;
  fail(): void;
}
/** A recording that grows as the test says, and the model that does what the test lets it. */
function recording(sound: Float32Array) {
  const asked: Asked[] = [];
  const stopped: string[] = [];
  const state = { recorded: 0, reads: 0, hold: null as Promise<void> | null, sound };
  let ids = 0;
  const newId = () => `run-${++ids}`;
  const transcribe = ({ wav, runId }: { wav: Uint8Array; runId: string }) =>
    new Promise<string>((resolve, reject) => {
      const heard = read(wav);
      asked.push({
        runId,
        heard,
        seconds: (wav.byteLength - 44) / 2 / WAV_RATE,
        say: (words = heard) => resolve(words),
        fail: () => reject(new Error('The speech program stopped.')),
      });
    });
  const lengthOf = (n: number) => new Uint8Array(new Uint32Array([n]).buffer);
  const decode = async (data: Uint8Array) => {
    state.reads++;
    await state.hold;
    return state.sound.slice(0, new Uint32Array(data.slice().buffer)[0]);
  };
  const stop = ({ runId }: { runId: string }) => void stopped.push(runId);
  const ahead = new VoiceAhead({ soFar: async () => lengthOf(state.recorded), sound: decode, transcribe, stop, newId });
  /** Records on to this second, a quarter of one at a time as the page does. */
  const to = async (second: number, on = (sec: number) => ahead.heard(sec)) => {
    for (let q = Math.round((state.recorded / WAV_RATE) * 4) + 1; q <= second * 4; q++) {
      state.recorded = Math.min(sound.length, s(q / 4));
      on(Math.floor(q / 4));
      await flush();
    }
  };
  return { ahead, asked, stopped, state, to, whole: lengthOf(sound.length), decode, transcribe, stop, newId, lengthOf };
}

describe('the parts of a recording, done while it runs', () => {
  it('does nothing ahead for a short one, and does not even look at it', async () => {
    const r = recording(speech(sentences(7)));
    await r.to(25);
    expect(await r.ahead.finish(r.whole)).toBeNull();
    expect([r.asked.length, r.state.reads]).toEqual([0, 0]);
  });

  it('does one part at a time, and after the end only the rest', async () => {
    const sound = speech(sentences(24));
    const r = recording(sound);
    await r.to(60);
    expect(r.asked).toHaveLength(1);
    r.asked[0]!.say();
    await flush();
    await r.to(80);
    expect(r.asked).toHaveLength(2);
    r.asked[1]!.say();
    await flush();
    const words = r.ahead.finish(r.whole);
    await flush();
    expect(r.asked).toHaveLength(3);
    r.asked[2]!.say();
    expect(await words).toBe(all(192));
    expect(r.asked.reduce((sum, a) => sum + a.seconds, 0)).toBeCloseTo(sound.length / WAV_RATE, 6);
    expect(new Set(r.asked.map((a) => a.runId)).size).toBe(3);
    expect(r.stopped).toEqual([]);
  });

  it('has each word once, in order and whole, whatever the pauses, the speed and the moment I stop', async () => {
    let seed = 11;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let parts = 0;
    for (let round = 0; round < 40; round++) {
      const pauses = Array.from({ length: 120 + Math.floor(next() * 160) }, () =>
        next() < 0.12 ? 0.4 + next() * 2 : 0.06 + next() * 0.3,
      );
      const r = recording(speech(pauses, round % 3 ? 0 : 0.004));
      const speed = 1 + next() * 40;
      let due: { at: number; one: Asked }[] = [];
      let seen = 0;
      const length = r.state.sound.length / WAV_RATE;
      for (let second = 1; second < length; second++) {
        await r.to(second);
        for (; seen < r.asked.length; seen++) due.push({ at: second + speed, one: r.asked[seen]! });
        for (const d of due.filter((x) => x.at <= second)) d.one.say();
        due = due.filter((x) => x.at > second);
        await flush();
      }
      const words = r.ahead.finish(r.whole);
      for (let i = 0; i < 4; i++) {
        for (const a of r.asked) a.say();
        await flush();
      }
      parts += r.asked.length;
      expect((await words) ?? all(pauses.length), `round ${round}`).toBe(all(pauses.length));
    }
    // It isn't right only because it never did anything.
    expect(parts).toBeGreaterThan(80);
  });

  it('waits for the part that still runs when I stop', async () => {
    const r = recording(speech(sentences(12)));
    await r.to(35);
    let words: string | null | undefined;
    void r.ahead.finish(r.whole).then((w) => (words = w));
    await flush();
    expect(r.asked).toHaveLength(1);
    r.asked[0]!.say();
    await flush();
    expect(words).toBeUndefined();
    r.asked[1]!.say();
    await flush();
    expect(words).toBe(all(96));
  });

  it('puts one space between the parts', async () => {
    const r = recording(speech(sentences(12)));
    await r.to(35);
    r.asked[0]!.say('\n The first.');
    await flush();
    const words = r.ahead.finish(r.whole);
    await flush();
    r.asked[1]!.say(' The rest. \n');
    expect(await words).toBe('The first. The rest.');
  });

  it('never leaves out a part that came back without words: the whole recording is needed', async () => {
    // Steady sound with three quiet seconds in it, which counts as speech on both sides.
    const steady = new Float32Array(s(36)).fill(0.2).fill(0, s(18), s(21));
    const one = recording(steady);
    one.state.recorded = steady.length;
    one.ahead.heard(36);
    await flush();
    one.asked[0]!.say('  \n');
    await flush();
    const words = one.ahead.finish(one.whole);
    await flush();
    one.asked[1]?.say('Last sentence.');
    expect(await words).toBeNull();

    // The first, the one in the middle, and the last; and a mark alone is no word either.
    for (const blank of [0, 1, 2])
      for (const nothing of ['', ' ', '...']) {
        const r = recording(speech(sentences(24)));
        await r.to(35);
        r.asked[0]!.say(blank === 0 ? nothing : undefined);
        await flush();
        await r.to(80);
        // Nothing more is asked ahead once a part was lost.
        expect(r.asked).toHaveLength(blank === 0 ? 1 : 2);
        r.asked[1]?.say(blank === 1 ? nothing : undefined);
        await flush();
        const all = r.ahead.finish(r.whole);
        await flush();
        expect(r.asked).toHaveLength(blank + 1);
        r.asked[2]?.say(nothing);
        expect(await all, `part ${blank}`).toBeNull();
        expect(r.stopped).toEqual([]);
      }
  });

  it('gives up when a part fails: nothing more is asked, and the whole recording is needed', async () => {
    const r = recording(speech(sentences(30)));
    await r.to(35);
    r.asked[0]!.fail();
    await r.to(100);
    expect(r.asked).toHaveLength(1);
    expect(await r.ahead.finish(r.whole)).toBeNull();

    const last = recording(speech(sentences(12)));
    await last.to(35);
    last.asked[0]!.say();
    await flush();
    const words = last.ahead.finish(last.whole);
    await flush();
    last.asked[1]!.fail();
    expect(await words).toBeNull();
  });

  it('gives up when the finished recording is not the sound the parts came from', async () => {
    const sound = speech(sentences(12));
    for (const other of [
      sound.slice(400), // moved by 25 ms: a cut would clip a word or have it twice
      sound.slice(0, s(10)),
    ]) {
      const r = recording(sound);
      await r.to(35);
      r.asked[0]!.say();
      await flush();
      r.state.sound = other;
      expect(await r.ahead.finish(r.lengthOf(other.length))).toBeNull();
      expect(r.asked).toHaveLength(1);
    }
  });

  it('stops the part that runs when it is dropped, and what still comes of it counts for nothing', async () => {
    const r = recording(speech(sentences(30)));
    await r.to(35);
    r.ahead.drop();
    r.ahead.drop();
    expect(r.stopped).toEqual(['run-1']);
    r.asked[0]!.say();
    await r.to(100);
    expect(r.asked).toHaveLength(1);
    expect(await r.ahead.finish(r.whole)).toBeNull();
  });

  it('asks for nothing when it is dropped or ended while the sound is being read', async () => {
    for (const how of ['drop', 'finish'] as const) {
      const r = recording(speech(sentences(12)));
      let go!: () => void;
      r.state.hold = new Promise((resolve) => (go = resolve));
      await r.to(35);
      expect(r.state.reads).toBe(1);
      const end = how === 'drop' ? r.ahead.drop() : r.ahead.finish(r.whole);
      go();
      await flush();
      expect(await (end ?? null)).toBeNull();
      expect(r.asked).toHaveLength(0);
    }
  });

  it('looks less and less often at a long recording without a pause', async () => {
    const r = recording(speech(Array<number>(1300).fill(0.15)));
    await r.to(580);
    expect(r.asked).toHaveLength(0);
    expect(r.state.reads).toBeGreaterThan(10);
    expect(r.state.reads).toBeLessThan(60);
  });
});

describe('a long dictation in a chat', () => {
  /** The mic of chat 1 with its box, the real sessions, and a recording the test drives. */
  function dictate(engine: 'local' | 'connection' = 'local', sentencesLong = 12) {
    const r = recording(speech(sentences(sentencesLong)));
    const [box, drafts, errors, sent] = [[] as string[], [] as string[], [] as string[], [] as Asked[]];
    const picked = { engine };
    let on!: { seconds(n: number): void; ended(): void };
    const made = vi.fn(() => r.ahead);
    const sessions = new VoiceSessions({
      settings: async () => ({ engine: picked.engine, problem: null }),
      wav: async (data) => data,
      transcribe: (input) =>
        new Promise((resolve, reject) =>
          sent.push({
            runId: input.runId,
            heard: input.mime,
            seconds: 0,
            say: (words = 'All of it.') => resolve(words),
            fail: () => reject(new Error('The speech program stopped.')),
          }),
        ),
      stop: r.stop,
      later: async () => (words) => void drafts.push(words),
      newId: () => `whole-${sent.length + 1}`,
    });
    const leave = sessions.attach(1, { words: (w) => box.push(w), error: (e) => errors.push(e) });
    let live = true;
    const capture: Capture = {
      soFar: async () => r.lengthOf(r.state.recorded),
      end: async () => ({ data: r.whole, mime: 'audio/webm' }),
      drop: () => (live = false),
    };
    const mic = new VoiceMic({
      chatId: 1,
      sessions,
      settings: async () => ({ engine: picked.engine, problem: null }),
      record: async (o) => {
        on = o;
        return capture;
      },
      ahead: made,
      show: () => undefined,
      error: (e) => errors.push(e),
    });
    const start = async (seconds = 35) => {
      mic.toggle();
      await flush();
      await r.to(seconds, (n) => on.seconds(n));
    };
    const live_ = () => live;
    return { ...r, sessions, mic, box, drafts, errors, sent, picked, made, leave, start, live: live_, on: () => on };
  }

  it('puts all words in the box once, after I stop and not before', async () => {
    const d = dictate();
    await d.start();
    d.asked[0]!.say();
    await flush();
    expect([d.box, d.drafts, d.sessions.waits(1)]).toEqual([[], [], false]);
    d.mic.toggle();
    await flush();
    expect(d.sessions.state(1)).toMatchObject({ working: true, stoppable: true });
    d.asked[1]!.say();
    await flush();
    expect(d.box).toEqual([all(96)]);
    expect([d.sent.length, d.errors.length, d.stopped.length]).toEqual([0, 0, 0]);
    expect(d.sessions.waits(1)).toBe(false);
  });

  it('does the same when it ends by itself at the limit', async () => {
    const d = dictate();
    await d.start();
    d.asked[0]!.say();
    await flush();
    d.on().ended();
    await flush();
    d.asked[1]!.say();
    await flush();
    expect(d.box).toEqual([all(96)]);
  });

  it('gives a connection nothing before I stop, and then the recording as it is', async () => {
    const d = dictate('connection');
    await d.start(38);
    expect(d.made).not.toHaveBeenCalled();
    expect([d.asked.length, d.sent.length, d.state.reads]).toEqual([0, 0, 0]);
    d.mic.toggle();
    await flush();
    expect(d.sent.map((x) => x.heard)).toEqual(['audio/webm']);
    d.sent[0]!.say();
    await flush();
    expect(d.box).toEqual(['All of it.']);
  });

  it('never sends the rest to a connection that was picked meanwhile: the recording is kept', async () => {
    const d = dictate();
    await d.start();
    d.asked[0]!.say();
    await flush();
    d.picked.engine = 'connection';
    d.mic.toggle();
    await flush();
    expect(d.sessions.state(1).failed).toContain('Restore the original setting');
    expect([d.asked.length, d.sent.length, d.box.length]).toEqual([1, 0, 0]);
    d.picked.engine = 'local';
    d.sessions.retry(1);
    await flush();
    d.sent[0]!.say();
    await flush();
    expect(d.box).toEqual(['All of it.']);
  });

  it('does the whole recording when a part failed, and the words come once', async () => {
    const d = dictate();
    await d.start();
    d.asked[0]!.fail();
    await flush();
    expect(d.errors).toEqual([]);
    d.mic.toggle();
    await flush();
    expect(d.sent.map((x) => x.heard)).toEqual(['audio/wav']);
    d.sent[0]!.say();
    await flush();
    expect(d.box).toEqual(['All of it.']);
    expect(d.asked).toHaveLength(1);
  });

  it('does the whole recording when a part has no words, and it can still be stopped and tried again', async () => {
    for (const blank of [0, 1]) {
      const d = dictate();
      await d.start();
      d.asked[0]!.say(blank === 0 ? ' ' : undefined);
      await flush();
      d.mic.toggle();
      await flush();
      d.asked[1]?.say(' ');
      await flush();
      expect(d.asked).toHaveLength(blank + 1);
      expect(d.sent.map((x) => x.heard)).toEqual(['audio/wav']);
      expect(d.box).toEqual([]);
      d.sessions.stop(1);
      expect(d.stopped).toEqual([d.sent[0]!.runId]);
      d.sessions.retry(1);
      await flush();
      d.sent[0]!.say('Old words.');
      await flush();
      expect(d.box).toEqual([]);
      d.sent[1]!.say();
      await flush();
      expect(d.box).toEqual(['All of it.']);
      expect(d.errors).toEqual([]);
    }
  });

  it('keeps the recording when the whole of it fails too, and trying again takes it whole', async () => {
    const d = dictate();
    await d.start();
    d.asked[0]!.say();
    await flush();
    d.mic.toggle();
    await flush();
    d.asked[1]!.fail();
    await flush();
    d.sent[0]!.fail();
    await flush();
    expect(d.sessions.state(1)).toMatchObject({ working: false, failed: 'The speech program stopped.' });
    d.sessions.retry(1);
    await flush();
    d.sent[1]!.say();
    await flush();
    expect(d.box).toEqual(['All of it.']);
    expect(d.asked).toHaveLength(2);
  });

  it('Cancel while it records stops the part that runs, and nothing comes of it', async () => {
    const d = dictate('local', 30);
    await d.start();
    d.mic.cancel();
    expect([d.stopped, d.live()]).toEqual([['run-1'], false]);
    d.asked[0]!.say();
    await d.to(100, (n) => d.on().seconds(n));
    expect([d.asked.length, d.box, d.drafts, d.errors]).toEqual([1, [], [], []]);
    expect(d.sessions.waits(1)).toBe(false);
  });

  it('leaving the chat while it records does the same', async () => {
    const d = dictate();
    await d.start();
    d.leave();
    d.mic.close();
    d.asked[0]!.say();
    await flush();
    expect([d.stopped, d.live(), d.box, d.drafts]).toEqual([['run-1'], false, [], []]);
  });

  it("leaving it after I stopped puts the words into that chat's draft", async () => {
    const d = dictate();
    await d.start();
    d.mic.toggle();
    d.leave();
    d.mic.close();
    await flush();
    expect(d.stopped).toEqual([]);
    d.asked[0]!.say();
    await flush();
    d.asked[1]!.say();
    await flush();
    expect([d.box, d.drafts]).toEqual([[], [all(96)]]);
  });

  it('Stop while it works ends the part that runs, asks for no other, and Try again takes it whole', async () => {
    for (const at of ['the part from before', 'the rest'] as const) {
      const d = dictate();
      await d.start();
      if (at === 'the rest') d.asked[0]!.say();
      await flush();
      d.mic.toggle();
      await flush();
      d.sessions.stop(1);
      expect(d.stopped, at).toEqual([at === 'the rest' ? 'run-2' : 'run-1']);
      expect(d.sessions.state(1).failed).toBe('Transcribing was stopped.');
      d.sessions.retry(1);
      await flush();
      for (const a of d.asked) a.say('Old words.');
      await flush();
      expect(d.asked).toHaveLength(at === 'the rest' ? 2 : 1);
      expect(d.box).toEqual([]);
      expect(d.sent).toHaveLength(1);
      d.sent[0]!.say();
      await flush();
      expect(d.box).toEqual(['All of it.']);
    }
  });
});

describe('what a dropped recording still says', () => {
  for (const engine of ['local', 'connection'] as const) {
    /** Each recording with its own callbacks, opened when the test says. */
    const mics = () => {
      const opened: {
        on: Parameters<ConstructorParameters<typeof VoiceMic>[0]['record']>[0];
        open(): void;
        heard: number[];
      }[] = [];
      const shown: object[] = [];
      const sent: { engine: string; data: Uint8Array }[] = [];
      const sessions = new VoiceSessions({
        settings: async () => ({ engine, problem: null }),
        wav: async (data) => data,
        transcribe: async (input) => {
          sent.push(input);
          return 'Words.';
        },
        stop: () => undefined,
        later: async () => null,
        newId: () => 'run',
      });
      const box: string[] = [];
      sessions.attach(1, { words: (w) => box.push(w), error: () => undefined });
      const mic = new VoiceMic({
        chatId: 1,
        sessions,
        settings: async () => ({ engine, problem: null }),
        record: (on) =>
          new Promise((resolve) => {
            const n = opened.length + 1;
            opened.push({
              on,
              open: () =>
                resolve({
                  soFar: async () => null,
                  end: async () => ({ data: new Uint8Array([n]), mime: 'audio/webm' }),
                  drop: () => undefined,
                }),
              heard: [],
            });
          }),
        ahead: () => {
          const { heard } = opened.at(-1)!;
          return { heard: (n: number) => heard.push(n), finish: async () => null, drop: () => undefined } as never;
        },
        show: (change) => shown.push(change),
        error: () => undefined,
      });
      return { mic, opened, shown, sent, box };
    };

    it(`never ends, or shows in, the next one (${engine})`, async () => {
      const m = mics();
      m.mic.toggle();
      await flush();
      m.opened[0]!.open();
      await flush();
      const a = m.opened[0]!.on;
      m.mic.cancel();
      m.mic.toggle();
      await flush();
      // While the next one opens, and once it runs.
      for (const open of [false, true]) {
        if (open) m.opened[1]!.open();
        await flush();
        const before = m.shown.length;
        a.seconds(900);
        a.level(1);
        a.ended();
        await flush();
        expect(m.shown).toHaveLength(before);
        expect([m.sent.length, m.opened[1]!.heard]).toEqual([0, []]);
      }
      const b = m.opened[1]!.on;
      b.seconds(3);
      b.level(0.5);
      expect(m.shown.slice(-2)).toEqual([{ seconds: 3 }, { level: 0.5 }]);
      expect(m.opened[1]!.heard).toEqual(engine === 'local' ? [3] : []);
      m.mic.toggle();
      await flush();
      expect(m.sent.map((x) => [x.engine, x.data[0]])).toEqual([[engine, 2]]);
      expect(m.box).toEqual(['Words.']);
      // Its own end comes after that, and doesn't count again.
      b.ended();
      await flush();
      expect(m.sent).toHaveLength(1);
    });

    it(`one that ends by itself is still turned into words, also when it ends while it opens (${engine})`, async () => {
      for (const early of [true, false]) {
        const m = mics();
        m.mic.toggle();
        await flush();
        if (early) m.opened[0]!.on.ended();
        m.opened[0]!.open();
        await flush();
        if (!early) m.opened[0]!.on.ended();
        await flush();
        expect(m.sent.map((x) => x.data[0])).toEqual([1]);
        expect(m.box).toEqual(['Words.']);
      }
    });
  }
});
