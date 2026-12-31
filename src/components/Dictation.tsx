// Speech to text in the message box: the mic button records (click again, or Ctrl+Shift+Space, to
// stop; the x drops it), then the recording is turned into words by what Settings, Voice and Quick Ask
// has picked (this computer, or a connection) and they land in the box where the caret was. Nothing
// leaves the PC until I stop, and nothing ever does when this computer is picked. It then begins with a long
// recording while I still speak (voiceChunks.ts); the words come after I stop all the same.
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Result, VoiceProblem } from '../../electron/shared/types';
import { WAV_RATE, encodeWav } from '../../electron/shared/voice';
import { api, unwrap } from '../api';
import { Icon } from './Icon';
import { insertDictation } from './dictationText';
import { useLoadingPhase } from './loadingPhase';
import { changeDraft, chatDraftKey } from './useDraft';
import { VoiceAhead } from './voiceChunks';
import { type Capture, type MicDeps, type MicState, QUIET, VoiceMic, VoiceSessions } from './voiceSession';

export { insertDictation } from './dictationText';

/** A recording stops by itself after this long. */
export const MAX_RECORDING_MS = 15 * 60 * 1000;

const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];

/** The recording, or its beginning, as 16 kHz sound. Decoding it also resamples it. */
async function soundOf(data: Uint8Array): Promise<Float32Array> {
  let sound: AudioBuffer;
  try {
    // A copy: decoding takes the bytes away, and the recording is kept in case this fails.
    sound = await new OfflineAudioContext(1, 1, WAV_RATE).decodeAudioData(new Uint8Array(data).buffer);
  } catch {
    throw new Error("That recording couldn't be read.");
  }
  return sound.getChannelData(0);
}

/** Leaves words that were ready after I left the chat at the end of that chat's own draft, once it is called. */
async function wordsForLater(chatId: number): Promise<((words: string) => void) | null> {
  // A chat deleted meanwhile stays deleted: nothing is written for it.
  const there = await api.chats.snapshot({ chatId, tail: 1 }).catch(() => null);
  if (!there?.ok) return null;
  const empty = !there.data.items.length;
  return (words) => {
    changeDraft(chatDraftKey(chatId), (was) => insertDictation(was, was.length, words).text);
    // Something is written in it now: a new chat isn't cleared away at the next start.
    if (empty) void api.chats.setDraft({ id: chatId, draft: true }).catch(() => undefined);
  };
}

const settings = () => unwrap(api.voice.get());
const stopRun = (input: { runId: string }) => {
  const stop: (one: { runId: string }) => Promise<Result<null>> = api.voice.stop;
  void stop(input).catch(() => undefined);
};
const newId = () => crypto.randomUUID();
const sessions = new VoiceSessions({
  settings,
  // The plain sound this computer's model takes.
  wav: async (data) => encodeWav(await soundOf(data)),
  transcribe: (input) => unwrap(api.voice.transcribe(input)),
  stop: stopRun,
  later: wordsForLater,
  newId,
});

/** Always asks for this computer: the main process refuses it when a connection was picked meanwhile. */
const ahead: MicDeps['ahead'] = ({ soFar }) =>
  soFar
    ? new VoiceAhead({
        soFar,
        sound: soundOf,
        transcribe: ({ wav, runId }) =>
          unwrap(api.voice.transcribe({ engine: 'local', data: wav, mime: 'audio/wav', runId })),
        stop: stopRun,
        newId,
      })
    : null;

/** Words are on their way into this chat, or a recording waits there to be tried again. */
export const dictationWaits = (chatId: number): boolean => sessions.waits(chatId);

/**
 * Opens the microphone and records, until it is ended or dropped, or 15 minutes have passed. When any of it
 * can't be set up, the microphone is let go again: it would stay on with nothing on screen that says so.
 */
