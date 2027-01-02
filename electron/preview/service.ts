// The page or app beside a chat ("See it running"): a view of its own over the window, with a session of its own.
// policy.ts says what the page may do. Nothing it says is believed: it has no way to call Nightport, and what is
// read from it (a part I pointed at) goes into my message box as plain words, for me to look at before I send.
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { session, WebContentsView, type BrowserWindow, type Session, type WebContents } from 'electron';
import type { Logger } from '../log';
import type { PreviewBounds, PreviewPick, PreviewPlace, PreviewSize, PreviewState } from '../shared/types';
import { PICK, STOP_PICK } from './pick';
import {
  asksForItself,
  isPage,
  keptPort,
  localAddress,
  mayLoad,
  mayShow,
  needsItsProgram,
  pageType,
  pageWords,
  PreviewError,
  PROJECT_SCHEME,
  projectFile,
  projectUrl,
  servedFile,
} from './policy';

/** The pages' own contents: the window's guards (security.ts) leave them to the ones here. */
const pages = new WeakSet<WebContents>();
export const isPreviewPage = (contents: WebContents): boolean => pages.has(contents);

/** Widths a page is laid out at, whatever room there is beside the chat. */
const WIDTH: Record<PreviewSize, number> = { phone: 390, computer: 1280 };
/** The world the pointing script runs in: the page's scripts can't see or change it. */
const PICK_WORLD = 7431;
const BIGGEST_FILE = 200 * 1024 * 1024;
const START_PAGES = ['index.html', 'dist/index.html', 'build/index.html', 'out/index.html', 'public/index.html'];
/** Put on a project page's own requests on their way here (see serve). No page sees it. */
const ASKED = 'x-nightport-asked';
/** Chromium's numbers for: refused, no such name, timed out. */
const NO_ANSWER = new Set([-102, -105, -118]);

interface Open {
  chatId: number;
  view: WebContentsView;
  root: string;
  token: string;
  target: string;
  size: PreviewSize;
  bounds: PreviewBounds | null;
  state: PreviewState;
  covered: boolean;
  /** Files of a project page that were shown, with when they changed last. */
  served: Map<string, number>;
  /** The page has shown a page from elsewhere in a frame since it was loaded. */
  outside: boolean;
  look: NodeJS.Timeout | null;
}

export interface PreviewDeps {
  window(): BrowserWindow | null;
  log: Logger;
  send(state: PreviewState): void;
  /** Ports Nightport itself listens on: no page gets to them. */
  ownPorts(): number[];
  /** Whether a file is closed: to the AIs by the rules in Settings, or to everybody (keys and sign-ins). */
  closed(file: string): Promise<boolean>;
}

/** The ports of this process's own servers (the phone link, the browser link and the like), but for unref'd ones. */
export function listeningPorts(): number[] {
  const handles = (process as unknown as { _getActiveHandles?: () => unknown[] })._getActiveHandles?.() ?? [];
  return handles.flatMap((h) => {
    if (!(h instanceof net.Server)) return [];
    const at = h.address();
    return at && typeof at === 'object' ? [at.port] : [];
  });
}

const isProject = (url: string): boolean => url.startsWith(`${PROJECT_SCHEME}:`);

/** The addresses of the frame that asks and of those around it. For a page in a frame: of those around that frame. */
function framesOf(details: Electron.OnBeforeRequestListenerDetails): string[] {
  const urls: string[] = [];
  try {
    for (let f = details.frame ?? null; f; f = f.parent) urls.push(f.url);
  } catch {
    // It went meanwhile.
    return [''];
  }
  return urls.length ? urls.slice(details.resourceType === 'subFrame' ? 1 : 0) : [''];
}

