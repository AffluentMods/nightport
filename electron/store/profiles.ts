// Connections, model profiles and crews in SQLite (docs/contracts.md, section 1). Keys are not here:
// the caller stores them through Secrets (conn-<id>.key). Every input is checked again here, since
// the page (or a paired phone) is not trusted to have checked it. No Electron imports.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  CONNECTION_KIND_NAMES,
  CREW_ROLE_INSTRUCTION_MAX,
  CREW_ROLE_NAME_MAX,
  PRIVATE_CONNECTION_KINDS,
  PROFILE_ICONS,
  PUBLIC_CONNECTION_KINDS,
  isProfileColor,
  type Connection,
  type ConnectionKind,
  type Crew,
  type CrewMemberRole,
  type CrewSaveInput,
  type Edition,
  type ModelProfile,
  type ModelProfileInput,
} from '../shared/profiles';
import { UserError } from './repo';

interface ConnectionRow {
  id: string;
  kind: string;
  label: string;
  base_url: string | null;
  check_ok: number | null;
  check_detail: string | null;
  check_at: number | null;
  created_at: number;
}

export type BareConnection = Omit<Connection, 'hasKey'>;

interface ProfileRow {
  id: string;
  name: string;
  connection_id: string;
  model: string;
  icon: string;
  color: string;
  effort: string | null;
  ord: number;
  created_at: number;
}

