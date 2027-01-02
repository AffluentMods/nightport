// My other PCs. One may read this PC's workspace tree (snapshot.ts) after I said yes to it here, and
// this one may read those that said yes to it. Reading is all there is: no call here changes
// anything, and a PC let in can't use the phone's calls (nor a phone these). Off until I turn it on.
// How they talk is in wire.ts. No Electron imports.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { LinkError, errorResult, okBody, type LinkResult } from '../link/core';
import type { KeyPair } from '../link/noise';
import { UserError } from '../store/repo';
import type { SnapshotCache } from './cache';
import { buildSnapshot, cleanName, revisionOf, type SnapshotSource, type WorkspaceSnapshot } from './snapshot';
import {
  AskError,
  PAIR_HELLO,
  PAIR_PATH,
  READER_ID,
  READ_HELLO,
  READ_PATH,
  answerHello,
  askOverRelay,
  askToPair,
  askToRead,
  identityWords,
  inviteLink,
  isNear,
  keyBytes,
  keyText,
  pairingCode,
  readInvite,
  type Answer,
  type RelayWay,
} from './wire';

export const COMPUTERS_KEY = 'computers';
const INVITE_MS = 10 * 60 * 1000;
/**
 * A PC that hasn't read for this long has to be let in again, as a phone has. What this PC read of another is shown
 * and kept no longer than that either.
 */
const LAPSE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_COMPUTERS = 10;
const MAX_ASKING = 3;
const READS_PER_MINUTE = 60;
const FAILURES_PER_MINUTE = 10;
const READ_EVERY_MS = 15_000;
/** How often the time of the last reading is kept, while nothing else changes. */
const KEEP_EVERY_MS = 60_000;
/** When what was kept of a PC couldn't be deleted (another program had it open). */
const SWEEP_AGAIN_MS = 60_000;
/** While that PC can't be reached, or nobody there has said yes yet. */
const WAITS_MS = [5_000, 10_000, 30_000, 60_000];

/** A PC that may read this one. Only what is public about it is kept. */
interface Reader {
  id: string;
  pcId: string;
  name: string;
  identityKey: string;
  addedAt: number;
  lastSeen: number | null;
}

/** A PC this one reads. */
interface Source {
  id: string;
  pcId: string;
  name: string;
  hosts: string[];
  port: number;
  fingerprint: string;
  identityKey: string;
  addedAt: number;
  /** It has let this PC in. */
  letIn: boolean;
  /** It said no, or took it back: nothing more is asked. */
  removed: boolean;
}

interface Saved {
  sharing: boolean;
  readers: Reader[];
  sources: Source[];
}

/** One that asked and waits for my yes; kept in memory only. */
interface Asking extends Omit<Reader, 'addedAt' | 'lastSeen'> {
  code: string;
  askedAt: number;
}

export type SourceState = 'waiting' | 'online' | 'offline' | 'removed';

export interface ComputerView {
  id: string;
  name: string;
  /** The PC's identity, to compare with the one it shows as its own. */
  identity: string;
}
export interface SourceView extends ComputerView {
  state: SourceState;
  /** Why, in plain words, when it isn't online. */
  problem: string | null;
  /** While it waits: the six digits the other PC shows too. Null after a restart. */
  code: string | null;
  /** Its workspace as last read, also before a restart, and when that was (by this PC's clock). */
  snapshot: WorkspaceSnapshot | null;
  readAt: number | null;
}
export interface ComputersStatus {
  /** This PC's own identity; null where the system can't keep a key. */
  identity: string | null;
  sharing: boolean;
  /** It shares and other PCs can reach it. */
  listening: boolean;
  /** Why other PCs can't reach it although it shares, in plain words. */
  problem: string | null;
  /** PCs that asked, waiting for my yes. */
  asking: (ComputerView & { code: string; askedAt: number })[];
  /** PCs that may read this one. */
  readers: (ComputerView & { addedAt: number; lastSeen: number | null })[];
  /** PCs this one reads. */
  sources: SourceView[];
}

