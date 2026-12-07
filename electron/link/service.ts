// The Desktop link as the app runs it (docs/contracts.md, section 3): on or off, which address,
// the certificate (made once, its key in the OS's encrypted storage), pairing codes, the paired
// phones, and the v1 calls. Each call runs the desktop's own checked handler, the same one the
// window uses, and is turned into the contract's shapes here. No Electron imports.
import os from 'node:os';
import { X509Certificate, createPrivateKey, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import type {
  Chat,
  GraphEdge,
  GraphNode,
  GraphNodeDetail,
  HistoryItem,
  HuddleState,
  KnowledgeGraph,
  LinkPairing,
  LinkStatus,
  Result,
  UiEvent,
} from '../shared/types';
import { PROVIDER_NAMES } from '../shared/types';
import type { Connection, Crew, ModelProfile } from '../shared/profiles';
import { UserError } from '../store/repo';
import { Devices, type Device } from '../remote/devices';
import { pcAddresses } from '../remote/wire';
import { fingerprintOf, makeLinkCert, type LinkCert } from './cert';
import { DEFAULT_LINK_PORT, LinkError, LinkServer, invalid, type LinkApi } from './server';

export const LINK_KEY = 'desktopLink';
export const LINK_DEVICES_KEY = 'linkDevices';
/** The last run's highest event seq, so the next run's are all higher. */
const SEQ_KEY = 'desktopLinkSeq';

/**
 * A desktop error sentence the phone may see: plain words only. Anything that looks like a path,
 * an address, a key or a long diagnostic becomes a general sentence instead.
 */
export function phoneSafe(message: string, fallback = "The PC couldn't do that."): string {
  if (
    message.length > 200 ||
    /[A-Za-z]:[\\/]|\\|(^|\s)\/[^\s]*\/|https?:\/\/|[A-Za-z0-9_+/=-]{32,}|\bsk-[A-Za-z0-9]|@[A-Za-z0-9-]+\./.test(
      message,
    )
  )
    return fallback;
  return message;
}
const CERT_KEY = 'desktopLinkCert';
const PC_ID_KEY = 'desktopLinkPcId';
const HUDDLE_POLL_MS = 3000;
const RECHECK_MS = 60_000;

interface Settings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

/** What I chose: off or on, and where it listens (an address of this PC, 'all', or null: the first LAN one). */
export interface LinkSettings {
  enabled: boolean;
  listen: string | null;
}

export type LinkCall = (channel: string, input: unknown) => Promise<Result<unknown>> | undefined;

export interface LinkServiceDeps {
  settings: Settings;
  /** The OS's encrypted storage, for the certificate's private key. */
  secrets: { get(name: 'link'): string | null; set(name: 'link', value: string | null): void };
  call: LinkCall;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  notify(title: string, body: string): void;
  changed?(): void;
  appVersion: string;
  edition: 'public' | 'private';
  /** For tests. */
  interfaces?: () => ReturnType<typeof os.networkInterfaces>;
  port?: number;
  hostOverride?: string;
}

const str = (n: number | string) => String(n);
const num = (s: string) => Number(s);
const ms = (sqlite: string) => {
  const t = Date.parse(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : 0;
};

/** The kinds of chat the phone tells apart. */
/** The PC's own providers a phone may start a chat with (a profile chat is the other way). */
const PHONE_PROVIDERS = ['claude', 'codex', 'gemini'] as const;

const kindOf = (c: Chat): 'profile' | 'subscription' | 'local' =>
  c.provider === 'api' ? 'profile' : c.provider === 'ollama' ? 'local' : 'subscription';

export class LinkService {
  readonly devices: Devices;
  private server: LinkServer | null = null;
  private problem: string | null = null;
  private host: string | null = null;
  private port: number;
  private timer: NodeJS.Timeout | null = null;
  private huddleTimer: NodeJS.Timeout | null = null;
  private busy: Promise<void> = Promise.resolve();
  private readonly drafts = new Map<number, string>();
  private huddleSeen = new Map<number, string>();

  constructor(private readonly deps: LinkServiceDeps) {
    this.port = deps.port ?? DEFAULT_LINK_PORT;
    this.devices = new Devices({
      load: () => deps.settings.getSetting<Device[]>(LINK_DEVICES_KEY, []),
      save: (list) => deps.settings.setSetting(LINK_DEVICES_KEY, list),
    });
  }

  private settings(): LinkSettings {
    const s = this.deps.settings.getSetting<Partial<LinkSettings>>(LINK_KEY, {});
    return { enabled: s.enabled === true, listen: typeof s.listen === 'string' ? s.listen : null };
  }

  private interfaces() {
    return (this.deps.interfaces ?? os.networkInterfaces)();
  }

  /** The certificate: made once, kept; made again only if its key is gone or doesn't match. */
  private cert(): LinkCert {
    const keyPem = this.deps.secrets.get('link');
    const certPem = this.deps.settings.getSetting<string | null>(CERT_KEY, null);
    if (keyPem && certPem) {
      try {
        const x = new X509Certificate(certPem);
        if (x.checkPrivateKey(createPrivateKey(keyPem))) return { keyPem, certPem, fingerprint: fingerprintOf(x.raw) };
      } catch {
        // Made again below.
      }
    }
    const made = makeLinkCert(new Date(), `Nightport Desktop link ${os.hostname()}`.slice(0, 64));
    this.deps.secrets.set('link', made.keyPem);
    this.deps.settings.setSetting(CERT_KEY, made.certPem);
    // A new certificate: phones paired with the old one must pair again.
    this.deps.settings.setSetting(LINK_DEVICES_KEY, []);
    return made;
  }

  private pcId(): string {
    let id = this.deps.settings.getSetting<string | null>(PC_ID_KEY, null);
    if (!id) {
      id = randomUUID();
      this.deps.settings.setSetting(PC_ID_KEY, id);
    }
    return id;
  }

  private pcName(): string {
    return os.hostname().slice(0, 60) || 'This PC';
  }

  /** Where to listen, and what the phone is told to try. LAN first, then Tailscale. */
  private where(): { host: string | null; hosts: string[]; problem: string | null } {
    if (this.deps.hostOverride) return { host: this.deps.hostOverride, hosts: [this.deps.hostOverride], problem: null };
    const all = pcAddresses(this.interfaces()).sort((a, b) => Number(a.tailscale) - Number(b.tailscale));
    const { listen } = this.settings();
    if (listen === 'all')
      return all.length
        ? { host: '0.0.0.0', hosts: all.map((a) => a.address), problem: null }
        : { host: null, hosts: [], problem: 'This PC has no network address right now.' };
    if (listen) {
      if (all.some((a) => a.address === listen)) return { host: listen, hosts: [listen], problem: null };
      return {
        host: null,
        hosts: [],
        problem: `This PC no longer has the address ${listen}. Pick another. Nightport checks again every minute.`,
      };
    }
    const first = all[0];
    return first
      ? { host: first.address, hosts: [first.address], problem: null }
      : { host: null, hosts: [], problem: 'This PC has no network address right now.' };
  }

  status(): LinkStatus {
    const s = this.settings();
    const w = this.where();
    return {
      enabled: s.enabled,
      listening: this.server?.listening ?? false,
      host: this.host,
      port: this.port,
      hosts: w.hosts,
      addresses: pcAddresses(this.interfaces()),
      listen: s.listen,
      fingerprint: this.cert().fingerprint,
      devices: this.devices.list(),
      problem: this.problem ?? w.problem,
    };
  }

  /** Starts, moves or stops the server to match the settings. Serialized. */
  apply(): Promise<void> {
    this.busy = this.busy
      .then(() => this.applyNow())
      .catch((e: unknown) => {
        this.problem = e instanceof Error ? e.message : String(e);
      });
    return this.busy;
  }

  private async applyNow(): Promise<void> {
    const s = this.settings();
    const w = this.where();
    if (!s.enabled || !w.host) {
      await this.stopServer();
      this.host = null;
      this.problem = s.enabled ? w.problem : null;
      this.stopTimers();
      if (s.enabled) this.startRecheck();
      return;
    }
    if (this.server?.listening && this.host === w.host) return;
    await this.stopServer();
    this.server = new LinkServer({
      cert: this.cert(),
      devices: this.devices,
      api: this.api(),
      log: this.deps.log,
      pcName: () => this.pcName(),
      pcId: () => this.pcId(),
      lastSeq: () => this.deps.settings.getSetting<number>(SEQ_KEY, 0),
      onPaired: (d) => {
        this.deps.notify(
          'A phone paired with Nightport',
          `${d.name} can now use your chats. Remove it in Settings, Phone, if that wasn't you.`,
        );
        this.deps.changed?.();
      },
    });
    try {
      this.port = await this.server.listen(w.host, this.deps.port ?? DEFAULT_LINK_PORT);
      this.host = w.host;
      this.problem = null;
      this.deps.log.info('link_listening', { host: w.host, port: this.port });
    } catch (e) {
      this.server = null;
      this.host = null;
      const code = (e as NodeJS.ErrnoException).code;
      this.problem =
        code === 'EADDRINUSE'
          ? `Port ${this.deps.port ?? DEFAULT_LINK_PORT} is already in use on this PC.`
          : "Nightport couldn't listen on that address.";
      this.deps.log.warn('link_listen_failed', { host: w.host, code: code ?? String(e) });
    }
    this.startRecheck();
    this.startHuddleWatch();
  }

  private startRecheck(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.apply(), RECHECK_MS);
    this.timer.unref();
  }

  private startHuddleWatch(): void {
    if (this.huddleTimer) return;
    this.huddleTimer = setInterval(() => void this.watchHuddles(), HUDDLE_POLL_MS);
    this.huddleTimer.unref();
  }

  private stopTimers(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.huddleTimer) clearInterval(this.huddleTimer);
    this.timer = null;
    this.huddleTimer = null;
  }

  async setEnabled(enabled: boolean): Promise<LinkStatus> {
    this.deps.settings.setSetting(LINK_KEY, { ...this.settings(), enabled });
    if (!enabled) this.server?.cancelOffer();
    await this.apply();
    return this.status();
  }

  async setListen(listen: string | null): Promise<LinkStatus> {
    if (listen !== null && listen !== 'all' && !pcAddresses(this.interfaces()).some((a) => a.address === listen))
      throw new UserError("This PC doesn't have that address.");
    this.deps.settings.setSetting(LINK_KEY, { ...this.settings(), listen });
    await this.apply();
    return this.status();
  }

  /** A pairing code for one phone, good for 10 minutes. */
  async pair(): Promise<LinkPairing> {
    if (!this.settings().enabled) throw new UserError('Turn on Desktop link first.');
    await this.busy;
    if (!this.server?.listening) throw new UserError(this.problem ?? "Desktop link isn't listening yet.");
    const hosts = this.where().hosts;
    const offer = this.server.offer(hosts, this.port);
    const qr = await QRCode.toDataURL(offer.url, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
    return {
      qr,
      url: offer.url,
      hosts,
      port: this.port,
      fingerprint: offer.fingerprint,
      code: offer.token,
      expiresAt: offer.expiresAt,
    };
  }

  revoke(id: string): void {
    if (!this.devices.revoke(id)) throw new UserError('That phone is no longer paired.');
    this.server?.dropDevice(id);
  }

  async close(): Promise<void> {
    this.stopTimers();
    await this.stopServer();
  }

  /** Stops the server, keeping its last seq for the next one. */
  private async stopServer(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    this.deps.settings.setSetting(SEQ_KEY, s.lastSeq);
    await s.close();
  }

  // ---- Events ----

  /** A chat event from the desktop, as the contract's stream events (section 2 and 3). */
  chatEvent(chatId: number, e: UiEvent): void {
    const s = this.server;
    if (!s?.listening) return;
    const id = str(chatId);
    switch (e.kind) {
      case 'draft': {
        const before = this.drafts.get(chatId) ?? '';
        this.drafts.set(chatId, e.text);
        if (e.text.startsWith(before)) {
          if (e.text.length > before.length) s.publish(id, { kind: 'text-delta', text: e.text.slice(before.length) });
        } else s.publish(id, { kind: 'draft', text: e.text });
        return;
      }
      case 'draft-clear':
        this.drafts.delete(chatId);
        return;
      case 'item':
        if (e.item.type === 'message') {
          this.drafts.delete(chatId);
          void this.messageOf(chatId, e.item).then((message) =>
            s.publish(id, { kind: 'message', text: message.text, message }),
          );
        } else if (e.item.type === 'tool') {
          const t = e.item;
          if (t.result === null)
            s.publish(id, { kind: 'tool-start', toolUseId: t.toolUseId ?? str(t.id), tool: t.tool, input: t.input });
          else
            s.publish(id, {
              kind: 'tool-end',
              toolUseId: t.toolUseId ?? str(t.id),
              ok: t.ok ?? false,
              output: t.result.slice(0, 4000),
            });
        }
        return;
      case 'busy':
        s.publish(id, { kind: 'busy', busy: e.busy });
        return;
      case 'permission':
        s.publish(id, { kind: 'permission', request: e.request });
        return;
      case 'permission-resolved':
        s.publish(id, { kind: 'permission-resolved', requestId: e.requestId });
        return;
      case 'usage':
        s.publish(id, { kind: 'usage', ...e.usage });
        return;
      case 'chat':
        void this.summaries([e.chat]).then(([chat]) => s.publish(id, { kind: 'chat', chat }));
        return;
      case 'cut':
        s.publish(id, { kind: 'reload' });
        return;
      default:
        return;
    }
  }

  private async watchHuddles(): Promise<void> {
    const s = this.server;
    if (!s?.listening || s.watching === 0) return;
    try {
      const list = await this.huddleSummaries();
      const next = new Map<number, string>();
      for (const h of list) {
        const text = JSON.stringify(h);
        next.set(num(h.id), text);
        if (this.huddleSeen.get(num(h.id)) !== text) s.publish(null, { kind: 'huddle', huddle: h });
      }
      this.huddleSeen = next;
    } catch {
      // Tried again next time.
    }
  }

  // ---- The calls ----

  /** A handler's result, or the contract's error for it. */
  private async run<T>(channel: string, input?: unknown): Promise<T> {
    const pending = this.deps.call(channel, input);
    if (!pending) throw new LinkError(500, 'failed', 'Something went wrong on the PC.');
    const r = await pending;
    if (r.ok) return r.data as T;
    if (r.error === 'Invalid input.') throw invalid();
    if (r.error.startsWith('Something went wrong'))
      throw new LinkError(500, 'failed', 'Something went wrong on the PC.');
    // Only plain sentences reach the phone (phoneSafe), whatever a handler says in future.
    if (/no longer exists|not found|isn't there|was removed/i.test(r.error))
      throw new LinkError(404, 'not_found', phoneSafe(r.error, 'That is no longer on the PC.'));
    if (/working|busy|already has/i.test(r.error))
      throw new LinkError(409, 'busy', phoneSafe(r.error, 'That is busy on the PC. Try again soon.'));
    throw new LinkError(400, 'invalid', phoneSafe(r.error));
  }

  private async profileNames(): Promise<Map<string, string>> {
    const list = await this.run<ModelProfile[]>('profiles:list');
    return new Map(list.map((p) => [p.id, p.name]));
  }

  private async summaries(chats: Chat[]) {
    const activity = await this.run<{ chatId: number; busy: boolean; waiting: number }[]>('chats:activity');
    return chats.map((c) => ({
      id: str(c.id),
      projectId: str(c.projectId),
      title: c.title,
      kind: kindOf(c),
      profileId: c.profileId,
      provider: c.provider,
      busy: activity.some((a) => a.chatId === c.id && a.busy),
      waitingOnMe: activity.some((a) => a.chatId === c.id && a.waiting > 0),
      updatedAt: ms(c.activeAt ?? c.createdAt),
    }));
  }

  /** One chat, without reading its history (a one-message page carries the chat). */
  private chatOf(chatId: number): Promise<Chat> {
    return this.run<{ chat: Chat }>('chats:messagePage', { chatId, before: null, limit: 1 }).then((p) => p.chat);
  }

  private async messageOf(
    chatId: number,
    m: Extract<HistoryItem, { type: 'message' }>,
    names?: Map<string, string>,
    known?: Chat,
  ) {
    const chat = known ?? (await this.chatOf(chatId));
    const profileNames = names ?? (chat.provider === 'api' ? await this.profileNames() : new Map<string, string>());
    const me = m.author === 'affluent';
    const app = m.author === 'app';
    return {
      id: str(m.id),
      chatId: str(chatId),
      author: me ? ('me' as const) : app ? ('app' as const) : ('model' as const),
      name: me
        ? 'You'
        : app
          ? 'Nightport'
          : chat.provider === 'api'
            ? (profileNames.get(chat.profileId ?? '') ?? 'Model')
            : PROVIDER_NAMES[chat.provider],
      profileId: me || app ? null : chat.profileId,
      text: m.text,
      attachments: (m.attachments ?? []).map((a) => ({ id: str(a.id), name: a.name, mime: a.mime })),
      at: ms(m.createdAt),
    };
  }

  private async huddleSummaries() {
    const list = await this.run<{ id: number }[]>('huddle:list');
    const out = [];
    for (const h of list) {
      const st = await this.run<HuddleState | null>('huddle:get', { id: h.id });
      if (!st) continue;
      const runIn = Object.values(st.runIn ?? {});
      out.push({
        id: str(st.id),
        topic: st.topic,
        status: st.status === 'running' ? (st.paused ? ('paused' as const) : ('running' as const)) : ('ended' as const),
        chatIds: (runIn.length ? runIn : st.members).map(str),
        round: st.round,
        startedAt: st.startedAt,
      });
    }
    return out;
  }

  private api(): LinkApi {
    const body = (b: unknown) => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
    const text = (v: unknown, max: number) => {
      if (typeof v !== 'string' || !v.trim() || v.length > max)
        throw invalid(`Write 1 to ${max.toLocaleString('en-US')} characters.`);
      return v;
    };
    const ids = (v: unknown, max: number): number[] => {
      if (v === undefined) return [];
      if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && /^\d{1,15}$/.test(x)))
        throw invalid();
      return (v as string[]).map(num);
    };
    return {
      hello: () => ({
        pcName: this.pcName(),
        pcId: this.pcId(),
        appVersion: this.deps.appVersion,
        edition: this.deps.edition,
        contracts: { profiles: 1, events: 1, pairing: 1 },
      }),
      projects: async () =>
        (await this.run<{ id: number; name: string }[]>('projects:list')).map((p) => ({ id: str(p.id), name: p.name })),
      chats: async (projectId) => {
        const projects = projectId
          ? [num(projectId)]
          : (await this.run<{ id: number }[]>('projects:list')).map((p) => p.id);
        const all: Chat[] = [];
        for (const pid of projects) all.push(...(await this.run<Chat[]>('chats:list', { projectId: pid })));
        // Archived chats and a huddle's own chats are already left out.
        const list = await this.summaries(all);
        return list.sort((a, b) => b.updatedAt - a.updatedAt);
      },
      messages: async (chatId, before, limit) => {
        // One page from the database, not the whole history.
        const page = await this.run<{
          chat: Chat;
          messages: Extract<HistoryItem, { type: 'message' }>[];
          more: boolean;
        }>('chats:messagePage', { chatId: num(chatId), before: before === null ? null : num(before), limit });
        const names = page.chat.provider === 'api' ? await this.profileNames() : new Map<string, string>();
        const messages = [];
        for (const m of page.messages) messages.push(await this.messageOf(num(chatId), m, names, page.chat));
        return { messages, more: page.more };
      },
      send: async (chatId, raw) => {
        const b = body(raw);
        const r = await this.run<{ chatId: number; queued?: number }>('chats:send', {
          chatId: num(chatId),
          text: text(b.text, 20_000),
          attachmentIds: ids(b.attachmentIds, 10),
        });
        return { chatId: str(r.chatId), queued: r.queued !== undefined };
      },
      stop: async (chatId) => this.run('chats:interrupt', { chatId: num(chatId) }).then(() => null),
      permission: async (chatId, raw) => {
        const b = body(raw);
        if (typeof b.requestId !== 'string' || typeof b.allow !== 'boolean') throw invalid();
        await this.run('chats:answerPermission', { chatId: num(chatId), requestId: b.requestId, allow: b.allow });
        return null;
      },
      createChat: async (raw) => {
        const b = body(raw);
        if (typeof b.projectId !== 'string' || !/^\d{1,15}$/.test(b.projectId)) throw invalid();
        // A model-profile chat, or one of the PC's own (a Claude, Codex or Gemini chat): one of the two.
        const byProfile = typeof b.profileId === 'string';
        const byProvider =
          typeof b.provider === 'string' && (PHONE_PROVIDERS as readonly unknown[]).includes(b.provider);
        if (byProfile === byProvider || (b.provider !== undefined && !byProvider)) throw invalid();
        const chat = await this.run<Chat>('chats:create', {
          projectId: num(b.projectId),
          ...(byProfile ? { profileId: b.profileId } : { provider: b.provider }),
          ...(b.title !== undefined ? { title: text(b.title, 200) } : {}),
        });
        return (await this.summaries([chat]))[0];
      },
      upload: async (chatId, name, mime, data) => {
        const a = await this.run<{ id: number; name: string; mime: string; size?: number }>('attachments:addData', {
          chatId: num(chatId),
          name,
          // Buffer is a Uint8Array: no second copy.
          data,
        });
        return { attachmentId: str(a.id), name: a.name, mime: a.mime || mime, bytes: data.length };
      },
      huddles: () => this.huddleSummaries(),
      huddleSay: async (id, raw) => {
        await this.run('huddle:say', { id: num(id), text: text(body(raw).text, 20_000) });
        return null;
      },
      startHuddle: async (chatId, raw) => {
        const b = body(raw);
        if (
          !Array.isArray(b.profileIds) ||
          b.profileIds.length < 1 ||
          b.profileIds.length > 7 ||
          !b.profileIds.every((p) => typeof p === 'string')
        )
          throw invalid('Pick 1 to 7 profiles to join.');
        const st = await this.run<HuddleState>('huddle:startChat', {
          chatId: num(chatId),
          topic: text(b.topic, 20_000),
          extras: (b.profileIds as string[]).map((profileId) => ({ provider: 'api', profileId })),
        });
        const runIn = Object.values(st.runIn ?? {});
        return {
          id: str(st.id),
          topic: st.topic,
          status: 'running',
          chatIds: (runIn.length ? runIn : st.members).map(str),
          round: st.round,
          startedAt: st.startedAt,
        };
      },
      profiles: async () => ({
        connections: (await this.run<Connection[]>('connections:list')).map((c) => ({
          ...c,
          check: c.check
            ? { ...c.check, detail: phoneSafe(c.check.detail, c.check.ok ? 'OK' : 'The check failed.') }
            : c.check,
        })),
        profiles: await this.run<ModelProfile[]>('profiles:list'),
        crews: await this.run<Crew[]>('crews:list'),
      }),
      brain: async () => {
        const g = await this.run<KnowledgeGraph>('graph:snapshot');
        const [activity, info] = await Promise.all([
          this.run<Record<number, number[]>>('brain:activity'),
          this.run<{ hasKey: boolean; spent: number; cap: number | null }>('brain:info'),
        ]);
        return { ...phoneGraph(g), activity, assistant: info };
      },
      brainNode: async (nodeId) => {
        const d = await this.run<GraphNodeDetail>('graph:node', { id: nodeId });
        // Where it is on the PC's disk stays on the PC.
        return {
          node: d.node,
          excerpt: d.excerpt,
          outline: d.outline.slice(0, 40),
          neighbors: d.neighbors.slice(0, PHONE_NEIGHBORS),
        };
      },
      brainAsk: async (raw) => {
        const b = body(raw);
        if (typeof b.question !== 'string' || (b.model !== undefined && b.model !== 'haiku' && b.model !== 'sonnet'))
          throw invalid();
        const history = Array.isArray(b.history) ? b.history : [];
        const a = await this.run<{ text: string; model: string; costUsd: number; spentThisMonth: number }>(
          'brain:ask',
          {
            question: text(b.question, 2000),
            history: history.slice(-8).map((t) => {
              const turn = body(t);
              if (turn.role !== 'user' && turn.role !== 'assistant') throw invalid();
              return { role: turn.role, text: text(turn.text, 4000) };
            }),
            model: b.model ?? 'haiku',
          },
        );
        return { text: a.text, model: a.model, costUsd: a.costUsd, spentThisMonth: a.spentThisMonth };
      },
    };
  }
}

/** At most this many nodes go to a phone: every project and folder, then the best-linked and newest. */
export const PHONE_NODES = 600;
const PHONE_NEIGHBORS = 40;

/** The graph as a phone gets it: capped, and the edges between what's kept. */
export function phoneGraph(g: KnowledgeGraph): { nodes: GraphNode[]; edges: GraphEdge[]; generatedAt: number } {
  const always = g.nodes.filter((n) => n.type === 'project' || n.type === 'folder');
  const rest = g.nodes
    .filter((n) => n.type !== 'project' && n.type !== 'folder')
    .sort((x, y) => (y.degree ?? 0) - (x.degree ?? 0) || y.time - x.time);
  const nodes = [...always, ...rest].slice(0, PHONE_NODES);
  const kept = new Set(nodes.map((n) => n.id));
  return { nodes, edges: g.edges.filter((e) => kept.has(e.from) && kept.has(e.to)), generatedAt: g.generatedAt };
}
