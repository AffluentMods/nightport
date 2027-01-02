// My browser for my chats: the link's lifecycle (on, off, pairing), the tools' calls, and the
// card rule for acting on a page. The extension's own files are written into Nightport's data
// folder to load unpacked (./extension, bundled into the app as text).
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserActDecision, BrowserApi, BrowserLayerDeps, BrowserPopupHooks } from '../edition-layer';
import type { ResolvedMcpServer } from '../mcp/servers';
import { clickAsks } from '../shared/risk';
import type { BrowserStatus } from '../shared/types';
import { BrowserBridge } from './bridge';
import { EXTENSION_FILES } from './extension-files';
import {
  ACT_TOOLS,
  UPLOAD_MIB,
  UPLOAD_FILES,
  BROWSER_SERVER,
  LOOK_TOOLS,
  EXTENSION_ID,
  actAllowed,
  cleanSite,
  guarded,
  isBrowserGated,
  openableUrl,
  pairingCode,
  siteOf,
  type BrowserResult,
  type BrowserTool,
} from './protocol';
import { PopupRequests } from './popup-requests';
import { mcpHandler, toContent } from './tools';

export const BROWSER_ENABLED_KEY = 'browserEnabled';
export const BROWSER_SITES_KEY = 'browserAllowedSites';

const BUNDLED_EXTENSION_VERSION: string = (() => {
  try {
    const parsed = JSON.parse(String(EXTENSION_FILES['manifest.json'] ?? '{}')) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '';
  } catch {
    return '';
  }
})();

/** What Nightport last saw of a tab: its address and title, and what each [n] was. */
interface TabSeen {
  url: string;
  title: string;
  /** The page as loaded: its numbers hold until another one loads. */
  doc: string;
  refs: Record<string, string>;
  /** For numbers in a page embedded in this one: that page's address. */
  frames: Record<string, string>;
}

