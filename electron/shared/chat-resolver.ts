// Pure, product-neutral chat-ID resolver and hotlink parser.
// No Electron or DOM imports so another app on the same core can reuse it directly.
// Contract:
// - Tier 1: chats in the active chat's sidebar folder (when filed), else chats in the same project.
// - Tier 2: all other visible chats, each tagged with its display folder/project label.
// - Ranking within each tier: exact title -> prefix title -> provider/model -> substring/fuzzy -> numeric chatId tie-breaker.
// - Stored hotlinks capture the explicit numeric chatId so links survive renames and missing IDs render unavailable.
// - Resolver NEVER dispatches.

import type { ModelProfile } from './profiles';
import type { Chat, Project, ProjectFolder, ProviderId } from './types';

export const HOTLINK_LABEL_MAX = 120;

export interface ChatCandidate {
  chatId: number;
  projectId: number;
  title: string;
  provider: ProviderId;
  model: string | null;
  /** Configured API model profile display name when provider === 'api'. */
  profileName?: string | null;
  /** That profile itself, for its own shape and color in a list. */
  profileId: string | null;
  listFolderId: number | null;
  /** Display folder label: sidebar folder name when filed, otherwise project name. */
  folderLabel: string;
  projectName: string;
  /** Which account or profile answers ("Work", "Personal", a profile's name), to tell same-named chats apart. */
  account?: string | null;
  /** The chat's worktree branch, when it has its own. */
  branch?: string | null;
  /** Working right now. */
  busy?: boolean;
  /** When it last did something (ms), for "Idle · 4m ago". */
  lastAt?: number | null;
  /** The Claude account it answers from, for its icon's color. */
  claudeAccount?: string | null;
  /** Paused by me: what comes in is kept until I resume it. */
  paused?: boolean;
  /** A helper another chat started: not one I send to. */
  helper?: boolean;
}

export interface ResolveContext {
  activeChatId?: number | null;
  currentFolderId: number | null;
  currentProjectId: number;
  currentFolderName?: string | null;
  currentProjectName?: string | null;
}

export interface ResolvedChatTiers {
  /** 'folder' when active chat is filed in a sidebar folder, else 'project'. */
  tierKind: 'folder' | 'project';
  currentTierLabel: string;
  /** Just the folder or project name, for "Select all in <name>". */
  currentTierName: string;
  current: ChatCandidate[];
  other: ChatCandidate[];
}

export type HotlinkSegment = { kind: 'text'; text: string } | { kind: 'chat'; chatId: number; label: string };

const PROVIDER_DISPLAY: Record<ProviderId, string> = {
  claude: 'claude',
  'claude-api': 'claude api',
  codex: 'codex chatgpt',
  gemini: 'gemini',
  ollama: 'ollama local',
  api: 'api',
};

/** Build flat candidate list from sidebar projects, folders, chats, and optional API profiles. */
export function buildChatCandidates(
  projects: readonly Project[],
  folders: readonly ProjectFolder[],
  chatsByProject: Record<number, readonly Chat[]>,
  profiles: readonly Pick<ModelProfile, 'id' | 'name'>[] = [],
): ChatCandidate[] {
  const projectNames = new Map<number, string>(projects.map((p) => [p.id, p.name]));
  const folderNames = new Map<number, string>(folders.map((f) => [f.id, f.name]));
  const profileNames = new Map<string, string>(profiles.map((p) => [p.id, p.name]));
  const out: ChatCandidate[] = [];
  for (const list of Object.values(chatsByProject)) {
    for (const c of list) {
      const projectName = projectNames.get(c.projectId) ?? `Project ${c.projectId}`;
      const folderLabel = c.listFolderId !== null ? (folderNames.get(c.listFolderId) ?? projectName) : projectName;
      const profileName = c.profileId ? (profileNames.get(c.profileId) ?? null) : null;
      out.push({
        chatId: c.id,
        projectId: c.projectId,
        title: c.title,
        provider: c.provider,
        model: c.model,
        profileName,
        profileId: c.profileId ?? null,
        listFolderId: c.listFolderId,
        folderLabel,
        projectName,
      });
    }
  }
  out.sort((a, b) => a.chatId - b.chatId);
  return out;
}

function subsequenceScore(q: string, target: string): number | null {
  let score = 0;
  let last = -1;
  for (const ch of q) {
    const i = target.indexOf(ch, last + 1);
    if (i < 0) return null;
    const boundary = i === 0 || ' /\\._-'.includes(target[i - 1]!);
    score += i - last - 1 - (boundary ? 2 : 0);
    last = i;
  }
  return score + target.length / 100;
}