export interface ComputersDeps {
  settings: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void };
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  notify(title: string, body: string): void;
  /** Something in status() changed. */
  changed?(): void;
  pcId(): string;
  pcName(): string;
  /** This PC's identity key; throws where the system can't keep one. */
  identity(): KeyPair;
  /** Where this PC listens now, or null. */
  place(): { hosts: string[]; port: number; fingerprint: string } | null;
  /** Why it doesn't listen, in plain words, or null. */
  problem(): string | null;
  /** Starts or stops listening to match `sharing`. */
  apply(): Promise<void>;
  snapshot: Omit<SnapshotSource, 'pcName'>;
  /** Keeps what was read for when that PC is off. Left out: only until Nightport closes. */
  cache?: SnapshotCache;
  /** Reading over a relay when my own network doesn't reach that PC. Left out: never. */
  relay?: RelayWay;
  now?(): number;
  /** Tests: how often a PC is read, and how long after a failure. */
  readEveryMs?: number;
  waitsMs?: number[];
  sweepAgainMs?: number;
}

/** What the server and a relay's lanes ask of this. */
export interface ComputersFront {
  /** A call to /api/v1/computers/, from an address. */
  handle(path: string, source: string, body: unknown): Promise<LinkResult>;
  /** The identity key of a PC that may read this one now, or null. */
  identityKey(id: string): Uint8Array | null;
  /** A read on a lane whose session already proved who asks. */
  onLane(id: string, method: string, path: string, body: unknown): Promise<LinkResult>;
  /** Runs when a PC may no longer read this one. */
  onRevoke(hook: (id: string) => void): () => void;
}

interface Live {
  timer: NodeJS.Timeout | null;
  asking: Promise<void> | null;
  stop: AbortController;
  misses: number;
  state: SourceState;
  problem: string | null;
  code: string | null;
  snapshot: WorkspaceSnapshot | null;
  rev: string | null;
  readAt: number | null;
  /** The reading that was last put in the cache. */
  keptAt: number;
}

const denied = () => new LinkError(401, 'unpaired', 'This computer may not read that one.');
const off = () => new LinkError(404, 'not_found', 'Not found.');
const tooMany = () => new LinkError(429, 'rate_limited', 'Too many tries. Wait a minute.');

export class Computers implements ComputersFront {
  private readonly asking = new Map<string, Asking>();
  private invited: { token: string; expiresAt: number } | null = null;
  /** The invitation that was used, by whom: the same PC asking again (its answer was lost) gets the same place. */
  private used: { token: string; identityKey: string; id: string; expiresAt: number } | null = null;
  private readonly counts = new Map<string, { n: number; since: number }>();
  private readonly hooks = new Set<(id: string) => void>();
  private readonly live = new Map<string, Live>();
  /** PCs whose last reading is too old: what was kept of them goes too. */
  private readonly lapsed = new Set<string>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly d: ComputersDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  // ---- What is kept: nothing secret ----

  private saved(): Saved {
    const s = this.d.settings.getSetting<Partial<Saved>>(COMPUTERS_KEY, {});
    const now = this.now();
    return {
      sharing: s.sharing === true,
      readers: (s.readers ?? []).filter((r) => now - (r.lastSeen ?? r.addedAt) <= LAPSE_MS),
      sources: s.sources ?? [],
    };
  }

  private save(change: Partial<Saved>): void {
    this.d.settings.setSetting(COMPUTERS_KEY, { ...this.saved(), ...change });
  }

  get sharing(): boolean {
    return this.saved().sharing;
  }

  status(): ComputersStatus {
    const s = this.saved();
    this.sweep();
    let identity: string | null = null;
    try {
      identity = identityWords(this.d.identity().publicKey);
    } catch {
      // Nothing can be paired here; the invitation says why.
    }
    const seen = (c: { id: string; name: string; identityKey: string }): ComputerView => ({
      id: c.id,
      name: c.name,
      identity: identityWords(keyBytes(c.identityKey)),
    });
    return {
      identity,
      sharing: s.sharing,
      listening: s.sharing && this.d.place() !== null,
      problem: s.sharing ? this.d.problem() : null,
      asking: [...this.asking.values()].map((a) => ({ ...seen(a), code: a.code, askedAt: a.askedAt })),
      readers: s.readers.map((r) => ({ ...seen(r), addedAt: r.addedAt, lastSeen: r.lastSeen })),
      sources: s.sources.map((c) => {
        const l = this.live.get(c.id);
        // Not shown from that moment on; readOne() then forgets it and says so.
        const old = l !== undefined && this.isOld(l.readAt);
        return {
          ...seen(c),
          state: l?.state ?? (c.removed ? 'removed' : c.letIn ? 'offline' : 'waiting'),
          problem: l?.problem ?? (c.removed ? NOT_LET_IN : null),
          code: l?.code ?? null,
          snapshot: old ? null : (l?.snapshot ?? null),
          readAt: old ? null : (l?.readAt ?? null),
        };
      }),
    };
  }

