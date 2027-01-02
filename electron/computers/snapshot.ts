// What another PC of mine may see of this one: its projects, chats and teams as a tree, and who is
// working. One schema says all there is; it runs on both ends, so a field nobody listed here can't
// leave this PC, and nothing unexpected comes in from the other. Never in it: a path, a key, an
// account, a message, a task's words, or a title Nightport made from my first message.
// No Electron imports.
import { createHash } from 'node:crypto';
import os from 'node:os';
import { z } from 'zod';
import type { Chat, Project, ProjectFolder, Team } from '../shared/types';
import type { StudioStatus } from '../shared/game-studio';
import { resolveLead } from '../link/lead';
import { phoneLabel } from '../link/phone-safe';

/** The most a snapshot may be as JSON: it goes in one sealed message (link/frame.ts, 256 KB) with room to spare. */
const MAX_BYTES = 240 * 1024;
const MAX_PROJECTS = 200;
const MAX_CHATS = 500;
const MAX_TEAMS = 50;
const NAME = 60;

/** A name on one line: no control characters, and none that turn the text around. */
export const cleanName = (s: string) =>
  [...s.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, NAME).join('').trim();

const name = z.string().max(1000).transform(cleanName);
const id = z.number().int().nonnegative();
const count = z.number().int().nonnegative();

export const SNAPSHOT = z.object({
  v: z.literal(1),
  pcName: name,
  appVersion: z.string().max(40).transform(cleanName),
  /** When it was read, in milliseconds, by that PC's clock. */
  at: z.number(),
  /** That PC's Recording mode is on: names are to be masked here too. */
  recording: z.boolean(),
  projects: z
    .array(
      z.object({
        id,
        name,
        /**
         * The chat that leads it, as that PC's own sidebar has it; always one of `chats`. Null when nobody
         * leads, when it can't be told, and when the lead itself was left out: never somebody else instead.
         */
        leadChatId: id.nullable(),
      }),
    )
    .max(MAX_PROJECTS),
  chats: z
    .array(
      z.object({
        id,
        projectId: id,
        /** Its title only when somebody gave it one; null when it was made from a message. */
        title: name.nullable(),
        role: name.nullable(),
        provider: z.string().regex(/^[a-z][a-z0-9-]{0,29}$/),
        /** The chat it helps. */
        helperOf: id.nullable(),
        state: z.enum(['waiting', 'working', 'idle']),
        activeAt: z.number().nullable(),
      }),
    )
    .max(MAX_CHATS),
  teams: z
    .array(
      z.object({
        id,
        projectId: id,
        /** The sidebar folder it was made in. */
        folder: name.nullable(),
        leadChatId: id.nullable(),
        paused: z.boolean(),
        builders: z
          .array(
            z.object({
              chatId: id,
              job: name.nullable(),
              /** The number of the task it is on. Never what the task says. */
              task: id.nullable(),
              stuck: z.boolean(),
            }),
          )
          .max(100),
        tasks: z.object({ waiting: count, doing: count, check: count, stuck: count, done: count }),
      }),
    )
    .max(MAX_TEAMS),
  /** There was more than fits: the quietest chats were left out. */
  more: z.boolean(),
});
export type WorkspaceSnapshot = z.infer<typeof SNAPSHOT>;

