// The words the project pages share. No React here.
import {
  PROVIDER_NAMES,
  type AndroidStatus,
  type Chat,
  type ProjectAssetEntry,
  type ProjectFolderState,
} from '../../../electron/shared/types';
import type { ProjectProfileId } from '../../../electron/shared/project-profiles';
import type { WorkspaceId } from '../../../electron/shared/workspace';
import { VERIFY_NAMES, type VerifyResult, type VerifyRun } from '../../../electron/shared/verification';

export const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "3 minutes ago", "5 days ago", then the date. */
export function ago(ms: number, now = Date.now()): string {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${count(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${count(hours, 'hour')} ago`;
  const days = Math.floor(hours / 24);
  if (days < 31) return days === 1 ? 'yesterday' : `${days} days ago`;
  return `on ${new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

/** A time from the database, which is UTC without saying so, or an ISO one. */
export const timeOf = (t: string): number => Date.parse(/[TZ]/.test(t) ? t : `${t.replace(' ', 'T')}Z`);

/** When somebody last wrote in it; null when nobody has. */
export const lastUsed = (c: Pick<Chat, 'activeAt'>): number | null => (c.activeAt ? timeOf(c.activeAt) : null);

/** Who answers in a chat, by the name people know it by. */
export const aiName = (c: Pick<Chat, 'provider'>, profileName?: string | null): string =>
  profileName?.trim() || PROVIDER_NAMES[c.provider];

/** What is odd about a project's folder, and what it means. null: nothing to say. */
export function folderWords(s: ProjectFolderState | undefined): { title: string; body: string } | null {
  if (s?.state === 'gone')
    return {
      title: "The folder isn't there",
      body: 'It was moved, renamed or deleted, or its drive is not connected. Chats here can be read, but an AI can not work until the folder is back in its place.',
    };
  if (s?.state === 'unknown')
    return {
      title: "The folder doesn't answer",
      body: 'Its drive may be asleep or the network away. Nightport looks again when you come back to this page.',
    };
  if (s?.cloud)
    return {
      title: 'This folder is in a cloud drive',
      body: 'A file that is only online gets downloaded when an AI reads it, and the drive may sync while an AI writes. A folder outside the cloud drive is faster.',
    };
  return null;
}

const KIND_WORDS: Record<ProjectAssetEntry['kind'], [string, string]> = {
  image: ['picture', 'pictures'],
  audio: ['sound', 'sounds'],
  '3d': ['3D model', '3D models'],
  video: ['video', 'videos'],
};

/** "12 pictures, 3 sounds". */
export function mediaWords(assets: readonly Pick<ProjectAssetEntry, 'kind'>[] | null): string {
  if (!assets?.length) return 'Pictures, sounds and models';
  return (Object.keys(KIND_WORDS) as ProjectAssetEntry['kind'][])
    .map((k) => [assets.filter((a) => a.kind === k).length, ...KIND_WORDS[k]] as const)
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => count(n, one, many))
    .join(', ');
}

/** What kind of project it is, as in "It is a phone app", and whom the guides are for. */
export const KIND_OF: Record<WorkspaceId, { is: string; guides: string }> = {
  desktop: { is: 'a desktop app', guides: 'desktop apps' },
  mobile: { is: 'a phone app', guides: 'phone apps' },
  web: { is: 'a website', guides: 'websites' },
  saas: { is: 'a web app with accounts', guides: 'web apps with accounts' },
  backend: { is: 'a server', guides: 'servers' },
  game: { is: 'a game', guides: 'games' },
  'mobile-game': { is: 'a phone game', guides: 'phone games' },
  vr: { is: 'a VR game', guides: 'VR' },
  roblox: { is: 'a Roblox game', guides: 'Roblox games' },
  ai: { is: 'an AI app', guides: 'AI apps' },
  tools: { is: 'a developer tool', guides: 'developer tools' },
  data: { is: 'a data project', guides: 'data projects' },
  custom: { is: 'a project of its own kind', guides: 'building software' },
};

export const joined = (list: readonly string[]): string =>
  list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** Which store list fits: what I chose for it, else what it was set up as. null: none. */
export function shipsAs(
  profile: ProjectProfileId | null,
  workspaces: readonly WorkspaceId[] | undefined,
): 'mobile' | 'game' | null {
  if (profile === 'mobile' || profile === 'game') return profile;
  if (workspaces?.some((w) => w === 'mobile' || w === 'mobile-game')) return 'mobile';
  if (workspaces?.some((w) => w === 'game' || w === 'vr')) return 'game';
  return null;
}

/** The newest answer of each check, the newest run first. */
export function latestChecks(runs: readonly VerifyRun[]): VerifyResult[] {
  const seen = new Map<string, VerifyResult>();
  for (const run of [...runs].sort((a, b) => b.startedAt - a.startedAt))
    for (const c of run.checks) if (!seen.has(c.id) && c.state !== 'waiting') seen.set(c.id, c);
  return [...seen.values()];
}

/** One line for the project's page: "Types, tests and build. All passed an hour ago". */
export function ownChecksWords(runs: readonly VerifyRun[] | null, now = Date.now()): string {
  const last = latestChecks(runs ?? []);
  if (!last.length) return "The project's own checks. None has run yet";
  const names = joined([...new Set(last.map((c) => VERIFY_NAMES[c.kind]))]);
  if (last.some((c) => c.state === 'running')) return `${names}. Running now`;
  const failed = last.filter((c) => c.state === 'failed');
  const at = Math.max(...last.map((c) => c.startedAt ?? 0));
  if (failed.length) return `${joined(failed.map((c) => c.title))} found problems ${ago(at, now)}`;
  if (last.every((c) => c.state === 'passed')) {
    const changed = Math.max(0, ...last.map((c) => c.changed ?? 0));
    return `${names}. All passed ${ago(at, now)}${changed ? `, ${count(changed, 'file')} changed since` : ''}`;
  }
  return `${names}. Not all of them ran`;
}

/** The phone that can be shown; null: none, or not known yet. */
export const phoneOf = (android: AndroidStatus | null | 'failed') =>
  (android && android !== 'failed' && android.devices.find((d) => d.state === 'device')) || null;

/** Whether a phone is there to show the app on. null: still looking. */
export function phoneWords(android: AndroidStatus | null | 'failed'): string {
  if (android === null) return 'Checking for a phone...';
  if (android === 'failed') return "Couldn't check for a phone. It is tried again in a moment.";
  const phone = phoneOf(android);
  if (phone)
    return `${phone.model ?? phone.serial} is connected${phone.isEmulator ? ' (it runs on this computer)' : ''}.`;
  return android.adbFound
    ? 'No phone is connected. Connect one, or start one from the phone panel of a chat.'
    : "Android's tools were not found on this computer, so there is no phone to show.";
}
