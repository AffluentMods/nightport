// Main-process controller for the global Quick-Ask overlay, its global shortcut, and screen region
// screenshot capture. Windows are created lazily on first open so startup window count stays 1.
import {
  BrowserWindow,
  app,
  clipboard,
  desktopCapturer,
  globalShortcut,
  nativeImage,
  screen,
  type NativeImage,
} from 'electron';
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { Logger } from '../log';
import { APP_ENTRY } from '../security-policy';
import { shortcutShown } from '../shared/shortcut-keys';
import type { ChatEventEnvelope, QuickAskScreenshot, QuickAskStatus } from '../shared/types';
import {
  type CropRect,
  type QuickAskMode,
  type SettingStore,
  clampCropRect,
  getQuickAskSettings,
  setQuickAskSettings,
  validateQuickAskShortcut,
} from './settings';
import { keepEdgesSteady } from '../steady-edges';
import { UserError } from '../store/repo';

const OVERLAY_WIDTH = 640;
const OVERLAY_HEIGHT = 460;
/** The smallest it may be made. */
const OVERLAY_MIN = { width: 480, height: 280 };
const MAX_STORED_SHOTS = 6;

interface StoredScreenshot {
  name: string;
  png: Uint8Array;
  width: number;
  height: number;
}

interface PendingSnip {
  image: Electron.NativeImage;
  dataUrl: string;
  displayWidth: number;
  displayHeight: number;
  scaleFactor: number;
  resolve: (shot: QuickAskScreenshot | null) => void;
}