/** An absolute path in a text, whatever came before it. */
const HAS_PATH = /(?:^|[\s"'`(=])(?:[A-Za-z]:[\\/]|\\\\|~?\/)[^\s]/;

/** A name as it may leave: of a path only what it ends in, and no key or email address. */
function label(text: string | null | undefined): string | null {
  if (!text) return null;
  const said = HAS_PATH.test(text) ? (text.split(/[\\/]/).findLast((p) => p.trim()) ?? '') : text;
  return cleanName(phoneLabel(said, NAME, os.homedir())) || null;
}

const time = (t: string | null) => {
  if (!t) return null;
  const v = Date.parse(t.includes('T') ? t : `${t.replace(' ', 'T')}Z`);
  return Number.isFinite(v) ? v : null;
};

export interface SnapshotSource {
  /** One of the desktop's own calls (projects:list and so on). */
  run<T>(channel: string, input?: unknown): Promise<T>;
  pcName: string;
  appVersion: string;
  /** A chat that is only there for a while, or only this PC's own. */
  hidden?(chatId: number): boolean;
}

/** This PC's workspace now, as another PC may see it. */
export async function buildSnapshot(src: SnapshotSource): Promise<WorkspaceSnapshot> {
  const [projects, folders, teams, activity, recording] = await Promise.all([
    src.run<Project[]>('projects:list'),
    src.run<ProjectFolder[]>('projectFolders:list'),
    src.run<Team[]>('teams:list'),
    src.run<{ chatId: number; busy: boolean; waiting: number }[]>('chats:activity'),
    // When it can't be told, names are masked.
    src.run<{ on?: boolean }>('recording:get').then(
      (r) => r?.on === true,
      () => true,
    ),
  ]);
  const shown = projects.slice(0, MAX_PROJECTS);
  const now = new Map(activity.map((a) => [a.chatId, a]));
  const all: Chat[] = [];
  /** Told from all there is, before hidden chats and those that don't fit go. */
  const leads = new Map<number, number | null>();
  let studios: Promise<StudioStatus[]> | null = null;
  for (const p of shown) {
    const mine = await src.run<Chat[]>('chats:list', { projectId: p.id });
    all.push(...mine);
    const made = () => (studios ??= src.run<StudioStatus[]>('gameStudio:statuses').catch(() => []));
    leads.set(p.id, await resolveLead(p, mine, teams, made));
  }
  const leading = new Set(leads.values());
  const state = (chatId: number) => {
    const a = now.get(chatId);
    return a?.waiting ? ('waiting' as const) : a?.busy ? ('working' as const) : ('idle' as const);
  };
  const inTeam = new Set(teams.flatMap((t) => [t.leadChatId, ...t.builders]));
  const last = (c: Chat) => time(c.activeAt) ?? time(c.createdAt) ?? 0;
  /** Who is left out last when not all fit: a project's lead, then at work, then on a team, then the latest. */
  const rank = (c: Chat) => (leading.has(c.id) ? 0 : state(c.id) !== 'idle' ? 1 : inTeam.has(c.id) ? 2 : 3);
  const chats = all.filter((c) => !src.hidden?.(c.id)).toSorted((a, b) => rank(a) - rank(b) || last(b) - last(a));

  for (let fit = MAX_CHATS; ; fit = Math.floor(fit / 2)) {
    const kept = chats.slice(0, fit);
    const there = new Set(kept.map((c) => c.id));
    const known = (chatId: number | null) => (chatId !== null && there.has(chatId) ? chatId : null);
    const snapshot = SNAPSHOT.parse({
      v: 1,
      pcName: label(src.pcName) ?? 'A computer',
      appVersion: src.appVersion,
      at: Date.now(),
      recording,
      projects: shown.map((p) => ({
        id: p.id,
        name: label(p.name) ?? 'Project',
        leadChatId: known(leads.get(p.id) ?? null),
      })),
      chats: kept.map((c) => ({
        id: c.id,
        projectId: c.projectId,
        title: c.named ? label(c.title) : null,
        role: label(c.teamRoleName),
        provider: c.provider,
        helperOf: known(c.helperOf),
        state: state(c.id),
        activeAt: time(c.activeAt),
      })),
      teams: teams
        .filter((t) => shown.some((p) => p.id === t.projectId))
        .slice(0, MAX_TEAMS)
        .map((t) => {
          const tally = (s: Team['tasks'][number]['state']) => t.tasks.filter((x) => x.state === s).length;
          return {
            id: t.id,
            projectId: t.projectId,
            folder: label(folders.find((f) => f.id === t.folderId)?.name),
            leadChatId: known(t.leadChatId),
            paused: t.paused !== null,
            builders: t.builders
              .filter((b) => there.has(b))
              .slice(0, 100)
              .map((chatId) => {
                const on = t.tasks.find((x) => x.chatId === chatId && (x.state === 'doing' || x.state === 'stuck'));
                return {
                  chatId,
                  job: label(t.jobs[chatId]?.name),
                  task: on?.n ?? null,
                  stuck: on?.state === 'stuck',
                };
              }),
            tasks: {
              waiting: tally('waiting'),
              doing: tally('doing'),
              check: tally('check'),
              stuck: tally('stuck'),
              done: tally('done'),
            },
          };
        }),
      more: kept.length < chats.length || shown.length < projects.length || teams.length > MAX_TEAMS,
    });
    if (!fit || Buffer.byteLength(JSON.stringify(snapshot)) <= MAX_BYTES) return snapshot;
  }
}

/** The same workspace gives the same revision, whenever it was read. */
export const revisionOf = (s: WorkspaceSnapshot) =>
  createHash('sha256')
    .update(JSON.stringify({ ...s, at: 0 }))
    .digest('base64url')
    .slice(0, 22);