/** Lower tuple sorts first; null means no match. */
function matchRank(query: string, c: ChatCandidate): [number, number] | null {
  const q = query.trim().toLowerCase();
  if (!q) return [0, 0];
  const title = c.title.toLowerCase();
  const provider = c.provider.toLowerCase();
  const providerDisplay = PROVIDER_DISPLAY[c.provider] ?? provider;
  const profile = (c.profileName ?? '').toLowerCase();
  const model = (c.model ?? '').toLowerCase();
  const folder = c.folderLabel.toLowerCase();

  if (title === q) return [0, 0];
  if (title.startsWith(q)) return [1, title.length - q.length];
  if (provider === q || model === q || (profile && profile === q)) return [2, 0];
  if (
    provider.startsWith(q) ||
    providerDisplay.startsWith(q) ||
    model.startsWith(q) ||
    (profile && profile.startsWith(q))
  )
    return [2, 1];
  const titleIdx = title.indexOf(q);
  if (titleIdx >= 0) return [3, titleIdx];
  const pmHaystack = [profile, providerDisplay, model].filter(Boolean).join(' ');
  const pmIdx = pmHaystack.indexOf(q);
  if (pmIdx >= 0) return [4, pmIdx];
  const folderIdx = folder.indexOf(q);
  if (folderIdx >= 0) return [5, folderIdx];
  const fuzzyTitle = subsequenceScore(q, title);
  if (fuzzyTitle !== null) return [6, fuzzyTitle];
  const fuzzyMeta = subsequenceScore(q, `${title} ${pmHaystack} ${folder}`);
  if (fuzzyMeta !== null) return [7, fuzzyMeta];
  return null;
}

function rankTier(query: string, items: readonly ChatCandidate[]): ChatCandidate[] {
  const q = query.trim();
  if (!q) {
    return [...items].sort((a, b) => a.chatId - b.chatId);
  }
  const scored: { c: ChatCandidate; rank: [number, number] }[] = [];
  for (const c of items) {
    const rank = matchRank(q, c);
    if (rank) scored.push({ c, rank });
  }
  scored.sort((a, b) => {
    if (a.rank[0] !== b.rank[0]) return a.rank[0] - b.rank[0];
    if (a.rank[1] !== b.rank[1]) return a.rank[1] - b.rank[1];
    return a.c.chatId - b.c.chatId;
  });
  return scored.map((x) => x.c);
}

/**
 * Resolve visible chats into two ordered tiers:
 * - Current folder (when active chat is filed in a sidebar folder), else Current project.
 * - Other folders / projects.
 */
export function resolveChatCandidates(
  query: string,
  ctx: ResolveContext,
  visibleChats: readonly ChatCandidate[],
): ResolvedChatTiers {
  const tierKind: 'folder' | 'project' = ctx.currentFolderId !== null ? 'folder' : 'project';
  const currentRaw: ChatCandidate[] = [];
  const otherRaw: ChatCandidate[] = [];
  for (const c of visibleChats) {
    if (ctx.activeChatId != null && c.chatId === ctx.activeChatId) continue;
    const inCurrent =
      tierKind === 'folder' ? c.listFolderId === ctx.currentFolderId : c.projectId === ctx.currentProjectId;
    if (inCurrent) currentRaw.push(c);
    else otherRaw.push(c);
  }
  const labelSuffix =
    tierKind === 'folder'
      ? (ctx.currentFolderName ?? currentRaw[0]?.folderLabel ?? 'Current folder')
      : (ctx.currentProjectName ?? currentRaw[0]?.projectName ?? 'Current project');
  const currentTierLabel = tierKind === 'folder' ? `Current folder: ${labelSuffix}` : `Current project: ${labelSuffix}`;
  return {
    tierKind,
    currentTierLabel,
    currentTierName: labelSuffix,
    current: rankTier(query, currentRaw),
    other: rankTier(query, otherRaw),
  };
}

/** Explicit numeric-ID markdown hotlink inserted by the picker so links stay bound after rename. */
export function formatChatHotlink(chatId: number, title: string): string {
  const maxBody = HOTLINK_LABEL_MAX - 1; // Reserve 1 char for the leading '@'
  const cleaned =
    title
      .replace(/[\r\n[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || `Chat ${chatId}`;
  const safe = cleaned.length > maxBody ? cleaned.slice(0, maxBody).trimEnd() : cleaned;
  return `[@${safe}](chat:${chatId})`;
}

/** Parse a `chat:<id>` href into a positive integer chat ID, or null for any other scheme. */
export function parseChatHotlinkHref(href: string | undefined): number | null {
  if (!href) return null;
  const m = /^chat:(\d{1,9})$/i.exec(href.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const HOTLINK_RE = new RegExp(`\\[([^\\]\\r\\n]{1,${HOTLINK_LABEL_MAX}})\\]\\(chat:(\\d{1,9})\\)`, 'gi');

/** Split plain message text into text runs and explicit `[@Label](chat:<id>)` hotlink tokens. */
export function splitHotlinkText(text: string): HotlinkSegment[] {
  const out: HotlinkSegment[] = [];
  HOTLINK_RE.lastIndex = 0;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = HOTLINK_RE.exec(text)) !== null) {
    if (match.index > last) {
      out.push({ kind: 'text', text: text.slice(last, match.index) });
    }
    const id = Number(match[2]);
    if (Number.isInteger(id) && id > 0) {
      out.push({ kind: 'chat', chatId: id, label: match[1]! });
    } else {
      out.push({ kind: 'text', text: match[0] });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    out.push({ kind: 'text', text: text.slice(last) });
  }
  return out;
}