/** Generates a solid dark test PNG (RGBA) with no external dependencies, for headless E2E tests. */
function makeSyntheticPng(width: number, height: number): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const kind = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0);
    return Buffer.concat([len, kind, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const off = y * rowSize;
    raw[off] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const p = off + 1 + x * 4;
      raw[p] = 32 + Math.floor((x / width) * 40);
      raw[p + 1] = 36 + Math.floor((y / height) * 40);
      raw[p + 2] = 52;
      raw[p + 3] = 255;
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function windowUrl(devServerUrl: string | undefined, mode: 'quick-ask' | 'snip'): string {
  const base = devServerUrl ?? APP_ENTRY;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}window=${mode}`;
}

export class QuickAskManager {
  private overlay: BrowserWindow | null = null;
  private snip: BrowserWindow | null = null;
  private pendingSnip: PendingSnip | null = null;
  private screenshots = new Map<string, StoredScreenshot>();
  /** How big the overlay is to be: as it was made, or as I last made it. */
  private size = { width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT };
  /** How big it was made on its last opening: smaller than that where the screen is. */
  private placed = this.size;
  private registeredShortcut: string | null = null;
  private shortcutError: string | null = null;
  private disposed = false;

  constructor(
    private readonly deps: {
      store: SettingStore;
      preloadPath: string;
      devServerUrl?: string;
      mainWindow: () => BrowserWindow | null;
      log: Logger;
      fakeScreenshot?: boolean;
      disableGlobalShortcut?: boolean;
    },
  ) {}

  /** Registers the saved global shortcut once the app is ready. */
  init(): void {
    const settings = getQuickAskSettings(this.deps.store);
    this.registerShortcut(settings.shortcut);
  }

  status(): QuickAskStatus {
    const settings = getQuickAskSettings(this.deps.store);
    return {
      shortcut: settings.shortcut,
      defaultMode: settings.defaultMode,
      registered: settings.shortcut === '' ? false : this.registeredShortcut === settings.shortcut,
      error: this.shortcutError,
    };
  }

  updateSettings(patch: { shortcut?: string; defaultMode?: QuickAskMode }): QuickAskStatus {
    let nextShortcut: string | undefined;
    if (patch.shortcut !== undefined) {
      const check = validateQuickAskShortcut(patch.shortcut);
      if (!check.ok) throw new UserError(check.error);
      nextShortcut = check.value;
    }
    const saved = setQuickAskSettings(this.deps.store, {
      ...(nextShortcut !== undefined ? { shortcut: nextShortcut } : {}),
      ...(patch.defaultMode !== undefined ? { defaultMode: patch.defaultMode } : {}),
    });
    if (nextShortcut !== undefined) {
      this.registerShortcut(saved.shortcut);
    }
    return this.status();
  }

  rememberChat(chatId: number): void {
    setQuickAskSettings(this.deps.store, { lastChatId: chatId });
  }

  lastChatId(): number | null {
    return getQuickAskSettings(this.deps.store).lastChatId;
  }

  private registerShortcut(shortcut: string): void {
    if (this.registeredShortcut) {
      try {
        globalShortcut.unregister(this.registeredShortcut);
      } catch {
        // Ignore unregister errors during teardown.
      }
      this.registeredShortcut = null;
    }
    this.shortcutError = null;
    if (!shortcut) return;
    if (this.deps.disableGlobalShortcut) {
      this.registeredShortcut = shortcut;
      return;
    }
    try {
      const ok = globalShortcut.register(shortcut, () => this.toggle());
      if (ok) {
        this.registeredShortcut = shortcut;
        this.deps.log.info('quick_ask_shortcut_registered', { shortcut });
      } else {
        this.shortcutError = `Could not register ${shortcutShown(shortcut, process.platform === 'darwin')}. Another app may already be using it.`;
        this.deps.log.warn('quick_ask_shortcut_failed', { shortcut });
      }
    } catch (e) {
      this.shortcutError = e instanceof Error ? e.message : 'Could not register shortcut.';
      this.deps.log.warn('quick_ask_shortcut_failed', { shortcut, error: this.shortcutError });
    }
  }

  private ensureOverlay(): BrowserWindow {
    if (this.overlay && !this.overlay.isDestroyed()) return this.overlay;
    const win = new BrowserWindow({
      width: OVERLAY_WIDTH,
      height: OVERLAY_HEIGHT,
      minWidth: OVERLAY_MIN.width,
      minHeight: OVERLAY_MIN.height,
      show: false,
      frame: false,
      resizable: true,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Nightport Quick Ask',
      backgroundColor: '#191919',
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        navigateOnDragDrop: false,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    win.on('close', (e) => {
      if (!this.disposed) {
        e.preventDefault();
        win.hide();
      }
    });
    win.on('closed', () => {
      if (this.overlay === win) this.overlay = null;
    });
    // Only my own dragging counts, not what a move to another screen makes of it. Linux doesn't say
    // which it was: there, what it was made to be on its opening is not my doing.
    win.on('will-resize', (_e, { width, height }) => {
      this.size = { width, height };
    });
    keepEdgesSteady(win, OVERLAY_MIN, screen);
    // What it was asked to be may be too small, or counted in another screen's scaling: this is what it became.
    if (process.platform === 'win32')
      win.on('resized', () => {
        const { width, height } = win.getBounds();
        this.size = { width, height };
      });
    if (process.platform === 'linux')
      win.on('resize', () => {
        const { width, height } = win.getBounds();
        if (Math.abs(width - this.placed.width) > 2 || Math.abs(height - this.placed.height) > 2)
          this.size = { width, height };
      });
    void win.loadURL(windowUrl(this.deps.devServerUrl, 'quick-ask'));
    this.overlay = win;
    return win;
  }

  private positionOverlay(win: BrowserWindow): void {
    const cursor = screen.getCursorScreenPoint();
    const { workArea } = screen.getDisplayNearestPoint(cursor);
    const width = Math.min(this.size.width, workArea.width);
    // With room for what is kept free above it (36) and below it (24).
    const height = Math.min(this.size.height, workArea.height - 60);
    this.placed = { width, height };
    const x = Math.round(workArea.x + (workArea.width - width) / 2);
    const y = Math.round(workArea.y + Math.max(36, Math.min(workArea.height - height - 24, workArea.height * 0.16)));
    // On Windows a window that moves to a screen of another scale is resized on the way there (640 by 460
    // became 480 by 305), so it gets its size once it is on that screen.
    win.setPosition(x, y);
    win.setBounds({ x, y, width, height });
  }

  open(): void {
    if (this.disposed) return;
    const win = this.ensureOverlay();
    this.positionOverlay(win);
    const reveal = () => {
      if (win.isDestroyed()) return;
      win.show();
      win.focus();
      win.webContents.send('quickAsk:shown');
    };
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', reveal);
    } else {
      reveal();
    }
  }

  hide(): void {
    if (this.overlay && !this.overlay.isDestroyed()) {
      this.overlay.hide();
    }
  }

  toggle(): void {
    if (this.overlay && !this.overlay.isDestroyed() && this.overlay.isVisible() && this.overlay.isFocused()) {
      this.hide();
    } else {
      this.open();
    }
  }

  /** Forwards live chat streaming events to the Quick-Ask overlay while it is visible. */
  forwardChatEvent(envelope: ChatEventEnvelope): void {
    if (this.overlay && !this.overlay.isDestroyed() && this.overlay.isVisible()) {
      this.overlay.webContents.send('chat:event', envelope);
    }
  }

  /** Opens a chat in the main Nightport window and hides the Quick-Ask overlay. */
  focusChatInMain(chatId: number): void {
    this.hide();
    this.showMain()?.webContents.send('quickAsk:focusChat', { chatId });
  }

  /** Nightport's own window, brought to the front. */
  showMain(): BrowserWindow | null {
    const main = this.deps.mainWindow();
    if (!main || main.isDestroyed()) return null;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    return main;
  }

  /** Starts an interactive region screenshot capture on the active display. */
  async startCapture(): Promise<QuickAskScreenshot | null> {
    if (this.pendingSnip) {
      this.finishSnip(null);
    }

    const wasVisible = Boolean(this.overlay && !this.overlay.isDestroyed() && this.overlay.isVisible());
    if (wasVisible) {
      this.overlay!.hide();
      // Give the OS compositor a moment to drop the overlay from the screen before capturing.
      await new Promise((r) => setTimeout(r, 120));
    }

    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const scale = display.scaleFactor || 1;
    let image: Electron.NativeImage;

    if (this.deps.fakeScreenshot) {
      image = nativeImage.createFromBuffer(makeSyntheticPng(800, 600));
    } else {
      const thumbW = Math.max(1, Math.round(display.size.width * scale));
      const thumbH = Math.max(1, Math.round(display.size.height * scale));
      // A refusal counts as no picture: the overlay comes back and says so.
      const sources = await desktopCapturer
        .getSources({ types: ['screen'], thumbnailSize: { width: thumbW, height: thumbH } })
        .catch((): Electron.DesktopCapturerSource[] => []);
      const match = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
      if (!match || match.thumbnail.isEmpty()) {
        if (wasVisible) this.open();
        throw new UserError('Could not capture the screen. Check screen recording permissions and try again.');
      }
      image = match.thumbnail;
    }

    const dataUrl = image.toDataURL();

    return new Promise<QuickAskScreenshot | null>((resolve) => {
      this.pendingSnip = {
        image,
        dataUrl,
        displayWidth: display.bounds.width,
        displayHeight: display.bounds.height,
        scaleFactor: scale,
        resolve: (shot) => {
          if (wasVisible && !this.disposed) this.open();
          resolve(shot);
        },
      };

      const snipWin = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        backgroundColor: '#111111',
        title: 'Part of the screen',
        webPreferences: {
          preload: this.deps.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          experimentalFeatures: false,
          navigateOnDragDrop: false,
          spellcheck: false,
          devTools: !app.isPackaged,
        },
      });
      this.snip = snipWin;
      snipWin.once('ready-to-show', () => {
        if (!snipWin.isDestroyed()) {
          snipWin.show();
          snipWin.focus();
        }
      });
      snipWin.on('closed', () => {
        if (this.snip === snipWin) this.snip = null;
        if (this.pendingSnip) this.finishSnip(null);
      });
      void snipWin.loadURL(windowUrl(this.deps.devServerUrl, 'snip'));
    });
  }

  snipData(): { dataUrl: string; width: number; height: number } | null {
    if (!this.pendingSnip) return null;
    return {
      dataUrl: this.pendingSnip.dataUrl,
      width: this.pendingSnip.displayWidth,
      height: this.pendingSnip.displayHeight,
    };
  }

  finishSnip(rect: CropRect | null): void {
    const pending = this.pendingSnip;
    this.pendingSnip = null;
    if (this.snip && !this.snip.isDestroyed()) {
      const s = this.snip;
      this.snip = null;
      s.destroy();
    }
    if (!pending) return;

    if (!rect) {
      pending.resolve(null);
      return;
    }

    const imgSize = pending.image.getSize();
    const scaleX = imgSize.width / Math.max(1, pending.displayWidth);
    const scaleY = imgSize.height / Math.max(1, pending.displayHeight);
    const croppedRect = clampCropRect(rect, imgSize.width, imgSize.height, scaleX, scaleY);
    if (!croppedRect) {
      pending.resolve(null);
      return;
    }

    pending.resolve(this.keepPicture(pending.image.crop(croppedRect), 'screenshot'));
  }

  /**
   * Paste, from its button: a copied picture is kept for the question, anything else goes straight
   * into the box. The words never pass through the page's own calls: it can't read the clipboard.
   */
  async paste(): Promise<QuickAskScreenshot | null> {
    if ((await clipboard.has('image/png')) && !(await clipboard.has('text/plain'))) {
      const item = (await clipboard.read()).find((i) => i.types.includes('image/png'));
      const png = item && Buffer.from(await (await item.getType('image/png')).arrayBuffer());
      const image = png && nativeImage.createFromBuffer(png);
      if (!image || image.isEmpty()) throw new UserError("That picture couldn't be read. Copy it again.");
      return this.keepPicture(image, 'copied-picture');
    }
    if (this.overlay && !this.overlay.isDestroyed()) this.overlay.webContents.paste();
    return null;
  }

  /** Keeps a picture until its question has gone; the page only gets a small one to show. */
  private keepPicture(image: NativeImage, kind: string): QuickAskScreenshot {
    const { width, height } = image.getSize();
    const png = new Uint8Array(image.toPNG());
    const previewDataUrl = (width > 480 ? image.resize({ width: 480, quality: 'good' }) : image).toDataURL();
    const id = randomUUID();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `${kind}-${stamp}.png`;
    this.screenshots.set(id, { name, png, width, height });
    while (this.screenshots.size > MAX_STORED_SHOTS) {
      const oldest = this.screenshots.keys().next().value;
      if (oldest) this.screenshots.delete(oldest);
    }

    return { id, name, width, height, previewDataUrl };
  }

  /** A captured screenshot. It is kept until the question it is for has gone (forgetScreenshot). */
  screenshot(id: string): StoredScreenshot {
    const shot = this.screenshots.get(id);
    if (!shot) throw new UserError('That screenshot is no longer available. Capture it again.');
    return shot;
  }

  forgetScreenshot(id: string): void {
    this.screenshots.delete(id);
  }

  dispose(): void {
    this.disposed = true;
    if (this.registeredShortcut) {
      try {
        globalShortcut.unregister(this.registeredShortcut);
      } catch {
        // Ignore teardown errors.
      }
      this.registeredShortcut = null;
    }
    if (this.pendingSnip) {
      const pending = this.pendingSnip;
      this.pendingSnip = null;
      pending.resolve(null);
    }
    if (this.snip && !this.snip.isDestroyed()) {
      this.snip.destroy();
      this.snip = null;
    }
    if (this.overlay && !this.overlay.isDestroyed()) {
      this.overlay.destroy();
      this.overlay = null;
    }
    this.screenshots.clear();
  }
}
