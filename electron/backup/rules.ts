// What a backup holds and what it never does: every table and every setting is named here once, and a unit
// test fails when a new one is not. A name nobody put here is left out of the file, never let in by mistake.
// No Electron imports.
import { REDACTION_MARK, redactText } from '../store/redact';

/** Tables whose rows go in the file and come back out of it. */
export const KEPT_TABLES = [
  'project_folders',
  'projects',
  'chats',
  'messages',
  'tool_events',
  'attachments',
  'notes',
  'usage_events',
  'assistant_usage',
  'operator_commands',
  'tiers',
  'handoffs',
  'routing_events',
  'schedules',
  'reminders',
  'connections',
  'model_profiles',
  'crews',
  'deliverables',
  'provider_tiers',
  'game_budgets',
  'token_ledger',
  'orchestrator_roles',
  'capability_matrix',
  'sub_orchestrators',
  'teams',
  'team_members',
  'team_tasks',
  'game_runs',
  'game_studios',
  'game_studio_members',
  'game_knowledge',
  'game_studio_packs',
  'game_studio_runs',
  'game_studio_steps',
  'game_proofs',
  'provider_sessions',
] as const;

/** About this computer: never in the file, and after putting one back they are as they are now. */
export const HERE_TABLES = ['artwork_packs', 'artwork_assets', 'create_jobs', 'create_spend_caps'] as const;

/** Neither: made again by themselves (the search indexes), or not to start anything by themselves later. */
export const GONE_TABLES = [
  'vault_files',
  'brain_cards',
  'brain_card_edges',
  'setup_proposals',
  'queued_messages',
] as const;

/**
 * What happens to each setting. `kept`: in the file. `here`: this computer's own (pairings, sign-ins, programs,
 * yeses I gave): never in the file, and it stays as it is. `gone`: a yes or a note about one chat; never in the
 * file, and empty afterwards. `careful`: in the file, and joined with what is here by engine.ts.
 */
export type SettingRule = 'kept' | 'here' | 'gone' | 'careful';

export const SETTINGS: Readonly<Record<string, SettingRule>> = {
  // What I chose.
  'chats.newChatMode': 'kept',
  'chats.newChatsOn': 'kept',
  'chats.autoArchive': 'kept',
  'chats.autoArchived': 'kept',
  'chats.tabPins': 'kept',
  'vault.cleanupWorking': 'kept',
  'assistant.model': 'kept',
  'app.keepAwake': 'kept',
  'profile.name': 'kept',
  'profiles.always': 'kept',
  'versions.own': 'kept',
  'ui.simpleView': 'kept',
  'onboarding.firstStart': 'kept',
  'router.suggest': 'kept',
  'roblox.adopted': 'kept',
  'roblox.knowledge': 'kept',
  providerDefaults: 'kept',
  whenPlanEmpty: 'kept',
  projectProfiles: 'kept',
  huddleGuestModels: 'kept',
  generalProjectId: 'kept',
  generalProjectShown: 'kept',
  pinnedProjects: 'kept',
  projectLeads: 'kept',
  gameChecks: 'careful',
  skillModes: 'careful',
  voice: 'careful',
  mcpServers: 'careful',
  denyRules: 'careful',
  vaultExcluded: 'careful',
  tier2MonthlyCapUsd: 'careful',
  lastChatId: 'careful',
  // What the window keeps of that, and the picture beside the name (window.ts).
  'window.choices': 'careful',
  'window.picture': 'careful',
  // What was said and done, beside the chats.
  'compare:runs': 'kept',
  'broadcast:dispatches': 'kept',
  huddle_handoffs: 'kept',
  huddle_handoffs_sent: 'kept',
  leadNews: 'kept',
  leadNewsSent: 'kept',
  leadLocal: 'kept',
  leadTold: 'kept',
  knowledgeTold: 'kept',
  shared_media_told_v2: 'kept',
  // Keys, pairings and who may come in.
  'crew.goAheadSecret': 'here',
  recordingSalt: 'here',
  desktopLink: 'here',
  desktopLinkSeq: 'here',
  desktopLinkCert: 'here',
  desktopLinkPcId: 'here',
  linkDevices: 'here',
  'link.relayOn': 'here',
  remoteAccess: 'here',
  remoteDevices: 'here',
  computers: 'here',
  'skylark.connector.v1': 'here',
  // My sign-ins' places on this computer.
  claudeAccounts: 'here',
  claudeHelperAccount: 'here',
  claudeDefaultName: 'here',
  codexAccounts: 'here',
  codexDefaultName: 'here',
  accountForNewChats: 'here',
  // Yeses for this computer, and what reaches out of Nightport.
  'permissions.alwaysAllowedFiles': 'here',
  browserEnabled: 'here',
  browserAllowedSites: 'here',
  androidBridgeEnabled: 'here',
  labForClaude: 'here',
  // Programs, folders, screens and versions of this computer.
  editors: 'here',
  gameEngines: 'here',
  images: 'here',
  // The AI that was fetched is in the data folder, and never in a backup.
  freeAi: 'here',
  skillDirs: 'here',
  projectsPlace: 'here',
  quickAsk: 'here',
  // How much room the saved copies for undo may take on this computer's drive.
  undoKeep: 'here',
  windowBounds: 'here',
  recordingMode: 'here',
  'notices.computer': 'here',
  toolEventLog: 'here',
  'setup.connectDone': 'here',
  'app.lastSeenVersion': 'here',
  'update.lastCheck': 'here',
  'update.pending': 'here',
  'update.kept': 'here',
  'update.installAtQuit': 'here',
  'update.started': 'here',
  'update.failedAtQuit': 'here',
  'backup.last': 'here',
  // Tied to one chat as it is now.
  workspaceGrants: 'gone',
  'mcp.chatAllowedServers': 'gone',
  'chats.drafted': 'gone',
  'assistant.pending': 'gone',
  claude_catalog: 'gone',
  // Made when one is put back, and empty again once the window has it.
  'window.comesBack': 'gone',
};

