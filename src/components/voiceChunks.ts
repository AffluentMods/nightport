// Long dictations on this computer: while I still speak, what I said up to a pause is turned into words, so
// that after Stop only the rest is left. Only this computer's model gets such parts, never a connection. The
// recording stays whole beside it: when anything here goes wrong, all of it is done again from that, as a
// short one is. No React and no browser here: Dictation.tsx hands those in.
import { WAV_RATE, encodeWav } from '../../electron/shared/voice';

const s = (seconds: number) => Math.round(seconds * WAV_RATE);

/** Whisper hears 30 seconds at a time, and a shorter part costs it as much. So nothing is cut before that. */
export const ENOUGH = s(30);
/** The least that goes into one part: with less around them, words are guessed wrong more often. */
const LEAST = s(12);
/** The least that is left for the next one, which may be the last. */
const LEFT = s(5);
/** And this much of both has to be speech: given only a room's noise, Whisper makes words up. */
const SPOKEN = s(2);
/** How long a pause has to be. The cut goes in its middle, so quiet starts and ends of words stay whole. */
const PAUSE = s(0.6);
/** Pauses this close to the latest one that is allowed compete by length: the end of a sentence is longer. */
const NEAR = s(12);
const FRAME = s(0.02);

/**
 * Where to cut sound that begins at `from`: the middle of a pause, as a place in `sound`. Null when there is
 * not enough yet, or no clear pause: then it waits, and is never cut inside of speech.
 */
export function nextCut(sound: Float32Array, from: number): number | null {
  if (sound.length - from < ENOUGH) return null;
  const loud = new Float32Array(Math.floor((sound.length - from) / FRAME));
  for (let f = 0; f < loud.length; f++) {
    let sum = 0;
    const at = from + f * FRAME;
    for (let i = at; i < at + FRAME; i++) sum += sound[i]! ** 2;
    loud[f] = Math.sqrt(sum / FRAME);
  }
  const sorted = loud.slice().sort();
  const quiet = Math.max(0.002, sorted[Math.floor(sorted.length * 0.05)]! * 2);
  // A room nearly as loud as the voice hides where words end.
  if (quiet > sorted[Math.floor(sorted.length * 0.9)]! * 0.2) return null;
  const spoken = loud.reduce((n, l) => n + (l > quiet ? FRAME : 0), 0);
  const pauses: { middle: number; long: number }[] = [];
  let began = -1;
  let before = 0;
  for (let f = 0; f <= loud.length; f++) {
    if (f < loud.length && loud[f]! <= quiet) {
      if (began < 0) began = f;
      continue;
    }
    if (began >= 0) {
      const long = (f - began) * FRAME;
      const middle = from + began * FRAME + Math.floor(long / 2);
      const fits = middle - from >= LEAST && sound.length - middle >= LEFT;
      if (long >= PAUSE && fits && Math.min(before, spoken - before) >= SPOKEN) pauses.push({ middle, long });
    }
    began = -1;
    before += FRAME;
  }
  const latest = pauses.at(-1)?.middle;
  if (latest === undefined) return null;
  return pauses.filter((p) => latest - p.middle <= NEAR).reduce((a, b) => (b.long >= a.long ? b : a)).middle;
}

export interface VoiceAheadDeps {
  /** What the recorder has written so far, from its beginning. */
  soFar(): Promise<Uint8Array | null>;
  /** A recording, or the beginning of one, as 16 kHz sound. */
  sound(data: Uint8Array): Promise<Float32Array>;
  /** By this computer's model, and nothing else. */
  transcribe(input: { wav: Uint8Array; runId: string }): Promise<string>;
  /** Stops that one part and no other. */
  stop(input: { runId: string }): void;
  newId(): string;
}

/** The parts of one recording that are turned into words while it still runs, one at a time. */
export class VoiceAhead {
  private readonly words: string[] = [];
  /** How far the words go, as a place in the sound. */
  private done = 0;
  /** The sound the last words came from: the finished recording has to have the same in that place. */
  private last = new Float32Array(0);
  private now: Promise<void> | null = null;
  /** The part this computer works on. */
  private runId: string | null = null;
  /** Seconds recorded before it is worth looking again. */
  private next = 0;
  private ended = false;
  private dropped = false;

  constructor(private readonly d: VoiceAheadDeps) {}

  /** Called again and again while it records, with the seconds so far. Does one part when there is enough. */
  heard(seconds: number): void {
    // The recorder hands its sound over once a second, so it is a little behind.
    if (this.now || this.ended || this.dropped || seconds < this.next || s(seconds - 2) < this.done + ENOUGH) return;
    // Each look reads the recording from its start, so without a pause it looks less often the longer it gets.
    this.next = seconds + Math.max(5, seconds / 20);
    this.now = this.part()
      .catch(() => this.drop())
      .finally(() => (this.now = null));
  }

  private async part(): Promise<void> {
    const data = await this.d.soFar();
    if (!data || this.ended || this.dropped) return;
    const sound = await this.d.sound(data);
    // Stopped meanwhile: the rest is done in one go.
    if (this.ended || this.dropped) return;
    if (!this.same(sound)) throw new Error('The recording changed.');
    const to = nextCut(sound, this.done);
    if (to === null) return;
    const piece = sound.slice(this.done, to);
    const text = await this.run(piece);
    if (this.dropped) return;
    this.words.push(text);
    this.done = to;
    this.last = piece;
    this.next = 0;
  }

  /**
   * The words of the whole recording, once it has ended: those that are there already, and those of the rest.
   * Null when it has to be done from the whole recording: nothing was done ahead, or something went wrong.
   */
  async finish(data: Uint8Array): Promise<string | null> {
    this.ended = true;
    try {
      await this.now;
      if (this.dropped || !this.done) return null;
      const sound = await this.d.sound(data);
      if (this.dropped || !this.same(sound)) return null;
      const rest = await this.run(sound.subarray(this.done));
      return this.dropped ? null : [...this.words, rest].join(' ');
    } catch {
      return null;
    } finally {
      this.drop();
    }
  }

  /** Lets go of all of it, and stops the part that is being done. */
  drop(): void {
    this.dropped = true;
    this.words.length = 0;
    this.last = new Float32Array(0);
    if (this.runId) this.d.stop({ runId: this.runId });
    this.runId = null;
  }

  /** The words of one part. Every part has speech in it (nextCut), so none means that some were lost: it throws. */
  private async run(piece: Float32Array): Promise<string> {
    const runId = this.d.newId();
    this.runId = runId;
    try {
      const text = (await this.d.transcribe({ wav: encodeWav(piece), runId })).trim();
      if (!/[\p{L}\p{N}]/u.test(text)) throw new Error('No words were heard in a part.');
      return text;
    } finally {
      if (this.runId === runId) this.runId = null;
    }
  }

  /** Whether the sound done so far is in its place, so that nothing is missing or there twice at the cut. */
  private same(sound: Float32Array): boolean {
    const from = this.done - this.last.length;
    return sound.length >= this.done && this.last.every((v, i) => Math.abs(v - sound[from + i]!) < 0.001);
  }
}