  // ---- Letting others read this PC ----

  /** Turns sharing on or off. Off: nothing is answered, and those who asked or were invited have to start over. */
  async setSharing(on: boolean): Promise<ComputersStatus> {
    this.save({ sharing: on });
    if (!on) {
      this.cancelInvite();
      this.asking.clear();
      this.used = null;
      for (const r of this.saved().readers) this.tellRevoked(r.id);
    }
    await this.d.apply();
    this.d.changed?.();
    return this.status();
  }

  /** A line to paste on one other PC. Good for 10 minutes and one PC; that PC still needs my yes here. */
  invite(): { link: string; expiresAt: number } {
    if (!this.sharing) throw new UserError('Turn on sharing with my other computers first.');
    const place = this.d.place();
    const hosts = place?.hosts.filter(isNear) ?? [];
    if (!place || !hosts.length)
      throw new UserError('This computer has no address on your own network that it can listen on.');
    if (this.saved().readers.length >= MAX_COMPUTERS)
      throw new UserError(`At most ${MAX_COMPUTERS} computers can read this one. Remove one first.`);
    const identityKey = keyText(this.d.identity().publicKey);
    const token = randomBytes(32).toString('base64url');
    this.invited = { token, expiresAt: this.now() + INVITE_MS };
    const link = inviteLink({ ...place, hosts, pcId: this.d.pcId(), identityKey, token, name: this.d.pcName() });
    return { link, expiresAt: this.invited.expiresAt };
  }

  cancelInvite(): void {
    this.invited = null;
  }

  /** My yes to a PC that asked, once its six digits are the ones shown here. */
  approve(id: string): ComputersStatus {
    this.sweep();
    const a = this.asking.get(id);
    if (!a) throw new UserError('That computer is no longer asking. Make a new invitation.');
    const { readers } = this.saved();
    // The same PC let in before: this takes that one's place.
    const before = readers.filter((r) => r.identityKey === a.identityKey);
    const kept = readers.filter((r) => r.identityKey !== a.identityKey);
    if (kept.length >= MAX_COMPUTERS)
      throw new UserError(`At most ${MAX_COMPUTERS} computers can read this one. Remove one first.`);
    const { code: _code, askedAt: _askedAt, ...who } = a;
    this.save({ readers: [...kept, { ...who, addedAt: this.now(), lastSeen: null }] });
    this.asking.delete(id);
    for (const r of before) this.tellRevoked(r.id);
    this.d.log.info('computer_let_in', { id });
    this.d.changed?.();
    return this.status();
  }

  refuse(id: string): ComputersStatus {
    if (this.asking.delete(id)) this.d.log.info('computer_refused', { id });
    this.d.changed?.();
    return this.status();
  }

  /** Takes a PC's reading back: its next question is refused, and one being answered now gets nothing. */
  removeReader(id: string): ComputersStatus {
    const { readers } = this.saved();
    if (!readers.some((r) => r.id === id)) throw new UserError('That computer can no longer read this one.');
    this.save({ readers: readers.filter((r) => r.id !== id) });
    this.tellRevoked(id);
    this.d.log.info('computer_removed', { id });
    this.d.changed?.();
    return this.status();
  }

  onRevoke(hook: (id: string) => void): () => void {
    this.hooks.add(hook);
    return () => this.hooks.delete(hook);
  }

