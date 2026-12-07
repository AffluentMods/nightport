// Settings, Voice: which connection transcribes, with which model, and my own words to listen for.
// No Electron imports.
import type { Connection } from '../shared/profiles';
import type { VoiceSettings } from '../shared/types';
import { DEFAULT_VOICE_MODEL } from './transcribe';

interface SettingStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export const VOICE_KEY = 'voice';

/** The connection kinds that can transcribe: OpenAI, and any server that speaks its API. */
export const canTranscribe = (c: Pick<Connection, 'kind'>) => c.kind === 'openai' || c.kind === 'openai-compatible';

export function getVoice(store: SettingStore): Omit<VoiceSettings, 'connections'> {
  const saved = store.getSetting<Partial<Record<string, unknown>>>(VOICE_KEY, {});
  return {
    connectionId: typeof saved.connectionId === 'string' ? saved.connectionId : null,
    model: typeof saved.model === 'string' && saved.model ? saved.model : DEFAULT_VOICE_MODEL,
    words: typeof saved.words === 'string' ? saved.words : '',
  };
}

export function setVoice(store: SettingStore, next: Omit<VoiceSettings, 'connections'>): void {
  store.setSetting(VOICE_KEY, {
    connectionId: next.connectionId,
    model: next.model.trim() || DEFAULT_VOICE_MODEL,
    words: next.words,
  });
}

/**
 * The connection that transcribes: the one picked, while it still exists and can; otherwise the
 * first OpenAI connection with a key, then the first one that can.
 */
export function voiceConnection(picked: string | null, connections: readonly Connection[]): Connection | null {
  const usable = connections.filter(canTranscribe);
  return (
    usable.find((c) => c.id === picked) ??
    usable.find((c) => c.kind === 'openai' && c.hasKey) ??
    usable.find((c) => c.hasKey) ??
    null
  );
}
