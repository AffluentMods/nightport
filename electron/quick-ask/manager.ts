// Main-process controller for the global Quick-Ask overlay, its global shortcut, and screen region
// screenshot capture. Windows are created lazily on first open so startup window count stays 1.
import { BrowserWindow, app, desktopCapturer, globalShortcut, nativeImage, screen } from 'electron';
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { Logger } from '../log';
import { APP_ENTRY } from '../security-policy';
import type { QuickAskScreenshot, QuickAskStatus, UiEvent } from '../shared/types';
import {
  type CropRect,
  type QuickAskMode,
  type SettingStore,
  clampCropRect,
  getQuickAskSettings,
  setQuickAskSettings,
  validateQuickAskShortcut,
} from './settings';
import { UserError } from '../store/repo';

const OVERLAY_WIDTH = 640;
const OVERLAY_HEIGHT = 460;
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
        this.shortcutError = `Could not register ${shortcut.replace('CommandOrControl', process.platform === 'darwin' ? 'Cmd' : 'Ctrl')}. Another app may already be using it.`;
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
      minWidth: 480,
      minHeight: 280,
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
    void win.loadURL(windowUrl(this.deps.devServerUrl, 'quick-ask'));
    this.overlay = win;
    return win;
  }

  private positionOverlay(win: BrowserWindow): void {
    const cursor = screen.getCursorScreenPoint();
    const { workArea } = screen.getDisplayNearestPoint(cursor);
    const [w = OVERLAY_WIDTH, h = OVERLAY_HEIGHT] = win.getSize();
    const x = Math.round(workArea.x + (workArea.width - w) / 2);
    const y = Math.round(workArea.y + Math.max(36, Math.min(workArea.height - h - 24, workArea.height * 0.16)));
    win.setPosition(x, y);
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
  forwardChatEvent(chatId: number, event: UiEvent): void {
    if (this.overlay && !this.overlay.isDestroyed() && this.overlay.isVisible()) {
      this.overlay.webContents.send('chat:event', { chatId, event });
    }
  }

  /** Opens a chat in the main Nightport window and hides the Quick-Ask overlay. */
  focusChatInMain(chatId: number): void {
    this.hide();
    const main = this.deps.mainWindow();
    if (!main || main.isDestroyed()) return;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    main.webContents.send('quickAsk:focusChat', { chatId });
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
        title: 'Capture region',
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

    const cropped = pending.image.crop(croppedRect);
    const png = new Uint8Array(cropped.toPNG());
    const previewImg = croppedRect.width > 480 ? cropped.resize({ width: 480, quality: 'good' }) : cropped;
    const previewDataUrl = previewImg.toDataURL();

    const id = randomUUID();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `screenshot-${stamp}.png`;
    this.screenshots.set(id, { name, png, width: croppedRect.width, height: croppedRect.height });
    while (this.screenshots.size > MAX_STORED_SHOTS) {
      const oldest = this.screenshots.keys().next().value;
      if (oldest) this.screenshots.delete(oldest);
    }

    pending.resolve({
      id,
      name,
      width: croppedRect.width,
      height: croppedRect.height,
      previewDataUrl,
    });
  }

  /** Consumes a captured screenshot by id when submitting from Quick-Ask. */
  takeScreenshot(id: string): StoredScreenshot {
    const shot = this.screenshots.get(id);
    if (!shot) throw new UserError('That screenshot is no longer available. Capture it again.');
    this.screenshots.delete(id);
    return shot;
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
