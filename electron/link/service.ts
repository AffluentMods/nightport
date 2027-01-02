// The Desktop link as the app runs it (docs/contracts.md, section 3): on or off, which address,
// the certificate (made once, its key in the OS's encrypted storage), pairing codes, the paired
// phones, and the v1 calls. Each call runs the desktop's own checked handler, the same one the
// window uses, and is turned into the contract's shapes here. No Electron imports.
import os from 'node:os';
import { X509Certificate, createHash, createPrivateKey, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import type {
  ArchiveCheck,
  Chat,
  ChatSnapshot,
  ChatTrouble,
  ChatWork,
  EffortLevel,
  FileDiff,
  GraphEdge,
  GraphNode,
  GraphNodeDetail,
  HistoryItem,
  HuddleState,
  KnowledgeGraph,
  LinkPairing,
  TypedPairingView,
  LinkStatus,
  ModelOption,
  PhoneChanges,
  PhoneUndoDone,
  PhoneUndoList,
  PhoneUndoPlan,
  PlanUsage,
  ProjectFolder,
  ProviderAccountInfo,
  Project,
  ProviderId,
  QueuedMessage,
  Result,
  RunningTask,
  SkillsReport,
  TaskDetail,
  Team,
  WorkflowAgent,
  UiEvent,
} from '../shared/types';
import { EFFORT_LEVELS, PROVIDER_NAMES } from '../shared/types';
import type { StudioStatus } from '../shared/game-studio';
import type { RelayView } from '../shared/types';
import type { Connection, Crew, ModelProfile } from '../shared/profiles';
import { activityWords, toolWords } from '../shared/activity-words';
import { isUsageLimit } from '../shared/trouble';
import { costWords, planWord, windowShort, windowTitle } from '../shared/usage-words';
import { UserError } from '../store/repo';
import type { SnapshotCache } from '../computers/cache';
import { Computers } from '../computers/service';
import { Devices, LINK_KEY_LAPSE_MS, type Device } from '../remote/devices';
import { pcAddresses } from '../remote/wire';
import { fingerprintOf, makeLinkCert, type LinkCert } from './cert';
import { BROADCAST_CHATS, LINK_API_VERSION, LinkCore, type LinkApi, type LinkFile } from './core';
import { resolveLead } from './lead';
import { phoneLibrary } from './phone-library';
import { generateKeyPair, keyPairFrom, type KeyPair } from './noise';
import { portHolder } from './port-holder';
import { type CodePlace, TYPED_PAIRING, TypedPairing } from './typed-pairing';
import { RelayFront } from './relay-front';
import type { RelaySocket, RelayStatus } from './relay';
import {
  SKILL_ID,
  isPhoneSecretPath,
  phoneDiff,
  phoneInput,
  phoneLabel,
  phoneOutput,
  phonePermission,
  phoneText,
} from './phone-safe';
import { modeFromPhone, NOT_FROM_PHONE } from './phone-switch';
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
export function phoneSafe(message: string, fallback = "Your computer couldn't do that."): string {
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
const PINNED_PROJECTS_KEY = 'pinnedProjects';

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
/** A task's id, as Claude Code gives them. */
const TASK_ID = /^[\w.:@-]{1,200}$/;
const HUDDLE_POLL_MS = 3000;
/** Of how many chats a list says how they ended: the newest. */
const ENDINGS_READ = 60;
/** How long a phone's question about usage waits for a plan's limits: without them it gets the rest. */
const PLAN_WAIT_MS = 8000;
const RECHECK_MS = 60_000;
/** A chat's tasks are told soon after they change, and no more often than this. */
const TASKS_SOON_MS = 150;
const TASKS_EVERY_MS = 1000;
/** Tasks a phone is sent for one chat, running and over. */
const TASKS_SHOWN = 40;
const TASKS_OVER_SHOWN = 12;
/** A workflow's agents a phone is sent; how many are left out goes with them. */
const AGENTS_SHOWN = 100;
/** The longest one line of a task, and the longest text of what it was asked or answered. */
const TASK_LINE = 300;
const NOTICE_MAX = 500;
const TASK_TEXT = 4000;

/** A model as the phone lists it. */
interface PhoneModel {
  id: string;
  name: string;
  efforts: EffortLevel[];
  /** It can work with Ultracode (Claude) or Ultra (Codex). */
  ultra: boolean;
  isDefault: boolean;
  /** The id an alias stands for, to match what a session reports. */
  resolvedModel: string | null;
}

interface Settings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

/** What I chose: off or on, and where it listens (an address of this PC, 'all', or null: the first LAN one). */
export interface LinkSettings {
  enabled: boolean;
  listen: string | null;
  /** Another port than the usual one, from when that was taken. Phones that are paired know this one. */
  port?: number;
}

/** Windows also keeps some ports for itself, and then says that it isn't allowed. */
const isTaken = (e: unknown) => ['EADDRINUSE', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '');

const takenWords = (by: string | null): string => {
  const who =
    by === null
      ? 'Another program, perhaps a second Nightport,'
      : /^nightport$/i.test(by)
        ? 'Another Nightport that is open'
        : `Another program, ${by},`;
  return `${who} uses the connection your phone needs. Close it and press Try again.`;
};

export type LinkCall = (channel: string, input: unknown) => Promise<Result<unknown>> | undefined;

/** A project as `projects:list` gives it, as far as a phone's list needs it. */
type LedProject = Pick<Project, 'id' | 'name' | 'leadChatId'> & { pinned?: boolean; general?: boolean };

/** How long a stopped huddle may take to wind down (it ends by itself after 15 s). */
const STOPS_WITHIN_S = 20;

/** The model on a key a chat runs on, for a phone. */
const keyProfile = (c: Chat): string | null => (c.provider === 'api' ? c.profileId : null);

/** One who takes part in a huddle, for a phone. */
interface HuddleMember {
  chatId: string;
  name: string;
  provider: ProviderId;
  profileId: string | null;
}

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
  /** A chat that is only there for a while (a huddle's guest): no phone's list has it. */
  isTemp?(chatId: number): boolean;
  /** A temporary chat that belongs to a huddle (never the assistant's or a skill draft's scratch chat). */
  isHuddleChat?(chatId: number): boolean;
  /** Whether a chat was archived, itself or with its project. */
  putAway?(chatId: number): 'chat' | 'project' | null;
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
    /** Tests only, until the relay service allows it: my other PCs may use the relay too. */
    computers?: boolean;
  };
  /** Keeps what my other PCs showed, encrypted, for when they are off. */
  computersCache?: SnapshotCache;
  /** For tests: this PC's name. */
  pcName?: string;
  /** For tests: how often another PC is read, and the waits after a failure. */
  computersEveryMs?: number;
  computersWaitsMs?: number[];
  /** Pairing by a typed code: off while TYPED_PAIRING is. Tests turn it on here. */
  typedPairing?: boolean;
  /** What the page shows of it changed. */
  typed?(view: TypedPairingView): void;
  /** For tests. */
  interfaces?: () => ReturnType<typeof os.networkInterfaces>;
  port?: number;
  portHolder?: (port: number) => Promise<string | null>;
  hostOverride?: string;
}

