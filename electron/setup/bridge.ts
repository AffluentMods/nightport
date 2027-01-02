// "Let your AI set it up": two tools another AI app (or a Nightport chat) can call on Nightport's
// MCP server. get_setup_state says what is set up, without a single key or secret in it.
// propose_setup records a proposal (profiles on existing connections, one crew, projects to add)
// that does nothing until the user approves it on a card in Nightport; deny or ignore it and it
// leaves nothing behind, and after a day it expires. No tool here reads, writes or accepts a key.
// No Electron imports: the stdio server runs this under plain Node.
import type { DatabaseSync } from 'node:sqlite';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { asOpened } from '../providers/read-guard';
import {
  PROFILE_COLORS,
  PROFILE_ICONS,
  type Connection,
  type Crew,
  type ModelProfile,
  type ProfileIcon,
} from '../shared/profiles';

/** A proposal lives this long, then it is gone. */
export const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;
/** The answer to anything that tries to hand Nightport a key. */
export const KEYS_ARE_TYPED =
  'Keys are typed into Nightport by you, in Settings, Your AIs. This tool never takes a key, token or password.';

// ---------- get_setup_state ----------

export interface SetupStateInput {
  connections: Connection[];
  profiles: ModelProfile[];
  crews: Crew[];
  projects: { name: string; path: string }[];
  /** The CLIs and Ollama, as Setup detects them. */
  clients: { id: string; name: string; found: boolean; connected: boolean; detail: string }[];
  ollamaModels: string[];
  vaultRoot: string | null;
  voiceReady: boolean;
}

/** An address without anything secret in it: scheme, host, port and path only. */
function safeAddress(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return null;
  }
}

/** The setup, as JSON text for a model: names, kinds and whether a key is stored, never the key. */
export function setupStateText(s: SetupStateInput): string {
  const connName = new Map(s.connections.map((c) => [c.id, c.label]));
  const profileName = new Map(s.profiles.map((p) => [p.id, p.name]));
  const state = {
    connections: s.connections.map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.kind,
      hasKey: c.hasKey,
      address: safeAddress(c.baseUrl),
    })),
    profiles: s.profiles.map((p) => ({
      name: p.name,
      model: p.model,
      connection: connName.get(p.connectionId) ?? null,
      icon: p.icon,
      color: p.color,
    })),
    crews: s.crews.map((c) => ({
      name: c.name,
      members: c.profileIds.map((id) => profileName.get(id) ?? '(removed profile)'),
    })),
    projects: s.projects,
    installed: s.clients.map((c) => ({
      id: c.id,
      name: c.name,
      found: c.found,
      linked: c.connected,
      detail: c.detail,
    })),
    ollamaModels: s.ollamaModels,
    vault: s.vaultRoot,
    voice: s.voiceReady ? 'set up' : 'not set up',
    note: 'Nothing here is a key or secret. To change the setup, call propose_setup: the user approves or denies it in Nightport.',
  };
  return JSON.stringify(state, null, 2);
}

// ---------- propose_setup ----------

const nameText = z.string().trim().min(1).max(40);
const profileSchema = z.strictObject({
  name: nameText,
  /** An existing connection, by its label or its id. */
  connection: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  color: z.string().trim().max(20).optional(),
  icon: z.string().trim().max(30).optional(),
});
const crewSchema = z.strictObject({
  name: nameText,
  members: z.array(nameText).min(1).max(8),
  roles: z
    .record(nameText, z.strictObject({ name: z.string().trim().max(40), instruction: z.string().trim().max(600) }))
    .optional(),
});
export const proposalSchema = z.strictObject({
  profiles: z.array(profileSchema).max(12).optional(),
  crew: crewSchema.optional(),
  projects: z.array(z.string().trim().min(1).max(1024)).max(12).optional(),
  /** One line on why, shown on the card. */
  reason: z.string().trim().max(300).optional(),
});
export type SetupProposal = z.infer<typeof proposalSchema>;