/** Whether something listens there, within a moment. Nothing is sent to it. */
function answers(url: string): Promise<boolean> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    const end = (ok: boolean) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(700, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

export class Previews {
  private open: Open | null = null;
  private readonly sessions = new Map<number, { ses: Session; token: string; root: string; key: string }>();

  constructor(private readonly deps: PreviewDeps) {}

  /** What could be shown for a chat: addresses its answers named, and its folder's start pages. */
  async find(root: string, said: readonly string[]): Promise<PreviewPlace[]> {
    const own = this.own();
    const urls = [...new Set(said.map(localAddress))]
      .filter((u): u is string => u !== null && !keptPort(u, own))
      .slice(0, 12);
    const live = await Promise.all(urls.map(answers));
    const places: PreviewPlace[] = urls.map((url, i) => ({ kind: 'address', url, answers: live[i]! }));
    for (const file of START_PAGES) {
      const full = path.join(root, ...file.split('/'));
      try {
        const s = await stat(full);
        if (!s.isFile() || s.size > 2 * 1024 * 1024) continue;
        places.push({ kind: 'page', file, needsProgram: needsItsProgram(await readFile(full, 'utf8')) });
      } catch {
        // Not there.
      }
    }
    return places;
  }

  async show(
    chatId: number,
    root: string,
    what: { url: string } | { file: string },
    size: PreviewSize,
  ): Promise<PreviewState> {
    const win = this.deps.window();
    if (!win || win.isDestroyed()) throw new PreviewError('The window is closed.');
    const { ses, token } = this.sessionOf(chatId, root);
    let target: string;
    if ('url' in what) {
      const url = localAddress(what.url);
      if (!url) throw new PreviewError('Only an address on this computer can be shown here, such as localhost:5173.');
      const kept = keptPort(url, this.own());
      if (kept === 'nightport') throw new PreviewError("That address is Nightport's own.");
      if (kept === 'ai')
        throw new PreviewError(
          'An AI program answers at that address, so it is not shown here. Open it in your browser.',
        );
      target = url;
    } else {
      target = projectUrl(token, what.file);
      if (!isPage(what.file) || !projectFile(root, token, target)) throw new PreviewError("That page can't be shown.");
    }
    const was = this.open;
    if (was && (was.chatId !== chatId || was.root !== root || was.view.webContents.isDestroyed())) this.close();
    const o = this.open ?? this.make(win, chatId, root, ses, token, size);
    o.target = target;
    o.size = size;
    o.served.clear();
    this.watch(o);
    this.tell(o, { status: 'loading', address: this.addressOf(o, target), title: '', note: null });
    this.load(o);
    return o.state;
  }

  /** Where the page goes in the window, in the window's own points; null hides it. */
  place(chatId: number, bounds: PreviewBounds | null, size: PreviewSize): void {
    const o = this.of(chatId);
    if (!o) return;
    o.bounds = bounds;
    o.size = size;
    this.lay(o);
  }

  /**
   * A menu or a dialog lies over the page: it goes at once, before that is drawn. The answer is a picture of the page,
   * to keep beneath it. Asked with `covered` false, the page stays (or comes back) and a newer picture is the answer.
   */
  async cover(chatId: number, covered: boolean): Promise<string | null> {
    const o = this.of(chatId);
    if (!o) return null;
    if (!covered) this.hide(o, false);
    // Asked for while the page still shows; it is not waited for. A page that is hidden already is left alone.
    const shows = !o.covered && o.state.status === 'ready' && o.view.getVisible();
    const taken = shows ? o.view.webContents.capturePage().catch(() => null) : null;
    if (covered) this.hide(o, true);
    const image = await taken;
    if (!image || image.isEmpty() || this.open !== o) return null;
    return `data:image/jpeg;base64,${image.toJPEG(90).toString('base64')}`;
  }

  private hide(o: Open, covered: boolean): void {
    if (o.covered === covered) return;
    o.covered = covered;
    this.lay(o);
  }

  again(chatId: number): void {
    const o = this.of(chatId);
    if (!o) return;
    this.tell(o, { status: 'loading', note: null });
    this.load(o);
  }

  /** The keyboard goes into the page. F6 comes back out. */
  enter(chatId: number): void {
    this.of(chatId)?.view.webContents.focus();
  }

  async pick(chatId: number): Promise<PreviewPick | null> {
    const o = this.ready(chatId);
    const wc = o.view.webContents;
    wc.focus();
    let raw: unknown = null;
    try {
      raw = await wc.executeJavaScriptInIsolatedWorld(PICK_WORLD, [{ code: PICK }]);
    } catch {
      // The page went while I was pointing: nothing was picked.
    }
    const win = this.deps.window();
    if (this.open === o && win && !win.isDestroyed()) win.webContents.focus();
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const size = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(99_999, Math.round(v))) : 0;
    return {
      tag: pageWords(r.tag, 30),
      role: pageWords(r.role, 30),
      type: pageWords(r.type, 30),
      text: pageWords(r.text, 120),
      heading: pageWords(r.heading, 120),
      place: pageWords(r.place, 300),
      page: pageWords(r.page, 200),
      width: size(r.width),
      height: size(r.height),
      shownAs: o.size,
    };
  }

  async stopPick(chatId: number): Promise<void> {
    const wc = this.of(chatId)?.view.webContents;
    await wc?.executeJavaScriptInIsolatedWorld(PICK_WORLD, [{ code: STOP_PICK }]).catch(() => undefined);
  }

  async picture(chatId: number): Promise<Uint8Array> {
    const image = await this.ready(chatId).view.webContents.capturePage();
    if (image.isEmpty()) throw new PreviewError("Couldn't take a picture of the page. Try again.");
    return new Uint8Array(image.toPNG());
  }

  /** `chatId`: only if that chat's page is the one open (a pane that closes late never takes another's away). */
  close(chatId?: number): void {
    const o = this.open;
    if (!o || (chatId !== undefined && o.chatId !== chatId)) return;
    this.open = null;
    if (o.look) clearInterval(o.look);
    const win = this.deps.window();
    try {
      if (win && !win.isDestroyed()) win.contentView.removeChildView(o.view);
      if (!o.view.webContents.isDestroyed()) o.view.webContents.close();
    } catch {
      // Gone with the window.
    }
  }

  private of(chatId: number): Open | null {
    const o = this.open;
    return o && o.chatId === chatId && !o.view.webContents.isDestroyed() ? o : null;
  }

  private ready(chatId: number): Open {
    const o = this.of(chatId);
    if (!o || o.state.status !== 'ready') throw new PreviewError('The page is not open yet.');
    return o;
  }

  private own(): Set<number> {
    return new Set(this.deps.ownPorts());
  }

  private make(win: BrowserWindow, chatId: number, root: string, ses: Session, token: string, size: PreviewSize): Open {
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        navigateOnDragDrop: false,
        spellcheck: false,
        safeDialogs: true,
        devTools: false,
      },
    });
    pages.add(view.webContents);
    const o: Open = {
      chatId,
      view,
      root,
      token,
      target: '',
      size,
      bounds: null,
      state: { chatId, status: 'loading', address: '', title: '', note: null },
      covered: false,
      served: new Map(),
      outside: false,
      look: null,
    };
    this.open = o;
    view.setVisible(false);
    view.setBackgroundColor('#ffffff');
    win.contentView.addChildView(view);
    this.guard(o);
    return o;
  }

  private tell(o: Open, change: Partial<PreviewState>): void {
    o.state = { ...o.state, ...change };
    this.lay(o);
    if (this.open === o) this.deps.send(o.state);
  }

  private addressOf(o: Open, url: string): string {
    try {
      const u = new URL(url);
      if (u.protocol === `${PROJECT_SCHEME}:`) return decodeURIComponent(u.pathname.slice(1)) || 'index.html';
      return u.href;
    } catch {
      return o.state.address;
    }
  }

  private load(o: Open): void {
    // A load that fails is told by did-fail-load.
    o.view.webContents.loadURL(o.target).catch(() => undefined);
  }

  private lay(o: Open): void {
    if (this.open !== o || o.view.webContents.isDestroyed()) return;
    const b = o.bounds;
    o.view.setVisible(b !== null && b.width > 20 && b.height > 20 && !o.covered && o.state.status !== 'failed');
    if (!b) return;
    // The window may itself be zoomed (200% text): its points are larger then.
    const win = this.deps.window();
    const zoom = win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1;
    const at = (v: number) => Math.round(v * zoom);
    o.view.setBounds({ x: at(b.x), y: at(b.y), width: at(b.width), height: at(b.height) });
    o.view.setBorderRadius(at(b.radius));
    // Laid out as wide as a phone or a computer screen is, and drawn as large as there is room for.
    o.view.webContents.setZoomFactor(Math.max(0.25, Math.min(3, at(b.width) / WIDTH[o.size])));
  }

  private guard(o: Open): void {
    const wc = o.view.webContents;
    const { log } = this.deps;
    const refuse = (url: string) => {
      log.warn('preview_page_navigation_blocked');
      let to = '';
      let kept = false;
      try {
        const u = new URL(url);
        kept = localAddress(url) !== null;
        if (u.protocol === 'https:' || u.protocol === 'http:') to = pageWords(u.hostname, 80);
      } catch {
        // No address at all.
      }
      if (kept)
        this.tell(o, { note: 'The page wanted to go to Nightport itself or to an AI program here. It was stopped.' });
      else if (to) this.tell(o, { note: `The page wanted to go to ${to}. Only pages on this computer open here.` });
    };
    const stay = (event: { preventDefault(): void }, url: string) => {
      if (mayShow(url, o.token, this.own())) return;
      event.preventDefault();
      refuse(url);
    };
    wc.on('will-navigate', stay);
    wc.on('will-redirect', stay);
    wc.on('will-frame-navigate', (event) => {
      if (!event.isMainFrame && !mayLoad(event.url, o.token, this.own())) event.preventDefault();
    });
    // No windows: a link for a new one opens here when it may, and nowhere else.
    wc.setWindowOpenHandler(({ url }) => {
      if (!mayShow(url, o.token, this.own())) refuse(url);
      else if (url !== 'about:blank') setImmediate(() => void wc.loadURL(url).catch(() => undefined));
      return { action: 'deny' };
    });
    wc.on('will-attach-webview', (event) => event.preventDefault());
    wc.on('select-client-certificate', (event, _url, _list, callback) => {
      event.preventDefault();
      (callback as () => void)();
    });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'F6') return;
      event.preventDefault();
      const win = this.deps.window();
      if (!win || win.isDestroyed()) return;
      win.webContents.focus();
      this.tell(o, { left: (o.state.left ?? 0) + 1 });
    });
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.tell(o, { status: 'loading', note: null });
      else if (!details.isMainFrame && !asksForItself([details.url], o.token)) o.outside = true;
    });
    wc.on('did-navigate', (_e, url, code) => {
      o.outside = false;
      this.tell(o, {
        address: this.addressOf(o, url),
        note: code >= 400 ? `The page answered with an error (${code}).` : null,
      });
    });
    wc.on('did-navigate-in-page', (_e, url, mainFrame) => {
      if (mainFrame) this.tell(o, { address: this.addressOf(o, url) });
    });
    wc.on('page-title-updated', (_e, title) => this.tell(o, { title: pageWords(title, 120) }));
    wc.on('dom-ready', () => {
      if (o.state.status === 'loading') this.tell(o, { status: 'ready' });
    });
    wc.on('did-fail-load', (_e, code, _what, _url, mainFrame) => {
      // -3: another load took its place.
      if (mainFrame && code !== -3)
        this.tell(o, { status: 'failed', why: NO_ANSWER.has(code) ? 'no-answer' : 'other' });
    });
    wc.on('render-process-gone', () => this.tell(o, { status: 'failed', why: 'stopped' }));
    wc.on('unresponsive', () =>
      this.tell(o, { note: 'The page is not answering. Load it again if it stays like this.' }),
    );
    wc.on('responsive', () => this.tell(o, { note: null }));
  }

  /** One session for each chat, in memory: what a page keeps goes when Nightport closes, and no other chat sees it. */
  private sessionOf(chatId: number, root: string): { ses: Session; token: string } {
    const had = this.sessions.get(chatId);
    if (had) {
      had.root = root;
      return had;
    }
    const { log } = this.deps;
    const token = randomBytes(12).toString('hex');
    const ses = session.fromPartition(`preview-${token}`, { cache: false });
    const mine = { ses, token, root, key: randomBytes(18).toString('hex') };
    ses.setPermissionRequestHandler((_c, permission, callback) => {
      log.warn('preview_page_permission_denied', { permission });
      callback(false);
    });
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', (event) => {
      event.preventDefault();
      log.warn('preview_page_download_blocked');
    });
    ses.webRequest.onBeforeRequest((details, callback) => {
      const ok =
        mayLoad(details.url, token, this.own()) &&
        (!isProject(details.url) || details.resourceType === 'mainFrame' || asksForItself(framesOf(details), token));
      if (!ok) log.warn('preview_page_request_blocked');
      callback({ cancel: !ok });
    });
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      callback(isProject(details.url) ? { requestHeaders: { ...details.requestHeaders, [ASKED]: mine.key } } : {});
    });
    ses.protocol.handle(PROJECT_SCHEME, (request) => this.serve(mine, request));
    this.sessions.set(chatId, mine);
    return mine;
  }

  /** A file of the chat's folder, for a page that needs no server. */
  private async serve(of: { token: string; root: string; key: string }, request: Request): Promise<Response> {
    const missing = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    if (request.method !== 'GET') return missing();
    const o = this.open?.token === of.token ? this.open : null;
    // What a worker asks for doesn't pass the check in sessionOf, and nothing says whose worker it is. So there is
    // nothing for any worker while a page from elsewhere is in a frame here.
    if (request.headers.get(ASKED) !== of.key && (!o || o.outside || !isProject(o.view.webContents.getURL())))
      return missing();
    try {
      const real = await servedFile(of.root, of.token, request.url);
      if (!real) return missing();
      const s = await stat(real);
      if (!s.isFile() || s.size > BIGGEST_FILE) return missing();
      const type = pageType(real);
      if (!type || (await this.deps.closed(real))) {
        this.deps.log.warn('preview_page_file_kept');
        // By its kind alone: a name could be one that recording mode hides.
        const note = type
          ? 'The page asked for a file that is closed, so it did not get it.'
          : `The page asked for a ${path.extname(real).slice(0, 12) || 'plain'} file. A page here only gets what web pages are made of, and data as .json.`;
        if (o && o.state.note !== note) this.tell(o, { note });
        return missing();
      }
      const body = await readFile(real);
      if (o && o.served.size < 300) o.served.set(real, s.mtimeMs);
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': type,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return missing();
    }
  }

  /** A project page shows its files as they are now: when one of them changes, it loads again. */
  private watch(o: Open): void {
    if (o.look) clearInterval(o.look);
    o.look = null;
    if (!o.target.startsWith(`${PROJECT_SCHEME}:`)) return;
    let looking = false;
    const look = async () => {
      for (const [file, was] of o.served) {
        const now = await stat(file).then(
          (s) => s.mtimeMs,
          () => null,
        );
        if (now === null || now === was) continue;
        o.served.clear();
        if (this.of(o.chatId) === o) o.view.webContents.reload();
        return;
      }
    };
    o.look = setInterval(() => {
      if (looking || o.covered || !o.bounds) return;
      looking = true;
      void look().finally(() => (looking = false));
    }, 1000);
    o.look.unref();
  }
}
