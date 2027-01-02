// What Settings has: its nine pages, and every single setting with the name it had before 2.0, so the search, the
// old links and the test that nothing is lost (tests/unit/settings-catalog.test.ts) all go by one list.
import type { Edition } from '../../electron/shared/profiles';
import type { IconName } from '../components/Icon';

export const SETTINGS_PAGES = [
  { id: 'common', label: 'Common', icon: 'settings' },
  { id: 'ais', label: 'Your AIs', icon: 'bolt' },
  { id: 'usage', label: 'Plans and usage', icon: 'gauge' },
  { id: 'phone', label: 'Your phone', icon: 'phone' },
  { id: 'look', label: 'Look and text', icon: 'eye' },
  { id: 'privacy', label: 'Privacy', icon: 'shield' },
  { id: 'tools', label: 'Extra tools', icon: 'plug' },
  { id: 'storage', label: 'Storage and backup', icon: 'archive' },
  { id: 'about', label: 'About', icon: 'info' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];
export type SettingsPageId = (typeof SETTINGS_PAGES)[number]['id'];

export const isSettingsPage = (id: string): id is SettingsPageId => SETTINGS_PAGES.some((p) => p.id === id);
export const settingsPageLabel = (id: SettingsPageId): string => SETTINGS_PAGES.find((p) => p.id === id)!.label;

/** The pages Settings had until 1.8, by the ids links used, and where most of each one is now. */
export const OLD_PAGES: Record<string, { label: string; page: SettingsPageId }> = {
  connections: { label: 'AIs and accounts', page: 'ais' },
  profiles: { label: 'Model profiles', page: 'ais' },
  tools: { label: 'Tools and MCP', page: 'tools' },
  browser: { label: 'Browser', page: 'tools' },
  folder: { label: 'Memory and vault', page: 'storage' },
  images: { label: 'Images and local AI', page: 'tools' },
  voice: { label: 'Voice and Quick Ask', page: 'tools' },
  appearance: { label: 'Appearance', page: 'look' },
  safety: { label: 'Recording and privacy', page: 'privacy' },
  phone: { label: 'Devices and phone', page: 'phone' },
  storage: { label: 'Storage and backup', page: 'storage' },
  about: { label: 'About and updates', page: 'about' },
};

/** Ids that links from elsewhere use (Help, the command box, a chat's cards). Every one from 1.8 still opens. */
export const SETTINGS_ANCHORS: Record<string, SettingsPageId> = {
  'settings-connect': 'ais',
  'settings-connections': 'ais',
  'settings-subscriptions': 'ais',
  'settings-models': 'ais',
  'settings-keys': 'ais',
  'settings-claude-accounts': 'ais',
  'settings-profiles': 'ais',
  'settings-crews': 'ais',
  'settings-memory': 'ais',
  'settings-usage': 'usage',
  'settings-tools': 'tools',
  'settings-browser': 'tools',
  'settings-voice': 'tools',
  'settings-quickask': 'tools',
  'voice-settings': 'tools',
  'quick-ask-settings': 'tools',
  'mcp-servers': 'tools',
  'project-profiles': 'tools',
  'lab-for-claude': 'tools',
  'browser-settings': 'tools',
  'settings-images': 'tools',
  'settings-workspace': 'storage',
  'settings-folder': 'storage',
  'settings-storage': 'storage',
  'settings-copies': 'storage',
  'settings-auto-archive': 'storage',
  'set-backup': 'storage',
  'set-put-back': 'storage',
  'settings-recording': 'privacy',
  'settings-safety': 'privacy',
  'settings-appearance': 'look',
  'settings-profile': 'common',
  'set-notices': 'common',
  'settings-phone': 'phone',
  'desktop-link': 'phone',
  'settings-updates': 'about',
  'settings-about': 'about',
};

/** Ids from before 2.0 whose part has another id now. */
const ANCHOR_IS: Record<string, string> = {
  'settings-connections': 'settings-keys',
  'settings-subscriptions': 'settings-claude-accounts',
  'settings-tools': 'mcp-servers',
  'settings-browser': 'browser-settings',
  'voice-settings': 'settings-voice',
  'quick-ask-settings': 'settings-quickask',
  'settings-workspace': 'settings-folder',
  'desktop-link': 'settings-phone',
};

/** Where a link into Settings leads: a page, and the part of it when the link names one. */
export function settingsPlace(id: string): { page: SettingsPageId; at: string | null } | null {
  const page = settingsPageOf(id);
  if (!page) return null;
  if (isSettingsPage(id)) return { page, at: null };
  const anchor = Object.hasOwn(SETTINGS_ANCHORS, id) ? id : `settings-${id}`;
  return { page, at: Object.hasOwn(SETTINGS_ANCHORS, anchor) ? `#${ANCHOR_IS[anchor] ?? anchor}` : null };
}

/** The page an id belongs to: a part of a page, a page's own id, or a page's id from before 2.0. */
export function settingsPageOf(id: string): SettingsPageId | null {
  if (Object.hasOwn(SETTINGS_ANCHORS, id)) return SETTINGS_ANCHORS[id]!;
  if (isSettingsPage(id)) return id;
  return Object.hasOwn(OLD_PAGES, id) ? OLD_PAGES[id]!.page : null;
}

/** Pages of their own that a search in Settings finds too. */
export type SettingsLink = 'notes' | 'skills' | 'orchestrator' | 'getStarted' | 'shortcuts';

export interface SettingEntry {
  id: string;
  /** What it is called now. */
  name: string;
  /** What it was called until 1.8, when that was something else; shown as "Was: ...". */
  was?: string;
  /** The page it was on until 1.8 (OLD_PAGES). None: it is new, or it was on no page of Settings. */
  from?: string;
  page: SettingsPageId;
  /** Where it is on the page. Some show only when they make sense (a phone is connected): then `part` is shown. */
  at: string;
  /** The part of the page that always shows. */
  part: string;
  /** Opens this instead of a place on a page. */
  opens?: SettingsLink;
  /** Other words people look for it with. */
  words?: string;
  /** Only in this build. */
  edition?: Edition;
}

const t = (testId: string) => `[data-testid="${testId}"]`;

type Short = Omit<SettingEntry, 'page' | 'part' | 'at'> & { at?: string };

/** One part of a page, and the settings in it. */
const part = (page: SettingsPageId, from: string | undefined, where: string, list: Short[]): SettingEntry[] =>
  list.map((e) => ({ from, at: where, ...e, page, part: where }));

export const SETTINGS: readonly SettingEntry[] = [
  ...part('common', undefined, '#set-common', [
    { id: 'new-chat-mode', name: 'What AIs may do', words: 'new chats ask first auto permission mode allowed safe' },
    {
      id: 'notices',
      name: 'Tell me when',
      at: '#set-notices',
      words: 'notification sound windows alert message bell finished needs me',
    },
  ]),
  ...part('common', 'appearance', '#set-view', [
    { id: 'simple-view', name: 'Simple view', words: 'hide advanced beginner show everything more' },
  ]),
  ...part('common', 'phone', '#settings-profile', [
    { id: 'your-name', name: 'Your name', was: 'Name', at: '#profile-name-input', words: 'you profile display' },
    { id: 'your-picture', name: 'Your picture', was: 'Picture', words: 'you avatar photo profile' },
  ]),

  ...part('ais', 'connections', '#settings-claude-accounts', [
    {
      id: 'accounts',
      name: 'Sign in to an AI',
      was: 'Accounts',
      words: 'claude chatgpt codex gemini login log signed out subscription plan antigravity',
    },
    {
      id: 'add-account',
      name: 'Add another AI or account',
      was: 'Add account',
      at: '#set-add-account',
      words: 'second work',
    },
    { id: 'account-new-chats', name: 'Which account new chats use', was: 'Use for new chats', words: 'default' },
    { id: 'account-manage', name: 'Rename or remove an account', was: 'Rename', words: 'sign out delete folder' },
    { id: 'account-check', name: 'Check all AIs', was: 'Check all', at: t('accounts-check'), words: 'ready test' },
    {
      id: 'helper-account',
      name: 'Which account helpers use',
      was: 'Helpers (/helper) use',
      at: '#claude-helper-account',
      words: 'claude',
    },
    {
      id: 'setup-again',
      name: 'Set up again',
      was: 'Guided setup',
      at: '#set-setup',
      words: 'first run start wizard',
    },
  ]),
  ...part('ais', 'connections', '#settings-models', [
    {
      id: 'local-models',
      name: 'AIs on this computer',
      was: 'Local and API models',
      words: 'ollama free offline private lm studio',
    },
  ]),
  ...part('ais', 'connections', '#settings-keys', [
    {
      id: 'api-keys',
      name: 'API keys and your own servers',
      was: 'API keys and model servers',
      words: 'anthropic openai google gemini openrouter connection token provider groq xai pay',
    },
  ]),
  ...part('ais', 'connections', '#settings-connect', [
    { id: 'other-apps', name: 'Let other AI apps use Nightport', words: 'cursor windsurf claude vs code link mcp' },
    {
      id: 'setup-prompt',
      name: 'A setup text for another AI app',
      was: 'Setup prompt',
      words: 'paste external mcp',
    },
  ]),
  ...part('ais', 'profiles', '#settings-profiles', [
    {
      id: 'versions',
      name: 'Your own versions of an AI',
      was: 'Model profiles',
      words: 'name color shape effort reasoning always instructions fast careful',
    },
  ]),
  ...part('ais', 'profiles', '#settings-crews', [
    { id: 'crews', name: 'Groups of your own versions', was: 'Crews', words: 'team lead role huddle together trio' },
  ]),
  ...part('ais', 'folder', '#settings-memory', [
    { id: 'about-me', name: 'What every AI knows about you', was: 'About me', words: 'memory remember who' },
    {
      id: 'my-rules',
      name: 'Rules for every AI',
      was: 'My rules',
      at: t('edit-rules'),
      words: 'memory instructions must never always',
    },
  ]),

  ...part('usage', undefined, '#settings-usage', [
    { id: 'plans', name: 'How much of each plan is left', words: 'usage percent week limit resets tokens' },
    {
      id: 'plan-empty',
      name: 'When a plan runs out',
      was: 'When a plan runs out in a chat',
      at: '#usage-empty',
      words: 'wait ask other ai limit used up',
    },
    {
      id: 'api-cap',
      name: 'Monthly limit on Claude with a key',
      was: 'Monthly cap in dollars',
      at: '#usage-api',
      words: 'money cost budget spend',
    },
    {
      id: 'tokens',
      name: 'Details for each AI',
      was: 'Tokens by model',
      at: t('usage-details'),
      words: 'messages written read cost today month',
    },
    {
      id: 'performance',
      name: 'How well each model does',
      was: 'Model performance by task',
      at: t('open-performance'),
      words: 'compare best',
    },
  ]),

  ...part('phone', 'phone', '#settings-phone', [
    {
      id: 'phone-app',
      name: 'Let your phone connect',
      was: 'Let the Nightport phone app connect',
      at: '#link-enabled',
      words: 'desktop link mobile android iphone ios off',
    },
    {
      id: 'phone-pair',
      name: 'Connect a phone',
      was: 'Pair a phone',
      at: '#set-pair',
      words: 'qr code scan copy link pairing',
    },
    {
      id: 'phone-list',
      name: 'Connected phones',
      was: 'Paired phones',
      at: '#set-phones',
      words: 'remove revoke last used device',
    },
    {
      id: 'phone-outside',
      name: 'Answer from anywhere',
      was: 'May approve from outside my network',
      at: '#set-phones',
      words: 'away home yes remote',
    },
    {
      id: 'phone-listen',
      name: 'Which network your phone uses',
      was: 'Listen on',
      at: '#link-listen',
      words: 'address lan tailscale wifi port',
    },
  ]),
  ...part('phone', undefined, '#set-awake', [
    { id: 'keep-awake', name: 'Keep this computer awake while an AI works', was: 'Keep awake', words: 'sleep power' },
  ]),
  ...part('phone', 'phone', '#set-away', [
    { id: 'account', name: 'Nightport account', words: 'sign in cloud sync' },
    {
      id: 'relay',
      name: 'Your phone away from home',
      was: 'Use the relay',
      words: 'cloud remote encrypted internet',
    },
  ]),
  ...part('phone', 'phone', '#settings-phone-access', [
    {
      id: 'phone-browser',
      name: "Nightport in a phone's browser",
      was: "Open Nightport in a phone's browser",
      edition: 'private',
      words: 'remote access',
    },
    { id: 'phone-proxy', name: 'HTTPS address', at: '#remote-proxy', edition: 'private', words: 'reverse proxy' },
  ]),

  ...part('look', 'appearance', '#settings-appearance', [
    { id: 'theme', name: 'Colors', was: 'Theme', words: 'dark light mode night day black look' },
  ]),
  ...part('look', 'appearance', '#set-text', [
    { id: 'text-size', name: 'Text size', from: undefined, words: 'font bigger larger small letters zoom read' },
    {
      id: 'density',
      name: 'Space between things',
      was: 'Density',
      at: '#set-space',
      words: 'compact comfortable roomy layout',
    },
    {
      id: 'motion',
      name: 'Less movement',
      from: undefined,
      at: '#set-motion',
      words: 'animation reduced motion dizzy',
    },
  ]),

  ...part('privacy', 'safety', '#settings-recording', [
    {
      id: 'recording',
      name: 'Hide names while I share my screen',
      was: 'Recording mode',
      words: 'record stream screenshot video privacy mask redact rec paths accounts',
    },
    {
      id: 'recording-level',
      name: 'How names are hidden',
      was: 'How names are disguised',
      words: 'unrelated words shape',
    },
  ]),
  ...part('privacy', 'safety', '#settings-safety', [
    { id: 'secret-files', name: 'Passwords and keys', was: 'Secret files', words: 'env keystore token secret read' },
    {
      id: 'project-tools',
      name: 'What AIs on a key may read',
      was: 'Project folder tools',
      at: '#set-project-tools',
      words: 'api profile only outside',
    },
  ]),
  ...part('privacy', 'safety', '#set-allowed', [
    {
      id: 'always-allowed',
      name: 'Always allowed',
      was: 'Always allowed files',
      words: 'ask again permission remember',
    },
  ]),
  ...part('privacy', 'safety', '#set-closed-folders', [
    {
      id: 'closed-folders',
      name: 'Closed folders',
      was: "Folders models can't see",
      words: 'exclude private journal hidden no ai may open keep out',
    },
  ]),
  ...part('privacy', 'safety', '#set-rules', [
    {
      id: 'deny-rules',
      name: 'Things Claude may never do',
      was: 'Deny rules',
      words: 'advanced block command bash read forbid',
    },
    {
      id: 'fixed-rules',
      name: 'Rules that are always on',
      was: 'Always on',
      words: 'obsidian fixed protected',
    },
  ]),

  ...part('tools', 'browser', '#browser-settings', [
    {
      id: 'browser',
      name: 'Your browser',
      was: 'Let chats use my browser',
      words: 'chrome edge web pages extension',
    },
    {
      id: 'browser-steps',
      name: "Set up your browser's extension",
      was: 'Load the Nightport extension',
      words: 'pair it code install',
    },
    {
      id: 'browser-sites',
      name: 'Sites an AI may use without asking',
      was: 'Sites it may use without asking',
      at: '#browser-sites',
      words: 'allow list website',
    },
  ]),
  ...part('tools', 'images', '#settings-images', [
    { id: 'images', name: 'Make pictures', was: 'Who makes images', words: 'image draw generate art' },
    {
      id: 'images-key',
      name: 'Gemini key for pictures',
      was: 'Gemini API key',
      at: '#gemini-key-input',
      words: 'google image',
    },
    {
      id: 'images-model',
      name: 'Model for pictures',
      was: 'Model for images',
      at: '#gemini-model',
      words: 'gemini',
    },
    { id: 'images-limit', name: 'Pictures a day', was: 'Images a day', at: '#gemini-limit', words: 'daily limit cost' },
    {
      id: 'comfy',
      name: 'Pictures on this computer',
      was: 'ComfyUI',
      at: t('comfy-state'),
      words: 'workflow folder stable diffusion local',
    },
    {
      id: 'local-helper',
      name: 'The small model for quick jobs',
      was: 'Local model',
      at: t('local-model'),
      words: 'ollama summaries',
    },
  ]),
  ...part('tools', 'voice', '#settings-voice', [
    {
      id: 'voice',
      name: 'Speak instead of typing',
      was: 'Dictation',
      words: 'microphone speech talk voice transcribe',
    },
    {
      id: 'voice-with',
      name: 'Who turns speech into text',
      was: 'Transcribe with',
      at: '#voice-connection',
      words: 'whisper openai server',
    },
    {
      id: 'voice-model',
      name: 'Download for speaking',
      was: 'Voice model',
      at: t('voice-local'),
      words: 'offline remove',
    },
    { id: 'voice-words', name: 'Words to listen for', at: '#voice-words', words: 'names spelling vocabulary' },
  ]),
  ...part('tools', 'voice', '#settings-quickask', [
    { id: 'quick-ask', name: 'Quick question', was: 'Quick Ask', words: 'anywhere popup small window try it' },
    {
      id: 'quick-ask-keys',
      name: 'Keys for a quick question',
      was: 'Shortcut',
      at: '#quick-ask-shortcut-input',
      words: 'ctrl alt space hotkey',
    },
    {
      id: 'quick-ask-send',
      name: 'What a quick question does when you send',
      was: 'When you send',
      at: '#quick-ask-mode',
      words: 'new chat answer',
    },
  ]),
  ...part('tools', 'tools', '#mcp-servers', [
    {
      id: 'tool-servers',
      name: 'Connect a tool',
      was: 'Tool servers',
      words: 'mcp server add blender calendar command',
    },
    {
      id: 'plugins',
      name: 'Ready-made tools',
      was: 'Plugins',
      at: t('mcp-examples'),
      words: 'mcp registry directory marketplace',
    },
  ]),
  ...part('tools', 'tools', '#lab-for-claude', [
    {
      id: 'lab',
      name: 'Your homelab in Claude chats',
      was: 'Use the lab in Claude chats',
      edition: 'private',
      words: 'servers',
    },
    { id: 'lab-key', name: 'Lab app key', at: t('lab-key'), edition: 'private' },
  ]),
  ...part('tools', 'tools', '#project-profiles', [
    {
      id: 'project-profiles',
      name: 'What kind of project it is',
      was: 'Project profiles',
      words: 'mobile app game steam website workspace ship store',
    },
  ]),
  ...part('tools', 'tools', '#set-zestssh', [{ id: 'zestssh', name: 'ZestSSH', words: 'ssh servers token connector' }]),
  ...part('tools', 'folder', '#set-claude-desktop', [
    {
      id: 'claude-desktop',
      name: 'The Claude desktop app',
      was: 'Claude desktop app',
      words: 'notes research setup copy config',
    },
  ]),

  ...part('storage', 'storage', '#settings-storage', [
    { id: 'backup', name: 'Back up', at: '#set-backup', words: 'copy save database export safe' },
    {
      id: 'use-backup',
      name: 'Use a backup',
      at: '#set-use-backup',
      words: 'restore put back import move new computer bring over',
    },
    {
      id: 'data-folder',
      name: 'Where things are kept',
      was: 'Data folder',
      at: t('open-data-folder'),
      words: 'appdata path database location',
    },
    {
      id: 'update-copies',
      name: 'Copies from before updates',
      at: '#set-update-copies',
      words: 'database old version',
    },
  ]),
  ...part('storage', 'storage', '#settings-saved-copies', [
    {
      id: 'saved-copies',
      name: 'Saved copies for undo',
      at: '#set-copies-space',
      words: 'room space used delete all remove history before changes',
    },
    {
      id: 'saved-copies-days',
      name: 'How long saved copies are kept',
      at: '#set-copies-days',
      words: 'undo days old month year',
    },
    {
      id: 'saved-copies-room',
      name: 'Room for saved copies',
      at: '#set-copies-room',
      words: 'undo gb limit disk space most',
    },
  ]),
  ...part('storage', 'folder', '#settings-folder', [
    {
      id: 'nightport-folder',
      name: 'Your Nightport folder',
      was: 'Folder',
      words: 'vault notes chats files open obsidian',
    },
  ]),
  ...part('storage', 'folder', '#set-clean', [
    {
      id: 'clean-auto',
      name: 'Clean up old working files by itself',
      was: 'Move old working files to the trash',
      at: '#working-cleanup',
      words: 'disk space attachments artifacts 30 days',
    },
    { id: 'clean-now', name: 'Clean up now', was: 'Last cleanup', words: 'undo trash free space' },
  ]),
  ...part('storage', 'storage', '#settings-copies', [
    {
      id: 'chat-copies',
      name: "Chats' own copies of a project",
      was: 'Chats with their own copy',
      words: 'worktree space finished merged',
    },
  ]),
  ...part('storage', 'storage', '#settings-auto-archive', [
    {
      id: 'auto-archive',
      name: 'Put quiet chats away',
      was: 'Archive quiet chats automatically',
      words: 'old chats days',
    },
    {
      id: 'auto-archive-days',
      name: 'How long a chat is quiet first',
      was: 'Quiet for',
      at: t('auto-archive-days'),
      words: 'days weeks archive',
    },
  ]),
  ...part('storage', 'storage', '#set-drive', [
    { id: 'drive', name: 'Google Drive asset archive', words: 'synced folder media restore verify' },
  ]),

  ...part('about', 'about', '#settings-updates', [
    { id: 'updates', name: 'Look for an update', was: 'Check now', words: 'version new install newest' },
    {
      id: 'updates-quit',
      name: 'Install updates when I quit',
      at: '#update-at-quit',
      words: 'automatic by itself close',
    },
    {
      id: 'whats-new',
      name: 'What is new',
      was: "What's new",
      at: t('open-whats-new'),
      words: 'release notes changes changelog',
    },
  ]),
  ...part('about', 'about', '#set-help', [
    { id: 'discord', name: 'Ask the community', was: 'Community help', words: 'discord get' },
    { id: 'support', name: 'Private support', was: 'Ask a person', words: 'contact billing security email' },
    {
      id: 'report',
      name: 'Report a problem',
      was: 'Debug bundle',
      words: 'bug broken diagnostics error crash copy',
    },
  ]),
  ...part('about', 'about', '#settings-about', [
    {
      id: 'facts',
      name: 'About this copy',
      was: 'This copy of Nightport',
      words: 'edition build license licence runtime electron gpl',
    },
  ]),

  // Pages of their own.
  ...part('common', undefined, '#set-common', [
    {
      id: 'get-started',
      name: 'Practice',
      was: 'Get started',
      from: 'connections',
      opens: 'getStarted',
      words: 'setup first run who does what learn try made-up files again',
    },
    {
      id: 'notes',
      name: 'What they remember',
      was: 'Notes',
      from: 'folder',
      opens: 'notes',
      words: 'memory remember approve',
    },
    { id: 'skills', name: 'Skills', from: 'folder', opens: 'skills', words: 'slash commands instructions steps' },
    {
      id: 'limits',
      name: 'Limits for each project',
      was: 'Usage limits',
      from: 'profiles',
      opens: 'orchestrator',
      words: 'plan tokens cost budget cap',
    },
    { id: 'shortcuts', name: 'Keyboard shortcuts', opens: 'shortcuts', words: 'keys hotkey change press' },
  ]),
];

/** The settings this build has. */
export const settingsFor = (edition: Edition | null): readonly SettingEntry[] =>
  SETTINGS.filter((s) => !s.edition || s.edition === edition);