interface CrewRow {
  id: string;
  name: string;
  profile_ids: string;
  roles: string | null;
  lead_profile_id: string | null;
  created_at: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isConnectionId = (id: string) => UUID.test(id);

/** The kinds this edition may make: the public build never knows the subscription kinds. */
export function kindsFor(edition: Edition): readonly ConnectionKind[] {
  return edition === 'private' ? [...PUBLIC_CONNECTION_KINDS, ...PRIVATE_CONNECTION_KINDS] : PUBLIC_CONNECTION_KINDS;
}

/** Kinds that talk to a server address I give: the rest always use their provider's own. */
const ADDRESS_KINDS: readonly ConnectionKind[] = ['openai', 'openai-compatible', 'ollama'];

/**
 * A host that plain http:// is fine for: this PC, a home or office network, a Tailscale address,
 * or a name only a local network resolves. Anything else gets the key over the open internet.
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || (!h.includes('.') && !h.includes(':'))) return true;
  if (/\.(local|lan|home\.arpa|internal|ts\.net)$/.test(h)) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254)
    );
  }
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10).
  return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(h);
}

/** A connection to a model on this computer or in my own network: what it reads goes to no company. */
export function isLocalConnection(c: { kind: ConnectionKind; baseUrl: string | null }): boolean {
  if (c.kind === 'ollama') return true;
  try {
    return isLocalHost(new URL(c.baseUrl ?? '').hostname);
  } catch {
    return false;
  }
}

/**
 * A base URL a connection may use: http(s) only, no credentials or fragments in it, only for
 * kinds that use one, and plain http:// only to a local host.
 */
export function checkBaseUrl(kind: ConnectionKind, raw: string | null | undefined): string | null {
  const needs = kind === 'openai-compatible' || kind === 'ollama';
  const text = (raw ?? '').trim();
  if (!text) {
    if (kind === 'ollama') return 'http://127.0.0.1:11434';
    if (needs) throw new UserError('This kind of connection needs the server address.');
    return null;
  }
  if (!ADDRESS_KINDS.includes(kind))
    throw new UserError(`${CONNECTION_KIND_NAMES[kind]} always uses its own address: leave the address empty.`);
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new UserError("That isn't an address. Write it like https://openrouter.ai/api/v1");
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new UserError('The address must start with https://');
  if (u.username || u.password) throw new UserError("The address can't have a name or password in it.");
  if (u.hash || u.search) throw new UserError('Just the address, without ? or #.');
  if (u.protocol === 'http:' && !isLocalHost(u.hostname))
    throw new UserError(
      'Use https:// for a server on the internet: plain http:// would send your key unencrypted. http:// is fine on your own network.',
    );
  return u.toString().replace(/\/$/, '');
}

const textOf = (raw: unknown, what: string, max: number): string => {
  const t = typeof raw === 'string' ? raw.trim() : '';
  if (!t) throw new UserError(`Give it a ${what}.`);
  if (t.length > max) throw new UserError(`The ${what} is too long (at most ${max} characters).`);
  return t;
};

export class Profiles {
  constructor(
    private readonly db: DatabaseSync,
    private readonly edition: Edition,
    private readonly hasKey: (id: string) => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  // ---- Connections ----

  /** Without a look at its key: that is asked only where someone wants to know it. */
  private toBare(r: ConnectionRow): BareConnection {
    return {
      id: r.id,
      kind: r.kind as ConnectionKind,
      label: r.label,
      baseUrl: r.base_url,
      check: r.check_at === null ? null : { ok: r.check_ok === 1, detail: r.check_detail ?? '', at: r.check_at },
      createdAt: r.created_at,
    };
  }

  private withKey(c: BareConnection): Connection {
    return { ...c, hasKey: this.hasKey(c.id) };
  }

  private bareConnections(): BareConnection[] {
    const kinds = kindsFor(this.edition);
    return (this.db.prepare('SELECT * FROM connections ORDER BY created_at, id').all() as unknown as ConnectionRow[])
      .filter((r) => (kinds as readonly string[]).includes(r.kind))
      .map((r) => this.toBare(r));
  }

  /** Every connection this edition can use (a private kind left in a public build's data is skipped). */
  listConnections(): Connection[] {
    return this.bareConnections().map((c) => this.withKey(c));
  }

  getConnection(id: string): Connection {
    return this.withKey(this.bareConnection(id));
  }

  /** A connection as it is saved, for what a chat asks at every step: no key is read for it. */
  bareConnection(id: string): BareConnection {
    const r = this.db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as unknown as ConnectionRow | undefined;
    if (!r || !(kindsFor(this.edition) as readonly string[]).includes(r.kind))
      throw new UserError('That connection no longer exists.');
    return this.toBare(r);
  }

  private checkKind(kind: unknown): ConnectionKind {
    if (typeof kind !== 'string' || !(kindsFor(this.edition) as readonly string[]).includes(kind))
      throw new UserError("This edition of Nightport can't use that kind of connection.");
    return kind as ConnectionKind;
  }

  addConnection(input: { kind: string; label?: string; baseUrl?: string | null }): Connection {
    const kind = this.checkKind(input.kind);
    const label = textOf(input.label || CONNECTION_KIND_NAMES[kind], 'name', 60);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO connections (id, kind, label, base_url, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, label, checkBaseUrl(kind, input.baseUrl), this.now());
    return this.getConnection(id);
  }

  /** Its name and address; its kind never changes (make a new connection instead). */
  updateConnection(id: string, input: { label?: string; baseUrl?: string | null }): Connection {
    const c = this.getConnection(id);
    const label = input.label === undefined ? c.label : textOf(input.label, 'name', 60);
    const baseUrl = input.baseUrl === undefined ? c.baseUrl : checkBaseUrl(c.kind, input.baseUrl);
    this.db.prepare('UPDATE connections SET label = ?, base_url = ? WHERE id = ?').run(label, baseUrl, id);
    return this.getConnection(id);
  }

  /** Refused while a profile uses it, so no chat is left on a connection that's gone. */
  removeConnection(id: string): void {
    this.bareConnection(id);
    const used = this.db.prepare('SELECT name FROM model_profiles WHERE connection_id = ?').all(id) as {
      name: string;
    }[];
    if (used.length)
      throw new UserError(
        `Profiles use this connection: ${used.map((u) => u.name).join(', ')}. Remove or move them first.`,
      );
    this.db.prepare('DELETE FROM connections WHERE id = ?').run(id);
  }

  /** Forgets the last check (the address or key changed, so it no longer says anything). */
  clearCheck(id: string): void {
    this.db
      .prepare('UPDATE connections SET check_ok = NULL, check_detail = NULL, check_at = NULL WHERE id = ?')
      .run(id);
  }

  recordCheck(id: string, ok: boolean, detail: string): Connection {
    this.db
      .prepare('UPDATE connections SET check_ok = ?, check_detail = ?, check_at = ? WHERE id = ?')
      .run(ok ? 1 : 0, detail.slice(0, 300), this.now(), id);
    return this.getConnection(id);
  }

  // ---- Model profiles ----

  private toProfile(r: ProfileRow): ModelProfile {
    return {
      id: r.id,
      name: r.name,
      connectionId: r.connection_id,
      model: r.model,
      icon: r.icon as ModelProfile['icon'],
      color: r.color,
      effort: (r.effort as ModelProfile['effort']) ?? null,
      order: r.ord,
      createdAt: r.created_at,
    };
  }

  /** Profiles on a connection this edition can use, in my order. */
  listProfiles(): ModelProfile[] {
    const usable = new Set(this.bareConnections().map((c) => c.id));
    return (this.db.prepare('SELECT * FROM model_profiles ORDER BY ord, created_at').all() as unknown as ProfileRow[])
      .filter((r) => usable.has(r.connection_id))
      .map((r) => this.toProfile(r));
  }

  getProfile(id: string): ModelProfile {
    const p = this.listProfiles().find((x) => x.id === id);
    if (!p) throw new UserError('That model profile no longer exists.');
    return p;
  }

  private checkProfile(input: ModelProfileInput): Omit<ModelProfileInput, 'order'> {
    const name = textOf(input.name, 'name', 40);
    this.bareConnection(input.connectionId);
    const model = textOf(input.model, 'model', 120);
    if (!(PROFILE_ICONS as readonly string[]).includes(input.icon)) throw new UserError('Pick one of the icons.');
    if (!isProfileColor(input.color)) throw new UserError('Pick a color.');
    if (input.effort !== null && !['low', 'medium', 'high'].includes(input.effort))
      throw new UserError('Effort is low, medium, high or the model default.');
    return {
      name,
      connectionId: input.connectionId,
      model,
      icon: input.icon,
      color: input.color.toLowerCase(),
      effort: input.effort,
    };
  }

  addProfile(input: ModelProfileInput): ModelProfile {
    const p = this.checkProfile(input);
    const id = randomUUID();
    const last = this.db.prepare('SELECT MAX(ord) AS m FROM model_profiles').get() as { m: number | null };
    this.db
      .prepare(
        'INSERT INTO model_profiles (id, name, connection_id, model, icon, color, effort, ord, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, p.name, p.connectionId, p.model, p.icon, p.color, p.effort, (last.m ?? -1) + 1, this.now());
    return this.getProfile(id);
  }

  updateProfile(id: string, input: ModelProfileInput): ModelProfile {
    this.getProfile(id);
    const p = this.checkProfile(input);
    this.db
      .prepare(
        'UPDATE model_profiles SET name = ?, connection_id = ?, model = ?, icon = ?, color = ?, effort = ? WHERE id = ?',
      )
      .run(p.name, p.connectionId, p.model, p.icon, p.color, p.effort, id);
    return this.getProfile(id);
  }

  /** Chats on it keep their history and ask for another profile; crews drop it. */
  removeProfile(id: string): void {
    this.getProfile(id);
    this.db.prepare('DELETE FROM model_profiles WHERE id = ?').run(id);
    this.db.prepare('UPDATE chats SET profile_id = NULL WHERE profile_id = ?').run(id);
    // A crew always has someone in it: one left empty goes with its last profile.
    for (const c of this.listCrews())
      if (c.profileIds.includes(id)) {
        const left = c.profileIds.filter((x) => x !== id);
        if (left.length) {
          const nextRoles = c.roles ? { ...c.roles } : undefined;
          if (nextRoles) delete nextRoles[id];
          const hasRoles = nextRoles && Object.keys(nextRoles).length > 0;
          const nextLead = c.leadProfileId === id ? null : (c.leadProfileId ?? null);
          this.db
            .prepare('UPDATE crews SET profile_ids = ?, roles = ?, lead_profile_id = ? WHERE id = ?')
            .run(JSON.stringify(left), hasRoles ? JSON.stringify(nextRoles) : null, nextLead, c.id);
        } else this.db.prepare('DELETE FROM crews WHERE id = ?').run(c.id);
      }
  }

  /** My order: `ids` first, as given; any left out keep their order after them. */
  reorderProfiles(ids: string[]): ModelProfile[] {
    const all = this.listProfiles();
    const known = new Set(all.map((p) => p.id));
    const first = [...new Set(ids)].filter((id) => known.has(id));
    const rest = all.map((p) => p.id).filter((id) => !first.includes(id));
    const set = this.db.prepare('UPDATE model_profiles SET ord = ? WHERE id = ?');
    [...first, ...rest].forEach((id, i) => set.run(i, id));
    return this.listProfiles();
  }

  // ---- Crews ----

  private parseCrewRoles(
    raw: string | null,
    profileIds: readonly string[],
  ): Record<string, CrewMemberRole> | undefined {
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
      const allowed = new Set(profileIds);
      const out: Record<string, CrewMemberRole> = {};
      for (const [pid, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (!allowed.has(pid) || !val || typeof val !== 'object') continue;
        const r = val as { name?: unknown; instruction?: unknown };
        const name = typeof r.name === 'string' ? r.name.trim().slice(0, CREW_ROLE_NAME_MAX) : '';
        const instruction =
          typeof r.instruction === 'string' ? r.instruction.trim().slice(0, CREW_ROLE_INSTRUCTION_MAX) : '';
        if (name || instruction) out[pid] = { name, instruction };
      }
      return Object.keys(out).length ? out : undefined;
    } catch {
      return undefined;
    }
  }

  private checkCrewRoles(
    roles: Record<string, CrewMemberRole> | undefined,
    ids: readonly string[],
  ): Record<string, CrewMemberRole> | undefined {
    if (!roles) return undefined;
    const allowed = new Set(ids);
    const out: Record<string, CrewMemberRole> = {};
    for (const [pid, val] of Object.entries(roles)) {
      if (!allowed.has(pid) || !val) continue;
      const name = (val.name ?? '').trim();
      const instruction = (val.instruction ?? '').trim();
      if (name.length > CREW_ROLE_NAME_MAX)
        throw new UserError(`Role name is too long (at most ${CREW_ROLE_NAME_MAX} characters).`);
      if (instruction.length > CREW_ROLE_INSTRUCTION_MAX)
        throw new UserError(`Role instruction is too long (at most ${CREW_ROLE_INSTRUCTION_MAX} characters).`);
      if (name || instruction) out[pid] = { name, instruction };
    }
    return Object.keys(out).length ? out : undefined;
  }

  listCrews(): Crew[] {
    return (this.db.prepare('SELECT * FROM crews ORDER BY created_at, id').all() as unknown as CrewRow[]).map((r) => {
      const profileIds = JSON.parse(r.profile_ids) as string[];
      const roles = this.parseCrewRoles(r.roles, profileIds);
      const leadProfileId = r.lead_profile_id && profileIds.includes(r.lead_profile_id) ? r.lead_profile_id : null;
      return {
        id: r.id,
        name: r.name,
        profileIds,
        ...(roles ? { roles } : {}),
        ...(leadProfileId ? { leadProfileId } : {}),
        createdAt: r.created_at,
      };
    });
  }

  saveCrew(input: CrewSaveInput): Crew {
    const name = textOf(input.name, 'name', 40);
    const known = new Set(this.listProfiles().map((p) => p.id));
    const ids = [...new Set(input.profileIds)];
    if (!ids.length) throw new UserError('A crew needs at least one model.');
    if (ids.length > 8) throw new UserError('A crew has at most 8 models.');
    if (ids.some((id) => !known.has(id))) throw new UserError('A model in that crew no longer exists.');
    const roles = this.checkCrewRoles(input.roles, ids);
    const leadProfileId = input.leadProfileId ?? null;
    if (leadProfileId !== null && !ids.includes(leadProfileId))
      throw new UserError('The crew lead must be one of the models in the crew.');
    const rolesJson = roles ? JSON.stringify(roles) : null;
    if (input.id) {
      if (!this.listCrews().some((c) => c.id === input.id)) throw new UserError('That crew no longer exists.');
      this.db
        .prepare('UPDATE crews SET name = ?, profile_ids = ?, roles = ?, lead_profile_id = ? WHERE id = ?')
        .run(name, JSON.stringify(ids), rolesJson, leadProfileId, input.id);
      return this.listCrews().find((c) => c.id === input.id)!;
    }
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO crews (id, name, profile_ids, roles, lead_profile_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, name, JSON.stringify(ids), rolesJson, leadProfileId, this.now());
    return this.listCrews().find((c) => c.id === id)!;
  }

  removeCrew(id: string): void {
    this.db.prepare('DELETE FROM crews WHERE id = ?').run(id);
  }
}
