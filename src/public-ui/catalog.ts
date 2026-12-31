// UI catalog aligned with electron/shared/profiles.ts (docs/contracts.md v1).
// Plain geometric icons (never vendor logos), accessible labels for the offered hex colors,
// fallback model lists per public connection kind, and Settings sections.
import {
  CONNECTION_KIND_NAMES,
  DEFAULT_ICON,
  PROFILE_COLORS,
  PROFILE_ICONS,
  PUBLIC_CONNECTION_KINDS,
  type ConnectionKind,
  type Edition,
  type ProfileIcon,
  type PublicConnectionKind,
} from '../../electron/shared/profiles';
import type { IconName } from '../components/Icon';

export type SettingsSectionId =
  | 'connect'
  | 'connections'
  | 'subscriptions'
  | 'profiles'
  | 'crews'
  | 'folder'
  | 'safety'
  | 'tools'
  | 'browser'
  | 'images'
  | 'voice'
  | 'quickask'
  | 'profile'
  | 'phone'
  | 'updates'
  | 'appearance'
  | 'storage'
  | 'about';

/** The groups the pages stand in, each under its name in the list. */
export type SettingsGroupId = 'models' | 'workspace' | 'app' | 'nightport';
export const SETTINGS_GROUP_LABELS: Record<SettingsGroupId, string> = {
  models: 'Models',
  workspace: 'Workspace',
  app: 'App',
  nightport: 'Nightport',
};

export interface ProviderUiMeta {
  kind: PublicConnectionKind;
  name: string;
  shortName: string;
  summary: string;
  requiresKey: boolean;
  /** Whether a base URL input is shown: required (openai-compatible, ollama), optional (openai), or none (anthropic, gemini). */
  baseUrlMode: 'none' | 'optional' | 'required';
  defaultBaseUrl?: string;
  keyPlaceholder?: string;
  keyHint?: string;
  fallbackModels: readonly string[];
  defaultColor: string;
  defaultIcon: ProfileIcon;
}

export const PROVIDER_UI_LIST: readonly ProviderUiMeta[] = [
  {
    kind: 'anthropic',
    name: CONNECTION_KIND_NAMES.anthropic,
    shortName: 'Anthropic',
    summary: 'Claude models through your Anthropic API key.',
    requiresKey: true,
    baseUrlMode: 'none',
    keyPlaceholder: 'sk-ant-api03-...',
    keyHint: 'Create a key at console.anthropic.com. Stored in your OS encrypted keychain on this device.',
    fallbackModels: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
    defaultColor: PROFILE_COLORS[0],
    defaultIcon: DEFAULT_ICON.anthropic,
  },
  {
    kind: 'openai',
    name: CONNECTION_KIND_NAMES.openai,
    shortName: 'OpenAI',
    summary: 'GPT and reasoning models through your OpenAI API key (optional proxy address).',
    requiresKey: true,
    baseUrlMode: 'optional',
    keyPlaceholder: 'sk-proj-...',
    keyHint: 'Create a key at platform.openai.com. Leave Base URL blank to use api.openai.com.',
    fallbackModels: ['gpt-5', 'gpt-5-mini', 'o3', 'o4-mini'],
    defaultColor: PROFILE_COLORS[1],
    defaultIcon: DEFAULT_ICON.openai,
  },
  {
    kind: 'gemini',
    name: CONNECTION_KIND_NAMES.gemini,
    shortName: 'Gemini',
    summary: 'Google Gemini models through your Google AI Studio key.',
    requiresKey: true,
    baseUrlMode: 'none',
    keyPlaceholder: 'AIzaSy...',
    keyHint: 'Create a key at aistudio.google.com. Add multiple keys to run separate Gemini profiles.',
    fallbackModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    defaultColor: PROFILE_COLORS[2],
    defaultIcon: DEFAULT_ICON.gemini,
  },
  {
    kind: 'openai-compatible',
    name: CONNECTION_KIND_NAMES['openai-compatible'],
    shortName: 'OpenAI-compat',
    summary: 'OpenRouter, LM Studio, LiteLLM, vLLM, or any OpenAI-compatible /v1 host.',
    requiresKey: true,
    baseUrlMode: 'required',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    keyHint: 'Use https:// for remote hosts; plain http:// is only allowed for local or LAN hosts.',
    fallbackModels: ['anthropic/claude-sonnet-4.5', 'google/gemini-2.5-pro', 'openai/gpt-5', 'deepseek/deepseek-r1'],
    defaultColor: PROFILE_COLORS[3],
    defaultIcon: DEFAULT_ICON['openai-compatible'],
  },
  {
    kind: 'ollama',
    name: CONNECTION_KIND_NAMES.ollama,
    shortName: 'Ollama',
    summary: 'Local models on this computer or your LAN. No API key needed.',
    requiresKey: false,
    baseUrlMode: 'required',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    keyHint: 'Runs locally with Ollama. Keep 127.0.0.1 unless you intentionally reach another local host.',
    fallbackModels: ['qwen3:14b', 'llama3.3:70b', 'gemma3:27b', 'deepseek-r1:14b'],
    defaultColor: PROFILE_COLORS[9],
    defaultIcon: DEFAULT_ICON.ollama,
  },
] as const;