const str = (n: number | string) => String(n);
const num = (s: string) => Number(s);
const ms = (sqlite: string) => {
  const t = Date.parse(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : 0;
};

/** The kinds of chat the phone tells apart. */
/** What a phone hears about a chat that was put away on the PC while it still had it open. */
const PUT_AWAY = {
  chat: 'This chat is archived, so it is closed on a phone. On your computer you can bring it back from Archived chats.',
  project:
    "This chat's project was removed from Nightport, so the chat is closed on a phone. Add the project again on your computer first.",
} as const;
/** The PC's own providers a phone may start a chat with (a profile chat is the other way). */
/** Why a phone's yes is refused, in the words the phone shows under the card. */
const TOO_LONG_FOR_A_PHONE = 'This is too long to show whole on a phone. Read it and allow it on your computer.';
const PHONE_PROVIDERS = ['claude', 'codex', 'gemini'] as const;
const UNDO_HOW = ['undoTo', 'bringBack', 'finish'] as const;
/** Who can take a chat over from a phone: those, and the AI on this PC. A model profile goes by its id. */
const SWITCH_TO = [...PHONE_PROVIDERS, 'ollama'] as const;

const kindOf = (c: Chat): 'profile' | 'subscription' | 'local' =>
  c.provider === 'api' ? 'profile' : c.provider === 'ollama' ? 'local' : 'subscription';

/** Tells two accounts of one AI apart without saying which they are; null for the AI's own sign-in. */
function accountMark(c: Chat): string | null {
  const id = c.provider === 'codex' ? c.codexAccount : c.provider === 'claude' ? c.claudeAccount : null;
  return id ? createHash('sha256').update(`${c.provider}:${id}`).digest('hex').slice(0, 12) : null;
}

/** Why a chat stands still, for a phone: when its plan is back, and when it goes on by itself. */
const troubleShape = (t: ChatTrouble | null) =>
  t && { kind: t.kind, backAt: t.backAt, goesOnAt: t.goesOn === null ? null : t.goesOn.at };

/** One of a chat's tasks on a phone's list. Its texts can name files: they go out as a permission card's do. */
function phoneTask(t: Omit<RunningTask, 'agents'> & Pick<RunningTask, 'agents'>) {
  const line = (s: string) => phoneText(s, TASK_LINE, os.homedir());
  const doing = t.doing ?? t.summary ?? (t.lastTool ? toolWords(t.lastTool) : null);
  return {
    id: t.taskId,
    kind: t.kind,
    title: line(t.description),
    background: t.background,
    startedAt: t.startedAt,
    doing: doing ? line(doing) : null,
    toolUses: t.toolUses ?? null,
    tokens: t.tokens ?? null,
    agents: t.agents ?? null,
  };
}

/**
 * Of a big workflow's agents the ones at work, then the latest that ended, then those waiting; in their
 * order. Each with its number in the whole workflow: which ones are sent changes as it goes on, and the
 * phone has one open.
 */
function agentsToSend(agents: WorkflowAgent[]): (WorkflowAgent & { n: number })[] {
  const all = agents.map((a, n) => ({ ...a, n }));
  if (all.length <= AGENTS_SHOWN) return all;
  const rank = (a: WorkflowAgent) => (a.state === 'running' ? 0 : a.state === 'waiting' ? 2 : 1);
  return all
    .toSorted((a, b) => rank(a) - rank(b) || (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, AGENTS_SHOWN)
    .toSorted((a, b) => a.n - b.n);
}

export class LinkService {
  readonly devices: Devices;
  /**
   * The routes, limits and event stream, whichever way a phone arrives. It lives as long as the
   * service: the HTTPS server is one front for it, and a relay will be another.
   */
  readonly core: LinkCore;
  /** My other PCs: who may read this one's workspace, and those this one reads (electron/computers). */
  readonly computers: Computers;
  /** Pairing by a typed code; null while it is switched off. */
  readonly typed: TypedPairing | null;
  private server: LinkServer | null = null;
  /** Whether the server that runs serves phones, or only my other PCs. */
  private servesPhones = false;
  /** Whether a relay is serving the core, so events are published with the HTTPS server off. */
  private relayOn = false;
  /** Permission requests still open, by request id, for what `permission-resolved` must say. */
  private readonly asked = new Map<string, string>();
  /** Recently resolved permission request ids, so an in-flight huddle poll never resurrects one. */
  private readonly resolvedRequests = new Set<string>();
  /** Sends by the phone's own id for them, so one asked for again after a lost answer isn't sent twice. */
  private readonly sentOnce = new Map<string, Promise<unknown>>();
  /** Where each message attachment a phone was told of is: its chat and its path in that chat's folder. */
  private readonly files = new Map<string, { chatId: number; path: string }>();
  /** The relay front, when a relay address and a sign-in were given. */
  private relayFront: RelayFront | null = null;
  private problem: string | null = null;
  /** The port another program has, so that nothing listens. */
  private taken: { port: number; by: string | null } | null = null;
  /** I said to take another port, though paired phones don't know it. */
  private elsewhere = false;
  private host: string | null = null;
  private port: number;
  private timer: NodeJS.Timeout | null = null;
  private huddleTimer: NodeJS.Timeout | null = null;
  private busy: Promise<void> = Promise.resolve();
  private huddleSeen = new Map<number, string>();
  /** The huddles are being read now, and whether a card came or went meanwhile (watchHuddles). */
  private huddleReading = false;
  private huddleReadAgain = false;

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
      fingerprint: () => {
        const kept = this.keptCert();
        return kept && Buffer.from(kept.fingerprint, 'base64url');
      },
      onSamePhone: () => deps.changed?.(),
      lastSeq: () => deps.settings.getSetting<number>(SEQ_KEY, 0),
      onPaired: () => {
        deps.changed?.();
        this.typed?.spentElsewhere();
      },
      // Not when it is let in: a phone that couldn't keep its key says no after all.
      onFirstUse: (d) => {
        this.typed?.forget(d.id);
        deps.notify(
          'A phone paired with Nightport',
          `${d.name} can now use your chats. Remove it in Settings, Your phone, if that wasn't you.`,
        );
        deps.changed?.();
      },
    });
    this.typed =
      (deps.typedPairing ?? TYPED_PAIRING)
        ? new TypedPairing({
            pcName: () => this.pcName(),
            full: () => this.devices.full,
            spent: () => this.core.cancelToken(),
            admit: (phone) => {
              const answer = this.core.admitPhone(phone);
              return { deviceId: answer.deviceId, answer: { ...answer, hosts: this.where().hosts, port: this.port } };
            },
            remove: (id) => void this.core.revoke(id),
            changed: (view) => deps.typed?.(view),
            log: deps.log,
          })
        : null;
    this.computers = new Computers({
      settings: deps.settings,
      log: deps.log,
      notify: deps.notify,
      changed: () => deps.changed?.(),
      pcId: () => this.pcId(),
      pcName: () => this.pcName(),
      identity: () => this.identity(),
      place: () =>
        this.server?.listening
          ? { hosts: this.where().hosts, port: this.port, fingerprint: this.cert().fingerprint }
          : null,
      problem: () => this.problem ?? this.where().problem,
      apply: () => this.apply(),
      snapshot: {
        run: (channel, input) => this.run(channel, input),
        appVersion: deps.appVersion,
        hidden: (chatId) => deps.isTemp?.(chatId) === true,
      },
      ...(deps.computersCache ? { cache: deps.computersCache } : {}),
      ...(deps.relay?.computers ? { relay: deps.relay } : {}),
      ...(deps.computersEveryMs ? { readEveryMs: deps.computersEveryMs } : {}),
      ...(deps.computersWaitsMs ? { waitsMs: deps.computersWaitsMs } : {}),
    });
  }

  /** Whether anything can reach the core: the link is on, or a relay is. */
  private get publishing(): boolean {
    return this.relayOn || this.enabledNow;
  }

  /** This PC's address as a typed code would say it, when it last had one. */
  private at = '';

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
        ...(r.computers ? { computers: this.computers } : {}),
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
    const port = typeof s.port === 'number' && Number.isInteger(s.port) && s.port > 0 && s.port < 65_536 ? s.port : 0;
    return {
      enabled: s.enabled === true,
      listen: typeof s.listen === 'string' ? s.listen : null,
      ...(port ? { port } : {}),
    };
  }

  private interfaces() {
    return (this.deps.interfaces ?? os.networkInterfaces)();
  }

  /** The certificate that is kept, or null: there is none before the phone link was first used. */
  private keptCert(): LinkCert | null {
    const keyPem = this.deps.secrets.get('link');
    const certPem = this.deps.settings.getSetting<string | null>(CERT_KEY, null);
    if (keyPem && certPem) {
      try {
        const x = new X509Certificate(certPem);
        if (x.checkPrivateKey(createPrivateKey(keyPem))) return { keyPem, certPem, fingerprint: fingerprintOf(x.raw) };
      } catch {
        // Made again when it is needed.
      }
    }
    return null;
  }

  /** The certificate: made once, kept; made again only if its key is gone or doesn't match. */
  private cert(): LinkCert {
    const kept = this.keptCert();
    if (kept) return kept;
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
    return (this.deps.pcName ?? os.hostname()).slice(0, 60) || 'Your computer';
  }

  /** Where to listen, and what the phone is told to try. LAN first, then Tailscale. */
  private where(): { host: string | null; hosts: string[]; problem: string | null } {
    if (this.deps.hostOverride) return { host: this.deps.hostOverride, hosts: [this.deps.hostOverride], problem: null };
    const all = pcAddresses(this.interfaces()).sort((a, b) => Number(a.tailscale) - Number(b.tailscale));
    const { listen } = this.settings();
    if (listen === 'all')
      return all.length
        ? { host: '0.0.0.0', hosts: all.map((a) => a.address), problem: null }
        : { host: null, hosts: [], problem: 'This computer has no network address right now.' };
    if (listen) {
      if (all.some((a) => a.address === listen)) return { host: listen, hosts: [listen], problem: null };
      return {
        host: null,
        hosts: [],
        problem: `This computer no longer has the address ${listen}. Pick another. Nightport checks again every minute.`,
      };
    }
    const first = all[0];
    return first
      ? { host: first.address, hosts: [first.address], problem: null }
      : { host: null, hosts: [], problem: 'This computer has no network address right now.' };
  }

  status(): LinkStatus {
    const s = this.settings();
    const w = this.where();
    return {
      enabled: s.enabled,
      listening: s.enabled && (this.server?.listening ?? false),
      host: s.enabled ? this.host : null,
      port: this.port,
      hosts: w.hosts,
      addresses: pcAddresses(this.interfaces()),
      listen: s.listen,
      // Looking at Settings makes no key: that waits until a phone is to connect.
      fingerprint: this.keptCert()?.fingerprint ?? null,
      devices: this.devices.list(),
      problem: this.problem ?? w.problem,
      ...(this.taken ? { portTaken: { port: this.taken.port, by: this.taken.by, relay: this.relayOn } } : {}),
    };
  }

  /** Whether a phone or another computer of mine was told where this one listens. */
  private placeIsKnown(): boolean {
    return this.devices.list().length > 0 || this.computers.status().readers.length > 0;
  }

  /**
   * Listens on the port of before. When another program has it and nobody was told of it yet, or I said so, on a free
   * one, which is kept: the next code carries it.
   */
  private async listenOn(server: LinkServer, host: string): Promise<number> {
    const usual = this.settings().port ?? this.deps.port ?? DEFAULT_LINK_PORT;
    const mayMove = this.elsewhere || !this.placeIsKnown();
    this.elsewhere = false;
    this.port = usual;
    try {
      return await server.listen(host, usual);
    } catch (e) {
      if (!isTaken(e) || !mayMove) throw e;
      this.deps.log.info('link_port_taken', { port: usual });
    }
    // The ones beside it first; 0 is any that is free.
    for (const port of [...Array.from({ length: 9 }, (_, i) => usual + 1 + i), 0]) {
      if (port > 65_535) continue;
      try {
        const got = await server.listen(host, port);
        this.deps.settings.setSetting(LINK_KEY, { ...this.settings(), port: got });
        return got;
      } catch (e) {
        if (!isTaken(e)) throw e;
      }
    }
    throw new Error('No port is free.');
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
    // My other PCs come to the same server, with phones or without them.
    const serve = s.enabled || this.computers.sharing;
    // Another network than before (a laptop that woke up elsewhere): the letters say where this PC was. No network for
    // a moment changes nothing.
    const { address } = this.codeAddress(w.hosts);
    if (address && this.at && address !== this.at) this.typed?.drop();
    if (address) this.at = address;
    this.computers.start();
    this.enabledNow = s.enabled;
    if (s.enabled) this.core.start();
    else if (!this.relayOn) {
      this.core.stop();
      this.stopTelling();
    }
    if (!serve || !w.host) {
      await this.stopServer();
      this.host = null;
      this.problem = serve ? w.problem : null;
      this.taken = null;
      this.stopTimers();
      if (serve) this.startRecheck();
      if (s.enabled) this.startHuddleWatch();
      return;
    }
    if (this.server?.listening && this.host === w.host && this.servesPhones === s.enabled) return;
    await this.stopServer();
    if (!s.enabled) this.stopTimers();
    this.servesPhones = s.enabled;
    this.server = new LinkServer({
      cert: this.cert(),
      devices: this.devices,
      api: this.api(),
      log: this.deps.log,
      pcName: () => this.pcName(),
      pcId: () => this.pcId(),
      core: this.core,
      computers: this.computers,
      phones: s.enabled,
      ...(this.typed ? { typed: this.typed } : {}),
    });
    try {
      this.port = await this.listenOn(this.server, w.host);
      this.host = w.host;
      this.problem = null;
      this.taken = null;
      this.deps.log.info('link_listening', { host: w.host, port: this.port });
    } catch (e) {
      this.server = null;
      this.host = null;
      const code = (e as NodeJS.ErrnoException).code;
      if (isTaken(e)) {
        // Asked once, and again when I press Try again: this runs every minute.
        if (this.taken?.port !== this.port)
          this.taken = { port: this.port, by: await (this.deps.portHolder ?? portHolder)(this.port) };
        this.problem = takenWords(this.taken.by);
      } else {
        this.taken = null;
        this.problem = "Nightport couldn't listen on that address.";
      }
      this.deps.log.warn('link_listen_failed', { host: w.host, code: code ?? String(e) });
    }
    this.startRecheck();
    if (s.enabled) this.startHuddleWatch();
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

  /** Not with the timers above: with no address here, phones still listen through the relay. */
  private stopTelling(): void {
    for (const t of this.told.values()) if (t.timer) clearTimeout(t.timer);
    this.told.clear();
  }

  async setEnabled(enabled: boolean): Promise<LinkStatus> {
    this.taken = null;
    this.deps.settings.setSetting(LINK_KEY, { ...this.settings(), enabled });
    if (!enabled) {
      this.core.cancelToken();
      this.typed?.drop();
    }
    await this.apply();
    return this.status();
  }

  /** Another port, as the one of before is taken. Paired phones don't know it: they are to be paired again. */
  async usePort(): Promise<LinkStatus> {
    await this.busy;
    if (!this.taken) return this.status();
    this.elsewhere = true;
    this.typed?.drop();
    await this.apply();
    return this.status();
  }

  async setListen(listen: string | null): Promise<LinkStatus> {
    if (listen !== null && listen !== 'all' && !pcAddresses(this.interfaces()).some((a) => a.address === listen))
      throw new UserError("This computer doesn't have that address.");
    this.deps.settings.setSetting(LINK_KEY, { ...this.settings(), listen });
    this.typed?.drop();
    await this.apply();
    return this.status();
  }

  /** A pairing code for one phone, good for 10 minutes. */
  async pair(): Promise<LinkPairing> {
    if (!this.settings().enabled) throw new UserError('Turn on Let the Nightport phone app connect first.');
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
      ...(this.typed ? { typed: this.typed.show(this.codePlace(hosts, offer.fingerprint)) } : {}),
    };
  }

  /** What the typed code says about where this PC is: on the home network if it is on one. */
  private codePlace(hosts: string[], fingerprint: string): CodePlace {
    const { address, home } = this.codeAddress(hosts);
    return {
      fingerprint: Buffer.from(fingerprint, 'base64url'),
      address,
      home,
      shown: this.port === DEFAULT_LINK_PORT ? address : `${address}:${this.port}`,
    };
  }

  private codeAddress(hosts: string[]): { address: string; home: boolean } {
    const away = new Set(
      pcAddresses(this.interfaces())
        .filter((a) => a.tailscale)
        .map((a) => a.address),
    );
    const home = hosts.find((h) => !away.has(h));
    return { address: home ?? hosts[0] ?? '', home: home !== undefined };
  }

  /** Removes a phone, through the core: every front (the HTTPS server, a relay) closes what it has open for it. */
  revoke(id: string): void {
    this.typed?.forget(id);
    if (!this.core.revoke(id)) throw new UserError('That phone is no longer paired.');
  }

  /** "May approve from outside my network", for one phone. Stored and shown; a relay will enforce it. */
  setApproveRemote(id: string, on: boolean): LinkStatus {
    if (!this.devices.setApproveRemote(id, on)) throw new UserError('That phone is no longer paired.');
    this.core.tellRights(id);
    return this.status();
  }

  async close(): Promise<void> {
    this.computers.stop();
    this.typed?.drop();
    this.stopTimers();
    this.stopTelling();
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
    if (e.kind === 'busy' || e.kind === 'item' || e.kind === 'cut') this.endings.delete(chatId);
    if (!this.publishing || this.isHiddenTemp(chatId)) return;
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
        this.resolvedRequests.delete(e.request.requestId);
        this.asked.set(e.request.requestId, e.request.toolUseId);
        if (this.asked.size > 500) this.asked.delete(this.asked.keys().next().value!);
        s.publish(id, { kind: 'permission', request: phonePermission(e.request, home) });
        if (this.deps.isTemp?.(chatId)) void this.watchHuddles(true);
        return;
      case 'permission-resolved': {
        // As the contract lists it: which tool use it was about, and whether it was allowed. A
        // request that ended unanswered (its session stopped) counts as not allowed.
        const toolUseId = e.toolUseId ?? this.asked.get(e.requestId) ?? e.requestId;
        this.asked.delete(e.requestId);
        this.resolvedRequests.delete(e.requestId);
        this.resolvedRequests.add(e.requestId);
        if (this.resolvedRequests.size > 500)
          this.resolvedRequests.delete(this.resolvedRequests.values().next().value!);
        s.publish(id, { kind: 'permission-resolved', requestId: e.requestId, toolUseId, allowed: e.allowed === true });
        if (this.deps.isTemp?.(chatId)) void this.watchHuddles(true);
        return;
      }
      case 'usage':
        s.publish(id, { kind: 'usage', ...e.usage });
        return;
      case 'chat':
        if (this.deps.isTemp?.(chatId)) return;
        void this.summaries([e.chat]).then(([chat]) => s.publish(id, { kind: 'chat', chat }));
        return;
      case 'queue':
        s.publish(id, { kind: 'queue', queue: this.queueItems(chatId, e.queue) });
        return;
      case 'cut':
        s.publish(id, { kind: 'reload' });
        return;
      case 'notice':
        // About something done just now (Ultracode that can't run here, say): not kept for later.
        s.tell(id, { kind: 'notice', text: phoneText(e.text, NOTICE_MAX, home) });
        return;
      case 'tasks':
        this.tasksChanged(chatId);
        return;
      default:
        return;
    }
  }

  /** The chats whose tasks changed: when each was last told, what was said, and the next time set. */
  private readonly told = new Map<number, { at: number; said: string; timer: NodeJS.Timeout | null }>();

  /** A phone may hold something else than what was last told: the next change is told whatever it is. */
  private forgetTold(chatId: number): void {
    const t = this.told.get(chatId);
    if (t) t.said = '';
  }

  /** How a chat's tasks stand, for a phone that asks. */
  private async tasksAsked(chatId: number) {
    const work = await this.tasksOf(chatId);
    this.forgetTold(chatId);
    return work;
  }

  /** Tells the listening phones how a chat's tasks stand: a burst of steps makes one event. */
  private tasksChanged(chatId: number): void {
    if (this.core.watching === 0) return this.forgetTold(chatId);
    let t = this.told.get(chatId);
    if (!t) this.told.set(chatId, (t = { at: 0, said: '', timer: null }));
    if (t.timer) return;
    const mine = t;
    mine.timer = setTimeout(
      () => {
        mine.timer = null;
        mine.at = Date.now();
        void this.tasksOf(chatId)
          .then((work) => {
            const { now, ...rest } = work;
            const said = JSON.stringify(rest);
            if (said === mine.said) return;
            mine.said = said;
            this.core.tell(str(chatId), { kind: 'tasks', now, ...rest });
          })
          // Gone meanwhile, or not readable now: the next change tells it.
          .catch(() => undefined);
      },
      Math.max(TASKS_SOON_MS, mine.at + TASKS_EVERY_MS - Date.now()),
    );
    mine.timer.unref?.();
  }

  /** What a chat is doing now, as a phone sees it (docs/contracts.md, section 3, version 4). */
  private async tasksOf(chatId: number) {
    const { turn, running, finished, plan } = await this.run<ChatWork>('tasks:chat', { chatId });
    const home = os.homedir();
    const safePlan =
      plan && plan.steps.length > 0
        ? {
            steps: plan.steps.slice(0, TASKS_SHOWN).map((s) => ({
              text: phoneText(s.text, TASK_LINE, home),
              doing: s.doing ? phoneText(s.doing, TASK_LINE, home) : null,
              status: s.status,
              ...(s.id ? { id: s.id } : {}),
            })),
            left: Math.max(0, plan.left + Math.max(0, plan.steps.length - TASKS_SHOWN)),
          }
        : null;
    return {
      // Times are this PC's: with its own clock beside them, a phone whose clock is off still counts right.
      now: Date.now(),
      turn: turn ? { doing: phoneText(activityWords(turn.activity), TASK_LINE), startedAt: turn.startedAt } : null,
      running: running.slice(0, TASKS_SHOWN).map(phoneTask),
      finished: finished.slice(0, TASKS_OVER_SHOWN).map((f) => ({
        id: f.taskId ?? f.id,
        kind: f.kind,
        title: phoneText(f.description ?? 'Task', TASK_LINE, home),
        startedAt: f.startedAt,
        endedAt: f.endedAt,
        outcome: f.outcome,
        answered: f.answered === true,
      })),
      plan: safePlan,
    };
  }

  /**
   * Tells the phones which huddles changed. One reading at a time: of two at once, the older could be told last and
   * take a card off the phone that had just come. `changed`: a card came or went, so what is being read is already old.
   */
  private async watchHuddles(changed = false): Promise<void> {
    const s = this.core;
    if (!this.publishing || s.watching === 0) return;
    if (this.huddleReading) {
      if (changed) this.huddleReadAgain = true;
      return;
    }
    this.huddleReading = true;
    try {
      let list;
      do {
        this.huddleReadAgain = false;
        list = await this.huddleSummaries();
      } while (this.huddleReadAgain);
      const next = new Map<number, string>();
      for (const h of list) {
        const text = JSON.stringify(h);
        next.set(num(h.id), text);
        if (this.huddleSeen.get(num(h.id)) !== text) s.publish(null, { kind: 'huddle', huddle: h });
      }
      this.huddleSeen = next;
    } catch {
      // Tried again next time.
    } finally {
      this.huddleReading = false;
    }
  }

  // ---- The calls ----

  /** A handler's result, or the contract's error for it. */
  private async run<T>(channel: string, input?: unknown): Promise<T> {
    const pending = this.deps.call(channel, input);
    if (!pending) throw new LinkError(500, 'failed', 'Something went wrong on your computer.');
    const r = await pending;
    if (r.ok) return r.data as T;
    if (r.error === 'Invalid input.') throw invalid();
    if (r.error.startsWith('Something went wrong'))
      throw new LinkError(500, 'failed', 'Something went wrong on your computer.');
    // Only plain sentences reach the phone (phoneSafe), whatever a handler says in future.
    if (/no longer exists|not found|isn't there|was removed/i.test(r.error))
      throw new LinkError(404, 'not_found', phoneSafe(r.error, 'That is no longer on your computer.'));
    if (/working|busy|already has/i.test(r.error))
      throw new LinkError(409, 'busy', phoneSafe(r.error, 'That is busy on your computer. Try again soon.'));
    throw new LinkError(400, 'invalid', phoneSafe(r.error));
  }

  /** What I called each model on a key, and each version of an AI I am signed in to. */
  private async profileNames(): Promise<Map<string, string>> {
    const list = await this.run<ModelProfile[]>('profiles:list');
    const versions = await this.run<ModelProfile[]>('versions:list').catch(() => []);
    return new Map([...list, ...versions].map((p) => [p.id, p.name]));
  }

  /** Who answers in a chat, in words: my own version by its name, else the AI. */
  private whoAnswers(chat: Chat, names: ReadonlyMap<string, string>): string {
    const own = chat.profileId ? names.get(chat.profileId) : undefined;
    return own ?? (chat.provider === 'api' ? 'Model' : (PROVIDER_NAMES[chat.provider] ?? 'Model'));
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

  /** Archives or deletes a chat. What would go with its own copy is said first, unless the phone is sure. */
  private async putAway(channel: 'chats:archive' | 'chats:deleteForever', id: number, sure: boolean) {
    if (!sure) {
      const c = await this.run<ArchiveCheck>('chats:archiveCheck', { id });
      const loses = {
        files: c.uncommitted.length,
        commits: c.unmerged === null ? null : c.unmerged.length,
        points: c.checkpoints.length,
      };
      if (c.isWorktree && (loses.files || loses.commits !== 0 || loses.points)) return { done: false, loses };
    }
    await this.run(channel, { id });
    return { done: true };
  }

  /** How each chat's last turn ended badly, read once for as long as nothing happens in it. */
  private readonly endings = new Map<number, { at: string; ended: 'plan' | 'stopped' | null }>();

  /** Whether a chat stands still because its plan is used up, or it stopped early. */
  private async endedOf(c: Chat): Promise<'plan' | 'stopped' | null> {
    const at = `${c.activeAt ?? c.createdAt}`;
    const had = this.endings.get(c.id);
    if (had?.at === at) return had.ended;
    let ended: 'plan' | 'stopped' | null = null;
    try {
      const page = await this.run<{ messages: HistoryItem[] }>('chats:messagePage', {
        chatId: c.id,
        before: null,
        limit: 1,
      });
      const last = page.messages.at(-1);
      if (last?.type === 'message' && last.author === 'app' && last.kind === 'error')
        ended = isUsageLimit(last.text) ? 'plan' : 'stopped';
    } catch {
      return null;
    }
    this.endings.set(c.id, { at, ended });
    return ended;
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
    // Only the newest: what ended badly long ago isn't news, and a long list stays quick.
    const newest = chats
      .filter((c) => !activity.some((a) => a.chatId === c.id && a.busy))
      .toSorted((x, y) => ms(y.activeAt ?? y.createdAt) - ms(x.activeAt ?? x.createdAt))
      .slice(0, ENDINGS_READ);
    const ended = new Map(await Promise.all(newest.map(async (c) => [c.id, await this.endedOf(c)] as const)));
    const names = chats.some((c) => c.provider !== 'api' && c.profileId)
      ? await this.profileNames().catch(() => new Map<string, string>())
      : new Map<string, string>();
    const versionName = (c: Chat) => {
      const own = c.provider !== 'api' && c.profileId ? names.get(c.profileId) : undefined;
      return own ? phoneLabel(own, 60, os.homedir(), 'Model') : null;
    };
    return chats.map((c) => ({
      id: str(c.id),
      ended: ended.get(c.id) ?? null,
      projectId: str(c.projectId),
      title: c.title,
      kind: kindOf(c),
      // Only a model on a key: a phone takes any id here for one. A version goes by its name.
      profileId: keyProfile(c),
      versionName: versionName(c),
      provider: c.provider,
      model: c.model ?? null,
      effort: c.effort ?? null,
      ultra: c.ultra === true,
      account: accountMark(c),
      permissionMode: c.permissionMode ?? null,
      listFolderId: c.listFolderId === null || c.listFolderId === undefined ? null : str(c.listFolderId),
      starred: c.starred === true,
      queueCount: queueCounts.get(c.id) ?? 0,
      busy: activity.some((a) => a.chatId === c.id && a.busy),
      waitingOnMe: activity.some((a) => a.chatId === c.id && a.waiting > 0),
      paused: Boolean(c.pausedAt),
      helper: c.helperOf !== null && c.helperOf !== undefined,
      updatedAt: Math.max(ms(c.activeAt ?? c.createdAt), ms(c.createdAt)),
    }));
  }

  /** A chat's plan limits (its AI's, on its account); null when it has none, 'late' when they take too long. */
  private async limitsOf(chat: Chat): Promise<PlanUsage | null | 'late'> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.run<PlanUsage | null>('providers:limits', {
          provider: chat.provider,
          accountId: (chat.provider === 'codex' ? chat.codexAccount : chat.claudeAccount) ?? null,
        }),
        new Promise<'late'>((done) => {
          timer = setTimeout(() => done('late'), PLAN_WAIT_MS);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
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
    const profileNames = names ?? (chat.profileId ? await this.profileNames() : new Map<string, string>());
    const me = m.author === 'affluent';
    const app = m.author === 'app';
    return {
      id: str(m.id),
      chatId: str(chatId),
      author: me ? ('me' as const) : app ? ('app' as const) : ('model' as const),
      name: me ? 'You' : app ? 'Nightport' : this.whoAnswers(chat, profileNames),
      profileId: me || app ? null : keyProfile(chat),
      // The phone shows a turn that broke off as one, with the way to go on.
      ...(app && m.kind === 'error' ? { kind: 'error' as const } : {}),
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

  /** Why a chat I archived, or whose project I removed, is closed to a phone. */
  private closed(chatId: number): string | null {
    const how = this.deps.putAway?.(chatId) ?? null;
    return how && PUT_AWAY[how];
  }

  /** Temporary chats that do not belong to a huddle (Ask Nightport, skill drafts) never reach a phone. */
  private isHiddenTemp(chatId: number): boolean {
    return (
      this.deps.isTemp?.(chatId) === true && this.deps.isHuddleChat !== undefined && !this.deps.isHuddleChat(chatId)
    );
  }

  /** Which project a huddle belongs to, from its lead chat or members (even when running in stand-in chats). */
  private async huddleProject(st: HuddleState): Promise<string | null> {
    const ids = new Set<number>([
      ...(st.chatId !== null && st.chatId !== undefined ? [st.chatId] : []),
      ...st.members,
      ...Object.values(st.runIn ?? {}),
    ]);
    for (const cid of ids) {
      try {
        const chat = await this.chatOf(cid);
        if (chat.projectId !== undefined && chat.projectId !== null) return str(chat.projectId);
      } catch {
        // Try the next member.
      }
    }
    return null;
  }

  /** Who took part in a huddle that is over: it doesn't change any more, so its chats are read once. */
  private readonly huddleWho = new Map<number, HuddleMember>();

  /**
   * Who takes part in a huddle: which chat, its AI and the name a card of its would have. One that can't be read, or
   * that no phone may know of, is left out, and the phone says how many there are instead of guessing.
   */
  private async huddleMembers(ids: readonly number[], over: boolean): Promise<HuddleMember[]> {
    let names: Map<string, string> | null = null;
    const out: HuddleMember[] = [];
    for (const cid of ids) {
      if (this.isHiddenTemp(cid)) continue;
      let who = over ? this.huddleWho.get(cid) : undefined;
      if (!who) {
        try {
          const chat = await this.chatOf(cid);
          if (chat.profileId) names ??= await this.profileNames().catch(() => new Map<string, string>());
          who = {
            chatId: str(cid),
            name: phoneLabel(this.whoAnswers(chat, names ?? new Map()), 60, os.homedir(), 'Model'),
            provider: chat.provider,
            profileId: keyProfile(chat),
          };
        } catch {
          continue;
        }
        if (over) this.huddleWho.set(cid, who);
      }
      out.push(who);
    }
    return out;
  }

  /**
   * The chat that leads each project, by the rule the desktop's sidebar goes by. Null where nobody does, and while it
   * can't be told: a phone then opens the project's list.
   */
  private async projectLeads(projects: readonly LedProject[]): Promise<Map<number, string>> {
    const leads = new Map<number, string>();
    const teams = await this.run<Team[]>('teams:list').catch(() => [] as Team[]);
    // Read only when a project needs it: it looks into every project.
    let studios: Promise<StudioStatus[]> | null = null;
    for (const p of projects) {
      if (p.general) continue;
      try {
        // Archived chats and those that are only there for a while are not in this list.
        const chats = await this.run<Chat[]>('chats:list', { projectId: p.id });
        const lead = await resolveLead(
          p,
          chats,
          teams,
          () => (studios ??= this.run<StudioStatus[]>('gameStudio:statuses').catch(() => [] as StudioStatus[])),
        );
        if (lead !== null) leads.set(p.id, str(lead));
      } catch {
        // This project's row opens its list.
      }
    }
    return leads;
  }

  /** Ends a huddle I stopped, as soon as it has stopped. Nobody answered yet, or it goes on again: nothing to write up. */
  private async sumUpOnceStopped(id: number, round: number): Promise<void> {
    try {
      for (let i = 0; i < STOPS_WITHIN_S * 4; i++) {
        const st = await this.run<HuddleState | null>('huddle:get', { id });
        if (!st || st.round < round) return;
        if (st.status !== 'running') {
          if (st.ready && st.stoppedByMe && !st.concluding) await this.run('huddle:finish', { id });
          return;
        }
        await new Promise((done) => setTimeout(done, 250));
      }
    } catch (e) {
      this.deps.log.warn('link_huddle_sum_up_failed', { id, error: String(e).slice(0, 200) });
    } finally {
      void this.watchHuddles(true);
    }
  }

  private async huddleSummaries() {
    const list = await this.run<{ id: number }[]>('huddle:list');
    const activity = await this.run<{ chatId: number; busy: boolean; waiting: number }[]>('chats:activity').catch(
      () => [] as { chatId: number; busy: boolean; waiting: number }[],
    );
    const waitingIds = new Set(activity.filter((a) => a.waiting > 0).map((a) => a.chatId));
    let names: Map<string, string> | null = null;
    const home = os.homedir();
    const out = [];
    for (const h of list) {
      const st = await this.run<HuddleState | null>('huddle:get', { id: h.id });
      if (!st) continue;
      const runIn = Object.values(st.runIn ?? {});
      const memberIds = runIn.length ? runIn : st.members;
      // Once it is over, what a chat of mine asks is its own again: only the guests' cards are still the huddle's.
      const going = st.status === 'running' || Boolean(st.concluding);
      const waiting: {
        chatId: string;
        name: string;
        provider: ProviderId;
        profileId: string | null;
        request: Record<string, unknown>;
      }[] = [];
      for (const cid of memberIds) {
        if (!waitingIds.has(cid) || !(going || this.deps.isTemp?.(cid))) continue;
        const open = await this.openNow(cid);
        const cards = (open.waiting ?? []).filter((r) => !this.resolvedRequests.has(String(r.requestId ?? '')));
        if (!cards.length) continue;
        let chat: Chat | null = null;
        try {
          chat = await this.chatOf(cid);
        } catch {
          chat = null;
        }
        let rawName = 'Model';
        if (chat) {
          if (chat.profileId) names ??= await this.profileNames().catch(() => new Map<string, string>());
          rawName = this.whoAnswers(chat, names ?? new Map());
        }
        const name = phoneLabel(rawName, 60, home, 'Model');
        for (const request of cards) {
          waiting.push({
            chatId: str(cid),
            name,
            provider: chat?.provider ?? 'api',
            profileId: chat ? keyProfile(chat) : null,
            request,
          });
        }
      }
      const projectId = await this.huddleProject(st);
      out.push({
        id: str(st.id),
        topic: st.topic,
        projectId,
        status: st.status === 'running' ? (st.paused ? ('paused' as const) : ('running' as const)) : ('ended' as const),
        chatIds: memberIds.map(str),
        members: await this.huddleMembers(memberIds, !going),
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
        waiting,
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
   * desktop's own guards (never a key, sign-in, .env, or escaping symlink), the phone's own rule for
   * names that may hold one (the same as for Changes), and never a disk path.
   */
  private async file(id: string, o: { preview: boolean; remote: boolean }): Promise<LinkFile> {
    const ref = this.fileRef(id);
    // In the words for a chat that isn't there.
    if (this.isHiddenTemp(ref.chatId)) throw new LinkError(404, 'not_found', 'That chat no longer exists.');
    const closed = this.closed(ref.chatId);
    if (closed) throw new LinkError(409, 'archived', closed);
    if (isPhoneSecretPath(ref.path))
      throw new LinkError(400, 'invalid', 'That file may hold a key or a sign-in, so Nightport keeps it closed.');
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
    // `clientId` is the phone's own id for what it sends: asked again after a lost answer, it gets the
    // first answer and nothing is done twice. `where` keeps ids of different calls apart.
    const once = async <T>(where: string, b: Record<string, unknown>, act: () => Promise<T>): Promise<T> => {
      if (b.clientId === undefined) return act();
      if (typeof b.clientId !== 'string' || !/^[\w-]{8,64}$/.test(b.clientId)) throw invalid();
      const key = `${where}:${b.clientId}`;
      const before = this.sentOnce.get(key);
      if (before) return before as Promise<T>;
      const now = act();
      this.sentOnce.set(key, now);
      if (this.sentOnce.size > 500) this.sentOnce.delete(this.sentOnce.keys().next().value!);
      // One that failed can be tried again.
      now.catch(() => this.sentOnce.delete(key));
      return now;
    };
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
    /** A chat a phone may know of: the PC's own scratch chats aren't there for it (LinkCore asks for every /chats/:id). */
    const known = (cid: number): number => {
      if (this.isHiddenTemp(cid)) throw new LinkError(404, 'not_found', 'That chat is no longer on your computer.');
      return cid;
    };
    /** The same for a chat a call names in its body: LinkCore only asks for the one in the address. */
    const open = (cid: number): number => {
      const why = this.closed(known(cid));
      if (why) throw new LinkError(409, 'archived', why);
      return cid;
    };
    /** A huddle writes in its chats: closed as soon as one of them is. Null: it is gone. */
    const openHuddle = async (hid: number): Promise<HuddleState | null> => {
      const st = await this.run<HuddleState | null>('huddle:get', { id: hid });
      if (st)
        for (const c of [st.chatId, ...st.members, ...Object.values(st.runIn ?? {})])
          if (typeof c === 'number') open(c);
      return st;
    };
    return {
      ...phoneLibrary((channel, input) => this.run(channel, input)),
      planEmpty: async () => ({
        value: (await this.run<{ whenPlanEmpty: 'ask' | 'wait' }>('settings:get')).whenPlanEmpty,
      }),
      setPlanEmpty: async (raw) => {
        const { value } = body(raw);
        if (value !== 'ask' && value !== 'wait') throw invalid();
        await this.run('settings:setWhenPlanEmpty', { value });
        return { value };
      },
      hidden: (chatId) => this.isHiddenTemp(num(chatId)),
      closed: (chatId) => this.closed(num(chatId)),
      hello: async () => ({
        pcName: this.pcName(),
        pcId: this.pcId(),
        appVersion: this.deps.appVersion,
        edition: this.deps.edition,
        contracts: { profiles: 1, events: 1, pairing: 1, relay: 1, link: LINK_API_VERSION },
        // A send with the same `clientId` is taken once.
        sendOnce: true,
        // So is a broadcast, a new chat, a new huddle and what is said in one.
        actOnce: true,
        // A no may come with its reason (`message`), which the model gets with it.
        denyReason: true,
        // Capabilities for newer phone apps (older phones ignore unknown keys;
        // newer phones check these so older PCs keep working cleanly).
        projectPinned: true,
        changes: true,
        queueReorder: true,
        skills: true,
        accountUsage: true,
        guestApprovals: true,
        huddleProviders: true,
        huddleProject: true,
        taskPlan: true,
        // Since 2.0: rename, archive and delete a chat, why one stopped and waiting for its plan; keeping its
        // changes; and a stricter permission mode.
        chatActions: true,
        keepChanges: true,
        // The points of a chat and going back to one (`chats/:id/undo`).
        undo: true,
        stricterMode: true,
        switchAi: true,
        // Since 2.0: a chat with no project, the guides, what the AIs remember, how far a team is, and what
        // happens when a plan runs out.
        noProject: true,
        guides: true,
        memory: true,
        teams: true,
        planEmpty: true,
        // A huddle that is still going can be stopped and written up in one go (`huddles/:id/finish`).
        huddleStop: true,
        // Whether the desktop's Recording mode is on, so the phone masks the same way. Never its salt.
        recording: await this.run<{ on?: boolean }>('recording:get')
          .then((r) => r?.on === true)
          .catch(() => false),
      }),
      projects: async () => {
        const rawPinned = this.deps.settings.getSetting<unknown>(PINNED_PROJECTS_KEY, []);
        const fallbackPinned = new Set(
          Array.isArray(rawPinned) ? rawPinned.filter((n): n is number => typeof n === 'number') : [],
        );
        const list = await this.run<LedProject[]>('projects:list');
        const leads = await this.projectLeads(list);
        return list.map((p) => ({
          id: str(p.id),
          name: p.name,
          pinned: typeof p.pinned === 'boolean' ? p.pinned : fallbackPinned.has(p.id),
          leadChatId: leads.get(p.id) ?? null,
          ...(p.general ? { general: true } : {}),
        }));
      },
      pinProject: async (projectId, raw) => {
        const b = body(raw);
        if (typeof b.pinned !== 'boolean') throw invalid();
        const pid = num(projectId);
        const updated = await this.run<{ id: number; name: string; pinned?: boolean }>('projects:setPinned', {
          id: pid,
          pinned: b.pinned,
        });
        return { id: str(updated.id), name: updated.name, pinned: updated.pinned === true };
      },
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
        const providers: Record<string, PhoneModel[]> = {};
        for (const p of ['claude', 'codex', 'gemini', 'ollama', 'claude-api'] as const) {
          try {
            const list = await this.run<(Partial<ModelOption> & { id?: string; name?: string })[]>('providers:models', {
              provider: p,
            });
            providers[p] = (list ?? [])
              .map((m): PhoneModel | null => {
                const mid = (m.id ?? m.value ?? '').trim();
                const label = (m.displayName ?? m.name ?? mid).trim();
                if (!mid) return null;
                return {
                  id: mid,
                  name: label || mid,
                  efforts: m.efforts ?? [],
                  ultra: m.ultra === true,
                  isDefault: m.isDefault === true,
                  resolvedModel: m.resolvedModel ?? null,
                };
              })
              .filter((x): x is PhoneModel => x !== null)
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
      usage: async (chatId) => {
        const { chat, session, usage } = await this.run<ChatSnapshot>('chats:snapshot', {
          chatId: num(chatId),
          tail: 1,
        });
        const answer = await this.limitsOf(chat);
        const limits = answer === 'late' ? null : answer;
        return {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          contextUsed: usage.contextUsed,
          contextMax: usage.contextMax,
          cost: costWords(chat.provider, usage, session.credential, 'your computer'),
          // What the chat runs on when it names no model itself.
          model: session.model,
          // Not in yet is not the same as none: the phone keeps what it had, and asks again.
          planPending: answer === 'late',
          plan: limits?.available
            ? {
                name: limits.plan ? planWord(limits.plan) : null,
                windows: limits.windows.slice(0, 12).map((w) => ({
                  id: w.id,
                  title: windowTitle(w, chat.provider),
                  short: windowShort(w),
                  usedPercent: w.usedPercent,
                  resetsAt: w.resetsAt,
                })),
              }
            : null,
        };
      },
      tasks: (chatId) => this.tasksAsked(num(chatId)),
      taskDetail: async (chatId, taskId) => {
        if (!TASK_ID.test(taskId)) throw invalid();
        const t = await this.run<TaskDetail | null>('tasks:detail', { chatId: num(chatId), taskId });
        if (!t) throw new LinkError(404, 'not_found', 'Your computer has nothing more on that task.');
        const line = (s: string | null) => (s ? phoneText(s, TASK_LINE, os.homedir()) : null);
        const long = (s: string | null) => (s ? phoneText(s, TASK_TEXT, os.homedir()) : null);
        const agents = agentsToSend(t.agents);
        return {
          now: Date.now(),
          ...phoneTask({ ...t, agents: null }),
          endedAt: t.endedAt,
          outcome: t.outcome,
          asked: long(t.asked),
          command: long(t.command),
          steps: t.steps.map((s) => ({ at: s.at, text: line(s.text) })),
          agents: agents.map((a) => ({
            ...a,
            label: line(a.label),
            phase: line(a.phase),
            doing: line(a.doing),
            asked: long(a.asked),
            result: long(a.result),
          })),
          agentsLeftOut: t.agents.length - agents.length,
          result: long(t.result),
        };
      },
      taskStop: async (chatId, raw) => {
        const { taskId } = body(raw);
        if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw invalid();
        const cid = num(chatId);
        await this.run('tasks:stop', { chatId: cid, taskId });
        return this.tasksAsked(cid);
      },
      setOptions: async (chatId, raw) => {
        const b = body(raw);
        // Security: phones may switch model, effort, Ultra or profile, and make a chat stricter. Never looser.
        if (b.allowEdits !== undefined) throw invalid('Permission mode can only be changed on your computer.');
        const cid = num(chatId);
        if (b.permissionMode !== undefined) {
          const chat = await this.chatOf(cid);
          const to = b.permissionMode;
          // Claude asks on "default". ChatGPT doesn't, so for it that would be more than looking only.
          const stricter =
            to === 'plan'
              ? chat.provider === 'claude' || chat.provider === 'codex'
              : to === 'default' && (chat.permissionMode !== 'plan' || chat.provider === 'claude');
          if (!stricter || Object.keys(b).length !== 1)
            throw invalid(
              'A phone can only make a chat ask more often. For anything else, change it on your computer.',
            );
          const set = await this.run<Chat>('chats:setOptions', { chatId: cid, permissionMode: to });
          return (await this.summaries([set]))[0]!;
        }
        let updated: Chat | null = null;
        if (typeof b.profileId === 'string') {
          if (!b.profileId.trim() || b.profileId.length > 80) throw invalid();
          updated = await this.run<Chat>('chats:setProfile', { id: cid, profileId: b.profileId });
        } else {
          const opts: { chatId: number; model?: string | null; effort?: EffortLevel | null; ultra?: boolean } = {
            chatId: cid,
          };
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
          if (b.ultra !== undefined) {
            if (typeof b.ultra !== 'boolean') throw invalid();
            opts.ultra = b.ultra;
            hasAny = true;
          }
          if (!hasAny) throw invalid('Pick a model, effort, or profile to change.');
          updated = await this.run<Chat>('chats:setOptions', opts);
        }
        // The chat's own `chat` event tells the other phones (chatEvent).
        return (await this.summaries([updated]))[0]!;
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
        return (await this.summaries([updated]))[0]!;
      },
      trouble: async (chatId) =>
        troubleShape(await this.run<ChatTrouble | null>('chats:trouble', { chatId: num(chatId) })),
      waitForPlan: async (chatId) =>
        troubleShape(await this.run<ChatTrouble | null>('chats:waitForPlan', { chatId: num(chatId) })),
      rename: async (chatId, raw) => {
        const title = text(body(raw).title, 120).trim();
        return (await this.summaries([await this.run<Chat>('chats:rename', { id: num(chatId), title })]))[0]!;
      },
      switchAi: async (chatId, raw) => {
        const b = body(raw);
        const byProfile = typeof b.profileId === 'string' && b.provider === undefined;
        const to = byProfile ? 'api' : SWITCH_TO.find((p) => p === b.provider);
        if (!to || (!byProfile && b.profileId !== undefined)) throw invalid();
        const cid = num(chatId);
        const was = await this.chatOf(cid);
        // A phone can only make a chat ask more, at home and away. chats:switchTo holds the chat to it in the same
        // step, by what the chat is set to right then.
        if (modeFromPhone(was, to) === null) throw invalid(NOT_FROM_PHONE);
        const next = await this.run<Chat>('chats:switchTo', {
          chatId: cid,
          provider: to,
          ...(byProfile ? { profileId: b.profileId } : {}),
        });
        return (await this.summaries([next]))[0]!;
      },
      archive: async (chatId, raw) => this.putAway('chats:archive', num(chatId), body(raw).sure === true),
      deleteChat: async (chatId, raw) => this.putAway('chats:deleteForever', num(chatId), body(raw).sure === true),
      keepChanges: async (chatId, raw) => {
        const b = body(raw);
        const message = text(b.message, 2000);
        const seen = b.files;
        if (!Array.isArray(seen) || !seen.length || seen.length > 200 || !seen.every((x) => typeof x === 'string'))
          throw invalid('Say which files you saw.');
        if (typeof b.seen !== 'string' || !b.seen) throw invalid('Say which state of them you saw.');
        const cid = num(chatId);
        const now = await this.run<PhoneChanges>('git:phoneChanges', { chatId: cid });
        if (now.hiddenCount > 0)
          throw new LinkError(
            403,
            'forbidden',
            'A file that may hold a key or a sign-in changed too. Look at it and keep these changes on your computer.',
          );
        const there = new Set(now.files.map((f) => f.path.replace(/\\/g, '/')));
        // All or nothing of what the phone showed: never a file nobody looked at.
        if (
          now.seen !== b.seen ||
          now.total !== there.size ||
          there.size !== seen.length ||
          seen.some((f) => !there.has(f as string))
        )
          throw new LinkError(409, 'changed', 'These files changed meanwhile. Look at them again first.');
        await this.run('git:commit', { chatId: cid, message, all: true });
        return { kept: there.size };
      },
      undoList: async (chatId) => this.run<PhoneUndoList>('undo:phoneList', { chatId: num(chatId) }),
      undoPlan: async (chatId, turn) =>
        this.run<PhoneUndoPlan>('undo:phonePlan', { chatId: num(chatId), turn: num(turn) }),
      undo: async (chatId, raw) => {
        const b = body(raw);
        const how = UNDO_HOW.find((h) => h === b.how);
        // Without an id of its own, a request that is sent again after a lost answer would undo twice.
        if (!how || typeof b.turn !== 'number' || b.clientId === undefined) throw invalid();
        const cid = num(chatId);
        return once(`undo:${cid}`, b, async () => {
          const done = await this.run<PhoneUndoDone | null>('undo:phoneUndo', {
            chatId: cid,
            how,
            turn: b.turn,
            seen: b.seen,
            also: b.also ?? [],
          });
          if (!done) throw new LinkError(409, 'changed', 'These files changed meanwhile. Look at them again first.');
          return done;
        });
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
          toChatId: open(num(b.toChatId)),
        });
        return { queued: r.queued === true, queue: await this.queueOf(cid) };
      },
      queueSendNext: async (chatId) => {
        const cid = num(chatId);
        await this.run('chats:queueSendNext', { chatId: cid });
        return this.queueOf(cid);
      },
      queueReorder: async (chatId, raw) => {
        const b = body(raw);
        const order = ids(b.ids, 200);
        if (!order.length || new Set(order).size !== order.length)
          throw invalid('Give a unique list of queued message ids.');
        const cid = num(chatId);
        await this.run('chats:queueReorder', { chatId: cid, ids: order });
        return this.queueOf(cid);
      },
      changes: async (chatId) => {
        const home = os.homedir();
        try {
          const res = await this.run<PhoneChanges>('git:phoneChanges', { chatId: num(chatId) });
          let hiddenCount = res.hiddenCount;
          const safeFiles = [];
          for (const f of res.files) {
            const rel = f.path.replace(/\\/g, '/');
            const orig = f.origPath ? f.origPath.replace(/\\/g, '/') : null;
            if (isPhoneSecretPath(rel) || (orig !== null && isPhoneSecretPath(orig))) {
              hiddenCount++;
              continue;
            }
            safeFiles.push({
              path: rel,
              name: f.name || rel.split('/').pop() || rel,
              kind: f.kind,
              added: typeof f.added === 'number' ? f.added : null,
              removed: typeof f.removed === 'number' ? f.removed : null,
              ...(orig ? { origPath: orig } : {}),
            });
          }
          const total = res.total - (res.files.length - safeFiles.length);
          return {
            branch: res.branch ? phoneText(res.branch, 120, home) : null,
            base: res.base ? phoneText(res.base, 120, home) : null,
            ahead: res.ahead ?? 0,
            behind: res.behind ?? 0,
            isWorktree: res.isWorktree === true,
            files: safeFiles,
            total,
            truncated: total > safeFiles.length,
            hiddenCount,
            ...(res.filtersOff?.length
              ? { filtersOff: res.filtersOff.slice(0, 5).map((name) => phoneText(name, 40, home)) }
              : {}),
            seen: res.seen,
          };
        } catch (e) {
          if (e instanceof LinkError && e.status === 404) throw e;
          const note = e instanceof LinkError ? e.message : 'Changes are not available for this chat.';
          return {
            branch: null,
            base: null,
            ahead: 0,
            behind: 0,
            isWorktree: false,
            files: [],
            total: 0,
            truncated: false,
            hiddenCount: 0,
            note: phoneSafe(note, 'Changes are not available for this chat.'),
          };
        }
      },
      changeDiff: async (chatId, rawPath) => {
        const clean = rawPath.trim();
        // oxlint-disable-next-line no-control-regex -- control characters are refused explicitly
        if (
          !clean ||
          clean.length > 600 ||
          /[\u0000-\u001f\u007f]/.test(clean) ||
          clean.startsWith('/') ||
          clean.includes('\\') ||
          clean.includes(':') ||
          clean.split('/').some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')
        )
          throw invalid('Say which changed file to view.');
        if (isPhoneSecretPath(clean))
          throw new LinkError(403, 'forbidden', 'Files that may hold keys or sign-ins stay on your computer.');
        let diff: FileDiff;
        try {
          diff = await this.run<FileDiff>('git:phoneDiff', { chatId: num(chatId), path: clean });
        } catch (e) {
          if (e instanceof LinkError && /keys or sign-ins|keeps it closed/i.test(e.message))
            throw new LinkError(403, 'forbidden', 'Files that may hold keys or sign-ins stay on your computer.');
          throw e;
        }
        const cleaned =
          diff.binary || diff.tooLarge
            ? { text: '', truncated: diff.tooLarge, lineCount: 0, cleaned: false }
            : phoneDiff(diff.diff, os.homedir());
        return {
          path: clean,
          diff: cleaned.text,
          binary: diff.binary === true,
          truncated: diff.tooLarge === true || cleaned.truncated,
          untracked: diff.untracked === true,
          lineCount: cleaned.lineCount,
          // Paths or keys were taken out: the phone says so.
          cleaned: cleaned.cleaned,
        };
      },
      skills: async () => {
        const home = os.homedir();
        const report = await this.run<SkillsReport>('skills:list');
        return (
          (report.cards ?? [])
            // The phone's list is about no project: one that only some projects have stays out of it.
            .filter((s) => s.mode !== 'off' && !s.projects && SKILL_ID.test(s.name))
            .slice(0, 150)
            .map((s) => ({
              name: s.name,
              title: phoneLabel(s.title || s.name, 120, home, s.name),
              description: phoneLabel(s.does || s.description || '', 300, home),
              group: phoneLabel(s.group || '', 40, home),
              mode: s.mode,
              uses: s.uses ?? 0,
            }))
        );
      },
      accountUsage: async (refresh) => {
        const home = os.homedir();
        let listed: ProviderAccountInfo[] = [];
        try {
          listed = await this.run<ProviderAccountInfo[]>('accounts:list', { status: false });
        } catch {
          listed = [
            {
              id: 'default',
              provider: 'claude',
              name: 'Default',
              builtIn: true,
              forNewChats: true,
              isHelper: false,
              folder: null,
            },
            {
              id: 'default',
              provider: 'codex',
              name: 'Default',
              builtIn: true,
              forNewChats: true,
              isHelper: false,
              folder: null,
            },
          ];
        }
        const counts = new Map<string, number>();
        for (const a of listed) counts.set(a.provider, (counts.get(a.provider) ?? 0) + 1);
        const queryLimits = async (
          provider: ProviderId,
          accountId: string | null,
        ): Promise<PlanUsage | null | 'late'> => {
          let timer: NodeJS.Timeout | undefined;
          try {
            return await Promise.race([
              this.run<PlanUsage | null>('providers:limits', { provider, accountId, refresh }),
              new Promise<'late'>((done) => {
                timer = setTimeout(() => done('late'), PLAN_WAIT_MS);
              }),
            ]);
          } catch {
            return null;
          } finally {
            clearTimeout(timer);
          }
        };
        const rows = await Promise.all([
          ...listed.map(async (a) => {
            const answer = await queryLimits(a.provider, a.builtIn ? null : a.id);
            const limits = answer === 'late' ? null : answer;
            const many = (counts.get(a.provider) ?? 0) > 1;
            const label = many || !a.builtIn ? phoneLabel(a.name, 60, home, 'Account') : '';
            return {
              id: `${a.provider}:${createHash('sha256').update(`${a.provider}:${a.id}`).digest('hex').slice(0, 12)}`,
              provider: a.provider,
              providerName: PROVIDER_NAMES[a.provider],
              name: label,
              forNewChats: a.forNewChats === true,
              pending: answer === 'late',
              available: Boolean(limits?.available),
              plan: limits?.plan ? planWord(limits.plan) : null,
              windows: limits?.available
                ? limits.windows.slice(0, 12).map((w) => ({
                    id: w.id,
                    title: windowTitle(w, a.provider),
                    short: windowShort(w),
                    usedPercent: w.usedPercent,
                    resetsAt: w.resetsAt,
                  }))
                : [],
              note:
                !limits?.available && limits?.note
                  ? phoneSafe(limits.note, 'Plan usage is not available right now.')
                  : null,
              checkedAt: limits?.checkedAt ?? Date.now(),
            };
          }),
          (async () => {
            const answer = await queryLimits('gemini', null);
            const limits = answer === 'late' ? null : answer;
            if (!limits?.available && answer !== 'late') return null;
            return {
              id: 'gemini:default',
              provider: 'gemini' as const,
              providerName: PROVIDER_NAMES.gemini,
              name: '',
              forNewChats: true,
              pending: answer === 'late',
              available: Boolean(limits?.available),
              plan: limits?.plan ? planWord(limits.plan) : null,
              windows: limits?.available
                ? limits.windows.slice(0, 12).map((w) => ({
                    id: w.id,
                    title: windowTitle(w, 'gemini'),
                    short: windowShort(w),
                    usedPercent: w.usedPercent,
                    resetsAt: w.resetsAt,
                  }))
                : [],
              note:
                !limits?.available && limits?.note
                  ? phoneSafe(limits.note, 'Plan usage is not available right now.')
                  : null,
              checkedAt: limits?.checkedAt ?? Date.now(),
            };
          })(),
        ]);
        return { checkedAt: Date.now(), accounts: rows.filter((r) => r !== null) };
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
        const names = page.chat.profileId ? await this.profileNames() : new Map<string, string>();
        const messages = [];
        for (const m of page.messages) messages.push(await this.messageOf(num(chatId), m, names, page.chat));
        const queue = await this.queueOf(num(chatId));
        if (before !== null) return { messages, more: page.more, queue };
        return { messages, more: page.more, queue, ...(await this.openNow(num(chatId))) };
      },
      send: async (chatId, raw) => {
        const b = body(raw);
        return once(chatId, b, async () => {
          const r = await this.run<{ chatId: number; queued?: number }>('chats:send', {
            chatId: num(chatId),
            text: text(b.text, 20_000),
            attachmentIds: ids(b.attachmentIds, 10),
          });
          return { chatId: str(r.chatId), queued: r.queued !== undefined };
        });
      },
      stop: async (chatId) => this.run('chats:interrupt', { chatId: num(chatId) }).then(() => null),
      permission: async (chatId, raw) => {
        const b = body(raw);
        if (typeof b.requestId !== 'string' || typeof b.allow !== 'boolean') throw invalid();
        if (b.message !== undefined && (typeof b.message !== 'string' || b.message.length > 2000)) throw invalid();
        const cid = num(chatId);
        // A yes only to what the phone could show whole (phonePermission). A no is always taken.
        if (b.allow && (await this.openNow(cid)).waiting?.some((r) => r.requestId === b.requestId && r.answerOnPc))
          throw new LinkError(403, 'forbidden', TOO_LONG_FOR_A_PHONE);
        // Only a no has a reason: with a yes it would be words nobody reads.
        const why = !b.allow && typeof b.message === 'string' ? b.message.trim() : '';
        await this.run('chats:answerPermission', {
          chatId: cid,
          requestId: b.requestId,
          allow: b.allow,
          ...(why ? { message: why } : {}),
        });
        return null;
      },
      createChat: async (raw) => {
        const b = body(raw);
        return once('chats', b, async () => {
          // Null: no project, by the window's own place for that.
          if (b.projectId !== null && (typeof b.projectId !== 'string' || !/^\d{1,15}$/.test(b.projectId)))
            throw invalid();
          // A model-profile chat, or one of the PC's own (a Claude, Codex or Gemini chat): one of the two.
          const byProfile = typeof b.profileId === 'string';
          const byProvider =
            typeof b.provider === 'string' && (PHONE_PROVIDERS as readonly unknown[]).includes(b.provider);
          if (byProfile === byProvider || (b.provider !== undefined && !byProvider)) throw invalid();
          const projectId =
            b.projectId === null ? (await this.run<{ id: number }>('projects:general')).id : num(b.projectId as string);
          let chat = await this.run<Chat>('chats:create', {
            projectId,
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
        });
      },
      upload: async (chatId, name, mime, data) => {
        const a = await this.run<{ id: number; name: string; mime: string; size?: number }>('attachments:addData', {
          chatId: known(num(chatId)),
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
            entries: res.entries
              .filter((e) => !isPhoneSecretPath(e.rel))
              .map((e) =>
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
          .filter((f) => !isPhoneSecretPath(f.path))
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
        return once('broadcast', b, async () => {
          const chatIds = ids(b.chatIds, BROADCAST_CHATS).map(known);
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
        });
      },
      huddles: () => this.huddleSummaries(),
      huddleSay: async (id, raw) => {
        const b = body(raw);
        return once(`say:${id}`, b, async () => {
          const input = { id: num(id), text: text(b.text, 20_000) };
          const st = await openHuddle(input.id);
          // Its rounds are over: what I write keeps it going, as in its room on the PC.
          await this.run(st && st.status !== 'running' ? 'huddle:continue' : 'huddle:say', input);
          return null;
        });
      },
      huddleFinish: async (id) => {
        const input = { id: num(id) };
        const st = await openHuddle(input.id);
        if (st?.status !== 'running') {
          await this.run('huddle:finish', input);
          return null;
        }
        // "Stop and sum up" in the middle of it: who still writes is stopped first, and that can take a while.
        await this.run('huddle:stop', input);
        void this.sumUpOnceStopped(input.id, st.round);
        return null;
      },
      startHuddle: async (chatId, raw) => {
        const b = body(raw);
        return once(`huddle:${chatId}`, b, async () => {
          if (b.providers !== undefined && !Array.isArray(b.providers))
            throw invalid('Pick Claude, ChatGPT or Gemini to join.');
          if (b.profileIds !== undefined && !Array.isArray(b.profileIds))
            throw invalid('Pick 1 to 7 models or profiles to join.');
          const providers = (b.providers ?? []) as unknown[];
          const profileIds = (b.profileIds ?? []) as unknown[];
          if (!providers.every((p) => typeof p === 'string' && (PHONE_PROVIDERS as readonly unknown[]).includes(p)))
            throw invalid('Pick Claude, ChatGPT or Gemini to join.');
          if (!profileIds.every((p) => typeof p === 'string' && p.trim().length > 0))
            throw invalid('Pick valid model profiles to join.');
          const total = providers.length + profileIds.length;
          if (total < 1 || total > 7) throw invalid('Pick 1 to 7 models or profiles to join.');
          if (b.mode !== undefined && b.mode !== 'talk' && b.mode !== 'plan') throw invalid();
          const extras = [
            ...(providers as ('claude' | 'codex' | 'gemini')[]).map((provider) => ({ provider, claudeAccount: null })),
            ...(profileIds as string[]).map((profileId) => ({ provider: 'api' as const, profileId })),
          ];
          const st = await this.run<HuddleState>('huddle:startChat', {
            chatId: num(chatId),
            topic: text(b.topic, 20_000),
            extras,
            ...(b.mode !== undefined ? { mode: b.mode } : {}),
          });
          const runIn = Object.values(st.runIn ?? {});
          const projectId = await this.huddleProject(st);
          const memberIds = runIn.length ? runIn : st.members;
          void this.watchHuddles(true);
          return {
            id: str(st.id),
            topic: st.topic,
            projectId,
            status: 'running',
            chatIds: memberIds.map(str),
            members: await this.huddleMembers(memberIds, false),
            round: st.round,
            startedAt: st.startedAt,
            ending: null,
            writing: false,
            stopped: false,
            waiting: [],
          };
        });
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
