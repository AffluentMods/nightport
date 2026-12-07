// Speech to text in the message box: the mic button records (click again, or Ctrl+Shift+Space, to
// stop; the x drops it), then the recording goes to Settings, Voice's connection and the words land
// in the box where the caret was. Nothing leaves the PC until I stop.
import { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { Icon } from './Icon';

export { insertDictation } from './dictationText';

/** A recording stops by itself after this long. */
export const MAX_RECORDING_MS = 15 * 60 * 1000;

type State = 'idle' | 'recording' | 'working';

const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];

export interface Dictation {
  state: State;
  seconds: number;
  /** 0 to 1: how loud it is right now, for the dot. */
  level: number;
  toggle(): void;
  cancel(): void;
}

export function useDictation(onText: (text: string) => void, onError: (message: string) => void): Dictation {
  const [state, setState] = useState<State>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const rec = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    audio: AudioContext;
    chunks: Blob[];
    keep: boolean;
    timers: number[];
    frame: number;
  } | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const release = () => {
    const r = rec.current;
    if (!r) return;
    for (const t of r.timers) window.clearInterval(t);
    cancelAnimationFrame(r.frame);
    for (const t of r.stream.getTracks()) t.stop();
    void r.audio.close().catch(() => undefined);
  };

  useEffect(
    () => () => {
      // Leaving the chat mid-recording drops it.
      if (rec.current) {
        rec.current.keep = false;
        if (rec.current.recorder.state !== 'inactive') rec.current.recorder.stop();
        release();
        rec.current = null;
      }
    },
    [],
  );

  const start = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      onErrorRef.current(
        "Couldn't use the microphone. Check that one is plugged in and that Windows lets apps use it.",
      );
      return;
    }
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
    const audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const r = { recorder, stream, audio, chunks: [] as Blob[], keep: true, timers: [] as number[], frame: 0 };
    rec.current = r;
    let last = 0;
    const meter = (t: number) => {
      if (t - last > 70) {
        last = t;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += ((s - 128) / 128) ** 2;
        setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 4));
      }
      r.frame = requestAnimationFrame(meter);
    };
    r.frame = requestAnimationFrame(meter);
    const began = Date.now();
    setSeconds(0);
    r.timers.push(
      window.setInterval(() => {
        const ms = Date.now() - began;
        setSeconds(Math.floor(ms / 1000));
        if (ms >= MAX_RECORDING_MS && recorder.state === 'recording') recorder.stop();
      }, 250),
    );
    recorder.ondataavailable = (e) => {
      if (e.data.size) r.chunks.push(e.data);
    };
    recorder.onstop = () => {
      release();
      rec.current = null;
      setLevel(0);
      if (!r.keep || !r.chunks.length) {
        setState('idle');
        return;
      }
      const type = (recorder.mimeType || 'audio/webm').split(';')[0]!;
      const blob = new Blob(r.chunks, { type });
      setState('working');
      void blob
        .arrayBuffer()
        .then((buf) => unwrap(api.voice.transcribe({ data: new Uint8Array(buf), mime: type })))
        .then((text) => {
          if (text.trim()) onTextRef.current(text);
          else onErrorRef.current('No words were heard in that recording.');
        })
        .catch((e: unknown) => onErrorRef.current(e instanceof Error ? e.message : String(e)))
        .finally(() => setState('idle'));
    };
    recorder.start(1000);
    setState('recording');
  };

  return {
    state,
    seconds,
    level,
    toggle: () => {
      if (state === 'working') return;
      if (rec.current) {
        if (rec.current.recorder.state !== 'inactive') rec.current.recorder.stop();
        return;
      }
      void start();
    },
    cancel: () => {
      if (!rec.current) return;
      rec.current.keep = false;
      if (rec.current.recorder.state !== 'inactive') rec.current.recorder.stop();
    },
  };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The mic button, and while recording, the time, a dot that follows my voice, and Cancel. */
export function DictateButton({ d }: { d: Dictation }) {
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
          onClick={d.cancel}
          aria-label="Cancel recording"
          title="Cancel recording"
          data-testid="dictate-cancel"
        >
          <Icon name="x" size={14} />
        </button>
        <button
          type="button"
          className="secondary send-button dictate-stop"
          onClick={d.toggle}
          aria-label="Stop and transcribe"
          title="Stop and put the words in the box (Ctrl+Shift+Space)"
          data-testid="dictate"
        >
          <Icon name="check" size={15} />
        </button>
      </span>
    );
  return (
    <button
      type="button"
      className="ghost send-button dictate-button"
      onClick={d.toggle}
      disabled={d.state === 'working'}
      aria-label={d.state === 'working' ? 'Transcribing' : 'Dictate'}
      title={d.state === 'working' ? 'Turning your words into text...' : 'Dictate (Ctrl+Shift+Space)'}
      data-testid="dictate"
    >
      {d.state === 'working' ? <span className="dictate-spinner" aria-hidden="true" /> : <Icon name="mic" size={16} />}
    </button>
  );
}