/** The files of one upload, together: what a form takes, and what fits through the link. */
export const UPLOAD_MAX = UPLOAD_MIB * 1024 * 1024;
/** A big file takes longer than a click. */
const UPLOAD_MS = 120_000;
const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  zip: 'application/zip',
  json: 'application/json',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
};
const mimeOf = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
const kb = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KiB` : `${(n / 1048576).toFixed(1)} MiB`;

/** A path on the card: a long one loses its middle, never its name, so no file goes unseen. */
const shownPath = (p: string) => (p.length > 300 ? `${p.slice(0, 40)} ... ${p.slice(-255)}` : p);

/** What a step was approved for: the page, the element, and where a drag ends. */
interface Approved {
  page: string;
  url: string;
  label?: string;
  to?: string;
  at: number;
}

export class BrowserService implements BrowserApi {
  private bridge: BrowserBridge | null = null;
  private readonly tabs = new Map<number, TabSeen>();
  /** Snapshot bound when `act()` produced a card, so a later read cannot silently retarget an approved act. */
  private readonly approvedActs = new Map<string, Approved[]>();

  private readonly popup = new PopupRequests({
    sites: () => this.sites(),
    setSites: (sites) => void this.setAllowedSites(sites),
  });

  constructor(
    private readonly d: BrowserLayerDeps,
    private readonly ports?: readonly number[],
  ) {}

  setPopup(hooks: BrowserPopupHooks): void {
    this.popup.hooks = hooks;
  }

  private enabled(): boolean {
    return this.d.getSetting<boolean>(BROWSER_ENABLED_KEY, false) === true;
  }

  private sites(): string[] {
    const raw = this.d.getSetting<unknown>(BROWSER_SITES_KEY, []);
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
  }

  private token(): string {
    let t = this.d.getSecret();
    if (!t) {
      t = randomBytes(32).toString('base64url');
      this.d.setSecret(t);
    }
    return t;
  }

  /** Starts the link if it's on (at launch, and when turned on). */
  async start(): Promise<void> {
    if (!this.enabled() || this.bridge) return;
    // Keep the unpacked extension folder on disk synced with the bundled version on every start.
    try {
      this.extensionFolder();
    } catch {
      // Best-effort sync; Settings -> Show in folder will retry if disk is unavailable.
    }
    const bridge = new BrowserBridge({
      token: () => this.token(),
      ports: this.ports,
      extension: BUNDLED_EXTENSION_VERSION,
      mcp: mcpHandler(this.d.version, (name, args) => this.call(name, args)),
      popup: (name, body) => this.popup.handle(name, body),
      log: (event, data) => this.d.log.warn(event, data),
    });
    await bridge.start();
    this.bridge = bridge;
    this.d.log.info('browser_link_started', { port: bridge.port });
    const own = this.server();
    if (own) this.d.announce?.(own);
  }

  status(): BrowserStatus {
    const s = this.bridge?.status();
    return {
      enabled: this.enabled(),
      connected: s?.connected ?? false,
      lastSeen: s?.lastSeen ?? 0,
      agent: s?.agent ?? '',
      port: this.bridge?.port ?? 0,
      allowedSites: this.sites(),
      extensionId: EXTENSION_ID,
      extensionVersion: s?.extensionVersion ?? '',
      bundledVersion: BUNDLED_EXTENSION_VERSION,
    };
  }

  async setEnabled(on: boolean): Promise<BrowserStatus> {
    this.d.setSetting(BROWSER_ENABLED_KEY, on);
    if (on) await this.start();
    else await this.stop();
    this.d.log.info('browser_link_set', { on });
    return this.status();
  }

  pairingCode(): string {
    if (!this.bridge) throw new Error('Turn on "Let chats use my browser" first.');
    return pairingCode(this.bridge.port, this.token());
  }

  async resetPairing(): Promise<BrowserStatus> {
    this.d.setSecret(randomBytes(32).toString('base64url'));
    this.bridge?.release();
    this.d.log.info('browser_pairing_reset');
    return this.status();
  }

  setAllowedSites(sites: string[]): BrowserStatus {
    const clean = [...new Set(sites.map(cleanSite).filter((s): s is string => s !== null))].slice(0, 100);
    this.d.setSetting(BROWSER_SITES_KEY, clean);
    return this.status();
  }

  allowSite(site: string): BrowserStatus {
    const cleaned = cleanSite(site);
    if (!cleaned) return this.status();
    return this.setAllowedSites([...this.sites(), cleaned]);
  }

  extensionFolder(): string {
    const dir = path.join(this.d.dataDir, 'browser-extension');
    mkdirSync(dir, { recursive: true });
    for (const [name, data] of Object.entries(EXTENSION_FILES)) writeFileSync(path.join(dir, name), data);
    return dir;
  }

  server(): ResolvedMcpServer | null {
    if (!this.bridge || !this.enabled()) return null;
    return {
      name: BROWSER_SERVER,
      transport: 'http',
      command: null,
      args: [],
      url: `http://127.0.0.1:${this.bridge.port}/mcp`,
      env: {},
      headers: { Authorization: `Bearer ${this.bridge.mcpKey}` },
      // Its reading tools are labelled read-only: no card for them.
      trustReadOnly: true,
      projectIds: null,
    };
  }

  /** The tab a step names. One that names none is refused (tools.ts), as it could be another chat's. */
  private tabOf(input: unknown): number | null {
    const t = input && typeof input === 'object' ? (input as { tab?: unknown }).tab : undefined;
    return typeof t === 'number' ? t : null;
  }

  act(tool: string, input: unknown): BrowserActDecision | null {
    if (!isBrowserGated(tool)) return null;
    const name = tool.slice('mcp__browser__'.length) as BrowserTool;
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const always = ' Mail, money, sign-in, account and settings pages always ask.';
    if (name === 'open') {
      const url = typeof i.url === 'string' ? openableUrl(i.url) : null;
      const site = url ? (siteOf(url) ?? url) : String(i.url);
      const isGuarded = !url || guarded(url);
      const clean = !isGuarded && url ? cleanSite(url) : null;
      return {
        allowed: Boolean(url && actAllowed(url, this.sites())),
        description: `Open ${url ?? String(i.url)} in your browser${url && guarded(url) ? `.${always}` : `. ${site} isn't on your list of sites, so it asks.`}`,
        ...(clean ? { site: clean } : {}),
        guarded: isGuarded,
      };
    }
    const tab = this.tabOf(input);
    const seen = tab === null ? undefined : this.tabs.get(tab);
    const site = seen ? (siteOf(seen.url) ?? seen.url) : "a page Nightport hasn't seen";
    const where = seen ? ` on ${site}${seen.title ? ` ("${seen.title.slice(0, 80)}")` : ''}` : ` on ${site}`;
    const named = (ref: unknown) =>
      seen && typeof ref === 'number' ? (seen.refs[String(ref)] ?? `[${ref}]`) : `[${String(ref)}]`;
    if ((LOOK_TOOLS as readonly string[]).includes(name)) {
      // Looking is free, except at a page where what's on screen is mail, money or a sign-in.
      const look = {
        read: 'Read the page',
        find: 'Look for something on the page',
        screenshot: 'Take a picture of the page',
        scroll: 'Scroll the page',
        hover: `Point at ${named(i.ref)}`,
        wait: 'Wait for the page',
        back: 'Go back',
        forward: 'Go forward',
        reload: 'Load the page again',
      }[name as (typeof LOOK_TOOLS)[number]];
      // A tab it hasn't seen may show anything, so it counts as one of those.
      const isGuarded = tab !== null && (!seen || guarded(seen.url));
      return {
        // With no tab named nothing will be looked at, so there is nothing to ask.
        allowed: tab === null || Boolean(seen && !guarded(seen.url)),
        description: `${look}${where}, in your browser.${seen && isGuarded ? always : ''}`,
        guarded: isGuarded,
      };
    }
    const frame = seen && typeof i.ref === 'number' ? seen.frames[String(i.ref)] : undefined;
    let discard: (() => void) | undefined;
    if (seen && tab !== null) {
      const key = this.actKey(tab, name, i);
      const list = this.approvedActs.get(key) ?? [];
      const snapshot = { ...this.targetOf(seen, i), at: Date.now() };
      list.push(snapshot);
      discard = () => {
        const index = list.indexOf(snapshot);
        if (index >= 0) list.splice(index, 1);
        if (!list.length && this.approvedActs.get(key) === list) this.approvedActs.delete(key);
      };
      if (list.length > 8) list.shift();
      this.approvedActs.set(key, list);
    }
    const quoted = (v: unknown) => JSON.stringify(String(v ?? '').slice(0, 200));
    const files = Array.isArray(i.files) ? i.files.map(String) : [];
    const step = {
      click: `${i.double === true ? 'Double-click' : i.button === 'right' ? 'Right-click' : 'Click'} ${named(i.ref)}`,
      tick: `${i.on === false ? 'Untick' : 'Tick'} ${named(i.ref)}`,
      select: `Select ${quoted(i.option)} in ${named(i.ref)}`,
      type: `Type ${quoted(i.text)} into ${named(i.ref)}${i.submit === true ? ' and press Enter to send it' : ''}`,
      press_key: `Press ${[...(Array.isArray(i.modifiers) ? i.modifiers.map(String) : []), String(i.key)].join('+')}${typeof i.ref === 'number' ? ` in ${named(i.ref)}` : ''}`,
      drag: `Drag ${named(i.ref)} ${typeof i.to === 'number' ? `to ${named(i.to)}` : `by ${Number(i.dx) || 0}, ${Number(i.dy) || 0}`}`,
      upload: `Send ${files.length === 1 ? 'the file' : `${files.length} files`} ${files.map(shownPath).join(', ')} to ${named(i.ref)}`,
    }[name as (typeof ACT_TOOLS)[number]];
    const yes = i.dialog === 'accept' ? ', and answer Yes if the page asks something' : '';
    const crossFrame = Boolean(frame && seen && siteOf(frame) !== siteOf(seen.url));
    const inFrame = crossFrame ? `, in a part of it from ${siteOf(frame!) ?? 'another page'}` : '';
    const strict = !seen || guarded(seen.url) || Boolean(frame && guarded(frame));
    const isUpload = name === 'upload';
    // Only offer "Always allow <site>" on a known, non-guarded, same-origin page, and never for uploads.
    const clean = !strict && !isUpload && !crossFrame && seen ? cleanSite(seen.url) : null;
    return {
      // A file leaves this PC: an allowed site doesn't cover that (a yes on Auto does: manager.ts).
      allowed: !isUpload && actAllowed(seen?.url, this.sites()) && (!frame || actAllowed(frame, this.sites())),
      description: `${step}${yes}${where}${inFrame}, in your browser, as you.${seen && strict ? always : ''}${isUpload ? " Your list of sites doesn't cover sending a file." : ''}`,
      ...(clean ? { site: clean } : {}),
      guarded: strict,
      upload: isUpload,
      discard,
      risky: i.dialog === 'accept' || (name === 'click' && clickAsks(named(i.ref))),
    };
  }

  /** The page and element a step is about, as last seen: it's done there or not at all. */
  private targetOf(seen: TabSeen, args: Record<string, unknown>): Omit<Approved, 'at'> {
    const label = typeof args.ref === 'number' ? seen.refs[String(args.ref)] : undefined;
    const to = typeof args.to === 'number' ? seen.refs[String(args.to)] : undefined;
    return {
      page: seen.url,
      url: (typeof args.ref === 'number' ? seen.frames[String(args.ref)] : undefined) ?? seen.url,
      ...(label ? { label } : {}),
      ...(to ? { to } : {}),
    };
  }

  private actKey(tab: number, name: string, args: Record<string, unknown>): string {
    const n = (v: unknown) => (typeof v === 'number' ? v : '');
    return `${tab}:${name}:${n(args.ref)}:${n(args.to)}`;
  }

  /** The files of an upload, read; or why they can't go. Keys, sign-ins and .env files never do. */
  private async filesFor(
    paths: string[],
  ): Promise<{ data: { name: string; type: string; data: string }[] } | { error: string }> {
    if (paths.length > UPLOAD_FILES) return { error: `At most ${UPLOAD_FILES} files at a time.` };
    let size = 0;
    for (const p of paths) {
      if (!path.isAbsolute(p)) return { error: `Give the whole path of ${p}, from the drive on.` };
      const no = this.d.refusedFile?.(p);
      if (no) return { error: `${path.basename(p)} can't be sent to a page. ${no}` };
      const s = await stat(p).catch(() => null);
      if (!s) return { error: `There's no file at ${p}.` };
      if (!s.isFile()) return { error: `${p} is a folder, not a file.` };
      size += s.size;
    }
    if (size > UPLOAD_MAX) return { error: `That's ${kb(size)}; at most ${kb(UPLOAD_MAX)} can go at once.` };
    return {
      data: await Promise.all(
        paths.map(async (p) => ({
          name: path.basename(p),
          type: mimeOf(p),
          data: (await readFile(p)).toString('base64'),
        })),
      ),
    };
  }

  /** The extension in the browser is older than the one Nightport brought: it lacks what's new in it. */
  private outdated(): boolean {
    const running = this.bridge?.status().extensionVersion ?? '';
    return Boolean(BUNDLED_EXTENSION_VERSION) && running !== BUNDLED_EXTENSION_VERSION;
  }

  /** One tool call from a model: the step in the browser, then what it saw kept for cards. */
  private async call(name: BrowserTool, args: Record<string, unknown>) {
    const bridge = this.bridge;
    const fail = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });
    if (!bridge || !this.enabled()) return fail('the user turned the browser off.');
    if (name === 'read' && args.offset && this.outdated())
      return fail('Reload the Nightport browser extension before continuing a long page.');
    const tab = this.tabOf(args) ?? undefined;
    const seen = tab === undefined ? undefined : this.tabs.get(tab);
    const acting = (ACT_TOOLS as readonly string[]).includes(name);
    let sent = args;
    if (acting && tab !== undefined) {
      // An act goes only to the page and element it was approved for: use the snapshot bound at card
      // creation (if present and fresh), falling back to the latest read of the tab.
      let target: Omit<Approved, 'at'> | null = seen ? this.targetOf(seen, args) : null;
      const key = this.actKey(tab, name, args);
      const list = this.approvedActs.get(key);
      if (list?.length) {
        const now = Date.now();
        while (list.length && now - list[0]!.at > 5 * 60_000) list.shift();
        const bound = list.shift();
        if (!list.length) this.approvedActs.delete(key);
        if (bound) target = { ...target, ...bound };
      }
      if (target)
        sent = {
          ...args,
          expectPage: target.page,
          expectUrl: target.url,
          ...(target.label ? { expectLabel: target.label } : {}),
          ...(target.to ? { expectTo: target.to } : {}),
        };
    }
    if (name === 'upload') {
      const files = await this.filesFor(args.files as string[]);
      if ('error' in files) return fail(files.error);
      const { files: _paths, ...rest } = sent;
      sent = { ...rest, data: files.data };
    }
    const r: BrowserResult = await bridge.run(name, sent, name === 'upload' ? UPLOAD_MS : undefined);
    const old = this.outdated();
    if (!r.ok && r.error && /Unknown step/i.test(r.error) && old) {
      r.error = `The Nightport extension in the browser is older than Nightport (it needs ${BUNDLED_EXTENSION_VERSION}), so it can't ${name.replace('_', ' ')} yet. Ask for it to be reloaded: Reload on Nightport in the browser's extensions page, once.`;
    }
    // Looking was free because of the page Nightport last saw. If the tab has since moved itself to
    // mail, money or a sign-in, nothing of it goes to the model: the next look asks first.
    const moved = Boolean(
      r.ok && (LOOK_TOOLS as readonly string[]).includes(name) && seen && !guarded(seen.url) && r.url && guarded(r.url),
    );
    // A page embedded in this one is judged by its own address: a payment or sign-in form inside an
    // ordinary page isn't read, unless I said yes to a page that's guarded itself.
    const frames = moved ? [] : (r.frames ?? []);
    const open = frames.filter((f) => !guarded(f.url) || Boolean(r.url && guarded(r.url)));
    const shut = frames.filter((f) => !open.includes(f));
    if (r.ok && typeof r.tab === 'number' && r.url) {
      const before = this.tabs.get(r.tab);
      const fresh = {
        refs: Object.assign({}, r.refs, ...open.map((f) => f.refs)) as Record<string, string>,
        frames: Object.fromEntries(open.flatMap((f) => Object.keys(f.refs).map((n) => [n, f.url]))),
      };
      const same = before && (r.doc ? before.doc === r.doc : before.url === r.url) ? before : null;
      const add = name === 'find' && same;
      const kept = moved
        ? { refs: {}, frames: {} }
        : name === 'read' || (name === 'find' && !same)
          ? fresh
          : add
            ? { refs: { ...same.refs, ...fresh.refs }, frames: { ...same.frames, ...fresh.frames } }
            : { refs: same?.refs ?? {}, frames: same?.frames ?? {} };
      this.tabs.set(r.tab, {
        url: r.url,
        title: moved ? '' : (r.title ?? before?.title ?? ''),
        doc: r.doc ?? same?.doc ?? '',
        ...kept,
      });
    }
    if (name === 'close_tab' && r.ok && typeof r.tab === 'number') {
      this.tabs.delete(r.tab);
    }
    this.d.log.info('browser_step', { tool: name, ok: r.ok, site: r.url ? siteOf(r.url) : null });
    if (moved)
      return fail(
        `The tab moved to ${siteOf(r.url!) ?? 'another page'}, a page that always asks first, so nothing on it was read. Ask to read it again if the user wants that; they'll get a card.`,
      );
    if (r.ok && frames.length)
      r.text = [
        r.text ?? '',
        ...open.map(
          (f) =>
            `In a part of the page from ${siteOf(f.url) ?? 'another page'}:\n${[f.text, f.elements].filter(Boolean).join('\n\n')}`,
        ),
        ...(shut.length
          ? [
              `Not shown: a part of the page from ${[...new Set(shut.map((f) => siteOf(f.url) ?? 'an unnamed page'))].join(', ')}. Sign-in, payment and account pages inside another page stay with the user.`,
            ]
          : []),
      ].join('\n\n');
    const out = toContent(name, r);
    if (old && (name === 'read' || name === 'tabs'))
      out.content.push({
        type: 'text',
        text: `Nightport: the extension in this browser is an older one (${bridge.status().extensionVersion || 'before 1.4'}, not ${BUNDLED_EXTENSION_VERSION}), so some things on a page may be missing here and some steps won't work. If something can't be done, say that this is why, and ask for the extension to be reloaded once: Reload on Nightport in the browser's extensions page.`,
      });
    return out;
  }

  async pickElement(): Promise<{ url: string; title: string; text: string }> {
    const bridge = this.bridge;
    if (!bridge || !this.enabled()) {
      throw new Error('Turn on the browser extension in Settings, Extra tools first.');
    }
    const st = bridge.status();
    if (!st.connected) {
      throw new Error('The Nightport browser extension is not connected yet.');
    }
    if (BUNDLED_EXTENSION_VERSION && st.extensionVersion !== BUNDLED_EXTENSION_VERSION) {
      throw new Error(
        `Reload the Nightport browser extension in Chrome (version ${BUNDLED_EXTENSION_VERSION} required; running ${st.extensionVersion || 'older'}).`,
      );
    }
    const tabList = await bridge.run('tabs', {}, 8_000);
    if (!tabList.ok) {
      throw new Error(tabList.error || 'Could not list open browser tabs.');
    }
    const openTabs: { id: number; url: string }[] = [];
    for (const line of (tabList.text ?? '').split('\n')) {
      const m = /^tab (\d+): .* \| (https?:\/\/\S+)$/.exec(line.trim());
      if (m && m[1] && m[2]) openTabs.push({ id: Number(m[1]), url: m[2] });
    }
    if (openTabs.length === 0) {
      throw new Error('Open a web page in the Nightport tab group in Chrome first, then try picking an element.');
    }
    // Prefer the most recently seen Nightport tab that is still open, otherwise the newest open tab.
    const seenIds = [...this.tabs.keys()].reverse();
    const preferredId = seenIds.find((id) => openTabs.some((t) => t.id === id));
    const chosen = (preferredId !== undefined ? openTabs.find((t) => t.id === preferredId) : null) ?? openTabs.at(-1)!;
    if (guarded(chosen.url)) {
      throw new Error('Element picking is disabled on sign-in, mail, banking, and account pages.');
    }
    const r = await bridge.run('pick_element', { tab: chosen.id }, 50_000);
    if (!r.ok) {
      throw new Error(r.error || 'Could not pick an element from the browser.');
    }
    if (r.url && guarded(r.url)) {
      throw new Error('Element picking is disabled on sign-in, mail, banking, and account pages.');
    }
    const safeUrl = (() => {
      try {
        const u = new URL(r.url ?? chosen.url);
        return `${u.origin}${u.pathname}`;
      } catch {
        return '';
      }
    })();
    return {
      url: safeUrl,
      title: r.title ?? '',
      text: (r.text ?? '').slice(0, 4000),
    };
  }

  private async stop(): Promise<void> {
    const b = this.bridge;
    this.bridge = null;
    this.tabs.clear();
    this.approvedActs.clear();
    if (b) await b.stop();
  }

  dispose(): Promise<void> {
    return this.stop();
  }
}