export const PROVIDER_UI_BY_KIND: Record<PublicConnectionKind, ProviderUiMeta> = Object.fromEntries(
  PROVIDER_UI_LIST.map((p) => [p.kind, p]),
) as Record<PublicConnectionKind, ProviderUiMeta>;

export function isPublicConnectionKind(kind: ConnectionKind): kind is PublicConnectionKind {
  return (PUBLIC_CONNECTION_KINDS as readonly string[]).includes(kind);
}

export function shortKindLabel(kind: ConnectionKind): string {
  if (isPublicConnectionKind(kind)) return PROVIDER_UI_BY_KIND[kind].shortName;
  return CONNECTION_KIND_NAMES[kind] ?? kind;
}

export interface ProfileIconVisual {
  id: ProfileIcon;
  label: string;
  kind: 'fill' | 'stroke';
  path: string;
}

/** All 12 plain geometric marks defined by electron/shared/profiles.ts PROFILE_ICONS. */
export const PROFILE_ICON_VISUALS: Record<ProfileIcon, ProfileIconVisual> = {
  spark: {
    id: 'spark',
    label: 'Four-point spark',
    kind: 'fill',
    path: 'M12 2.8c.7 4.7 4.5 8.5 9.2 9.2-4.7.7-8.5 4.5-9.2 9.2-.7-4.7-4.5-8.5-9.2-9.2 4.7-.7 8.5-4.5 9.2-9.2z',
  },
  asterisk: {
    id: 'asterisk',
    label: 'Asterisk',
    kind: 'stroke',
    path: 'M12 4v16M4 12h16M6.3 6.3l11.4 11.4M17.7 6.3L6.3 17.7',
  },
  hexagon: {
    id: 'hexagon',
    label: 'Hexagon',
    kind: 'fill',
    path: 'M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z',
  },
  circle: {
    id: 'circle',
    label: 'Circle',
    kind: 'fill',
    path: 'M12 4.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15z',
  },
  ring: {
    id: 'ring',
    label: 'Ring',
    kind: 'stroke',
    path: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z',
  },
  diamond: {
    id: 'diamond',
    label: 'Diamond',
    kind: 'fill',
    path: 'M12 3.2L20.8 12L12 20.8L3.2 12Z',
  },
  square: {
    id: 'square',
    label: 'Square',
    kind: 'fill',
    path: 'M5 5h14v14H5z',
  },
  triangle: {
    id: 'triangle',
    label: 'Triangle',
    kind: 'fill',
    path: 'M12 4L20.5 19H3.5Z',
  },
  bolt: {
    id: 'bolt',
    label: 'Bolt',
    kind: 'fill',
    path: 'M13.2 2.8L4.8 13.5h5.8L9.8 21.2l9.4-10.7h-6z',
  },
  leaf: {
    id: 'leaf',
    label: 'Leaf',
    kind: 'stroke',
    path: 'M19.5 4.5C13 4.5 7 8 5.5 14.5c-.5 2.1.5 4.2 2.6 4.7 6.5 1.5 11.4-4.5 11.4-14.7zM6 18.5l7.5-7.5',
  },
  star: {
    id: 'star',
    label: 'Five-point star',
    kind: 'fill',
    path: 'M12 3.2l2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.9z',
  },
  wave: {
    id: 'wave',
    label: 'Wave',
    kind: 'stroke',
    path: 'M3.5 12c2-3.5 4.5-3.5 6.5 0s4.5 3.5 6.5 0c1-1.8 2.2-2.6 4-2.6',
  },
};

export const PROFILE_ICON_LIST: readonly ProfileIconVisual[] = PROFILE_ICONS.map((id) => PROFILE_ICON_VISUALS[id]);

export const PROFILE_COLOR_LABELS: Record<string, string> = {
  '#d97757': 'Clay',
  '#10a37f': 'Green',
  '#4f8ff7': 'Blue',
  '#a78bfa': 'Violet',
  '#f472b6': 'Pink',
  '#f59e0b': 'Amber',
  '#22d3ee': 'Cyan',
  '#ef4444': 'Red',
  '#84cc16': 'Lime',
  '#94a3b8': 'Slate',
};

export function labelForColor(hex: string): string {
  return PROFILE_COLOR_LABELS[hex.toLowerCase()] ?? hex.toUpperCase();
}

export function softTint(hex: string): string {
  return `color-mix(in oklch, ${hex} 16%, transparent)`;
}