const record: MicDeps['record'] = async (on) => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
  } catch {
    throw new Error("Couldn't use the microphone. Check that one is plugged in and that Windows lets apps use it.");
  }
  let audio: AudioContext | null = null;
  let frame: number | null = null;
  let timer: number | null = null;
  const letGo = () => {
    for (const t of stream.getTracks()) t.stop();
    if (timer !== null) window.clearInterval(timer);
    if (frame !== null) cancelAnimationFrame(frame);
    void audio?.close().catch(() => undefined);
  };
  try {
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
    audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let last = 0;
    const meter = (t: number) => {
      if (t - last > 70) {
        last = t;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += ((s - 128) / 128) ** 2;
        on.level(Math.min(1, Math.sqrt(sum / samples.length) * 4));
      }
      frame = requestAnimationFrame(meter);
    };
    frame = requestAnimationFrame(meter);
    const began = Date.now();
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    timer = window.setInterval(() => {
      const ms = Date.now() - began;
      on.seconds(Math.floor(ms / 1000));
      if (ms >= MAX_RECORDING_MS) stop();
    }, 250);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const over = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        letGo();
        resolve();
        on.ended();
      };
    });
    recorder.start(1000);
    const all = async () => (chunks.length ? new Uint8Array(await new Blob(chunks).arrayBuffer()) : null);
    const capture: Capture = {
      soFar: all,
      end: async () => {
        stop();
        await over;
        const data = await all();
        return data && { data, mime: (recorder.mimeType || 'audio/webm').split(';')[0]! };
      },
      drop: stop,
    };
    return capture;
  } catch {
    letGo();
    throw new Error("The recording couldn't start. Press the microphone to try again.");
  }
};

export interface Dictation extends Omit<MicState, 'recording'> {
  state: 'idle' | 'recording' | 'working';
  /** Turning it into words can be stopped (this computer does it, and a long one takes a while). */
  stoppable: boolean;
  /** Why a recording couldn't be turned into words; it's kept until I try again or let it go. */
  failed: string | null;
  retry(): void;
  dismiss(): void;
  toggle(): void;
  cancel(): void;
  /** Stops turning this chat's recording into words; the recording is kept. */
  stop(): void;
}

/** chatId: the chat whose box this is. Words and recordings stay with it, also when I leave it. */
export function useDictation(
  onText: (text: string) => void,
  onError: (message: string) => void,
  chatId: number,
): Dictation {
  const { working, stoppable, failed } = useSyncExternalStore(
    useCallback((l: () => void) => sessions.subscribe(chatId, l), [chatId]),
    () => sessions.state(chatId),
  );
  const [shown, setShown] = useState<MicState & { chatId: number }>({ ...QUIET, chatId });
  // The same box showing another chat: nothing of the last one's.
  const { recording, seconds, level, problem } = shown.chatId === chatId ? shown : QUIET;
  const mic = useRef<VoiceMic | null>(null);
  const box = useRef({ onText, onError });
  // Both before anything else can run after a change of chat: words that are ready that very moment
  // would go into the box of the wrong one.
  useLayoutEffect(() => {
    box.current = { onText, onError };
  });
  useLayoutEffect(() => {
    const error = (message: string) => box.current.onError(message);
    const detach = sessions.attach(chatId, { words: (text) => box.current.onText(text), error });
    const m = new VoiceMic({
      chatId,
      sessions,
      settings,
      record,
      ahead,
      error,
      show: (change) => setShown((cur) => ({ ...(cur.chatId === chatId ? cur : QUIET), ...change, chatId })),
    });
    mic.current = m;
    return () => {
      m.close();
      detach();
      if (mic.current === m) mic.current = null;
    };
  }, [chatId]);

  return {
    state: working ? 'working' : recording ? 'recording' : 'idle',
    stoppable,
    seconds,
    level,
    problem,
    failed,
    retry: () => sessions.retry(chatId),
    dismiss: () => {
      mic.current?.forgetProblem();
      sessions.dismiss(chatId);
    },
    toggle: () => mic.current?.toggle(),
    cancel: () => mic.current?.cancel(),
    stop: () => sessions.stop(chatId),
  };
}

