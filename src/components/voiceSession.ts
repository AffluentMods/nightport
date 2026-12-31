// What dictation is doing in each chat, apart from the message box that shows it: a box goes away and
// comes back while a recording is being turned into words, and another chat's box may take its place. So
// the recording, the try that runs and the one that failed belong to the chat. In memory only: closing
// Nightport lets them go. No React and no browser here: Dictation.tsx hands those in.
import type { VoiceEngine, VoiceProblem, VoiceSettings } from '../../electron/shared/types';
import type { VoiceAhead } from './voiceChunks';

export interface Recording {
  engine: VoiceEngine;
  data: Uint8Array;
  mime: string;
}

export interface VoiceState {
  working: boolean;
  /** This computer does it, so it can be stopped. */
  stoppable: boolean;
  /** Why the last recording couldn't be turned into words; it is kept until I try again or let it go. */
  failed: string | null;
}

/** The message box of a chat that is on screen: where its words go. */
export interface VoiceBox {
  words(text: string): void;
  error(message: string): void;
}

export interface VoiceSessionDeps {
  settings(): Promise<Pick<VoiceSettings, 'engine' | 'problem'>>;
  /** The recording as the plain sound this computer's model takes. */
  wav(data: Uint8Array): Promise<Uint8Array>;
  transcribe(input: Recording & { runId: string }): Promise<string>;
  /** Stops that one try and no other. */
  stop(input: { runId: string }): void;
  /**
   * For words of a chat whose box isn't on screen: how to put them into its draft, or null when that chat is
   * gone. It writes nothing until that function is called: the try can be stopped while this looks.
   */
  later(chatId: number): Promise<((words: string) => void) | null>;
  newId(): string;
}

interface Run {
  id: string;
  recording: Recording | null;
  /** What was turned into words while it was recorded. Only for the first try: the next takes it whole. */
  ahead: VoiceAhead | null;
  local: boolean;
  sent: boolean;
}
interface Session {
  run: Run | null;
  kept: { recording: Recording; why: string } | null;
}

const NOTHING: VoiceState = { working: false, stoppable: false, failed: null };
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class VoiceSessions {
  private readonly chats = new Map<number, Session>();
  /** What was last shown of each: the same object until something changes. */
  private readonly shown = new Map<number, VoiceState>();
  private readonly boxes = new Map<number, VoiceBox>();
  private readonly listeners = new Map<number, Set<() => void>>();

  constructor(private readonly d: VoiceSessionDeps) {}

  state(chatId: number): VoiceState {
    return this.shown.get(chatId) ?? NOTHING;
  }

  /** Words are on the way, or a recording waits to be tried again: the chat isn't an empty one. */
  waits(chatId: number): boolean {
    return this.chats.has(chatId);
  }

  subscribe(chatId: number, l: () => void): () => void {
    const of = this.listeners.get(chatId) ?? new Set();
    this.listeners.set(chatId, of.add(l));
    return () => {
      of.delete(l);
      if (!of.size && this.listeners.get(chatId) === of) this.listeners.delete(chatId);
    };
  }

  /** This chat's box is on screen, until the function it returns is called. */
  attach(chatId: number, box: VoiceBox): () => void {
    this.boxes.set(chatId, box);
    return () => {
      if (this.boxes.get(chatId) === box) this.boxes.delete(chatId);
    };
  }

  /** Turns a recording into words, one at a time in each chat. Null: there was nothing in it. */
  begin(chatId: number, recording: Promise<Recording | null>, ahead: VoiceAhead | null = null): boolean {
    if (this.chats.get(chatId)?.run) {
      ahead?.drop();
      return false;
    }
    const run: Run = { id: this.d.newId(), recording: null, ahead, local: false, sent: false };
    this.set(chatId, { run, kept: null });
    void this.work(chatId, run, recording);
    return true;
  }

  retry(chatId: number): void {
    const kept = this.chats.get(chatId)?.kept;
    if (kept) this.begin(chatId, Promise.resolve(kept.recording));
  }

  /** Lets the recording that failed go. */
  dismiss(chatId: number): void {
    if (this.chats.get(chatId)?.kept) this.set(chatId, null);
  }

  /** Stops this chat's try; its recording is kept. It counts at once, whatever still comes of that try. */
  stop(chatId: number): void {
    const run = this.chats.get(chatId)?.run;
    if (!run?.local || !run.recording) return;
    this.set(chatId, { run: null, kept: { recording: run.recording, why: 'Transcribing was stopped.' } });
    run.ahead?.drop();
    if (run.sent) this.d.stop({ runId: run.id });
  }

  private set(chatId: number, s: Session | null): void {
    if (s) this.chats.set(chatId, s);
    else this.chats.delete(chatId);
    if (s)
      this.shown.set(chatId, {
        working: s.run !== null,
        stoppable: s.run?.local === true,
        failed: s.kept?.why ?? null,
      });
    else this.shown.delete(chatId);
    for (const l of [...(this.listeners.get(chatId) ?? [])]) l();
  }

  private async work(chatId: number, run: Run, given: Promise<Recording | null>): Promise<void> {
    const mine = () => this.chats.get(chatId)?.run === run;
    try {
      const recording = await given;
      if (!recording) {
        this.set(chatId, null);
        return;
      }
      run.recording = recording;
      // Asked again: what is picked can have changed since it was recorded, or since the last try.
      const v = await this.d.settings();
      if (v.problem) throw new Error(v.problem.message);
      if (v.engine !== recording.engine)
        throw new Error('Your dictation setting changed. Restore the original setting to retry this recording.');
      run.local = v.engine === 'local';
      this.set(chatId, { run, kept: null });
      const early = run.local && run.ahead ? await run.ahead.finish(recording.data) : null;
      if (!mine()) return;
      const text = early ?? (await this.whole(run, recording, mine));
      // Stopped meanwhile, and perhaps tried again: this answer is nobody's any more.
      if (text === null || !mine()) return;
      const draft = text && !this.boxes.has(chatId) ? await this.d.later(chatId) : null;
      // That took a moment too, in which I can have come back, stopped it and tried again. From here on
      // nothing waits, so the words are given once: to the box when it is back, or else to the draft.
      if (!mine()) return;
      this.set(chatId, null);
      const box = this.boxes.get(chatId);
      if (!text) box?.error('No words were heard in that recording.');
      else if (box) box.words(text);
      else draft?.(text);
    } catch (e) {
      if (!mine()) return;
      this.set(chatId, run.recording && { run: null, kept: { recording: run.recording, why: why(e) } });
      if (!run.recording) this.boxes.get(chatId)?.error(why(e));
    } finally {
      run.ahead?.drop();
    }
  }

  /** The words of the recording as one. Null: stopped before it was on its way, so it never goes. */
  private async whole(run: Run, recording: Recording, mine: () => boolean): Promise<string | null> {
    const input = run.local
      ? { engine: recording.engine, data: await this.d.wav(recording.data), mime: 'audio/wav' }
      : recording;
    if (!mine()) return null;
    run.sent = true;
    return (await this.d.transcribe({ ...input, runId: run.id })).trim();
  }
}