/** Field names and values that look like a key, token or password: refused outright. */
const KEY_FIELD = /(^|_|-)(api[_-]?key|key|secret|token|password|passwd|credential|bearer|auth)(_|-|$)/i;
const KEY_VALUE =
  /\b(sk-[a-z0-9_-]{12,}|sk-ant-[a-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[bpa]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/;

/** Whether anything in the arguments is, or is named like, a key. */
export function carriesSecret(v: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (typeof v === 'string') return KEY_VALUE.test(v);
  if (Array.isArray(v)) return v.some((x) => carriesSecret(x, depth + 1));
  if (v && typeof v === 'object')
    return Object.entries(v).some(([k, x]) => KEY_FIELD.test(k) || carriesSecret(x, depth + 1));
  return false;
}

/** Folders a project can never be: the drive or filesystem root, the system's own folders, Nightport's data. */
export function refusedFolder(
  dir: string,
  dataDir: string | null,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const norm = (p: string) => (platform === 'win32' ? p.replace(/\//g, '\\').toLowerCase() : p).replace(/[\\/]+$/, '');
  const d = norm(dir);
  const sep = platform === 'win32' ? '\\' : '/';
  const under = (root: string) => d === norm(root) || d.startsWith(`${norm(root)}${sep}`);
  if (
    (platform === 'win32' ? path.win32 : path.posix)
      .parse(dir)
      .root.replace(/[\\/]+$/, '')
      .toLowerCase() === d
  )
    return 'a drive or filesystem root';
  const system =
    platform === 'win32'
      ? ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', 'C:\\$Recycle.Bin']
      : platform === 'darwin'
        ? ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/private', '/Applications']
        : [
            '/usr',
            '/bin',
            '/sbin',
            '/etc',
            '/boot',
            '/proc',
            '/sys',
            '/dev',
            '/var',
            '/lib',
            '/lib64',
            '/opt',
            '/root',
          ];
  if (system.some(under)) return 'a system folder';
  if (dataDir && under(dataDir)) return "Nightport's own data folder";
  return null;
}

export interface CheckedProposal {
  proposal: SetupProposal;
  /** Each project folder, resolved to its real path. */
  projects: string[];
}

/**
 * Whether a folder can be a project: a full path to a folder that exists, and not one of the
 * folders a project can never be (refusedFolder). One check for adding a project from the window
 * or a phone, a proposal when it is made, and the same proposal when it is approved (the folder
 * may have changed in the day between).
 */
export function checkProjectFolder(
  raw: string,
  dataDir: string | null,
  platform: NodeJS.Platform = process.platform,
): { ok: true; real: string } | { ok: false; message: string } {
  if (!path.isAbsolute(raw))
    return { ok: false, message: `"${raw}" isn't a full path. Give the whole path, like C:\\code\\game.` };
  let real: string;
  try {
    if (!statSync(raw).isDirectory()) return { ok: false, message: `There is no folder at "${raw}".` };
    real = realpathSync(raw);
  } catch {
    return { ok: false, message: `There is no folder at "${raw}".` };
  }
  const why = refusedFolder(real, dataDir, platform);
  return why ? { ok: false, message: `"${real}" is ${why}, so it can't be a project.` } : { ok: true, real };
}

/** Folders of keys, wherever they are. */
const KEY_FOLDERS = new Set(['.ssh', '.aws', '.gnupg', '.azure', '.kube', '.docker', '.password-store']);
/** Folders in my home folder that hold sign-ins among other things. What is inside them may be a project. */
const HOLD_SIGN_INS = ['.config', 'AppData', 'AppData/Roaming', 'AppData/Local'];
/** Here nothing inside is one: sign-ins, and the transcripts and settings of the programs that answer. */
const ALL_SIGN_INS = ['.claude', '.codex', '.gemini'];

/**
 * Why a phone may not add this folder (its real path) as a project, or null. Every AI would work in it. On the PC I
 * see where I am, so there only refusedFolder counts.
 */
export function refusedFromPhone(real: string, home: string): string | null {
  const fold = (p: string) => (process.platform === 'linux' ? p : p.toLowerCase());
  // A short name of Windows (CLAUDE~1) names the same folder.
  const whole = (p: string) => {
    try {
      return realpathSync.native(p);
    } catch {
      // Not there: its name still counts.
      return p;
    }
  };
  const dir = whole(asOpened(path.resolve(real)));
  const parts = dir.slice(path.parse(dir).root.length).split(path.sep).filter(Boolean);
  if (!parts.length) return 'a drive';
  if (parts.some((p) => KEY_FOLDERS.has(p.toLowerCase()))) return 'a folder of keys';
  const mine = whole(home);
  // Above it is as much as all of it.
  if (fold(`${mine}${path.sep}`).startsWith(fold(`${dir}${path.sep}`))) return 'your whole home folder';
  if (
    HOLD_SIGN_INS.some((f) => fold(path.join(mine, f)) === fold(dir)) ||
    ALL_SIGN_INS.some((f) => fold(`${dir}${path.sep}`).startsWith(fold(`${path.join(mine, f)}${path.sep}`)))
  )
    return 'a folder that holds your sign-ins';
  return null;
}

/**
 * A proposal as given, checked: a key anywhere is refused first, then the shape (zod, with sizes
 * capped), then each project folder (absolute, there, a folder, not a refused one), then that it
 * asks for something. The connections and member names are checked again when it is applied.
 */
export function checkProposal(
  args: unknown,
  dataDir: string | null,
  platform: NodeJS.Platform = process.platform,
): { ok: true; checked: CheckedProposal } | { ok: false; message: string } {
  if (carriesSecret(args)) return { ok: false, message: KEYS_ARE_TYPED };
  const parsed = proposalSchema.safeParse(args);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      message: `That proposal isn't valid: ${first?.path.join('.') || 'it'}: ${first?.message ?? 'bad shape'}.`,
    };
  }
  const p = parsed.data;
  if (!p.profiles?.length && !p.crew && !p.projects?.length)
    return { ok: false, message: 'Propose at least one profile, a crew or a project.' };
  const projects: string[] = [];
  for (const raw of p.projects ?? []) {
    const folder = checkProjectFolder(raw, dataDir, platform);
    if (!folder.ok) return folder;
    if (!projects.includes(folder.real)) projects.push(folder.real);
  }
  for (const pr of p.profiles ?? []) {
    if (pr.icon && !(PROFILE_ICONS as readonly string[]).includes(pr.icon))
      return { ok: false, message: `"${pr.icon}" isn't one of Nightport's icons: ${PROFILE_ICONS.join(', ')}.` };
  }
  return { ok: true, checked: { proposal: p, projects } };
}

// ---------- Storage ----------

export interface StoredProposal {
  id: number;
  proposal: SetupProposal;
  projects: string[];
  source: string;
  createdAt: number;
}

/** Records a checked proposal as pending, and drops ones older than a day. Returns its id. */
export function storeProposal(db: DatabaseSync, checked: CheckedProposal, source: string, now = Date.now()): number {
  db.prepare("DELETE FROM setup_proposals WHERE status = 'pending' AND created_at < ?").run(now - PROPOSAL_TTL_MS);
  const waiting = db.prepare("SELECT COUNT(*) AS n FROM setup_proposals WHERE status = 'pending'").get() as {
    n: number;
  };
  if (waiting.n >= 20)
    throw new Error('There are already 20 setup proposals waiting. Ask the user to look at those first.');
  const row = db
    .prepare('INSERT INTO setup_proposals (payload, source, status, created_at) VALUES (?, ?, ?, ?) RETURNING id')
    .get(
      JSON.stringify({ proposal: checked.proposal, projects: checked.projects }),
      source.slice(0, 40),
      'pending',
      now,
    ) as {
    id: number;
  };
  return row.id;
}

/** The proposals waiting, newest first, without the ones past their day. */
export function pendingProposals(db: DatabaseSync, now = Date.now()): StoredProposal[] {
  const rows = db
    .prepare(
      "SELECT id, payload, source, created_at FROM setup_proposals WHERE status = 'pending' AND created_at >= ? ORDER BY id DESC",
    )
    .all(now - PROPOSAL_TTL_MS) as { id: number; payload: string; source: string; created_at: number }[];
  return rows.flatMap((r) => {
    try {
      const body = JSON.parse(r.payload) as { proposal: SetupProposal; projects: string[] };
      return [
        { id: r.id, proposal: body.proposal, projects: body.projects, source: r.source, createdAt: r.created_at },
      ];
    } catch {
      return [];
    }
  });
}

/** Marks one decided (approved or denied); a decided or expired one can't be decided again. */
export function markProposal(db: DatabaseSync, id: number, status: 'approved' | 'denied', now = Date.now()): boolean {
  const r = db
    .prepare(
      "UPDATE setup_proposals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending' AND created_at >= ?",
    )
    .run(status, now, id, now - PROPOSAL_TTL_MS);
  return Number(r.changes) > 0;
}

/** The card's lines: every change in plain words, with full paths. */
export function proposalLines(p: StoredProposal): string[] {
  const lines: string[] = [];
  for (const pr of p.proposal.profiles ?? [])
    lines.push(`Make the model profile "${pr.name}": ${pr.model} on the connection "${pr.connection}".`);
  if (p.proposal.crew)
    lines.push(
      `Make the crew "${p.proposal.crew.name}" with ${p.proposal.crew.members.map((m) => `"${m}"`).join(', ')}.`,
    );
  for (const dir of p.projects) lines.push(`Add the project folder ${dir}`);
  return lines;
}

// ---------- Applying an approved one ----------

export interface ApplyDeps {
  connections(): Connection[];
  profiles(): ModelProfile[];
  addProfile(input: {
    name: string;
    connectionId: string;
    model: string;
    icon: ProfileIcon;
    color: string;
    effort: null;
  }): ModelProfile;
  saveCrew(input: {
    name: string;
    profileIds: string[];
    roles?: Record<string, { name: string; instruction: string }>;
  }): Crew;
  addProject(dir: string): { name: string };
}

/**
 * Makes what an approved proposal asks for, checking it all first so nothing is half made: each
 * connection exists, each new profile name is free, and each crew member is a profile (one made
 * here or one already there). Returns what was made, in words.
 */
export function applyProposal(p: StoredProposal, d: ApplyDeps): string[] {
  const conns = d.connections();
  const existing = d.profiles();
  const plan = (p.proposal.profiles ?? []).map((pr, i) => {
    const c = conns.find((x) => x.id === pr.connection || x.label.toLowerCase() === pr.connection.toLowerCase());
    if (!c) throw new Error(`There is no connection called "${pr.connection}". Add it in Settings, Your AIs first.`);
    if (existing.some((x) => x.name.toLowerCase() === pr.name.toLowerCase()))
      throw new Error(`There is already a profile called "${pr.name}".`);
    const color =
      pr.color && /^#[0-9a-f]{6}$/i.test(pr.color)
        ? pr.color
        : PROFILE_COLORS[(existing.length + i) % PROFILE_COLORS.length]!;
    const icon: ProfileIcon =
      pr.icon && (PROFILE_ICONS as readonly string[]).includes(pr.icon) ? (pr.icon as ProfileIcon) : PROFILE_ICONS[0];
    return { name: pr.name, connectionId: c.id, model: pr.model, icon, color, effort: null as null };
  });
  const crew = p.proposal.crew;
  if (crew) {
    const known = new Set([...existing.map((x) => x.name.toLowerCase()), ...plan.map((x) => x.name.toLowerCase())]);
    const missing = crew.members.find((m) => !known.has(m.toLowerCase()));
    if (missing) throw new Error(`The crew names "${missing}", which isn't a profile.`);
  }
  const made: string[] = [];
  const all = [...existing];
  for (const pr of plan) {
    all.push(d.addProfile(pr));
    made.push(`Made the profile "${pr.name}".`);
  }
  if (crew) {
    const byName = new Map(all.map((x) => [x.name.toLowerCase(), x.id]));
    const ids = crew.members.map((m) => byName.get(m.toLowerCase())!);
    const roles = crew.roles
      ? Object.fromEntries(
          Object.entries(crew.roles).flatMap(([m, r]) =>
            byName.has(m.toLowerCase()) ? [[byName.get(m.toLowerCase())!, r]] : [],
          ),
        )
      : undefined;
    d.saveCrew({ name: crew.name, profileIds: ids, ...(roles && Object.keys(roles).length ? { roles } : {}) });
    made.push(`Made the crew "${crew.name}".`);
  }
  for (const dir of p.projects) {
    const proj = d.addProject(dir);
    made.push(`Added the project "${proj.name}" (${dir}).`);
  }
  return made;
}

// ---------- The tools, for the servers ----------

export const SETUP_TOOL_DEFS = [
  {
    name: 'get_setup_state',
    description:
      "What is set up in the user's Nightport: connections (kind, label, whether a key is stored, never the key), model profiles, crews, projects, installed AI apps, Ollama models, the vault folder and voice. Read-only.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'propose_setup',
    description:
      'Propose setup changes for the user to approve in Nightport: model profiles on existing connections (by connection label or id), one crew of profile names, and project folders (full paths) to add. Nothing changes until the user approves the card; it expires after a day. Never include a key, token or password: the user types keys into Nightport.',
    inputSchema: {
      type: 'object',
      properties: {
        profiles: {
          type: 'array',
          maxItems: 12,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', maxLength: 40 },
              connection: { type: 'string', description: 'An existing connection: its label or id' },
              model: { type: 'string', maxLength: 120 },
              color: { type: 'string', description: '#rrggbb, optional' },
              icon: { type: 'string', enum: [...PROFILE_ICONS] },
            },
            required: ['name', 'connection', 'model'],
            additionalProperties: false,
          },
        },
        crew: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 40 },
            members: {
              type: 'array',
              items: { type: 'string' },
              minItems: 1,
              maxItems: 8,
              description: 'Profile names',
            },
            roles: {
              type: 'object',
              description: 'Optional, by member name: { name, instruction }',
              additionalProperties: {
                type: 'object',
                properties: { name: { type: 'string' }, instruction: { type: 'string' } },
                required: ['name', 'instruction'],
              },
            },
          },
          required: ['name', 'members'],
          additionalProperties: false,
        },
        projects: {
          type: 'array',
          maxItems: 12,
          items: { type: 'string' },
          description: 'Full folder paths to add as projects',
        },
        reason: { type: 'string', maxLength: 300, description: 'One line on why' },
      },
      additionalProperties: false,
    },
  },
] as const;

/** propose_setup's answer: recorded, or why not. */
export function proposeSetupTool(db: DatabaseSync, args: unknown, source: string, dataDir: string | null): string {
  const r = checkProposal(args, dataDir);
  if (!r.ok) return r.message;
  const id = storeProposal(db, r.checked, source);
  const lines = proposalLines({
    id,
    proposal: r.checked.proposal,
    projects: r.checked.projects,
    source,
    createdAt: Date.now(),
  });
  return `Sent to Nightport as proposal ${id}. The user approves or denies it there (Needs you); it expires in a day if not. It asks to:\n${lines.map((l) => `- ${l}`).join('\n')}`;
}
