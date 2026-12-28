// Settings, Voice and Quick Ask: which connection transcribes, with which model, and my own words to listen for.
// No Electron imports.
import type { Connection } from '../shared/profiles';
import type { VoiceProblem, VoiceSettings } from '../shared/types';
import { DEFAULT_VOICE_MODEL } from './transcribe';

interface SettingStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export const VOICE_KEY = 'voice';

/** The connection kinds that can transcribe: OpenAI, and any server that speaks its API. */
export const canTranscribe = (c: Pick<Connection, 'kind'>) => c.kind === 'openai' || c.kind === 'openai-compatible';

/** What's saved, without what's worked out from my connections. */
type SavedVoice = Omit<VoiceSettings, 'connections' | 'problem'>;

export function getVoice(store: SettingStore): SavedVoice {
  const saved = store.getSetting<Partial<Record<string, unknown>>>(VOICE_KEY, {});
  return {
    connectionId: typeof saved.connectionId === 'string' ? saved.connectionId : null,
    model: typeof saved.model === 'string' && saved.model ? saved.model : DEFAULT_VOICE_MODEL,
    words: typeof saved.words === 'string' ? saved.words : '',
  };
}

export function setVoice(store: SettingStore, next: SavedVoice): void {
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

/**
 * Why speech to text can't work now, and the part of Settings that fixes it; null when it can. The
 * mic asks before it records, so I never talk into something that has nowhere to go.
 */
export function voiceProblem(picked: string | null, connections: readonly Connection[]): VoiceProblem | null {
  const conn = voiceConnection(picked, connections);
  if (!conn)
    return connections.some(canTranscribe)
      ? {
          message: 'Speech to text needs to know which connection to use: pick one, or add a key to it.',
          at: 'voice-settings',
        }
      : {
          message: 'Speech to text needs an OpenAI API key, or your own server that speaks its API.',
          at: 'settings-connections',
        };
  if (conn.kind === 'openai' && !conn.hasKey)
    return { message: `Speech to text needs an API key on "${conn.label}".`, at: 'settings-connections' };
  return null;
}
