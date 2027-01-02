// What a chat is called on its project's page: its role and its model ("Builder · Claude"), not the
// folder name a chat was made with ("Harbor Game 2"). The role comes from what the chat was told
// to be (a team role, or build and review), then from a name I gave it; a chat named after its
// project or folder, or still "New chat", is just a Chat. No React.
import type { Chat, ProviderId } from '../electron/shared/types';

const PROVIDER: Record<ProviderId, string> = {
  claude: 'Claude',
  'claude-api': 'Claude',
  codex: 'ChatGPT',
  gemini: 'Gemini',
  ollama: 'Ollama',
  api: 'API',
};

const ROLE_NAMES: Record<NonNullable<Chat['role']>, string> = { build: 'Builder', review: 'Reviewer' };

/** A title that says nothing of its own: a project or folder name (maybe numbered), or New chat. */
export function genericTitle(title: string, names: readonly string[]): boolean {
  const t = title.trim().toLowerCase();
  if (!t || t === 'new chat' || /^new chat \d+$/.test(t)) return true;
  return names.some((n) => {
    const base = n.trim().toLowerCase();
    return base !== '' && (t === base || new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(t));
  });
}

export interface AgentLabel {
  role: string;
  model: string;
  /** "Builder · Claude". */
  text: string;
}

/**
 * The names that say nothing on a folder's rows: the folder's own, and its project's when all its
 * chats are in one. In a folder of several projects, a project's name tells a chat apart.
 */
export function plainNames(folder: string, projects: readonly string[]): string[] {
  const all = [...new Set(projects)];
  return all.length === 1 ? [folder, all[0]!] : [folder];
}

/**
 * [names]: the project's name and its folders' names. [profileName]: the model profile the chat runs
 * on, when it has one (it names the model better than the provider does).
 */
export function agentLabel(
  chat: Pick<Chat, 'title' | 'provider' | 'role' | 'teamRoleName' | 'named'>,
  names: readonly string[],
  profileName?: string | null,
): AgentLabel {
  const team = chat.teamRoleName?.trim();
  const role =
    team ||
    (chat.role ? ROLE_NAMES[chat.role] : null) ||
    (!chat.named && genericTitle(chat.title, names) ? 'Chat' : chat.title.trim());
  const model = profileName?.trim() || PROVIDER[chat.provider];
  return { role, model, text: `${role} · ${model}` };
}

const ACCOUNT_NAMES: Record<string, string> = { personal: 'Personal', work: 'Work' };

/**
 * A chat's name on its own row in a folder of the full sidebar, where its one model icon already
 * says which model it is: a team role, else a name I gave it, else build or review, else the model
 * and account ("Claude · Work") for a chat still named after its folder. Never the folder's own
 * name again ("Harbor Game" under the Harbor Game folder), unless I named it that myself.
 */
export function rowName(
  chat: Pick<Chat, 'title' | 'provider' | 'role' | 'teamRoleName' | 'claudeAccount' | 'named'>,
  names: readonly string[],
  profileName?: string | null,
): string {
  const team = chat.teamRoleName?.trim();
  if (team) return team;
  if (chat.named || !genericTitle(chat.title, names)) return chat.title.trim();
  if (chat.role) return ROLE_NAMES[chat.role];
  if (profileName?.trim()) return profileName.trim();
  const model = PROVIDER[chat.provider];
  const account = chat.provider === 'claude' && chat.claudeAccount ? chat.claudeAccount : null;
  return account ? `${model} · ${ACCOUNT_NAMES[account] ?? account}` : model;
}
