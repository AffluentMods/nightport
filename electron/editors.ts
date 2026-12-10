// Who may change files and run commands, per AI: my choice in Settings (Who can edit), with a
// button on a chat's notice when something was refused. Claude and Gemini edit by default; Codex
// reviews and suggests. Ollama and Claude through the API only answer, always. No Electron imports.
import { DEFAULT_EDITORS, EDITOR_PROVIDERS, type EditorProvider, type Editors, type ProviderId } from './shared/types';

export const EDITORS_KEY = 'editors';

interface SettingStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export const isEditorProvider = (p: string): p is EditorProvider => (EDITOR_PROVIDERS as readonly string[]).includes(p);

export function getEditors(store: SettingStore): Editors {
  const saved = store.getSetting<Partial<Record<string, unknown>>>(EDITORS_KEY, {});
  const out = { ...DEFAULT_EDITORS };
  for (const p of EDITOR_PROVIDERS) if (typeof saved?.[p] === 'boolean') out[p] = saved[p] as boolean;
  return out;
}

export function setEditor(store: SettingStore, provider: EditorProvider, canEdit: boolean): Editors {
  const next = { ...getEditors(store), [provider]: canEdit };
  store.setSetting(EDITORS_KEY, next);
  return next;
}

/** Whether a chat on this AI may change files and run commands. */
/**
 * Claude, Gemini and Codex all change files and run commands (the user, 2026-12-03: "remove the
 * 'who can edit' gate"); Ollama and Claude through the API only answer.
 */
export function canEdit(_store: SettingStore, provider: ProviderId): boolean {
  return isEditorProvider(provider);
}

const NAMES: Record<EditorProvider, string> = { claude: 'Claude', gemini: 'Gemini', codex: 'Codex' };

/** What a model is told about its part, instead of a tier: it edits, or it reviews and suggests. */
export function roleLine(provider: ProviderId, editor: boolean): string {
  if (!isEditorProvider(provider)) return '';
  const others = EDITOR_PROVIDERS.filter((p) => p !== provider)
    .map((p) => NAMES[p])
    .join(' and ');
  return editor
    ? `You can change files and run commands in this project. the user often works with ${others} on the same repo at the same time, so keep to the files your task needs and say which files you changed.`
    : "You review code and offer suggestions and ideas; in this app you can't change files or run commands that change anything. Put fixes in your reply (as a patch or exact edits) for the user or an editor chat to apply.";
}
