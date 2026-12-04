// Add Trio: fills a sidebar folder with the chats affluent works with on one repo, each on the same
// project as the folder's other chats. One Gemini and one Codex chat, and a Claude chat on each of
// his Claude accounts: the personal one is "<Project> 1", the work one "<Project> 2". Only what's
// missing is added. No Electron imports.
import type { ProviderId } from '../shared/types';

export interface TrioChat {
  projectId: number;
  provider: ProviderId;
  /** null: the default (personal) account. */
  claudeAccount: string | null;
}

export interface TrioAccount {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface TrioPlan {
  projectId: number;
  add: { provider: ProviderId; claudeAccount: string | null; title: string }[];
}

/** The work account: one called work, else the first that isn't the default. */
export function workAccount(accounts: readonly TrioAccount[]): TrioAccount | null {
  const extra = accounts.filter((a) => !a.isDefault);
  return extra.find((a) => a.id === 'work' || /\bwork\b/i.test(a.name)) ?? extra[0] ?? null;
}

/**
 * What to add to a folder. The repo is the project most of the folder's chats work in. null when
 * there's no repo to go by: no chats, or a tie for most (a folder of small projects, each chat in
 * its own repo, would get the trio on an arbitrary one).
 */
export function planTrio(
  inFolder: readonly TrioChat[],
  projectName: (id: number) => string,
  accounts: readonly TrioAccount[],
): TrioPlan | null {
  if (!inFolder.length) return null;
  const votes = new Map<number, number>();
  for (const c of inFolder) votes.set(c.projectId, (votes.get(c.projectId) ?? 0) + 1);
  const [top, next] = [...votes].sort((a, b) => b[1] - a[1]);
  if (next && next[1] === top![1]) return null;
  const projectId = top![0];
  const mine = inFolder.filter((c) => c.projectId === projectId);
  const name = projectName(projectId);
  const personal = accounts.find((a) => a.isDefault);
  const work = workAccount(accounts);
  const isPersonal = (c: TrioChat) => c.claudeAccount === null || c.claudeAccount === personal?.id;
  const add: TrioPlan['add'] = [];
  if (!mine.some((c) => c.provider === 'gemini')) add.push({ provider: 'gemini', claudeAccount: null, title: name });
  if (!mine.some((c) => c.provider === 'codex')) add.push({ provider: 'codex', claudeAccount: null, title: name });
  const claude = mine.filter((c) => c.provider === 'claude');
  if (!claude.some(isPersonal)) add.push({ provider: 'claude', claudeAccount: null, title: `${name} 1` });
  if (work && !claude.some((c) => c.claudeAccount === work.id))
    add.push({ provider: 'claude', claudeAccount: work.id, title: `${name} 2` });
  return { projectId, add };
}

/** Whether Add Trio applies to a folder, and if not, why: in the menu (a hint) and from main (an error). */
export type TrioCheck =
  | { ok: true; plan: TrioPlan }
  | { ok: false; why: 'empty' | 'mixed' | 'full'; hint: string; message: string };

/** The one rule for Add Trio, for the folder menu's grey item and the handler's refusal. */
export function checkTrio(
  inFolder: readonly TrioChat[],
  projectName: (id: number) => string,
  accounts: readonly TrioAccount[],
): TrioCheck {
  if (!inFolder.length)
    return {
      ok: false,
      why: 'empty',
      hint: 'Put a chat here first',
      message: 'Add Trio uses the repo of the chats in the folder: put a chat in it first.',
    };
  const plan = planTrio(inFolder, projectName, accounts);
  if (!plan)
    return {
      ok: false,
      why: 'mixed',
      hint: 'Chats here work in different repos',
      message:
        "The chats in this folder work in different repos, none in most of them, so Add Trio can't tell which repo the trio is for.",
    };
  if (!plan.add.length)
    return {
      ok: false,
      why: 'full',
      hint: workAccount(accounts) ? 'All four are here' : 'All three are here',
      message: `This folder already has Gemini, Codex and Claude on each account for ${projectName(plan.projectId)}.`,
    };
  return { ok: true, plan };
}

/**
 * The folder's order after Add Trio: Claude on the personal account ("<Project> 1"), Claude on the
 * work account ("<Project> 2"), Gemini, then Codex (ChatGPT), each the first such chat on the
 * folder's repo; every other chat after them, in the order it had. I can drag them after.
 */
export function trioOrder(
  inFolder: readonly (TrioChat & { id: number })[],
  projectId: number,
  accounts: readonly TrioAccount[],
): number[] {
  const personal = accounts.find((a) => a.isDefault);
  const work = workAccount(accounts);
  const mine = inFolder.filter((c) => c.projectId === projectId);
  const pick = (test: (c: TrioChat) => boolean) => mine.find(test)?.id;
  const head = [
    pick((c) => c.provider === 'claude' && (c.claudeAccount === null || c.claudeAccount === personal?.id)),
    work ? pick((c) => c.provider === 'claude' && c.claudeAccount === work.id) : undefined,
    pick((c) => c.provider === 'gemini'),
    pick((c) => c.provider === 'codex'),
  ].filter((x): x is number => x !== undefined);
  return [...head, ...inFolder.map((c) => c.id).filter((id) => !head.includes(id))];
}