export function borderTint(hex: string): string {
  return `color-mix(in oklch, ${hex} 44%, transparent)`;
}

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
  icon: IconName;
  group: SettingsGroupId;
  /** One plain line under the page's title: what is on it. */
  summary: string;
  privateOnly?: boolean;
  /** Only where Nightport runs on this computer (not in a browser or on the phone). */
  desktopOnly?: boolean;
}

const ALL_SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  {
    id: 'connections',
    label: 'AIs and accounts',
    icon: 'bolt',
    group: 'models',
    summary:
      'The AIs your chats use: plans you sign in to, API keys, and model servers on this computer. You need at least one.',
  },
  {
    id: 'profiles',
    label: 'Model profiles',
    icon: 'sparkle',
    group: 'models',
    summary:
      'Named models, each with its own shape and color, and crews of them that answer together in folders and huddles.',
  },
  {
    id: 'tools',
    label: 'Tools and MCP',
    icon: 'plug',
    group: 'workspace',
    summary:
      'More your chats can do: ZestSSH, tool servers, plugins and project profiles. Normal chats need none of it.',
    desktopOnly: true,
  },
  {
    id: 'browser',
    label: 'Browser',
    icon: 'external',
    group: 'workspace',
    summary: 'Let your chats open, read and use pages in Chrome or Edge, through the Nightport extension.',
    desktopOnly: true,
  },
  {
    id: 'folder',
    label: 'Memory and vault',
    icon: 'book',
    group: 'workspace',
    summary: 'Where chats keep their files, and what every model knows before your first message.',
    desktopOnly: true,
  },
  {
    id: 'images',
    label: 'Images and local AI',
    icon: 'image',
    group: 'workspace',
    summary: 'Making images with Gemini or ComfyUI, and the local model that takes quick jobs.',
    desktopOnly: true,
  },
  {
    id: 'voice',
    label: 'Voice and Quick Ask',
    icon: 'mic',
    group: 'workspace',
    summary: 'Talking instead of typing, and a small prompt you can open from anywhere.',
    desktopOnly: true,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'eye',
    group: 'app',
    summary: 'How Nightport looks on this computer: its colors and how much fits on the screen.',
  },
  {
    id: 'safety',
    label: 'Recording and privacy',
    icon: 'shield',
    group: 'app',
    summary: 'Hiding names and paths for screen recordings, and what models may never read or do.',
  },
  {
    id: 'phone',
    label: 'Devices and phone',
    icon: 'phone',
    group: 'app',
    summary: 'How Nightport shows you, and using it from your phone over your own network.',
  },
  {
    id: 'storage',
    label: 'Storage and backup',
    icon: 'archive',
    group: 'nightport',
    summary: 'Data backups, Google Drive asset archives and space used by finished chats.',
    desktopOnly: true,
  },
  {
    id: 'about',
    label: 'About and updates',
    icon: 'info',
    group: 'nightport',
    summary: 'Version, updates, license and support. Join Discord or contact us privately.',
  },
] as const;

export function settingsSectionsFor(edition: Edition | null, desktop = true): readonly SettingsSectionMeta[] {
  return ALL_SETTINGS_SECTIONS.filter((s) => (edition === 'private' || !s.privateOnly) && (desktop || !s.desktopOnly));
}

/** Maps Settings deep-link element ids (from Command Palette, Brain, or operator cards) to their section. */
export const SETTINGS_ANCHOR_TO_SECTION: Record<string, SettingsSectionId> = {
  'settings-connect': 'connections',
  'settings-voice': 'voice',
  'settings-quickask': 'voice',
  'settings-connections': 'connections',
  'voice-settings': 'voice',
  'settings-subscriptions': 'connections',
  'settings-models': 'connections',
  'settings-keys': 'connections',
  'settings-claude-accounts': 'connections',
  'settings-profiles': 'profiles',
  'settings-crews': 'profiles',
  'settings-workspace': 'folder',
  'settings-folder': 'folder',
  'settings-recording': 'safety',
  'settings-appearance': 'appearance',
  'settings-safety': 'safety',
  'quick-ask-settings': 'voice',
  'mcp-servers': 'tools',
  'project-profiles': 'tools',
  'lab-for-claude': 'tools',
  'browser-settings': 'browser',
  'settings-images': 'images',
  'settings-profile': 'phone',
  'settings-phone': 'phone',
  'desktop-link': 'phone',
  'settings-storage': 'storage',
  'settings-copies': 'storage',
  'settings-auto-archive': 'storage',
  'settings-updates': 'about',
  'settings-about': 'about',
};

export function settingsPageFor(id: SettingsSectionId): SettingsSectionId {
  return SETTINGS_ANCHOR_TO_SECTION[`settings-${id}`] ?? id;
}

export const COPYRIGHT_LINE = '© 2026 Affluent Labs LLC. All rights reserved.';