export const settingRule = (key: string): SettingRule | null => (Object.hasOwn(SETTINGS, key) ? SETTINGS[key]! : null);
/** One of this computer's own settings as it is after a backup was put back. */
export function asHere(key: string, value: unknown): unknown {
  if (key !== 'freeAi' || typeof value !== 'object' || value === null) return value;
  // A download that was under way waits for me to go on with it: a few GB don't start by themselves.
  const { job } = value as { job?: unknown };
  return job && typeof job === 'object' ? { ...value, job: { ...job, paused: true } } : value;
}
export const inFile = (key: string): boolean => {
  const rule = settingRule(key);
  return rule === 'kept' || rule === 'careful';
};

/** Names of fields that hold a key or a sign-in, written in any way: `access_token`, `apiKey`, `Authorization`. */
const KEY_FIELD =
  /(?:token|password|passwd|passphrase|secret|secretkey|accesskey|apikey|privatekey|authorization|credentials?|cookie)$/;
const keyField = (name: string) => KEY_FIELD.test(name.replace(/[^a-z]/gi, '').toLowerCase());
/** `"name": "value"` in a text, also where its quotes are escaped once or more. */
const FIELD = /(?<!\\)(\\{0,15})"([\w.-]{3,60})\1"(\s*:\s*)\1"((?:(?!(?<!\\)\1")[^\n])*)/g;
const MAY_HOLD = /token|passw|passphrase|secret|key|authorization|credential|cookie/i;

/** A text without the values of fields named like a key, also in JSON inside a field of JSON. Tells each value. */
function plainFields(text: string, tell?: (value: string) => void): string {
  if (!MAY_HOLD.test(text)) return text;
  return text.replace(FIELD, (_all, esc: string, name: string, colon: string, v: string) => {
    let out = v;
    if (!keyField(name)) out = plainFields(v, tell);
    else if (v) {
      tell?.(v);
      out = REDACTION_MARK;
    }
    return `${esc}"${name}${esc}"${colon}${esc}"${out}`;
  });
}

/** Whether a text has a value in such a field that isn't an example of one. */
export function holdsKeyField(text: string): boolean {
  let holds = false;
  plainFields(text, (value) => {
    // `Bearer abc` and `a=1; b=2` are values too. Anything else with a space in it is a sentence.
    const v = value
      .replace(/^\s*(?:basic|bearer|token|apikey|digest)\s+/i, '')
      .replace(/;\s+/g, ';')
      .trim();
    if (v.length >= 8 && !/[\s<>{}$]|\.\.\.|your|example|redacted/i.test(v)) holds = true;
  });
  return holds;
}

function plainValue(v: unknown, name = ''): unknown {
  if (typeof v === 'string') return v && keyField(name) ? REDACTION_MARK : withoutKeys(v);
  if (Array.isArray(v)) return v.map((x) => plainValue(x, name));
  if (typeof v === 'object' && v !== null)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainValue(x, k)]));
  return v;
}

/**
 * A text without anything that looks like a key. JSON stays JSON: a pattern that runs over the end of a string
 * inside it would leave half a value.
 */
export function withoutKeys(text: string): string {
  // The shortest field with a value in it is longer than this.
  if (text.length < 12) return text;
  const plain = redactText(text);
  if (!plain.redacted && plainFields(text) === text) return text;
  if (text[0] === '{' || text[0] === '[')
    try {
      const value: unknown = JSON.parse(text);
      const out = plainValue(value);
      return JSON.stringify(out) === JSON.stringify(value) ? text : JSON.stringify(out);
    } catch {
      // Not JSON after all.
    }
  return plainFields(plain.value);
}

/** An address without a name and password in it, and without the values after the question mark. */
export function plainAddress(url: string): string {
  try {
    const u = new URL(url);
    if (!u.username && !u.password && !u.search) return url;
    u.username = '';
    u.password = '';
    for (const k of [...u.searchParams.keys()]) u.searchParams.set(k, REDACTION_MARK);
    return u.toString();
  } catch {
    return withoutKeys(url);
  }
}

const SECRET_WORD = /key|token|secret|pass|auth|credential|bearer|cookie/i;

/** A header without its value: `Authorization: [REDACTED]`. */
const plainHeader = (h: string) =>
  h.includes(':') ? `${h.slice(0, h.indexOf(':'))}: ${REDACTION_MARK}` : REDACTION_MARK;

/** A tool server's arguments without the value of any that is named like a key, and without headers' values. */
export function plainArgs(args: readonly string[]): string[] {
  return args.map((a, i) => {
    const before = i > 0 ? args[i - 1]! : '';
    if (/^(?:-H|--headers?)$/.test(before)) return plainHeader(a);
    const eq = a.indexOf('=');
    if (/^--headers?=/.test(a)) return a.slice(0, eq + 1) + plainHeader(a.slice(eq + 1));
    if (eq > 0 && SECRET_WORD.test(a.slice(0, eq))) return `${a.slice(0, eq + 1)}${REDACTION_MARK}`;
    // The next option begins with two dashes, or is one letter. Anything else is the value.
    const option = a.startsWith('--') || /^-[a-z]$/i.test(a);
    if (before.startsWith('-') && !before.includes('=') && SECRET_WORD.test(before) && !option) return REDACTION_MARK;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) return plainAddress(a);
    return withoutKeys(a);
  });
}