  private tellRevoked(id: string): void {
    for (const hook of this.hooks) hook(id);
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, a] of this.asking) if (now - a.askedAt > INVITE_MS) this.asking.delete(id);
    for (const [k, c] of this.counts) if (now - c.since > 60_000) this.counts.delete(k);
  }

  /** Counts one, and says whether there were more than `max` this minute. */
  private over(key: string, max: number, add = 1): boolean {
    const now = this.now();
    let c = this.counts.get(key);
    if (!c || now - c.since > 60_000) this.counts.set(key, (c = { n: 0, since: now }));
    c.n += add;
    return c.n > max;
  }

  // ---- Answering ----

  async handle(path: string, source: string, body: unknown): Promise<LinkResult> {
    this.sweep();
    try {
      if (!this.sharing) throw off();
      if (this.over(`bad:${source}`, FAILURES_PER_MINUTE - 1, 0)) throw tooMany();
      const b = (body && typeof body === 'object' ? body : {}) as { id?: unknown; hello?: unknown };
      if (typeof b.hello !== 'string') throw new LinkError(400, 'invalid', 'That request is not valid.');
      if (path === PAIR_PATH) return this.data({ frames: this.pair(source, b.hello) });
      if (path === READ_PATH) return this.data({ frames: await this.read(source, b.id, b.hello) });
      throw off();
    } catch (e) {
      return this.failed(e);
    }
  }

  private data(data: unknown): LinkResult {
    return { status: 200, body: okBody(data) };
  }

  private failed(e: unknown): LinkResult {
    if (e instanceof LinkError) return errorResult(e);
    // The kind of error only: its words could hold something of a chat.
    this.d.log.warn('computers_failed', { error: e instanceof Error ? e.name : 'unknown' });
    return errorResult(new LinkError(500, 'failed', 'Something went wrong on that computer.'));
  }

  /** A hello that can't be opened, or from nobody I let in: refused, all in the same words. */
  private hello(source: string, o: Omit<Parameters<typeof answerHello>[0], 'pcId' | 'me'>) {
    try {
      return answerHello({ ...o, pcId: this.d.pcId(), me: this.d.identity() });
    } catch {
      throw this.bad(source);
    }
  }

  private bad(source: string): LinkError {
    this.over(`bad:${source}`, 0);
    this.d.log.warn('computer_not_let_in', { source });
    return denied();
  }

  private pair(source: string, hello: string): string[] {
    const now = this.now();
    if (this.invited && this.invited.expiresAt <= now) this.invited = null;
    if (this.used && this.used.expiresAt <= now) this.used = null;
    if (!this.invited && !this.used) throw this.bad(source);
    const h = this.hello(source, { pattern: 'IK', readerId: null, hello });
    const said = PAIR_HELLO.safeParse(h.said);
    if (!said.success) throw this.bad(source);
    const is = (token: string | undefined) =>
      token !== undefined &&
      said.data.token.length === token.length &&
      timingSafeEqual(Buffer.from(said.data.token), Buffer.from(token));
    // The reply names the place, so it is settled before the handshake says who is really asking.
    const again = is(this.used?.token) ? this.used : null;
    if (!again && !is(this.invited?.token)) throw this.bad(source);
    if (!again && this.asking.size >= MAX_ASKING) throw tooMany();
    const id = again?.id ?? randomBytes(6).toString('hex');
    const { frames, result } = h.finish({ id });
    const identityKey = keyText(result.remoteStatic);
    if (identityKey === keyText(this.d.identity().publicKey)) throw this.bad(source);
    if (again) {
      if (again.identityKey !== identityKey) throw this.bad(source);
      const a = this.asking.get(id);
      if (!a && !this.saved().readers.some((r) => r.id === id)) throw this.bad(source);
      // The same PC, with a new handshake: both screens show its digits.
      if (a) a.code = pairingCode(result);
      this.d.changed?.();
      return frames;
    }
    this.used = { token: said.data.token, identityKey, id, expiresAt: this.invited!.expiresAt };
    this.invited = null;
    const name = cleanName(said.data.name) || 'A computer';
    const code = pairingCode(result);
    this.asking.set(id, { id, pcId: said.data.pcId, name, identityKey, code, askedAt: now });
    this.d.log.info('computer_asks', { id });
    this.d.notify(
      'Another computer asks to see this workspace',
      `${name} wants to read your projects and chats as a tree. Say yes on the Workspace page, under Other computers, only if its screen shows ${code} too.`,
    );
    this.d.changed?.();
    return frames;
  }

  private async read(source: string, rawId: unknown, hello: string): Promise<string[]> {
    const id = typeof rawId === 'string' && READER_ID.test(rawId) ? rawId : null;
    const a = id === null ? undefined : this.asking.get(id);
    const key = a ? keyBytes(a.identityKey) : id === null ? null : this.identityKey(id);
    if (id === null || !key) throw this.bad(source);
    const h = this.hello(source, { pattern: 'KK', readerId: id, them: key, hello });
    const said = READ_HELLO.safeParse(h.said);
    if (!said.success) throw this.bad(source);
    if (this.over(`read:${id}`, READS_PER_MINUTE)) throw tooMany();
    if (a) return h.seal({ state: 'waiting' } satisfies Answer);
    return h.seal(await this.answer(id, said.data.have));
  }

  identityKey(id: string): Uint8Array | null {
    const s = this.saved();
    const r = s.sharing ? s.readers.find((x) => x.id === id) : undefined;
    return r ? keyBytes(r.identityKey) : null;
  }

  async onLane(id: string, method: string, path: string, body: unknown): Promise<LinkResult> {
    try {
      if (method !== 'POST' || path !== READ_PATH) throw off();
      if (!this.identityKey(id)) throw denied();
      if (this.over(`read:${id}`, READS_PER_MINUTE)) throw tooMany();
      const said = READ_HELLO.safeParse(body);
      if (!said.success) throw new LinkError(400, 'invalid', 'That request is not valid.');
      return this.data(await this.answer(id, said.data.have));
    } catch (e) {
      return this.failed(e);
    }
  }

  /** The workspace for a PC I let in, or that nothing changed. */
  private async answer(id: string, have: string | null): Promise<Answer> {
    const snapshot = await buildSnapshot({ ...this.d.snapshot, pcName: this.d.pcName() });
    // Taken back, or sharing turned off, while it was being read: nothing goes out.
    const s = this.saved();
    const r = s.sharing ? s.readers.find((x) => x.id === id) : undefined;
    if (!r) throw denied();
    const now = this.now();
    // Saved at most once a minute, as a phone's is.
    if (r.lastSeen === null || now - r.lastSeen > 60_000) {
      r.lastSeen = now;
      this.save({ readers: s.readers });
    }
    const rev = revisionOf(snapshot);
    const place = this.d.place();
    if (rev === have) return { state: 'same' };
    return { state: 'ok', rev, hosts: place?.hosts.filter(isNear) ?? [], port: place?.port ?? 0, snapshot };
  }

  // ---- Reading others ----

  /**
   * Asks a PC to let this one read it, with the line it shows. Then I say yes there, once both show
   * the same six digits. Safe to try again with the same line when the answer didn't come.
   */
  async follow(link: string): Promise<{ id: string; code: string }> {
    const invite = readInvite(link);
    const key = this.d.identity();
    if (invite.pcId === this.d.pcId() || invite.identityKey === keyText(key.publicKey))
      throw new UserError('That invitation is from this computer. Paste it on the other one.');
    const others = () => this.saved().sources.filter((s) => s.pcId !== invite.pcId);
    if (others().length >= MAX_COMPUTERS)
      throw new UserError(`This computer can read at most ${MAX_COMPUTERS} others. Remove one first.`);
    let got: { id: string; code: string };
    try {
      got = await askToPair(invite, { key, pcId: this.d.pcId(), name: this.d.pcName() }, AbortSignal.timeout(30_000));
    } catch (e) {
      const why = e instanceof AskError ? e.why : 'refused';
      this.d.log.info('computer_follow_failed', { why });
      if (why === 'removed')
        throw new UserError('That invitation is used up or too old. Make a new one on the other computer.');
      throw new UserError(
        why === 'offline'
          ? "The other computer can't be reached. Both have to be on the same network, and its firewall has to let Nightport through."
          : e instanceof AskError
            ? e.message
            : "The other computer didn't answer as expected.",
      );
    }
    for (const s of this.saved().sources) if (s.pcId === invite.pcId) this.forget(s.id);
    const { token: _token, ...place } = invite;
    this.save({ sources: [...others(), { ...place, id: got.id, addedAt: this.now(), letIn: false, removed: false }] });
    this.sweepCache();
    this.running = true;
    const l = this.liveOf(got.id);
    l.code = got.code;
    l.state = 'waiting';
    this.soon(got.id, this.d.waitsMs?.[0] ?? WAITS_MS[0]!);
    this.d.changed?.();
    return got;
  }

  /** Stops reading a PC and forgets what was read. It may still list this one: remove it there too. */
  unfollow(id: string): ComputersStatus {
    this.save({ sources: this.saved().sources.filter((s) => s.id !== id) });
    this.forget(id);
    this.sweepCache();
    this.d.changed?.();
    return this.status();
  }

  /** Starts reading the PCs I follow. Idempotent. */
  start(): void {
    if (!this.running) this.sweepCache();
    this.running = true;
    for (const s of this.saved().sources) if (!s.removed && !this.live.has(s.id)) this.soon(s.id, 0);
  }

  stop(): void {
    this.running = false;
    for (const [id, l] of this.live) {
      this.lapse(id, l);
      this.keep(id, l, 0);
    }
    for (const id of [...this.live.keys()]) this.forget(id);
    // Once more if something was left; otherwise start() does it.
    if (this.sweepTimer) this.sweepCache();
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Reads one now (it was opened, or the network came back) instead of when its turn comes. */
  async refresh(id: string): Promise<ComputersStatus> {
    const s = this.saved().sources.find((x) => x.id === id);
    if (s && !s.removed && this.running) await this.readNow(id);
    return this.status();
  }

  private liveOf(id: string): Live {
    let l = this.live.get(id);
    if (!l) {
      const s = this.saved().sources.find((x) => x.id === id);
      const had = s?.letIn && !s.removed ? this.d.cache?.get(id) : null;
      const kept = had && !this.isOld(had.readAt) ? had : null;
      l = {
        timer: null,
        asking: null,
        stop: new AbortController(),
        misses: 0,
        state: s?.letIn ? 'offline' : 'waiting',
        problem: null,
        code: null,
        snapshot: kept?.snapshot ?? null,
        rev: kept?.rev ?? null,
        readAt: kept?.readAt ?? null,
        keptAt: kept?.readAt ?? 0,
      };
      this.live.set(id, l);
      if (had && !kept) {
        this.lapsed.add(id);
        this.sweepCache();
      }
    }
    return l;
  }

  private isOld(readAt: number | null): boolean {
    return readAt !== null && this.now() - readAt > LAPSE_MS;
  }

  /** Forgets a reading that is too old, here and on the disk. Without its revision the next one comes whole. */
  private lapse(id: string, l: Live): void {
    if (!this.isOld(l.readAt)) return;
    l.snapshot = l.rev = l.readAt = null;
    l.keptAt = 0;
    this.lapsed.add(id);
    this.sweepCache();
  }

  /** Keeps what was read last, unless that was done less than `every` ago. */
  private keep(id: string, l: Live, every: number): void {
    if (!this.d.cache || !l.snapshot || !l.rev || l.readAt === null || l.readAt - l.keptAt <= every) return;
    // Tried once for each reading: where nothing can be kept, asking again every time changes nothing.
    l.keptAt = l.readAt;
    if (!this.d.cache.set(id, { rev: l.rev, readAt: l.readAt, snapshot: l.snapshot }))
      this.d.log.warn('computer_not_kept', { id });
  }

  /** What was kept of a PC goes with it: one I removed, that took it back, or that was paired anew. */
  private sweepCache(): void {
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    this.sweepTimer = null;
    const { sources } = this.saved();
    for (const id of this.lapsed) if (!sources.some((s) => s.id === id)) this.lapsed.delete(id);
    const ids = sources.filter((s) => s.letIn && !s.removed && !this.lapsed.has(s.id)).map((s) => s.id);
    if (!this.d.cache || this.d.cache.keepOnly(ids)) return;
    this.d.log.warn('computers_not_swept');
    this.sweepTimer = setTimeout(() => this.sweepCache(), this.d.sweepAgainMs ?? SWEEP_AGAIN_MS);
    this.sweepTimer.unref();
  }

  private forget(id: string): void {
    const l = this.live.get(id);
    if (!l) return;
    if (l.timer) clearTimeout(l.timer);
    l.stop.abort();
    this.live.delete(id);
  }

  private soon(id: string, ms: number): void {
    const l = this.liveOf(id);
    if (l.timer) clearTimeout(l.timer);
    l.timer = setTimeout(() => void this.readNow(id), ms);
    l.timer.unref();
  }

  private readNow(id: string): Promise<void> {
    const l = this.liveOf(id);
    l.asking ??= this.readOne(id, l).finally(() => (l.asking = null));
    return l.asking;
  }

  private async readOne(id: string, l: Live): Promise<void> {
    const s = this.saved().sources.find((x) => x.id === id);
    if (!s) return this.forget(id);
    const was = `${l.state} ${l.problem} ${l.rev}`;
    this.lapse(id, l);
    let got: Answer | AskError;
    try {
      got = await this.ask(s, l);
    } catch (e) {
      got = e instanceof AskError ? e : new AskError('offline', 'Something went wrong while asking it.');
    }
    // Removed or replaced meanwhile: whatever came is dropped.
    if (this.live.get(id) !== l) return;
    const change = (c: Partial<Source>) =>
      this.save({ sources: this.saved().sources.map((x) => (x.id === id ? { ...x, ...c } : x)) });
    let wait = this.d.readEveryMs ?? READ_EVERY_MS;
    if (got instanceof AskError) {
      if (got.why === 'removed') {
        // Its own word: what it showed goes too, and it isn't asked again.
        l.snapshot = l.rev = l.readAt = l.code = null;
        l.state = 'removed';
        l.problem = s.letIn ? got.message : NOT_LET_IN;
        change({ removed: true });
        this.sweepCache();
        this.d.log.info('computer_source_removed', { id });
        this.d.changed?.();
        return;
      }
      const waits = this.d.waitsMs ?? WAITS_MS;
      wait = waits[Math.min(l.misses++, waits.length - 1)]!;
      if (s.letIn) l.state = 'offline';
      l.problem = got.message;
      this.lapse(id, l);
      this.keep(id, l, 0);
    } else {
      l.misses = 0;
      l.problem = null;
      if (got.state === 'waiting') {
        l.state = 'waiting';
        wait = (this.d.waitsMs ?? WAITS_MS)[0]!;
      } else {
        l.state = 'online';
        l.code = null;
        l.readAt = this.now();
        this.lapsed.delete(id);
        if (got.state === 'ok') {
          l.snapshot = got.snapshot;
          l.rev = got.rev;
          const hosts = got.hosts.filter(isNear);
          const moved = hosts.length > 0 && got.port > 0 && got.port < 65_536;
          const place = moved ? { hosts, port: got.port } : {};
          const now = { letIn: true, name: got.snapshot.pcName || s.name, ...place };
          if (JSON.stringify({ ...s, ...now }) !== JSON.stringify(s)) change(now);
        } else if (!s.letIn) change({ letIn: true });
        this.keep(id, l, got.state === 'ok' ? 0 : KEEP_EVERY_MS);
      }
    }
    if (this.running) this.soon(id, wait);
    if (`${l.state} ${l.problem} ${l.rev}` !== was) this.d.changed?.();
  }

  /** My own network first; a relay only when there is one to use and the PC isn't reached here. */
  private async ask(s: Source, l: Live): Promise<Answer> {
    const key = this.d.identity();
    try {
      return await askToRead(s, key, l.rev, l.stop.signal);
    } catch (e) {
      const elsewhere = e instanceof AskError && (e.why === 'offline' || e.why === 'other');
      if (!this.d.relay || !s.letIn || !elsewhere) throw e;
      return askOverRelay(this.d.relay, s, key, l.rev, l.stop.signal).catch(() => {
        throw e;
      });
    }
  }
}

const NOT_LET_IN = "That computer didn't let this one in. Make a new invitation there to try again.";
