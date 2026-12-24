// The Desktop link as the app runs it (docs/contracts.md, section 3): on or off, which address,
// the certificate (made once, its key in the OS's encrypted storage), pairing codes, the paired
// phones, and the v1 calls. Each call runs the desktop's own checked handler, the same one the
// window uses, and is turned into the contract's shapes here. No Electron imports.
import os from 'node:os';
import { X509Certificate, createPrivateKey, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import type {
  Chat,
  ChatSnapshot,
  EffortLevel,
  GraphEdge,
  GraphNode,
  GraphNodeDetail,
  HistoryItem,
  HuddleState,
  KnowledgeGraph,
  LinkPairing,
  LinkStatus,
  ProjectFolder,
  QueuedMessage,
  Result,
  UiEvent,
} from '../shared/types';
import { EFFORT_LEVELS, PROVIDER_NAMES } from '../shared/types';
import type { RelayView } from '../shared/types';
import type { Connection, Crew, ModelProfile } from '../shared/profiles';
import { UserError } from '../store/repo';
import { Devices, LINK_KEY_LAPSE_MS, type Device } from '../remote/devices';
import { pcAddresses } from '../remote/wire';
import { fingerprintOf, makeLinkCert, type LinkCert } from './cert';
import { BROADCAST_CHATS, LINK_API_VERSION, LinkCore, type LinkApi, type LinkFile } from './core';
import { generateKeyPair, keyPairFrom, type KeyPair } from './noise';
import { RelayFront } from './relay-front';
import type { RelaySocket, RelayStatus } from './relay';
import { phoneInput, phoneOutput, phonePermission, phoneText } from './phone-safe';
import { DEFAULT_LINK_PORT, LinkError, LinkServer, invalid } from './server';

export const LINK_KEY = 'desktopLink';
export const LINK_DEVICES_KEY = 'linkDevices';
/** Whether I turned the relay on (it comes back on at the next start). */
export const RELAY_ON_KEY = 'link.relayOn';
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
/** Design doc, section 7: what goes to a phone, and how much of it over the relay. */
const PREVIEW_SIDE = 1600;
const PREVIEW_BYTES = 2 * 1024 * 1024;
const RELAY_FILE_BYTES = 10 * 1024 * 1024;
/** On the home network a download has no cap of the link's own; this only bounds what is read at once. */
const HOME_FILE_BYTES = 256 * 1024 * 1024;
/** Message attachments a phone has been told of, so their ids can be asked for. */
const KNOWN_FILES = 5000;
/** How many of a chat's files one listing holds. */
const LISTED_FILES = 200;

/** A file's kind from its name, for a listing (the bytes themselves are typed when they are fetched). */
const KINDS: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/plain',
  htm: 'text/plain',
  svg: 'text/plain',
  ts: 'text/plain',
  tsx: 'text/plain',
  js: 'text/plain',
  jsx: 'text/plain',
  dart: 'text/plain',
  py: 'text/plain',
  lua: 'text/plain',
  luau: 'text/plain',
  rs: 'text/plain',
  cs: 'text/plain',
  yaml: 'text/plain',
  yml: 'text/plain',
  toml: 'text/plain',
  css: 'text/plain',
  xml: 'text/plain',
  sql: 'text/plain',
  zip: 'application/zip',
};
const kindOfName = (name: string) => KINDS[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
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
  secrets: {
    get(name: 'link' | 'link-identity'): string | null;
    set(name: 'link' | 'link-identity', value: string | null): void;
  };
  call: LinkCall;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  notify(title: string, body: string): void;
  changed?(): void;
  appVersion: string;
  edition: 'public' | 'private';
  /**
   * Makes a picture smaller for a phone: longest side at most `maxSide`, as JPEG. Null if it can't
   * (not a picture it knows). Left out, a picture is sent as it is when it is small enough.
   */
  scaleImage?(data: Buffer, maxSide: number): Buffer | null;
  /**
   * The relay, for the phone app away from home. Left out (as it is until there is an account to
   * sign in with), no relay is made and nothing connects out.
   */
  relay?: {
    url: string;
    token(): Promise<string | null>;
    /** Tests only: a fixed identity key. Left out, the PC's own (kept in the OS's encrypted storage) is used. */
    pcKey?: KeyPair;
    connect?(url: string): RelaySocket;
  };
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
  /**
   * The routes, limits and event stream, whichever way a phone arrives. It lives as long as the
   * service: the HTTPS server is one front for it, and a relay will be another.
   */
  readonly core: LinkCore;
  private server: LinkServer | null = null;
  /** Whether a relay is serving the core, so events are published with the HTTPS server off. */
  private relayOn = false;
  /** Permission requests still open, by request id, for what `permission-resolved` must say. */
  private readonly asked = new Map<string, string>();
  /** Sends by the phone's own id for them, so one asked for again after a lost answer isn't sent twice. */
  private readonly sentOnce = new Map<string, Promise<{ chatId: string; queued: boolean }>>();
  /** Where each message attachment a phone was told of is: its chat and its path in that chat's folder. */
  private readonly files = new Map<string, { chatId: number; path: string }>();
  /** The relay front, when a relay address and a sign-in were given. */
  private relayFront: RelayFront | null = null;
  private problem: string | null = null;
  private host: string | null = null;
  private port: number;
  private timer: NodeJS.Timeout | null = null;
  private huddleTimer: NodeJS.Timeout | null = null;
  private busy: Promise<void> = Promise.resolve();
  private huddleSeen = new Map<number, string>();

  constructor(private readonly deps: LinkServiceDeps) {
    this.port = deps.port ?? DEFAULT_LINK_PORT;
    // The link's own list: its keys lapse after 90 days unused (the browser phone access's don't).
    this.devices = new Devices(
      {
        load: () => deps.settings.getSetting<Device[]>(LINK_DEVICES_KEY, []),
        save: (list) => deps.settings.setSetting(LINK_DEVICES_KEY, list),
      },
      Date.now,
      LINK_KEY_LAPSE_MS,
    );
    this.core = new LinkCore({
      devices: this.devices,
      api: this.api(),
      log: deps.log,
      pcName: () => this.pcName(),
      pcId: () => this.pcId(),
      pcIdentityKey: () => {
        // Where the OS has no encrypted storage the key can't be kept, so none is told: pairing
        // on the home network still works, and the relay stays unavailable.
        try {
          return Buffer.from(this.identity().publicKey).toString('base64url');
        } catch {
          return null;
        }
      },
      lastSeq: () => deps.settings.getSetting<number>(SEQ_KEY, 0),
      onPaired: (d) => {
        deps.notify(
          'A phone paired with Nightport',
          `${d.name} can now use your chats. Remove it in Settings, Phone, if that wasn't you.`,
        );
        deps.changed?.();
      },
    });
  }

  /** Whether anything can reach the core: the link is on, or a relay is. */
  private get publishing(): boolean {
    return this.relayOn || this.enabledNow;
  }

  /** The link's on/off setting, kept so each event doesn't read the settings table. */
  private enabledNow = false;

  /** A relay started or stopped serving the core: events are published while one is. */
  setRelayOn(on: boolean): void {
    this.relayOn = on;
    if (on) this.core.start();
  }

  /**
   * Turns the relay on or off. It needs the address and sign-in the service was made with: without
   * them there is no relay, and this says so.
   */
  setRelay(on: boolean): RelayStatus {
    const r = this.deps.relay;
    if (!r) throw new UserError('Using the phone app away from home is not set up in this build.');
    if (on && !this.relayFront) {
      this.relayFront = new RelayFront({
        url: r.url,
        token: r.token,
        pcId: this.pcId(),
        pcKey: r.pcKey ?? this.identity(),
        core: this.core,
        devices: this.devices,
        log: this.deps.log,
        ...(r.connect ? { connect: r.connect } : {}),
      });
      this.setRelayOn(true);
      this.relayFront.start();
    } else if (!on && this.relayFront) {
      this.relayFront.dispose();
      this.relayFront = null;
      this.setRelayOn(false);
      if (!this.enabledNow) this.core.stop();
    }
    return this.relayStatus();
  }

  relayStatus(): RelayStatus {
    return this.relayFront?.status() ?? { state: 'off', phones: 0, reason: null };
  }

  /** The relay for Settings: whether this build has one, whether I turned it on, and how it is. */
  relayView(): RelayView {
    const st = this.relayStatus();
    return {
      available: Boolean(this.deps.relay),
      on: this.relayFront !== null,
      state: st.state,
      phones: st.phones,
      reason: st.reason,
    };
  }

  /** Turns the relay on or off from Settings, and remembers it for the next start. */
  chooseRelay(on: boolean): RelayView {
    this.setRelay(on);
    this.deps.settings.setSetting(RELAY_ON_KEY, on);
    return this.relayView();
  }

  /** At start: the relay comes back on if I left it on. */
  resumeRelay(): void {
    if (!this.deps.relay || !this.deps.settings.getSetting<boolean>(RELAY_ON_KEY, false)) return;
    try {
      this.setRelay(true);
    } catch (e) {
      this.deps.log.warn('relay_resume_failed', { error: String(e).slice(0, 200) });
    }
  }

  /**
   * Whether a paired phone should be woken for something that needs it: the relay is on, phones
   * are paired, and none is connected through the relay right now.
   */
  phonesAsleep(): boolean {
    if (!this.relayFront || this.devices.list().length === 0) return false;
    // A phone watching on the home network, or a relay that isn't connected (a wake would only
    // bring the phone to a relay with no PC on it): nothing to wake.
    if (this.core.watching > 0) return false;
    const st = this.relayFront.status();
    return st.state === 'online' && st.phones === 0;
  }

  /** The account is signed out (here or by the service): the relay stops and stays off. */
  accountSignedOut(): void {
    if (this.relayFront) this.chooseRelay(false);
  }

  /** This PC's id, as the relay and the account know it. */
  thisPcId(): string {
    return this.pcId();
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
    // A new certificate: a paired phone no longer trusts this PC on the home network until it
    // scans a new code. The paired phones themselves stay: their keys are theirs, not the
    // certificate's, and a relay pairing doesn't rest on the certificate at all.
    this.deps.log.info('link_cert_remade', { phones: this.devices.list().length });
    return made;
  }

  /**
   * This PC's identity key for the link: made once, its private half kept in the OS's encrypted
   * storage (never in the settings table, never sent). Phones learn the public half when they
   * pair, and a session over the relay proves the PC still holds the private one.
   */
  identity(): KeyPair {
    const saved = this.deps.secrets.get('link-identity');
    if (saved) {
      const raw = Buffer.from(saved, 'base64url');
      if (raw.length === 32) return keyPairFrom(new Uint8Array(raw));
    }
    const made = generateKeyPair();
    this.deps.secrets.set('link-identity', Buffer.from(made.privateKey).toString('base64url'));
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
    this.enabledNow = s.enabled;
    if (s.enabled) this.core.start();
    else if (!this.relayOn) this.core.stop();
    if (!s.enabled || !w.host) {
      await this.stopServer();
      this.host = null;
      this.problem = s.enabled ? w.problem : null;
      this.stopTimers();
      if (s.enabled) {
        this.startRecheck();
        this.startHuddleWatch();
      }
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
      core: this.core,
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
    if (!enabled) this.core.cancelToken();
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

  /** Removes a phone, through the core: every front (the HTTPS server, a relay) closes what it has open for it. */
  revoke(id: string): void {
    if (!this.core.revoke(id)) throw new UserError('That phone is no longer paired.');
  }

  /** "May approve from outside my network", for one phone. Stored and shown; a relay will enforce it. */
  setApproveRemote(id: string, on: boolean): LinkStatus {
    if (!this.devices.setApproveRemote(id, on)) throw new UserError('That phone is no longer paired.');
    return this.status();
  }

  async close(): Promise<void> {
    this.stopTimers();
    this.relayFront?.dispose();
    this.relayFront = null;
    await this.stopServer();
    this.core.stop();
  }

  /** Stops the server, keeping its last seq for the next one. */
  private async stopServer(): Promise<void> {
    const s = this.server;
    this.server = null;
    this.deps.settings.setSetting(SEQ_KEY, this.core.lastSeq);
    if (!s) return;
    await s.close();
    s.dispose();
  }

  // ---- Events ----

  /** A chat event from the desktop, as the contract's stream events (section 2 and 3). */
  chatEvent(chatId: number, e: UiEvent): void {
    // Published through the core, so they are kept for a phone whichever way it comes back: with
    // the link on and no address to listen on, or over a relay with the home-network server off.
    if (!this.publishing) return;
    const s = this.core;
    const home = os.homedir();
    const id = str(chatId);
    switch (e.kind) {
      case 'draft':
        // Desktop draft UiEvents carry incremental text deltas (see electron/chat/manager.ts and src/chat/useChat.ts).
        if (e.text) s.publish(id, { kind: 'text-delta', text: e.text });
        return;
      case 'draft-clear':
        s.publish(id, { kind: 'draft', text: '' });
        return;
      case 'item':
        if (e.item.type === 'message') {
          void this.messageOf(chatId, e.item).then((message) =>
            s.publish(id, { kind: 'message', text: message.text, message }),
          );
        } else if (e.item.type === 'tool') {
          const t = e.item;
          // What a tool was given and what it said leave the PC filtered: no absolute paths,
          // nothing that looks like a key, and no more than a permission card would show.
          if (t.result === null)
            s.publish(id, {
              kind: 'tool-start',
              toolUseId: t.toolUseId ?? str(t.id),
              tool: t.tool,
              input: phoneInput(t.input, home),
            });
          else
            s.publish(id, {
              kind: 'tool-end',
              toolUseId: t.toolUseId ?? str(t.id),
              ok: t.ok ?? false,
              output: phoneOutput(t.result, home),
            });
        }
        return;
      case 'busy':
        s.publish(id, { kind: 'busy', busy: e.busy });
        return;
      case 'permission':
        this.asked.set(e.request.requestId, e.request.toolUseId);
        if (this.asked.size > 500) this.asked.delete(this.asked.keys().next().value!);
        s.publish(id, { kind: 'permission', request: phonePermission(e.request, home) });
        return;
      case 'permission-resolved': {
        // As the contract lists it: which tool use it was about, and whether it was allowed. A
        // request that ended unanswered (its session stopped) counts as not allowed.
        const toolUseId = e.toolUseId ?? this.asked.get(e.requestId) ?? e.requestId;
        this.asked.delete(e.requestId);
        s.publish(id, { kind: 'permission-resolved', requestId: e.requestId, toolUseId, allowed: e.allowed === true });
        return;
      }
      case 'usage':
        s.publish(id, { kind: 'usage', ...e.usage });
        return;
      case 'chat':
        void this.summaries([e.chat]).then(([chat]) => s.publish(id, { kind: 'chat', chat }));
        return;
      case 'queue':
        s.publish(id, { kind: 'queue', queue: this.queueItems(chatId, e.queue) });
        return;
      case 'cut':
        s.publish(id, { kind: 'reload' });
        return;
      default:
        return;
    }
  }

  private async watchHuddles(): Promise<void> {
    const s = this.core;
    if (!this.publishing || s.watching === 0) return;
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

  private queueItems(chatId: number, items: readonly QueuedMessage[]) {
    return items.map((q) => ({
      id: str(q.id),
      text: q.text,
      attachments: (q.attachments ?? []).map((a) => {
        this.files.delete(str(a.id));
        this.files.set(str(a.id), { chatId, path: a.path });
        if (this.files.size > KNOWN_FILES) this.files.delete(this.files.keys().next().value!);
        return { id: str(a.id), name: a.name, mime: a.mime };
      }),
      held: q.held === true,
      createdAt: ms(q.createdAt),
      // Another chat's message: which chat, how soon to read it, what it's about, when it was last changed.
      ...(q.fromChat === null
        ? {}
        : {
            from: { title: q.from?.title ?? 'A closed chat', provider: q.from?.provider ?? null },
            priority: q.priority,
            ...(q.topic ? { topic: q.topic } : {}),
            ...(q.editedAt ? { editedAt: ms(q.editedAt) } : {}),
          }),
    }));
  }

  /**
   * What is open in a chat right now: the requests waiting for an answer and the reply so far. A
   * phone that just started, or missed events, has no other way to know them.
   */
  private async openNow(chatId: number) {
    try {
      const s = await this.run<Pick<ChatSnapshot, 'pending' | 'draft'>>('chats:snapshot', { chatId, tail: 1 });
      const home = os.homedir();
      return { waiting: s.pending.map((r) => phonePermission(r, home)), draft: s.draft };
    } catch {
      return {};
    }
  }

  private async queueOf(chatId: number) {
    try {
      const items = await this.run<QueuedMessage[]>('chats:queueList', { chatId });
      return this.queueItems(chatId, items);
    } catch {
      return [];
    }
  }

  private async summaries(chats: Chat[]) {
    const activity = await this.run<{ chatId: number; busy: boolean; waiting: number }[]>('chats:activity');
    const queueCounts = new Map<number, number>();
    await Promise.all(
      chats.map(async (c) => {
        try {
          const q = await this.run<QueuedMessage[]>('chats:queueList', { chatId: c.id });
          if (q.length > 0) queueCounts.set(c.id, q.length);
        } catch {
          // Older mock handlers without chats:queueList report 0.
        }
      }),
    );
    return chats.map((c) => ({
      id: str(c.id),
      projectId: str(c.projectId),
      title: c.title,
      kind: kindOf(c),
      profileId: c.profileId,
      provider: c.provider,
      model: c.model ?? null,
      effort: c.effort ?? null,
      permissionMode: c.permissionMode ?? null,
      listFolderId: c.listFolderId === null || c.listFolderId === undefined ? null : str(c.listFolderId),
      starred: c.starred === true,
      queueCount: queueCounts.get(c.id) ?? 0,
      busy: activity.some((a) => a.chatId === c.id && a.busy),
      waitingOnMe: activity.some((a) => a.chatId === c.id && a.waiting > 0),
      updatedAt: Math.max(ms(c.activeAt ?? c.createdAt), ms(c.createdAt)),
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
      attachments: (m.attachments ?? []).map((a) => {
        // Remembered, so the phone can ask for the file by this id (GET /api/v1/attachments/:id).
        this.files.delete(str(a.id));
        this.files.set(str(a.id), { chatId, path: a.path });
        if (this.files.size > KNOWN_FILES) this.files.delete(this.files.keys().next().value!);
        return { id: str(a.id), name: a.name, mime: a.mime };
      }),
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
        // Its rounds are over and it waits for me: what ending it does (the words are the phone's own).
        ending: !st.ready
          ? null
          : st.mode !== 'plan'
            ? ('handoff' as const)
            : st.status === 'agreed'
              ? ('work' as const)
              : ('plan' as const),
        writing: Boolean(st.concluding),
        // I stopped it: it can still be ended with a handoff, but it isn't waiting for me.
        stopped: Boolean(st.stoppedByMe),
      });
    }
    return out;
  }

  /** Which chat a file id is about, whether it is a workspace file or a chat folder file, and its relative path. */
  private fileRef(id: string): { chatId: number; path: string; workspace: boolean } {
    if (/^\d+$/.test(id)) {
      const known = this.files.get(id);
      // Only attachments the phone was told of this run. Its own code, apart from `not_found`
      // (which also means "no preview"): the phone reads the chat's messages again and asks once more.
      if (!known) throw new LinkError(404, 'unknown_file', "That file isn't known. Read the chat's messages again.");
      return { ...known, workspace: false };
    }
    const cm = /^c(\d{1,15})\.([A-Za-z0-9_-]+)$/.exec(id);
    if (cm) {
      const rel = Buffer.from(cm[2]!, 'base64url').toString('utf8');
      // In the chat's own folder only: its attachments and what it made there.
      if (!/^(files|artifacts)[\\/]/.test(rel) || rel.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(rel))
        throw new LinkError(404, 'not_found', 'Not found.');
      return { chatId: num(cm[1]!), path: rel, workspace: false };
    }
    const wm = /^w(\d{1,15})\.([A-Za-z0-9_-]+)$/.exec(id);
    if (wm) {
      const rel = Buffer.from(wm[2]!, 'base64url').toString('utf8');
      if (
        !rel ||
        rel.length > 600 ||
        rel.startsWith('/') ||
        rel.includes('\\') ||
        rel.includes(':') ||
        rel.includes('\0') ||
        /(^|\/)\.\.?(\/|$)/.test(rel)
      )
        throw new LinkError(404, 'not_found', 'Not found.');
      return { chatId: num(wm[1]!), path: rel, workspace: true };
    }
    throw new LinkError(404, 'not_found', 'Not found.');
  }

  /**
   * A file a chat on this PC owns or a file strictly inside its workspace, or its preview: the
   * desktop's own guards (never a key, sign-in, .env, or escaping symlink) and never a disk path.
   */
  private async file(id: string, o: { preview: boolean; remote: boolean }): Promise<LinkFile> {
    const ref = this.fileRef(id);
    const name = ref.path.split(/[\\/]/).pop() || 'file';
    const previewChannel = ref.workspace ? 'chatFiles:workspacePreview' : 'chatFiles:preview';
    const bytesChannel = ref.workspace ? 'chatFiles:workspaceBytes' : 'chatFiles:bytes';
    if (o.preview) {
      const p = await this.run<
        | { kind: 'markdown' | 'text' | 'html'; text: string }
        | { kind: 'image'; dataUrl: string }
        | { kind: 'pdf' | 'none'; reason?: string }
      >(previewChannel, { chatId: ref.chatId, path: ref.path });
      if (p.kind === 'image') {
        const m = /^data:([^;,]+);base64,(.*)$/s.exec(p.dataUrl);
        if (!m) throw new LinkError(404, 'not_found', 'There is no preview for that file.');
        // Treat SVG strictly as inert text/plain, never active SVG image.
        if (m[1]!.toLowerCase() === 'image/svg+xml' || name.toLowerCase().endsWith('.svg')) {
          const textData = Buffer.from(m[2]!, 'base64').toString('utf8').slice(0, 200_000);
          return { name, mime: 'text/plain; charset=utf-8', data: Buffer.from(textData, 'utf8') };
        }
        const original = Buffer.from(m[2]!, 'base64');
        // Scaled down for a phone; the original stays on the PC.
        const scaled = this.deps.scaleImage?.(original, PREVIEW_SIDE) ?? null;
        const data = scaled ?? original;
        if (data.length > PREVIEW_BYTES)
          throw new LinkError(413, 'too_large', 'That picture is too big to preview on the phone.');
        return {
          name: scaled ? `${name.replace(/\.[^.]+$/, '')}.jpg` : name,
          mime: scaled ? 'image/jpeg' : m[1]!,
          data,
        };
      }
      if (p.kind === 'markdown' || p.kind === 'text' || p.kind === 'html')
        return { name, mime: 'text/plain; charset=utf-8', data: Buffer.from(p.text.slice(0, 200_000), 'utf8') };
      throw new LinkError(404, 'not_found', 'There is no preview for that kind of file.');
    }
    const max = o.remote ? RELAY_FILE_BYTES : HOME_FILE_BYTES;
    const f = await this.run<{ name: string; mime: string; size: number; data: Uint8Array | null }>(bytesChannel, {
      chatId: ref.chatId,
      path: ref.path,
      max,
    });
    const lowerName = f.name.toLowerCase();
    const inertMime =
      lowerName.endsWith('.html') || lowerName.endsWith('.htm') || lowerName.endsWith('.svg')
        ? 'text/plain; charset=utf-8'
        : f.mime || 'application/octet-stream';
    // Over the relay a picture goes only as its preview: the original is never sent that way.
    if (o.remote && inertMime.startsWith('image/'))
      throw new LinkError(400, 'invalid', 'Away from home a picture comes as its preview. Ask for the preview.');
    if (!f.data)
      throw new LinkError(
        413,
        'too_large',
        o.remote ? 'That file is over 10 MB. Get it on your home network.' : 'That file is too big to send.',
      );
    return { name: f.name, mime: inertMime, data: Buffer.from(f.data) };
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
      hello: async () => ({
        pcName: this.pcName(),
        pcId: this.pcId(),
        appVersion: this.deps.appVersion,
        edition: this.deps.edition,
        contracts: { profiles: 1, events: 1, pairing: 1, relay: 1, link: LINK_API_VERSION },
        // A send with the same `clientId` is taken once.
        sendOnce: true,
        // Whether the desktop's Recording mode is on, so the phone masks the same way. Never its salt.
        recording: await this.run<{ on?: boolean }>('recording:get')
          .then((r) => r?.on === true)
          .catch(() => false),
      }),
      projects: async () =>
        (await this.run<{ id: number; name: string }[]>('projects:list')).map((p) => ({ id: str(p.id), name: p.name })),
      folders: async () =>
        (await this.run<ProjectFolder[]>('projectFolders:list')).map((f) => ({
          id: str(f.id),
          name: f.name,
          projectId: null,
          color: f.color ?? null,
          sortOrder: f.ord ?? 0,
          collapsed: f.collapsed === true,
        })),
      models: async () => {
        const providers: Record<string, { id: string; name: string }[]> = {};
        for (const p of ['claude', 'codex', 'gemini', 'ollama'] as const) {
          try {
            const list = await this.run<{ id?: string; value?: string; name?: string; displayName?: string }[]>(
              'providers:models',
              { provider: p },
            );
            providers[p] = (list ?? [])
              .map((m) => {
                const mid = (m.id ?? m.value ?? '').trim();
                const label = (m.displayName ?? m.name ?? mid).trim();
                return mid ? { id: mid, name: label || mid } : null;
              })
              .filter((x): x is { id: string; name: string } => x !== null)
              .slice(0, 60);
          } catch {
            providers[p] = [];
          }
        }
        const profiles = await this.run<ModelProfile[]>('profiles:list').catch(() => [] as ModelProfile[]);
        return { providers, profiles };
      },
      commands: async (chatId) => {
        const list = await this.run<{ name: string; args?: string; description?: string; source?: string }[]>(
          'chats:commands',
          { chatId: num(chatId) },
        );
        return (list ?? []).slice(0, 150).map((cmd) => ({
          name: cmd.name,
          args: cmd.args ?? '',
          description: phoneSafe(cmd.description ?? '', ''),
          source: cmd.source ?? 'nightport',
        }));
      },
      setOptions: async (chatId, raw) => {
        const b = body(raw);
        // Security: phones may switch model, effort, or profile, never escalate permission modes.
        if (b.permissionMode !== undefined || b.allowEdits !== undefined)
          throw invalid('Permission mode can only be changed on the PC.');
        const cid = num(chatId);
        let updated: Chat | null = null;
        if (typeof b.profileId === 'string') {
          if (!b.profileId.trim() || b.profileId.length > 80) throw invalid();
          updated = await this.run<Chat>('chats:setProfile', { id: cid, profileId: b.profileId });
        } else {
          const opts: { chatId: number; model?: string | null; effort?: EffortLevel | null } = { chatId: cid };
          let hasAny = false;
          if (b.model !== undefined) {
            if (b.model !== null && (typeof b.model !== 'string' || !b.model.trim() || b.model.length > 120))
              throw invalid();
            opts.model = b.model === null ? null : b.model.trim();
            hasAny = true;
          }
          if (b.effort !== undefined) {
            if (b.effort !== null && !(EFFORT_LEVELS as readonly unknown[]).includes(b.effort)) throw invalid();
            opts.effort = b.effort as EffortLevel | null;
            hasAny = true;
          }
          if (!hasAny) throw invalid('Pick a model, effort, or profile to change.');
          updated = await this.run<Chat>('chats:setOptions', opts);
        }
        const summary = (await this.summaries([updated]))[0]!;
        this.core.publish(chatId, { kind: 'chat', chat: summary });
        return summary;
      },
      organize: async (chatId, raw) => {
        const b = body(raw);
        const cid = num(chatId);
        let updated: Chat | null = null;
        if (b.folderId !== undefined) {
          if (b.folderId !== null && (typeof b.folderId !== 'string' || !/^\d{1,15}$/.test(b.folderId)))
            throw invalid();
          updated = await this.run<Chat>('chats:setListFolder', {
            chatId: cid,
            folderId: b.folderId === null ? null : num(b.folderId),
          });
        }
        if (b.starred !== undefined) {
          if (typeof b.starred !== 'boolean') throw invalid();
          updated = await this.run<Chat>('chats:setStarred', { id: cid, starred: b.starred });
        }
        if (!updated) throw invalid('Specify a folder or starred state.');
        const summary = (await this.summaries([updated]))[0]!;
        this.core.publish(chatId, { kind: 'chat', chat: summary });
        return summary;
      },
      queue: async (chatId) => this.queueOf(num(chatId)),
      queueEdit: async (chatId, qid, raw) => {
        const cid = num(chatId);
        await this.run('chats:queueEdit', { id: num(qid), chatId: cid, text: text(body(raw).text, 20_000) });
        return this.queueOf(cid);
      },
      queueDelete: async (chatId, qid) => {
        const cid = num(chatId);
        await this.run('chats:queueRemove', { id: num(qid), chatId: cid });
        return this.queueOf(cid);
      },
      queueSendNow: async (chatId, qid) => {
        const cid = num(chatId);
        await this.run('chats:queueSendNow', { id: num(qid), chatId: cid });
        return this.queueOf(cid);
      },
      queueHold: async (chatId, qid, raw) => {
        const b = body(raw);
        if (typeof b.held !== 'boolean') throw invalid();
        const cid = num(chatId);
        await this.run('chats:queueHold', { id: num(qid), chatId: cid, held: b.held });
        return this.queueOf(cid);
      },
      queueMove: async (chatId, qid, raw) => {
        const b = body(raw);
        if (typeof b.toChatId !== 'string' || !/^\d{1,15}$/.test(b.toChatId)) throw invalid();
        const cid = num(chatId);
        const r = await this.run<{ queued: boolean }>('chats:queueMove', {
          id: num(qid),
          chatId: cid,
          toChatId: num(b.toChatId),
        });
        return { queued: r.queued === true, queue: await this.queueOf(cid) };
      },
      queueSendNext: async (chatId) => {
        const cid = num(chatId);
        await this.run('chats:queueSendNext', { chatId: cid });
        return this.queueOf(cid);
      },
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
        const queue = await this.queueOf(num(chatId));
        if (before !== null) return { messages, more: page.more, queue };
        return { messages, more: page.more, queue, ...(await this.openNow(num(chatId))) };
      },
      send: async (chatId, raw) => {
        const b = body(raw);
        const once = async () => {
          const r = await this.run<{ chatId: number; queued?: number }>('chats:send', {
            chatId: num(chatId),
            text: text(b.text, 20_000),
            attachmentIds: ids(b.attachmentIds, 10),
          });
          return { chatId: str(r.chatId), queued: r.queued !== undefined };
        };
        if (b.clientId === undefined) return once();
        // The phone's own id for the message: asked again after a lost answer, it gets the first
        // answer and nothing is sent twice.
        if (typeof b.clientId !== 'string' || !/^[\w-]{8,64}$/.test(b.clientId)) throw invalid();
        const key = `${chatId}:${b.clientId}`;
        const before = this.sentOnce.get(key);
        if (before) return before;
        const now = once();
        this.sentOnce.set(key, now);
        if (this.sentOnce.size > 500) this.sentOnce.delete(this.sentOnce.keys().next().value!);
        // A send that failed can be tried again.
        now.catch(() => this.sentOnce.delete(key));
        return now;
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
        let chat = await this.run<Chat>('chats:create', {
          projectId: num(b.projectId),
          ...(byProfile ? { profileId: b.profileId } : { provider: b.provider }),
          ...(b.title !== undefined ? { title: text(b.title, 200) } : {}),
        });
        if (typeof b.folderId === 'string' && /^\d{1,15}$/.test(b.folderId)) {
          chat = await this.run<Chat>('chats:setListFolder', { chatId: chat.id, folderId: num(b.folderId) });
        }
        if (!byProfile && typeof b.model === 'string' && b.model.trim() && b.model.length <= 120) {
          chat = await this.run<Chat>('chats:setOptions', { chatId: chat.id, model: b.model.trim() });
        }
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
      file: (id, o) => this.file(id, o),
      files: async (chatId, opts) => {
        if (opts?.scope === 'workspace') {
          const res = await this.run<{
            dir: string;
            entries: { kind: 'dir' | 'file'; name: string; rel: string; size?: number; modifiedAt?: string }[];
            truncated: boolean;
          }>('chatFiles:workspaceList', {
            chatId: num(chatId),
            ...(opts.dir ? { dir: opts.dir } : {}),
            ...(opts.query ? { query: opts.query } : {}),
          });
          return {
            dir: res.dir,
            entries: res.entries.map((e) =>
              e.kind === 'dir'
                ? { kind: 'dir' as const, name: e.name, rel: e.rel }
                : {
                    kind: 'file' as const,
                    name: e.name,
                    rel: e.rel,
                    id: `w${chatId}.${Buffer.from(e.rel, 'utf8').toString('base64url')}`,
                    mime: kindOfName(e.name),
                    bytes: e.size ?? 0,
                    at: e.modifiedAt ? ms(e.modifiedAt) : 0,
                  },
            ),
            truncated: res.truncated === true,
          };
        }
        // The desktop's own Files listing: what is in the chat's folder, already without anything
        // it refuses to show. Only the two folders a phone can fetch from, and never a full path.
        const listing = await this.run<{
          artifacts: { path: string; name: string; size: number; modifiedAt: string }[];
          files: { path: string; name: string; size: number; modifiedAt: string }[];
        }>('chatFiles:list', { chatId: num(chatId) });
        return [...listing.artifacts, ...listing.files]
          .map((f) => ({ ...f, path: f.path.replace(/\\/g, '/') }))
          .filter((f) => /^(files|artifacts)\//.test(f.path) && !/(^|\/)\.\.(\/|$)/.test(f.path))
          .map((f) => ({
            id: `c${chatId}.${Buffer.from(f.path, 'utf8').toString('base64url')}`,
            name: f.name,
            mime: kindOfName(f.name),
            bytes: f.size,
            at: ms(f.modifiedAt),
          }))
          .sort((a, b) => b.at - a.at)
          .slice(0, LISTED_FILES);
      },
      broadcast: async (raw) => {
        const b = body(raw);
        const chatIds = ids(b.chatIds, BROADCAST_CHATS);
        if (!chatIds.length) throw invalid(`Pick 1 to ${BROADCAST_CHATS} chats.`);
        // The desktop's own broadcast, the same one its window uses.
        const snap = await this.run<{
          dispatchId: string;
          rows: { chatId: number; title: string; phase: string; attempt: number; reason?: string }[];
        }>('broadcast:start', { dispatchId: randomUUID(), chatIds, text: text(b.text, 20_000) });
        // One line per chat: whether the message went to it. The replies come on the event stream.
        return snap.rows.map((r) =>
          r.phase === 'failed' || r.phase === 'cancelled'
            ? {
                chatId: str(r.chatId),
                status: 'failed' as const,
                error: phoneSafe(r.reason ?? '', 'It could not be sent.') || 'It could not be sent.',
              }
            : { chatId: str(r.chatId), status: 'sent' as const },
        );
      },
      huddles: () => this.huddleSummaries(),
      huddleSay: async (id, raw) => {
        const input = { id: num(id), text: text(body(raw).text, 20_000) };
        const st = await this.run<HuddleState | null>('huddle:get', { id: input.id });
        // Its rounds are over: what I write keeps it going, as in its room on the PC.
        await this.run(st && st.status !== 'running' ? 'huddle:continue' : 'huddle:say', input);
        return null;
      },
      huddleFinish: async (id) => {
        await this.run('huddle:finish', { id: num(id) });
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
          node: phoneNode(d.node),
          excerpt: d.excerpt,
          outline: d.outline.slice(0, 40),
          neighbors: d.neighbors.slice(0, PHONE_NEIGHBORS).map((nb) => ({ ...nb, node: phoneNode(nb.node) })),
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

/** One graph node as a phone sees it: project disk paths are omitted, and other subtitles are scrubbed. */
function phoneNode(n: GraphNode, home = os.homedir()): GraphNode {
  if (n.type === 'project') {
    const { sub: _drop, ...rest } = n;
    return rest;
  }
  return n.sub !== undefined ? { ...n, sub: phoneText(n.sub, 300, home) } : n;
}

/** The graph as a phone gets it: capped, and the edges between what's kept. */
export function phoneGraph(g: KnowledgeGraph): { nodes: GraphNode[]; edges: GraphEdge[]; generatedAt: number } {
  const always = g.nodes.filter((n) => n.type === 'project' || n.type === 'folder');
  const rest = g.nodes
    .filter((n) => n.type !== 'project' && n.type !== 'folder')
    .sort((x, y) => (y.degree ?? 0) - (x.degree ?? 0) || y.time - x.time);
  const nodes = [...always, ...rest].slice(0, PHONE_NODES).map((n) => phoneNode(n));
  const kept = new Set(nodes.map((n) => n.id));
  return { nodes, edges: g.edges.filter((e) => kept.has(e.from) && kept.has(e.to)), generatedAt: g.generatedAt };
}