/** One recording as it is made. */
export interface Capture {
  /** What was recorded up to now, from the beginning; it goes on. */
  soFar?(): Promise<Uint8Array | null>;
  /** Ends it: what was recorded, or null when that is nothing. */
  end(): Promise<Pick<Recording, 'data' | 'mime'> | null>;
  /** Ends it and lets it go. */
  drop(): void;
}

export interface MicState {
  recording: boolean;
  seconds: number;
  /** 0 to 1: how loud it is right now. */
  level: number;
  /** Why it can't start (no connection, no key), found before anything is recorded. */
  problem: VoiceProblem | null;
}

export const QUIET: MicState = { recording: false, seconds: 0, level: 0, problem: null };

export interface MicDeps {
  chatId: number;
  sessions: VoiceSessions;
  settings: VoiceSessionDeps['settings'];
  /** Opens the microphone and records; `ended` when that ends by itself. It throws words for me. */
  record(on: { level(level: number): void; seconds(seconds: number): void; ended(): void }): Promise<Capture>;
  /** For a long recording on this computer: what turns its parts into words while it still runs. */
  ahead?(capture: Capture): VoiceAhead | null;
  show(change: Partial<MicState>): void;
  error(message: string): void;
}

/** The mic of one chat's box, for as long as that box shows that chat. */
export class VoiceMic {
  private open = true;
  /** Being checked, or opening the microphone: a second click does nothing. */
  private starting = false;
  private now: { capture: Capture; engine: VoiceEngine; ahead: VoiceAhead | null } | null = null;

  constructor(private readonly d: MicDeps) {}

  /** Starts, or stops and turns it into words. */
  toggle(): void {
    if (!this.open || this.starting || this.d.sessions.state(this.d.chatId).working) return;
    if (this.now) {
      this.finish();
      return;
    }
    this.starting = true;
    void this.start().finally(() => (this.starting = false));
  }

  cancel(): void {
    const was = this.now;
    this.now = null;
    was?.ahead?.drop();
    was?.capture.drop();
    if (was) this.show({ recording: false, level: 0 });
  }

  forgetProblem(): void {
    this.show({ problem: null });
  }

  /** The box is gone, or shows another chat: what is still being recorded goes with it. */
  close(): void {
    this.cancel();
    this.open = false;
  }

  private show(change: Partial<MicState>): void {
    if (this.open) this.d.show(change);
  }

  private async start(): Promise<void> {
    try {
      // Somewhere to send it first: never a recording that can't be used.
      const { engine, problem } = await this.d.settings();
      this.show({ problem });
      if (problem || !this.open) return;
      let over = false;
      let own: typeof this.now = null;
      // A recording that was dropped can still say something, its end too, when the next one runs already.
      const current = () => own !== null && this.now === own;
      const capture = await this.d.record({
        level: (level) => current() && this.show({ level }),
        seconds: (seconds) => {
          if (!current()) return;
          own?.ahead?.heard(seconds);
          this.show({ seconds });
        },
        ended: () => {
          over = true;
          if (current()) this.finish();
        },
      });
      if (!this.open) {
        // I left the chat while the microphone was opening.
        capture.drop();
        return;
      }
      // Never for a connection: nothing leaves this computer before I stop.
      own = { capture, engine, ahead: engine === 'local' ? (this.d.ahead?.(capture) ?? null) : null };
      this.now = own;
      this.show({ recording: true, seconds: 0 });
      if (over) this.finish();
    } catch (e) {
      if (this.open) this.d.error(why(e));
    }
  }

  private finish(): void {
    const was = this.now;
    if (!was) return;
    this.now = null;
    this.show({ recording: false, level: 0 });
    // The chat has it from here on, also when I leave this very moment.
    this.d.sessions.begin(
      this.d.chatId,
      was.capture.end().then((r) => r && { engine: was.engine, ...r }),
      was.ahead,
    );
  }
}
