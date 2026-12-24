// Recording mode in the page (electron/shared/recording.ts does the masking). One Redactor for the
// whole window: a component asks it for a name's stand-in, and while the mode is off it hands back
// what it was given, so call sites need no "is it on" of their own.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Redactor, type RecordingState, type RedactLevel } from '../electron/shared/recording';
import type { NightportApi } from '../electron/shared/types';

// Reached for when used, not when this file is loaded: components that only show names import the
// hooks here, and their pure helpers are tested without a window.
const recordingApi = (): NightportApi['recording'] =>
  (window as unknown as { switchboard: NightportApi }).switchboard.recording;
const unwrapped = async (p: ReturnType<NightportApi['recording']['get']>): Promise<RecordingState> => {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

const OFF: RecordingState = { on: false, level: 'strict', salt: '' };

interface RecordingValue {
  state: RecordingState;
  /** The masker. Its methods change what they return when the state does; `version` says when. */
  redactor: Redactor;
  version: number;
  set(change: { on?: boolean; level?: RedactLevel }): Promise<void>;
  /** Names that may be shown, so two that would look alike are told apart (and found in sentences). */
  register(names: Iterable<string | null | undefined>): void;
}

const Ctx = createContext<RecordingValue>({
  state: OFF,
  redactor: new Redactor(OFF),
  version: 0,
  set: async () => undefined,
  register: () => undefined,
});

export function RecordingProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<RecordingState>(OFF);
  const [version, setVersion] = useState(0);
  const redactor = useRef(new Redactor(OFF)).current;

  const take = useCallback(
    (next: RecordingState) => {
      redactor.update(next);
      setState(next);
      setVersion((v) => v + 1);
    },
    [redactor],
  );

  useEffect(() => {
    let live = true;
    const load = () =>
      unwrapped(recordingApi().get())
        .then((s) => {
          if (live) take(s);
        })
        .catch(() => undefined);
    void load();
    // Another window of the app may have switched it: this one follows when it comes to the front.
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [take]);

  const set = useCallback(
    async (change: { on?: boolean; level?: RedactLevel }) => {
      take(await unwrapped(recordingApi().set(change)));
    },
    [take],
  );

  const register = useCallback(
    (names: Iterable<string | null | undefined>) => {
      if (redactor.register(names)) setVersion((v) => v + 1);
    },
    [redactor],
  );

  // The body's class lets CSS cover what can't be masked as text (a pairing QR, a profile picture).
  useEffect(() => {
    document.body.classList.toggle('recording', state.on);
    return () => document.body.classList.remove('recording');
  }, [state.on]);

  const value = useMemo(() => ({ state, redactor, version, set, register }), [state, redactor, version, set, register]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The whole of it: the state, the switch and the masker. */
export const useRecording = (): RecordingValue => useContext(Ctx);

/** The masker alone, for a component that only shows names. */
export function useRedactor(): Redactor {
  return useContext(Ctx).redactor;
}

/** Registers the names a screen is about to show (projects, folders, chats), as they change. */
export function useRecordingNames(names: readonly (string | null | undefined)[]): void {
  const { register } = useContext(Ctx);
  const key = names.join('\u0000');
  useEffect(() => {
    register(names);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the joined key stands for the list
  }, [key, register]);
}