/** Above the message box when the mic can't be used yet: why, and the way to fix it. */
export function DictationProblem({ d, onFix }: { d: Dictation; onFix(at: VoiceProblem['at']): void }) {
  const p = d.problem;
  if (d.failed)
    return (
      <div className="dictate-problem" role="alert" data-testid="dictate-failed">
        <Icon name="mic" size={15} />
        <span>{d.failed} Your recording is kept.</span>
        <button type="button" className="secondary small" onClick={d.retry} data-testid="dictate-retry">
          Try again
        </button>
        <button
          type="button"
          className="ghost small icon-only"
          onClick={d.dismiss}
          aria-label="Delete the recording"
          title="Delete the recording"
        >
          <Icon name="x" size={13} />
        </button>
      </div>
    );
  if (!p) return null;
  return (
    <div className="dictate-problem" role="alert" data-testid="dictate-problem">
      <Icon name="mic" size={15} />
      <span>{p.message}</span>
      <button
        type="button"
        className="secondary small"
        onClick={() => {
          d.dismiss();
          onFix(p.at);
        }}
        data-testid="dictate-setup"
      >
        Set it up
      </button>
      <button type="button" className="ghost small icon-only" onClick={d.dismiss} aria-label="Dismiss" title="Dismiss">
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * The mic button, and while recording, the time, a dot that follows my voice, and Cancel. `onUsed`: one of them
 * was pressed. It is gone then, with the focus on it, so the message box takes that back.
 */
export function DictateButton({ d, onUsed }: { d: Dictation; onUsed(): void }) {
  const press = (what: () => void) => () => {
    what();
    onUsed();
  };
  const workingPhase = useLoadingPhase(d.state === 'working');
  if (d.state === 'recording')
    return (
      <span className="dictating" data-testid="dictating">
        <span className="dictate-dot" style={{ transform: `scale(${0.7 + d.level * 0.9})` }} aria-hidden="true" />
        <span className="dictate-time" aria-live="off">
          {clock(d.seconds)}
        </span>
        <button
          type="button"
          className="ghost small icon-only"
          onClick={press(d.cancel)}
          aria-label="Cancel recording"
          title="Cancel recording"
          data-testid="dictate-cancel"
        >
          <Icon name="x" size={14} />
        </button>
        <button
          type="button"
          className="secondary send-button dictate-stop"
          onClick={press(d.toggle)}
          aria-label="Stop and transcribe"
          title="Stop and put the words in the box (Ctrl+Shift+Space)"
          data-testid="dictate"
        >
          <Icon name="check" size={15} />
        </button>
      </span>
    );
  if (d.state === 'working' && d.stoppable)
    return (
      <span className="dictating" data-testid="dictate-working">
        {workingPhase === 'loader' && <span className="dictate-spinner" aria-hidden="true" />}
        <span role="status">Transcribing</span>
        <button
          type="button"
          className="ghost small icon-only"
          onClick={press(d.stop)}
          aria-label="Stop transcribing"
          title="Stop transcribing (your recording is kept)"
          data-testid="dictate-stop"
        >
          <Icon name="x" size={14} />
        </button>
      </span>
    );
  return (
    <button
      type="button"
      className="ghost send-button dictate-button"
      onClick={press(d.toggle)}
      disabled={d.state === 'working'}
      aria-busy={d.state === 'working' || undefined}
      aria-label={d.state === 'working' ? 'Transcribing' : 'Dictate'}
      title={d.state === 'working' ? 'Turning your words into text...' : 'Dictate (Ctrl+Shift+Space)'}
      data-testid="dictate"
    >
      {workingPhase === 'loader' ? (
        <span className="dictate-spinner" aria-hidden="true" />
      ) : (
        <Icon name="mic" size={16} />
      )}
    </button>
  );
}
