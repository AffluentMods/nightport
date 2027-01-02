import { ZestSshConnector } from './zestssh/connector';
import { CipherZestSshSecretStore } from './zestssh/storage';
import { desktopTransport } from './zestssh/http';
import { ASSISTANT_BRIEF } from './chat/assistant';
import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  clipboard,
  dialog,
  nativeImage,
  nativeTheme,
  net,
  powerSaveBlocker,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron';
import { GO_AHEAD_SECRET_KEY, GoAhead, newSecret } from './chat/go-ahead';
import { HandoffNotes } from './chat/handoff-notes';
import type { DatabaseSync } from 'node:sqlite';
import { watchActivity } from './graph/watch';
import os from 'node:os';
import path from 'node:path';
import { huddleOutput, setDownloadsFolder } from './providers/attachments';
import { readGuard } from './providers/read-guard';
import started from 'electron-squirrel-startup';
import { CodexAccounts } from './subscriptions/codex-accounts';
import { makeClosed, onWayland, windowIcon } from './linux';
import { MoveRefused, configureUserData, moveFromPrivateThisStart, switchboardFolder } from './paths';
import { createLogger, type Logger } from './log';
import { endProgramThread, onProgramThreadFailed, runProgram } from './programs';
import { anyLeft, endAll } from './process-tree';
import { ghProgram, nodeProgram } from './providers/find';
import { type SmallFiles, smallFilesApart } from './small-files';
import { watchApart } from './watches';
import { hardenSession, installContentsGuards, registerAppScheme, servePreviews, serveRenderer } from './security';
import { APP_ENTRY, isAppUrl } from './security-policy';
import { copyBackApart } from './store/checkpoints';
import { openDatabase } from './store/db';
import { Store, UserError } from './store/repo';
import { History } from './store/history';
import { graphChanged } from './graph/build';
import { MessageQueue } from './store/queue';
import type { AskOptions } from './ipc/ask';
import { GENERAL_PROJECT_KEY, registerIpc } from './ipc/handlers';
import { Backups } from './backup/service';
import { READ_WINDOW, bringWindowBack, theirChoices } from './backup/window';
import { Stuck, type SwapPlace, atStart, confirm as confirmPutBack, undo as undoPutBack } from './backup/swap';
import { closeQuestion } from './chat/busy-guard';
import { spentThisMonth } from './brain/assistant';
import { otherProjectFolders, startText, toolNote } from './projects-note';
import { SharedMediaNews, sharedMediaDir, sharedMediaNote } from './chat/shared-media';
import { ChatManager } from './chat/manager';
import { DraftCoalescer } from './chat/draft-coalescer';
import { EventLoopMonitor } from './perf-monitor';
import { KeepAwakeController } from './power-awake';
import { ResourceLockManager } from './chat/resource-lock';
import { AndroidService } from './android/service';
import { listeningPorts, Previews } from './preview/service';
import { type PtyModule, Terminals } from './terminal/terminals';
import { keepEdgesSteady } from './steady-edges';
import { placeWindow } from './window-bounds';
import { WINDOW_KEY, denyRules, providerDefaults, savedWindowBounds, tier2Cap, toolEventLogEnabled } from './settings';
import { redactValue } from './store/redact';
import { appendFileSync, chmodSync, cpSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { keepAhead, lowerChatPrograms } from './chat-priority';
import { guardStarts } from './lying-programs';
import { UpdateError, Updater } from './update/updater';
import {
  SETUP_LOG,
  beingReplaced,
  openAfter,
  openOnceClosed,
  setupInstalled,
  startSetup,
  startSetupAtQuit,
  swapAppImage,
  swappable,
  wasPutOff,
} from './update/installer';
import { FakeProvider } from './providers/fake';
import { OllamaProvider, ollamaClassifier } from './providers/ollama';
import { ClaudeApiProvider, ollamaInstead, routerClassifier } from './providers/claude-api';
import { canEdit } from './editors';
import { ProfileStore } from './profile';
import { Secrets, type Cipher } from './secrets';
import { ArtworkVaultService } from './assets/vault';
import { CatalogClient } from './assets/catalog';
import { CreateStudioService } from './create/service';
// The edition's own parts (electron/edition-layer.ts): the private build's subscription sign-ins and
// lab, or nothing in the public build. Picked when the app is bundled (edition.config.ts).
import { layer } from '#edition-layer';
import type { BudgetLink } from './budgets/pacer';
import type { BrowserApi, LabApi, McpLink, StepCopies } from './edition-layer';
import { EDITION, OFFICIAL_BUILD } from './edition';
import { AccountService, type AccountEndpoints } from './account/account';
import { officialAccountEndpoints, relayUrlFor } from './account/endpoints';
import { Profiles } from './store/profiles';
import { apiTargetFor } from './chat/api-target';
import { newAccounts } from './sign-in/new-accounts';
import { SignIns } from './sign-in/service';
import { grantedWorkspace } from './chat/workspace-grant';
import { ApiProvider, Spending } from './providers/api-chat';
import { providerStatuses } from './providers/status';
import { createMemoryService, type MemoryService } from './memory/service';
import type { Provider } from './providers/types';
import {
  WORKING_CLEANUP_KEY,
  type CleanupResult,
  cleanupWorkingFiles,
  cleanupWorkingFilesSlowly,
  workingChats,
} from './vault/working-cleanup';
import { MemoryHistory } from './vault/memory-history';
import { Vault } from './vault/vault';
import { VaultIndexer } from './vault/indexer';
import { accountFolderRules, excludedReadRules, secretFolderRules, vaultDenyRules } from './vault/rules';
import { openUndoCopies, undoWorkerFile } from './undo/copies';
import { UNDO_KEEP, undoCap, undoKeep } from './undo/keep';
import { undoKey } from './undo/key';
import { type MessageChat, UndoMessages } from './undo/messages';
import { healClosed } from './vault/closed';
import { EXCLUDED_KEY, excludedFolders } from './vault/search';
import { claudeOwnSkills, rememberSkills, skillsHeard, syncSkillsPlugin } from './vault/skills';
import {
  SKILL_DIRS_KEY,
  SKILL_MODES_KEY,
  SkillGuide,
  allSkills,
  asModes,
  pluginExtras,
  skillsNote,
} from './skills/guide';
import { knowledgeAccess } from './knowledge/chat';
import { reviewBrief } from './knowledge/review-brief';
import { hasRobloxSkills, robloxSkillProjects } from './skills/project';
import { VAULT, absOf } from './vault/layout';
import {
  PROVIDER_IDS,
  PROVIDER_NAMES,
  type Chat,
  type ChatEventEnvelope,
  type ProviderId,
  type Result,
  type UiEvent,
} from './shared/types';
import { GitOps } from './git-ops';
import { Worktrees } from './chat/worktrees';
import { ChatFolders } from './chat/folders';
import { DRAFTED_KEY, discardAllEmpty } from './chat/discard';
import { Attachments } from './store/attachments';
import { Tiers } from './store/tiers';
import { Handoffs } from './store/handoffs';
import { StatusWriter } from './vault/status';
import { Router } from './router/router';
import { Operator } from './router/operator';
import { fakeClassifier } from './router/classifier';
import type { Proposal } from './chat/proposal';
import { Comfy, findComfy } from './local-ai/comfy';
import { BUILTIN_WORKFLOW } from './local-ai/builtin-workflow';
import { GeminiImages } from './local-ai/gemini-images';
import { LocalAi, madeImageText } from './local-ai/service';
import { PlanPictures } from './subscriptions/plan-pictures';
import { type LocalAiTools, firstLocalModel } from './local-ai/ask';
import { fakeLocalFetch } from './local-ai/fake';
import type { CrewLink } from './chat/crew';
import { CrewBridge } from './chat/crew-bridge';
import type { PipeAccess } from './chat/seat';
import { McpHub } from './mcp/hub';
import {
  PROJECT_PROFILES_SETTING_KEY,
  parseProjectProfileMap,
  profilePreferredServers,
  projectProfileById,
} from './shared/project-profiles';
import { LAB_FOR_CLAUDE_KEY, McpServers, type ResolvedMcpServer } from './mcp/servers';
import { claudeConfig, connectMcp, forgetMissingCommands } from './mcp/connect';
import {
  isOAuthTokenExpiring,
  oauthRefreshSkew,
  readStoredOAuth,
  refreshMcpOAuthToken,
  storedOAuthAccessToken,
} from './mcp/oauth';
import { OAuthProxy } from './mcp/oauth-proxy';
import { RemoteService } from './remote/service';
import { SnapshotCache } from './computers/cache';
import { LinkService } from './link/service';
import { QuickAskManager } from './quick-ask/manager';
import { trustSystemCertificates } from './tls-trust';
import { uncaughtHandler } from './uncaught';

const devServerUrl =
  !app.isPackaged && typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string' && MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? MAIN_WINDOW_VITE_DEV_SERVER_URL
    : undefined;

/** Scripted providers for tests. Never available in packaged builds. */
const fakeProviders = !app.isPackaged && process.env.SWITCHBOARD_FAKE_PROVIDERS === '1';

// Servers behind a private CA in this computer's store (a homelab's own root) work like any other:
// before any connection is made, Node trusts what the system trusts (tls-trust.ts).
const systemRootsAdded = trustSystemCertificates();

/**
 * The window draws its own top edge (src/components/TitleBar.tsx); Windows keeps the caption
 * buttons, painted over the page's top bar in these colors. Keep them in step with --color-page,
 * --color-text-2 and --titlebar-h in src/styles.css. Nightport is dark only, whatever Windows uses.
 */
const CHROME = { color: '#13151b', symbolColor: '#a3a3a3' } as const;
/** The canvas under the page before it paints: --color-page, so the first frame is already right. */
const PAGE_COLOR = '#0e0f13';
const TITLE_BAR_HEIGHT = 44;
/** How long a pasted screenshot is kept (it was a quick fix, not a file to keep). */
const PASTED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** The main window's first size, and its smallest. */
const WINDOW_SIZES = {
  initial: { width: 1280, height: 820 },
  // Snap may apply the source screen's minimum track size before changing DPI.
  // Leave room for the frame when moving from 150% to a 1280 x 696 quarter at 100%.
  min: process.platform === 'win32' ? { width: 800, height: 440 } : { width: 900, height: 600 },
} as const;
/** If the page never reports its first paint, the window is shown anyway after this long. */
const SHOW_FALLBACK_MS = 4000;

/** Tests only, never in a packaged build: saved bounds to start from, as "x,y,width,height[,max]". */
function testWindowBounds(): { x: number; y: number; width: number; height: number; maximized: boolean } | null {
  const raw = app.isPackaged ? undefined : process.env.NIGHTPORT_TEST_WINDOW_BOUNDS;
  if (!raw) return null;
  const [x, y, width, height] = raw.split(',').map(Number);
  if (![x, y, width, height].every((n) => Number.isFinite(n))) return null;
  return { x: x!, y: y!, width: width!, height: height!, maximized: raw.endsWith(',max') };
}

function createMainWindow(store: Store, log?: Logger): BrowserWindow {
  // Reopen where it was, if that place is still on a screen that is plugged in: else on the main
  // screen (window-bounds.ts). The bounds kept are the unmaximised ones, with maximised beside them.
  const place = placeWindow(
    testWindowBounds() ?? savedWindowBounds(store),
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
    WINDOW_SIZES,
  );
  if (place.how === 'fitted' || place.how === 'recentred') log?.info('window_moved_on_screen', { how: place.how });
  log?.info('window_placed', { how: place.how, maximized: place.maximized, ...place.bounds });
  const win = new BrowserWindow({
    ...place.bounds,
    minWidth: WINDOW_SIZES.min.width,
    minHeight: WINDOW_SIZES.min.height,
    show: false,
    title: 'Nightport',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...CHROME, height: TITLE_BAR_HEIGHT },
    backgroundColor: PAGE_COLOR,
    ...windowIcon(app.isPackaged, app.getAppPath(), process.resourcesPath),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      // Chromium's own PDF viewer, the only plugin Electron has: PDFs preview in the Files panel.
      plugins: true,
      devTools: !app.isPackaged,
    },
  });
  keepEdgesSteady(win, WINDOW_SIZES.min, screen);
  // Shown once, on its first paint: never a white or half-drawn window. Should that paint never be
  // reported (a page that failed to load, a display that went away under it), it is shown anyway,
  // so the app can't sit running with no window.
  // What the system made of the bounds asked for (see the note on saving below), read before
  // maximising hides it. Maximised before it is shown, so it is never seen at its smaller size.
  // (Maximising also puts it on screen at once, in the page's colour, ahead of the first paint.)
  const madeBounds = win.getNormalBounds();
  if (place.maximized) win.maximize();
  let shown = false;
  const show = (why: string) => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    clearTimeout(fallback);
    // A test run's window (never a release build) appears without taking focus from whatever I'm
    // doing on this PC.
    if (!app.isPackaged && process.env.SWITCHBOARD_E2E_QUIET === '1') win.showInactive();
    else win.show();
    if (why !== 'ready' && why !== 'loaded') log?.warn('window_shown_without_first_paint', { why });
  };
  const fallback = setTimeout(() => show('timeout'), SHOW_FALLBACK_MS);
  win.once('ready-to-show', () => show('ready'));
  // There nothing is painted in a window before it is shown, so nothing is reported either.
  if (onWayland()) win.webContents.once('did-finish-load', () => show('loaded'));
  win.webContents.once('did-fail-load', () => show('load-failed'));
  // Where it is, kept as it changes and not only on a clean close: its unmaximised bounds, and
  // whether it is maximised, separately. A minimised window keeps what it had.
  // On a scaled display Windows hands back a window a pixel or three bigger than was asked for. So
  // what is kept is what was asked for, until I really move or resize it: else it would grow a
  // little on every start.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let asked = place.bounds;
  let got: typeof asked = madeBounds;
  const same = (a: typeof asked, b: typeof asked) =>
    Math.abs(a.x - b.x) <= 4 &&
    Math.abs(a.y - b.y) <= 4 &&
    Math.abs(a.width - b.width) <= 4 &&
    Math.abs(a.height - b.height) <= 4;
  const saveNow = () => {
    clearTimeout(saveTimer);
    if (win.isDestroyed() || !(shown || win.isVisible()) || win.isMinimized()) return;
    const now = win.getNormalBounds();
    if (!same(now, got)) {
      asked = now;
      got = now;
    }
    store.setSetting(WINDOW_KEY, { ...asked, maximized: win.isMaximized() });
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  };
  for (const event of ['move', 'resize', 'maximize', 'unmaximize'] as const) win.on(event as 'move', saveSoon);
  win.on('close', saveNow);
  win.on('closed', () => {
    clearTimeout(saveTimer);
    clearTimeout(fallback);
  });
  void win.loadURL(devServerUrl ?? APP_ENTRY);
  return win;
}

/**
 * Closing the window quits Nightport and stops every chat that's working: if one is (or a huddle waits
 * for me to end it), it asks first,
 * in Nightport's own dialog ("Keep Nightport open" is the safe choice). Windows shutting down or
 * signing out closes it anyway, and so does a restart into an update, which asked before (`agreed`).
 * `testAnswer` (fake providers only) answers in place of the dialog: keep or close (tests that
 * close mid-turn get close unless they ask for keep, so no real dialog ever waits on a test), or
 * ask, which puts the in-app question up for the test to answer.
 */
function guardClose(
  win: BrowserWindow,
  question: () => { title: string; body: string } | null,
  agreed: () => boolean,
  log: Logger,
  ask: (opts: AskOptions) => Promise<boolean>,
  testAnswer?: string,
): void {
  let closing = false;
  let asking = false;
  win.on('session-end', () => {
    closing = true;
  });
  win.on('close', (e) => {
    if (closing || agreed()) return;
    const q = question();
    if (!q) return;
    e.preventDefault();
    // A second click on X while the question is up doesn't ask again.
    if (asking) return;
    log.info('close_held', {});
    asking = true;
    const decide =
      testAnswer === 'keep' || testAnswer === 'close'
        ? Promise.resolve(testAnswer === 'close')
        : ask({
            ...q,
            confirm: 'Close anyway',
            cancel: 'Keep Nightport open',
            danger: true,
          });
    void decide.then((close) => {
      asking = false;
      if (!close || win.isDestroyed()) return;
      log.info('close_anyway', {});
      closing = true;
      win.close();
    });
  });
}

/** Files inside app.asar that other programs run are unpacked next to it (see forge.config.mts). */
export function unpacked(p: string): string {
  return p.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

/** JSON lines of tool calls, for a log collector to read. Only written when the setting is on. */
function toolEventWriter(files: SmallFiles, file: string, enabled: () => boolean) {
  return (entry: Record<string, unknown>) => {
    if (!enabled()) return;
    try {
      const line = JSON.stringify({
        t: new Date().toISOString(),
        app: 'switchboard',
        ...(redactValue(entry).value as object),
      });
      files.append(file, `${line}\n`, 20 * 1024 * 1024, [`${file}.1`]);
    } catch {
      // Never let logging break a chat.
    }
  };
}

/** What runs under the system Node, which can't read inside app.asar: the memory server, and Codex's step hook. */
function scriptForNode(name: 'stdio-server.cjs' | 'step-hook.cjs'): string {
  return path
    .join(__dirname, name)
    .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function buildProviders(
  log: Logger,
  memory: MemoryService,
  tier2: { key(): string | null; budget(): { spent: number; cap: number | null } },
  localAi: LocalAiTools,
  crew: CrewLink,
  mcp: McpLink,
  pipe: PipeAccess,
  agyHome: string,
  steps: StepCopies,
): Partial<Record<ProviderId, Provider>> {
  if (fakeProviders) {
    log.warn('fake_providers_enabled');
    return {
      claude: new FakeProvider('claude', crew),
      codex: new FakeProvider('codex'),
      gemini: new FakeProvider('gemini'),
      ollama: new FakeProvider('ollama'),
      'claude-api': new FakeProvider('claude-api'),
      api: new FakeProvider('api'),
    };
  }
  const ollama = new OllamaProvider();
  return {
    // Claude, Codex and Gemini on their subscriptions, through the edition's layer.
    ...layer.providers({
      log,
      appVersion: app.getVersion(),
      memory,
      localAi,
      crew,
      mcp,
      pipe,
      agyHome,
      steps,
      stepHook: scriptForNode('step-hook.cjs'),
    }),
    ollama,
    // Model profiles: API keys typed into Settings, any provider.
    api: new ApiProvider(fetch, new Spending(tier2.budget)),
    'claude-api': new ClaudeApiProvider({
      log,
      key: tier2.key,
      budget: tier2.budget,
      // Ollama answers in Claude's place, with the same tools and the same instructions.
      fallback: ollamaInstead(ollama),
    }),
  };
}

/** The first moment of this month, in SQLite's UTC form. */
const monthStart = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 19).replace('T', ' ');
};

/** Worktrees live in local (not roaming) app data. Test runs keep them inside their own data folder. */
function worktreesRoot(userData: string): string {
  if (!app.isPackaged && process.env.SWITCHBOARD_USER_DATA) return path.join(userData, 'worktrees');
  const local = process.env.LOCALAPPDATA ?? path.join(app.getPath('home'), 'AppData', 'Local');
  // Not inside %LOCALAPPDATA%\Nightport: that is the Squirrel installer's own folder, and removing
  // the app deletes it, worktrees and all. Worktrees made there before keep their stored paths and
  // stay where they are (moving one would cut it off from its Claude Code sessions).
  return path.join(local, app.isPackaged ? 'Nightport Worktrees' : 'Nightport-dev Worktrees');
}

function main(): void {
  // Squirrel installer events (Phase 6): create or remove shortcuts, then quit.
  if (started) {
    app.quit();
    return;
  }

  // Setup is replacing this very program: it would hold files Setup needs. Setup opens it when done.
  if (process.platform === 'win32' && app.isPackaged && beingReplaced(process.execPath)) {
    openAfter(process.execPath);
    app.exit(0);
    return;
  }

  let userData: string;
  try {
    userData = configureUserData();
  } catch (e) {
    // The private build's data couldn't be brought over: nothing was changed, and starting on
    // another folder would split it in two. Say why, plainly, and stop.
    if (!(e instanceof MoveRefused)) throw e;
    dialog.showErrorBox('Nightport', e.message);
    app.exit(1);
    return;
  }
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  registerAppScheme();
  app.enableSandbox();

  const files = smallFilesApart((error) => log.warn('file_thread_failed', { error }));
  // After will-quit, whatever went wrong in it. app.exit() doesn't come by here: this goes before that.
  app.once('quit', () => files.end());
  const log = createLogger(path.join(userData, 'logs'), { files });
  const watchFolders = watchApart((error) => log.warn('watch_thread_failed', { error }));
  onProgramThreadFailed((error) => log.warn('program_thread_failed', { error }));
  log.info('app_start', { version: app.getVersion(), packaged: app.isPackaged, systemRoots: systemRootsAdded });
  const moved = moveFromPrivateThisStart();
  if (moved?.moved) log.info('moved_from_private', { backup: moved.backup });
  installContentsGuards(log, devServerUrl);

  let mainWindow: BrowserWindow | null = null;
  let closing = false;
  const uncaught = uncaughtHandler({
    log,
    closing: () => closing,
    ready: () => mainWindow !== null && !mainWindow.isDestroyed(),
    box: (text) => dialog.showErrorBox('Nightport', text),
    note: (message) => {
      if (mainWindow) void dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Nightport', message });
    },
  });
  process.on('uncaughtException', (e) => uncaught('exception', e));
  process.on('unhandledRejection', (e) => uncaught('rejection', e));
  let db: DatabaseSync | null = null;
  let endCopying: (() => void) | null = null;
  let chats: ChatManager | null = null;
  let signIns: SignIns | null = null;
  let indexer: VaultIndexer | null = null;
  let lab: LabApi | null = null;
  let memoryHistory: MemoryHistory | null = null;
  /** ComfyUI, when Nightport started it for an image: stopped on the way out. */
  let comfy: Comfy | null = null;
  /** Ends the pictures being made on the Google plan. */
  let stopPictures: (() => void) | null = null;
  let crewBridge: CrewBridge | null = null;
  let undo: UndoMessages | null = null;
  /** The Settings MCP servers Nightport runs for Codex and Gemini chats: stopped on the way out. */
  let mcpHub: McpHub | null = null;
  /** My browser through the Nightport extension: its port closes on the way out. */
  let browser: BrowserApi | null = null;
  /** Embedded Android emulator and USB device bridge: stops streams and managed emulators on quit. */
  let android: AndroidService | null = null;
  let terminals: Terminals | null = null;
  /** Stops any IPC-owned helpers on quit. */
  let disposeIpc: (() => void) | null = null;
  /** Rewrites _status.json once more on the way out, with nothing running, so no model shows as working. */
  let finalStatus: (() => void) | null = null;
  /** Removes the huddles' own chats (electron/ipc/handlers.ts huddleChat): at start, and on the way out. */
  let removeHuddleChats: (() => void) | null = null;
  /** Phone access (electron/remote): stopped on the way out. */
  let remote: RemoteService | null = null;
  let link: LinkService | null = null;
  let account: AccountService | null = null;
  /** The public edition's updater (electron/update): its timers stop on the way out. */
  let updater: Updater | null = null;
  /** A backup being made or looked into ends with Nightport. */
  let backups: Backups | null = null;
  /** Installs a downloaded update as Nightport closes, once everything else is shut (null: not here). */
  let installAtQuit: (() => (() => void) | null) | null = null;
  /** "Restart to update" was pressed, and stopping what works was agreed to. */
  let restarting = false;
  /** I opened Nightport again while it was quitting. */
  let openAgain = false;
  /** Global Quick-Ask overlay and shortcut manager. */
  let quickAsk: QuickAskManager | null = null;
  let chatFolders: ChatFolders | null = null;
  let vault: Vault | null = null;
  let coalescer: DraftCoalescer | null = null;
  let perfMonitor: EventLoopMonitor | null = null;
  let keepAwake: KeepAwakeController | null = null;

  app.on('second-instance', () => {
    log.info('second_instance');
    // Opened again while it was still ending what it ran: it opens once that is done.
    if (closing) openAgain = true;
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => app.quit());
  // The overlay hides instead of closing; on the way out it must close, or it would cancel the quit.
  app.on('before-quit', () => quickAsk?.dispose());
  // Not on before-quit: "Keep Nightport open" can still call that off, and these would stay shut.
  // Twice, when an AI, a tool server or ComfyUI runs: first everything stops and the chats save, with the window
  // already closed, for QUIT_MAX_MS at most. Then, with none of them left, the database closes.
  let quitStep: 'open' | 'ending' | 'ended' = 'open';
  app.on('will-quit', (e) => {
    if (quitStep === 'ending') return e.preventDefault();
    if (quitStep === 'open') {
      closing = true;
      if (anyLeft()) {
        e.preventDefault();
        quitStep = 'ending';
        const from = Date.now();
        void endAll().finally(() => {
          log.info('programs_ended', { ms: Date.now() - from });
          quitStep = 'ended';
          if (openAgain && !restarting)
            app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
          app.quit();
        });
      }
      stopWork();
      if (quitStep === 'ending') return;
    }
    closeBooks();
  });
  /** What runs is told to stop. */
  const stopWork = () => {
    endProgramThread();
    void browser?.dispose();
    void android?.dispose();
    terminals?.dispose();
    disposeIpc?.();
    account?.cancelSignIn();
    signIns?.dispose();
    perfMonitor?.stop();
    keepAwake?.dispose();
    coalescer?.dispose();
    quickAsk?.dispose();
    void remote?.stop();
    void link?.close();
    updater?.stop();
    backups?.dispose();
    crewBridge?.close();
    mcpHub?.close();
    void lab?.dispose();
    comfy?.stop();
    stopPictures?.();
    indexer?.close();
    memoryHistory?.close();
    chats?.closeAll();
  };
  const closeBooks = () => {
    // Read and noted while the database is open; put in place once nothing of Nightport's is left.
    let putInPlace: (() => void) | null = null;
    try {
      if (!restarting) putInPlace = installAtQuit?.() ?? null;
    } catch (e) {
      log.error('update_at_quit_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    // Only now: until here an AI may still have been in the middle of a step.
    undo?.close();
    chatFolders?.flushPendingSync();
    vault?.finish();
    removeHuddleChats?.();
    finalStatus?.();
    endCopying?.();
    db?.close();
    try {
      putInPlace?.();
    } catch (e) {
      log.error('update_at_quit_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  };

  // Before the first program is started.
  guardStarts();
  void app.whenReady().then(() => {
    // Before any chat can start: typing here goes before the builds and renders chats run.
    lowerChatPrograms();
    keepAhead(() =>
      BrowserWindow.getAllWindows()
        .filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
        .map((w) => w.webContents.getOSProcessId()),
    );
    const dbFile = path.join(userData, 'switchboard.db');
    // A backup I chose before this start goes in place now, while nothing has the database open. When it can't be
    // opened after all, what was here comes back.
    const place: SwapPlace = { userData, dbFile, vaultRoot: switchboardFolder(userData) };
    let onTrial = false;
    try {
      onTrial = atStart(place);
      if (onTrial) log.info('backup_put_in_place');
      try {
        db = openDatabase(dbFile);
      } catch (e) {
        if (!onTrial) throw e;
        log.error('backup_db_open_failed', { error: e instanceof Error ? e.message : String(e) });
        undoPutBack(place, 'Its database could not be opened.');
        onTrial = false;
        db = openDatabase(dbFile);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      log.error('db_open_failed', { error: message });
      if (e instanceof Stuck) dialog.showErrorBox('Nightport is not done moving your data back', message);
      else dialog.showErrorBox("Nightport can't open its database", `${message}\n\nDatabase: ${dbFile}`);
      files.end();
      app.exit(1);
      return;
    }
    endCopying = copyBackApart(db, dbFile, log);

    hardenSession(session.defaultSession, log, devServerUrl);
    servePreviews(log);
    if (!devServerUrl) serveRenderer(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`), log);
    if (app.isPackaged) Menu.setApplicationMenu(null);

    const store = new Store(db);
    // First of all: what is new here and what was here before is told by what is kept already.
    store.settleNewChatMode({
      noFirstStart: !app.isPackaged && process.env.SWITCHBOARD_SKIP_FIRST_START === '1',
    });
    const history = new History(db);
    keepAwake = new KeepAwakeController(store, powerSaveBlocker);
    const git = new GitOps(userData);
    const worktrees = new Worktrees(store, git, worktreesRoot(userData), log);
    const interrupted = store.recoverInterrupted();
    if (interrupted.length) log.warn('chats_interrupted', { chatIds: interrupted });
    const toolEventLogFile = path.join(userData, 'logs', 'tool-events.jsonl');
    const root = switchboardFolder(userData);
    makeClosed(root);
    // Before 2.0 a closed folder could be kept as a whole path, and then closed nothing.
    const closedBefore = excludedFolders(db);
    const closedNow = healClosed(root, closedBefore);
    if (closedNow.join('\n') !== closedBefore.join('\n')) store.setSetting(EXCLUDED_KEY, closedNow);
    // My Claude accounts beyond the default: each signs in to a folder of its own here.
    const claudeAccounts = layer.accounts(store, path.join(userData, 'claude-accounts'));
    // My Codex accounts: each its own CODEX_HOME here. No model may read or change anything in them.
    const codexAccounts = new CodexAccounts(store, path.join(userData, 'codex-accounts'));
    const secretDirs = [path.join(userData, 'keys')];
    // The vault needs the folders and the folders tell the vault about renames, so it's made second.
    const folders = new ChatFolders({
      root,
      store,
      history,
      log,
      // A Codex account's folder is closed whole, as it is to the models (fixedRules below).
      secretDirs: [...secretDirs, codexAccounts.root],
      accountDirs: [claudeAccounts.root],
      files,
      attachments: new Attachments(db),
      onRenamed: (chatId, from, to) => vault?.chatRenamed(chatId, from, to),
      onWritten: (chat) => vault?.writeProjectIndex(chat.projectId),
      projectIndex: (projectId) => vault!.projectIndex(projectId),
      who: (chat) => {
        if (chat.provider !== 'claude') return PROVIDER_NAMES[chat.provider];
        try {
          return `Claude (${claudeAccounts.get(chat.claudeAccount).name} account)`;
        } catch {
          return 'Claude';
        }
      },
    });
    try {
      folders.init();
    } catch (e) {
      log.error('switchboard_folder_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    // Sent pasted screenshots are recycled after a week (at start, then daily).
    const sweepPasted = async () => {
      try {
        const gone = await folders.sweepTemp(PASTED_KEEP_MS, (file) => shell.trashItem(file));
        if (gone) log.info('pasted_images_removed', { count: gone });
      } catch (e) {
        log.warn('pasted_sweep_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    };
    void sweepPasted();
    setInterval(sweepPasted, 24 * 60 * 60 * 1000).unref();
    // Working files of chats untouched for 30 days go to the vault's .trash (Undo in Settings, Storage and backup).
    const oldChats = () => workingChats(store.chatFolderUse());
    const sweepWorking = async (sweep: () => CleanupResult | Promise<CleanupResult>) => {
      try {
        if (!store.getSetting<boolean>(WORKING_CLEANUP_KEY, true)) return;
        const r = await sweep();
        if (r.files) log.info('working_files_trashed', { files: r.files, chats: r.chats });
      } catch (e) {
        log.warn('working_cleanup_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    };
    void sweepWorking(() => cleanupWorkingFiles({ root, chats: oldChats() }));
    const daily = () => void sweepWorking(() => cleanupWorkingFilesSlowly({ root, chats: oldChats }));
    setInterval(daily, 24 * 60 * 60 * 1000).unref();
    vault = new Vault({ root, store, db, log, folders, files });
    removeHuddleChats = () => {
      for (const c of store.tempChats()) {
        // Only ever a folder under .huddles: nothing of mine is in one.
        const dir = c.folder?.startsWith('.huddles/') ? folders.existing(c)?.dir : undefined;
        try {
          void chats?.endChat(c.id);
          // Anything a model still put in the temporary artifacts folder goes to my Downloads first.
          const left = dir ? path.join(dir, 'artifacts') : null;
          const out = dir ? huddleOutput(dir) : null;
          if (left && out && existsSync(left) && readdirSync(left).length)
            cpSync(left, out, { recursive: true, force: false });
          // A huddle that made nothing leaves nothing in Downloads.
          if (out && existsSync(out) && !readdirSync(out).length) rmSync(out, { recursive: true, force: true });
          store.purgeTempChat(c.id);
          if (dir) {
            folders.letGo(dir);
            rmSync(dir, { recursive: true, force: true });
          }
        } catch (e) {
          log.warn('huddle_chat_remove_failed', { id: c.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    // A huddle's models save what they make for me in Downloads (providers/attachments.ts). Tests
    // with the stand-in models use a Downloads of their own, never mine.
    setDownloadsFolder(fakeProviders ? path.join(app.getPath('userData'), 'Downloads') : app.getPath('downloads'));
    // Left from last time (Nightport closed mid-huddle, or crashed).
    removeHuddleChats();
    const theVault = vault;
    theVault.init();
    // My about-me and rules: any chat may change them; the version before each change is kept.
    const memHistory = new MemoryHistory(root, log);
    memHistory.start();
    memoryHistory = memHistory;
    // Chat folders named by the UTC date (before local dates) take their local names, once, now,
    // while no session is running. A folder Windows won't let go of is tried again next time.
    try {
      const renamed = folders.renameAll();
      if (renamed) log.info('chat_folders_renamed', { count: renamed });
    } catch (e) {
      log.warn('chat_folders_rename_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    // Chats opened with New chat and left with nothing sent (Nightport closed while one was open,
    // or made before they went on their own): gone, as if never made.
    try {
      const lost = discardAllEmpty({ store, folders, log }, store.getSetting<number[]>(DRAFTED_KEY, []));
      for (const p of lost) theVault.writeProjectIndex(p);
      if (lost.length) theVault.writeHome();
    } catch (e) {
      log.warn('empty_chats_discard_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    // Nightport closed in the middle of their turn, before their transcripts had it.
    if (interrupted.length)
      for (const id of store.chatIdsWithFolder()) if (interrupted.includes(id)) void folders.writeTranscriptAsync(id);
    const toolLog = toolEventWriter(files, toolEventLogFile, () => toolEventLogEnabled(store));
    const memory = createMemoryService({
      db,
      dbFile,
      script: scriptForNode('stdio-server.cjs'),
      dataDir: userData,
      vaultRoot: root,
      op: (name) => perfMonitor?.beginOp(name) ?? (() => undefined),
    });
    const cipher: Cipher = {
      // On Linux without a keyring, Chromium has only a fixed password anyone can look up. These calls
      // then answer false and refuse to encrypt (Electron 45.3.3, tests/qa/linux-keyring). The Async
      // ones, which replace them in Electron 46, answer true and use that password, and the backend's
      // name doesn't tell: after a switch to them, a value whose sealed bytes start with "v10" must
      // count as unavailable.
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
    };
    const secrets = new Secrets(path.join(userData, 'keys'), cipher);
    // Undo: a copy of a project's files, in a thread of its own, and a look at them around each message.
    const undoDir = path.join(userData, 'undo');
    const copiesRoot = worktreesRoot(userData);
    const keep = undoKeep(store.getSetting(UNDO_KEEP, null));
    const undoes = new UndoMessages({
      copies: openUndoCopies(
        undoWorkerFile(__dirname),
        undoDir,
        () => undoKey(secrets),
        {
          // None of Nightport's own data, wherever a link of mine moved a part of it.
          never: [userData, ...secretDirs, claudeAccounts.root, codexAccounts.root],
          // A test run has its projects' copies and its vault in there too.
          except: [copiesRoot, root],
          days: keep.days,
          capBytes: undoCap(keep),
          // A message waits this long for its look, at most.
          waitMs: 15_000,
        },
        (error) => log.warn('undo_thread_ended', { error }),
      ),
      say: (chatId, text) => chats?.note(chatId, text),
      copying: (now) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('undo:copying', now);
      },
      changed: (chatId, messageId) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('undo:changed', { chatId, messageId });
      },
      words: (chatId, messageId) => {
        const m = history.getMessage(chatId, messageId);
        return m?.type === 'message' ? m.text : null;
      },
      title: (chatId) => {
        try {
          return store.getChat(chatId).title;
        } catch {
          return null;
        }
      },
      log,
    });
    undo = undoes;
    // Nothing stays of a project I removed, also when Nightport ended before its copies were gone.
    const tidy = async () => {
      await undoes.forgetGone(
        store.goneFolders(),
        store.workFolders().map((w) => w.folder),
      );
      await undoes.tidy();
    };
    setTimeout(() => void tidy(), 5 * 60_000).unref();
    setInterval(() => void tidy(), 24 * 60 * 60_000).unref();
    const undoChat = (chatId: number): MessageChat => {
      const c = store.getChat(chatId);
      return {
        id: c.id,
        provider: c.provider,
        projectId: c.projectId,
        folder: worktrees.cwd(c),
        own: c.worktreePath !== null,
      };
    };
    const zestssh = new ZestSshConnector({
      stateStore: store,
      secretStore: new CipherZestSshSecretStore(path.join(userData, 'keys'), cipher),
      transport: desktopTransport,
    });
    void zestssh.wake().catch(() => log.warn('zestssh_init_failed', {}));
    store.onForgetZestSsh = (id) => {
      void zestssh.forgetChat(id).catch(() => log.warn('zestssh_cleanup_failed', { chatId: id }));
    };
    const mcpServers = new McpServers(store, secrets);
    // My browser, through the Nightport extension: the built-in MCP server "browser" while it's on.
    browser = layer.browser({
      log,
      version: app.getVersion(),
      dataDir: userData,
      getSetting: (k, f) => store.getSetting(k, f),
      setSetting: (k, v) => store.setSetting(k, v),
      getSecret: () => secrets.get('browser'),
      setSecret: (v) => secrets.set('browser', v),
      refusedFile: (f) => folders.refused(f),
      // Tests with the stand-in models call the browser's tools directly (never in a real build).
      ...(fakeProviders && process.env.NIGHTPORT_BROWSER_MCP_FILE
        ? { announce: (s) => writeFileSync(process.env.NIGHTPORT_BROWSER_MCP_FILE!, JSON.stringify(s)) }
        : {}),
    });
    const theBrowser = browser;
    theBrowser
      ?.start()
      .catch((e: unknown) => log.warn('browser_link_failed', { error: e instanceof Error ? e.message : String(e) }));
    /**
     * The servers every chat gets: the ones I turned on in Settings, my browser while it's on,
     * and the Android device bridge while it's on.
     */
    const chatServers = (projectId?: number) => {
      const own = [theBrowser?.server(), android?.server()].filter((s): s is NonNullable<typeof s> => Boolean(s));
      return [...mcpServers.enabled(projectId), ...own];
    };
    // Connections, model profiles and crews; API keys stay in secrets.
    const profiles = new Profiles(db, EDITION, (cid) => secrets.hasConnection(cid));
    // What a Claude chat gets: the servers I turned on, and the lab once I've let Claude use it.
    // A project's profile does not narrow this list. A profile never takes a server out of reach for
    // any model: for Codex and Gemini it only decides which tools are listed with their schemas and
    // which sit behind the catalog search (mcp/hub.ts), and Claude Code holds tool schemas back by
    // itself when there are many. So every model in a project can reach the same servers.
    let onMcpTokenUpdated: (() => void) | undefined;
    const oauthRefreshCooldown = new Map<string, number>();
    // One refresh at a time per server, shared by whoever needs it: services that rotate refresh
    // tokens (Hydra) treat a second use of the old one as theft and sign the account out.
    const oauthRefreshing = new Map<string, Promise<void>>();
    /** A remote server signed in with OAuth (no Authorization header of my own), or null. */
    const oauthOf = (s: ResolvedMcpServer | null) => {
      if (!s || s.transport === 'stdio' || !s.url) return null;
      if (Object.keys(s.headers).some((k) => k.toLowerCase() === 'authorization')) return null;
      return s as typeof s & { url: string };
    };
    const oauthServer = (name: string) => oauthOf(mcpServers.on(name));
    const refreshOAuthNow = (s: { name: string; url: string; headers: Record<string, string> }) => {
      const going = oauthRefreshing.get(s.name);
      if (going) return going;
      oauthRefreshCooldown.set(s.name, Date.now());
      const run = (async () => {
        try {
          const res = await refreshMcpOAuthToken({
            serverName: s.name,
            url: s.url,
            headers: s.headers,
            secrets,
            onTokenUpdated: () => onMcpTokenUpdated?.(),
          });
          if (res.refreshed) log.info('mcp_oauth_refreshed', { name: s.name });
          else if (res.error) log.warn('mcp_oauth_refresh_failed', { name: s.name, expired: res.expired });
        } catch (err) {
          log.warn('mcp_oauth_refresh_failed', {
            name: s.name,
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          oauthRefreshing.delete(s.name);
        }
      })();
      oauthRefreshing.set(s.name, run);
      return run;
    };
    const refreshExpiringOAuth = async (onlyServer?: string, force = false) => {
      if (fakeProviders) return;
      const now = Date.now();
      for (const s of mcpServers.enabled()) {
        if (onlyServer && s.name !== onlyServer) continue;
        const o = oauthOf(s);
        if (!o) continue;
        const stored = readStoredOAuth(secrets, o.name, o.url);
        if (!stored?.tokens?.refresh_token) continue;
        if (!force && !isOAuthTokenExpiring(stored, oauthRefreshSkew(stored), now)) continue;
        if (oauthRefreshing.has(o.name)) continue;
        if (now - (oauthRefreshCooldown.get(o.name) ?? 0) < 30_000) continue;
        // The list may be older than another server's refresh: this one as it is now, if it's still on.
        const current = oauthServer(o.name);
        if (current) await refreshOAuthNow(current);
      }
    };
    // Claude chats reach OAuth servers through a relay on this PC that adds the token as it is at
    // each request (mcp/oauth-proxy.ts): their settings never change when a token is renewed, so a
    // long job keeps its connection. Until the relay is up, a chat gets the token directly.
    const oauthProxy = new OAuthProxy({
      server: (name) => {
        const s = oauthServer(name);
        return s && s.transport === 'http' ? { url: s.url, headers: s.headers } : null;
      },
      token: (name) => {
        const s = oauthServer(name);
        return s ? storedOAuthAccessToken(secrets, name, s.url) : null;
      },
      refresh: async (name) => {
        const s = oauthServer(name);
        if (!s) return;
        // Renewed a moment ago by someone else: the retry uses that one.
        if (!oauthRefreshing.has(name) && Date.now() - (oauthRefreshCooldown.get(name) ?? 0) < 5_000) return;
        await refreshOAuthNow(s);
      },
      log,
    });
    if (!fakeProviders)
      oauthProxy
        .start()
        .then(() => onMcpTokenUpdated?.())
        .catch((e: unknown) =>
          log.warn('mcp_proxy_start_failed', { error: e instanceof Error ? e.message : String(e) }),
        );
    const forClaude = (s: ReturnType<typeof chatServers>[number]) =>
      oauthProxy.running && s.transport === 'http' && s.oauthAccessToken && oauthOf(s)
        ? oauthProxy.configFor(s.name)
        : claudeConfig(s);
    const mcpLink: McpLink = {
      servers: (projectId) => Object.fromEntries(chatServers(projectId).map((s) => [s.name, forClaude(s)])),
      onServerError: (name) => {
        void refreshExpiringOAuth(name, true);
      },
      lab: () => (lab && store.getSetting<unknown>(LAB_FOR_CLAUDE_KEY, false) === true ? lab : null),
    };
    const tiers = new Tiers(db);
    const handoffs = new Handoffs(db, history, tiers);
    const generalIds = () => {
      const id = store.getSetting<number | null>(GENERAL_PROJECT_KEY, null);
      return id ? [id] : [];
    };
    // Images (Gemini, ComfyUI on this PC) and ask_local. Test builds answer from stand-ins, offline.
    const localFetch = fakeProviders ? fakeLocalFetch() : undefined;
    const home = app.getPath('home');
    const localAi: LocalAi = new LocalAi({
      store,
      db,
      history,
      log,
      comfy: (comfy = new Comfy({
        config: () => ({ folder: localAi.comfyFolder(), workflow: localAi.workflowFile() }),
        builtIn: BUILTIN_WORKFLOW,
        log,
        fetch: localFetch,
      })),
      gemini: new GeminiImages({
        key: () => secrets.get('gemini'),
        model: () => localAi.geminiModel(),
        fetch: localFetch,
      }),
      // Without a key, on the person's Google plan. Test builds never start Google's program for it.
      plan: fakeProviders
        ? undefined
        : new PlanPictures({
            agy: async () => {
              const command = await layer.signInPrograms.gemini.find();
              return command ? { command, prefix: [] } : null;
            },
            home: path.join(userData, 'agy-pictures'),
          }),
      chatFolder: (chatId) => folders.ensure(chatId),
      localModel: async () =>
        fakeProviders ? 'fake-local' : (providerDefaults(store).ollama?.model ?? (await firstLocalModel())),
      detectComfy: () =>
        fakeProviders
          ? 'C:\\fake\\ComfyUI_windows_portable'
          : findComfy([
              'C:\\ComfyUI',
              path.join(home, 'ComfyUI'),
              path.join(home, 'Documents', 'ComfyUI'),
              path.join(app.getPath('appData'), '..', 'Local', 'Programs', 'ComfyUI'),
            ]),
      fetch: localFetch,
    });
    stopPictures = () => localAi.stopPictures();
    // Claude's crew tools (other chats, helpers): the IPC layer fills them in once chats exist.
    const crew: CrewLink = {
      tools: null,
      // As its session finds it when it starts: Codex and Gemini go through the tool server, which needs Node.
      reaches: (chatId) => {
        const { provider, projectId } = store.getChat(chatId);
        if (provider === 'codex' || provider === 'gemini')
          return memory.serverCommand({ projectId, chatId }, provider) !== null;
        return provider === 'claude';
      },
    };
    const localAiTools: LocalAiTools = {
      ask: (prompt, chatId) => localAi.ask(prompt, chatId),
      makeImage: (o) =>
        localAi
          .makeImage({ chatId: o.chatId, prompt: o.prompt, aspect: o.aspect, maker: o.with, by: o.by })
          .then(madeImageText),
    };
    /** A small preview of an image for a card, as a data: URL. */
    const imagePreview = (file: string): string | null => {
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return null;
      const { width } = img.getSize();
      return `data:image/jpeg;base64,${(width > 480 ? img.resize({ width: 480, quality: 'good' }) : img).toJPEG(82).toString('base64')}`;
    };
    // _status.json (Phase 10.6): set up once the router can say who's ready; non-draft chat events nudge it.
    let statusWriter: StatusWriter | null = null;
    const draftCoalescer = new DraftCoalescer((chatId, event, forMainWindow, seq) => {
      const envelope: ChatEventEnvelope = { chatId, event, seq };
      if (forMainWindow && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('chat:event', envelope);
      quickAsk?.forwardChatEvent(envelope);
      remote?.broadcast('chat:event', envelope);
      link?.chatEvent(chatId, event);
    });
    coalescer = draftCoalescer;
    chatFolders = folders;
    const perf = new EventLoopMonitor({
      context: () => {
        const list = chats?.activity() ?? [];
        return {
          busyChats: list.filter((a) => a.busy).length,
          waitingChats: list.filter((a) => a.waiting > 0).length,
        };
      },
      onStall: (s) => log.warn('perf_main_stall', { ...s }),
    });
    perfMonitor = perf;
    perf.start();
    const emitChat = (chatId: number, event: UiEvent) => {
      draftCoalescer.push(chatId, event);
      // A question for me, or a finished turn, while my phone is away and not connected: it is
      // woken (a data-only push with nothing of the chat in it) so it can connect and show it.
      if ((event.kind === 'permission' || (event.kind === 'busy' && !event.busy)) && link?.phonesAsleep())
        void account?.wakePhones();
      if (event.kind !== 'draft' && event.kind !== 'draft-clear') statusWriter?.schedule();
      // A turn that starts in a snoozed chat (a schedule, another chat's message) brings it back, for its answer.
      if (event.kind === 'busy' && event.busy) {
        const woken = store.wakeSnoozed(chatId);
        if (woken) emitChat(chatId, { kind: 'chat', chat: woken });
      }
      if (event.kind === 'busy' || event.kind === 'tasks') {
        keepAwake?.sync(chats?.workingChats().length ?? 0);
        if (event.kind === 'busy' && !event.busy) refreshPlan(chatId);
      }
      // The Brain reloads its graph on these; a finished turn or a new chat must show, not wait out the cache.
      if ((event.kind === 'busy' && !event.busy) || event.kind === 'chat' || event.kind === 'handoffs') {
        if (db) graphChanged(db);
      }
    };
    /**
     * After a Claude turn, its still-running process is asked for the plan's windows (at most every
     * 5 minutes), so the status bar stays current without starting Claude Code just for that.
     */
    const refreshPlan = (chatId: number) => {
      try {
        const chat = store.getChat(chatId);
        if (chat.provider !== 'claude') return;
        const p = chats?.provider('claude');
        if (!p?.planUsage) return;
        // The chat's own account: a Work chat's turn says nothing about the Personal plan.
        const dir = claudeAccounts.configDir(chat.claudeAccount);
        const before = p.lastPlanUsage?.(dir)?.checkedAt;
        void p.planUsage(5 * 60_000, dir).then((plan) => {
          if (plan.checkedAt !== before) emitChat(chatId, { kind: 'plan' });
        });
      } catch {
        // No Claude provider, or the chat is gone: nothing to refresh.
      }
    };
    /** A model's proposal becomes a draft; the proposer is the chat's own model, bound here. */
    const propose = (p: Proposal & { chat: Chat; sourceMessageId?: number | null }) => {
      const h = handoffs.propose({ ...p, proposer: p.chat.provider });
      log.info('handoff_proposed', { id: h.id, chatId: h.chatId, proposer: h.proposer, targetTier: h.targetTier });
      emitChat(p.chat.id, { kind: 'handoffs' });
      return h;
    };
    const expireHandoffs = () => {
      for (const chatId of handoffs.expire()) emitChat(chatId, { kind: 'handoffs' });
    };
    expireHandoffs();
    setInterval(expireHandoffs, 60 * 60_000).unref();
    // What Claude with a key cost this month: chats on it (my own versions too: 'api' has a cost only for a key from
    // Anthropic), the router's key apart, and the Brain's assistant.
    const tier2Spent = () =>
      history.spentSince('claude-api', monthStart()) +
      history.spentSince('api', monthStart()) +
      (db ? spentThisMonth(db, monthStart()) : 0);
    // The pipe Codex's and Gemini's tool server uses for the other chats and my Settings servers
    // (electron/chat/crew-bridge.ts, electron/chat/seat.ts).
    const bridge = new CrewBridge();
    crewBridge = bridge;
    bridge
      .start()
      .catch((e: unknown) => log.warn('crew_bridge_failed', { error: e instanceof Error ? e.message : String(e) }));
    // My Settings servers for Codex and Gemini: Nightport connects to them itself, so their keys stay here.
    const hub = new McpHub(
      (projectId) => chatServers(projectId),
      (s) =>
        connectMcp(s, {
          version: app.getVersion(),
          secrets,
          onTokenUpdated: () => onMcpTokenUpdated?.(),
          renew: async () => {
            const o = oauthServer(s.name);
            if (!o) return;
            // One just tried and failed: the request goes on with what there is.
            if (!oauthRefreshing.has(o.name) && Date.now() - (oauthRefreshCooldown.get(o.name) ?? 0) < 30_000) return;
            await refreshOAuthNow(o);
          },
        }),
      (projectId, chatId) => {
        if (projectId == null) return undefined;
        const map = parseProjectProfileMap(store.getSetting<unknown>(PROJECT_PROFILES_SETTING_KEY, {}));
        const profileId = map[String(projectId)];
        const def = projectProfileById(profileId);
        if (!def) return undefined;
        const roleName = chatId != null ? (store.getChat(chatId)?.teamRoleName ?? null) : null;
        return {
          profileLabel: roleName ? `${def.title} (${roleName})` : def.title,
          preferredServers: profilePreferredServers(profileId, roleName),
        };
      },
    );
    mcpHub = hub;
    const providers = buildProviders(
      log,
      memory,
      {
        key: () => secrets.get('tier2'),
        budget: () => ({ spent: tier2Spent(), cap: tier2Cap(store) }),
      },
      localAiTools,
      crew,
      mcpLink,
      { bridge, link: crew, hub, editMemory: (args) => memory.editMemory('update_memory', args) },
      path.join(userData, 'agy'),
      undoes,
    );
    onMcpTokenUpdated = () => providers.claude?.refreshMcp?.();
    if (!fakeProviders) {
      // Proactively refresh expiring OAuth tokens so Claude chats never stay on a stale Bearer header.
      void refreshExpiringOAuth();
      // Every minute: a check reads the key file only; a refresh runs only near a token's end.
      setInterval(() => void refreshExpiringOAuth(), 60_000).unref();
    }
    // No model reads or changes Nightport's keys or a Claude account's sign-in.
    const fixedRules = [
      ...vaultDenyRules(root),
      ...secretFolderRules([...secretDirs, undoDir]),
      ...accountFolderRules(claudeAccounts.root),
      ...secretFolderRules([codexAccounts.root]),
    ];
    const database = db;
    const pluginDir = path.join(userData, 'vault-plugin');
    // the user's go-ahead for messages between chats: one secret for this install, each chat's code from it.
    let goAheadSecret = store.getSetting<string>(GO_AHEAD_SECRET_KEY, '');
    if (!/^[a-f0-9]{64}$/.test(goAheadSecret)) {
      goAheadSecret = newSecret();
      store.setSetting(GO_AHEAD_SECRET_KEY, goAheadSecret);
    }
    const goAhead = new GoAhead(goAheadSecret);
    // A huddle's final handoff, for the members' models: it goes along with their next message.
    const handoffNotes = new HandoffNotes(store);
    // What a project's other chats finished goes with its lead's next message (a command stays alone).
    const withLeadNews = (chatId: number, text: string, itemId: number) => {
      const news = /^\s*\//.test(text) ? '' : (crew.leadNews?.(chatId, itemId) ?? '');
      return news ? `${news}\n\n${text}` : text;
    };
    const sharedNews = new SharedMediaNews(
      store,
      () => (database.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM chats').get() as { id: number }).id,
    );
    // Skills: Nightport's own, the vault's, and Claude Code's (default ~/.claude and each Claude account's).
    const skillModes = () => asModes(store.getSetting<unknown>(SKILL_MODES_KEY, {}));
    // One chat's, or the Skills page's; without either, what every chat has.
    const skillsNow = (where?: { chatId: number } | 'page') => {
      const dirs = [
        // Never this PC's own in a test.
        ...(fakeProviders ? [] : [path.join(os.homedir(), '.claude')]),
        ...claudeAccounts
          .list()
          .map((a) => claudeAccounts.configDir(a.id))
          .filter((d): d is string => Boolean(d)),
      ];
      // The tool server that Codex and Gemini start reads these from the database.
      if (JSON.stringify(store.getSetting<unknown>(SKILL_DIRS_KEY, null)) !== JSON.stringify(dirs))
        store.setSetting(SKILL_DIRS_KEY, dirs);
      const roblox =
        where === 'page'
          ? robloxSkillProjects(database).length > 0
          : where !== undefined && hasRobloxSkills(database, { projectId: 0, chatId: where.chatId });
      return allSkills(root, skillModes(), claudeOwnSkills(dirs, root), roblox);
    };
    const skillGuide = new SkillGuide(
      (chatId) => skillsNow({ chatId }),
      (chatId) => crew.gameEngine?.(chatId) ?? null,
    );
    const resourceLocks = new ResourceLockManager();
    android = new AndroidService(
      {
        log,
        version: app.getVersion(),
        locks: resourceLocks,
        chatInfo: (chatId) => {
          try {
            const c = store.getChat(chatId);
            return { holderLabel: c.title, worktreePath: c.worktreePath ?? store.getProject(c.projectId).path };
          } catch {
            return null;
          }
        },
        getSetting: (k, f) => store.getSetting(k, f),
        setSetting: (k, v) => store.setSetting(k, v),
        onFrame: (frame) => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('android:frame', frame);
        },
      },
      { fake: fakeProviders || (!app.isPackaged && process.env.SWITCHBOARD_FAKE_ANDROID === '1') },
    );
    const theAndroid = android;
    terminals = new Terminals({
      // With the first terminal: its native part isn't needed for anything else.
      load: () => import('node-pty') as Promise<PtyModule>,
      send: (event) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('terminal:event', event);
      },
      log,
    });
    theAndroid
      .start()
      .catch((e: unknown) => log.warn('android_bridge_failed', { error: e instanceof Error ? e.message : String(e) }));
    resourceLocks.subscribe((snapshot) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('locks:changed', snapshot);
      }
    });
    // The budget pacer is made with the IPC layer; the chat manager reaches it through this.
    const budgetLink: BudgetLink = { usage: null, guard: null };
    const withReview = (chatId: number, text: string, sent: string) => {
      const brief = reviewBrief(text, () =>
        knowledgeAccess(database, { chatId, projectId: store.getChat(chatId).projectId }),
      );
      return brief ? sent + '\n\n' + brief : sent;
    };
    chats = new ChatManager({
      stopped: (chatId) => localAi.stopPictures(chatId),
      // Without the internet a chat that says nothing isn't hanging.
      silence: { online: () => net.isOnline() },
      folderExists: existsSync,
      turnUsage: (chatId, usage) => budgetLink.usage?.(chatId, usage),
      budgetGuard: (chatId) => budgetLink.guard?.(chatId) ?? null,
      onCut: (chatId, messageId) => {
        handoffNotes.cut(chatId, messageId);
        skillGuide.cut(chatId, messageId);
        crew.leadCut?.(chatId, messageId);
      },
      onModelChanges: (chatId) => crew.leadModelChanges?.(chatId),
      forModel: (chatId, text, itemId) =>
        // The assistant's brief rides along with each message: the model reads it, nothing stores it.
        crew.assistantChatId === chatId
          ? `${ASSISTANT_BRIEF}\n\nthe user says:\n${goAhead.reveal(chatId, text)}`
          : handoffNotes.withMessage(
              chatId,
              sharedNews.withMessage(
                chatId,
                store.getChat(chatId).provider,
                withLeadNews(
                  chatId,
                  // Only what I typed asks for a skill: another chat's message, a reminder or a huddle doesn't.
                  goAhead.isTyped(chatId, text)
                    ? withReview(
                        chatId,
                        text,
                        skillGuide.withMessage(
                          chatId,
                          store.getChat(chatId).provider,
                          text,
                          goAhead.reveal(chatId, text),
                          itemId,
                        ),
                      )
                    : goAhead.reveal(chatId, text),
                  itemId,
                ),
                sharedMediaNote(sharedMediaDir(root), canEdit(store, store.getChat(chatId).provider)),
              ),
              itemId,
            ),
      typedByMe: (chatId, text) => goAhead.isTyped(chatId, text),
      isAssistant: (chatId) => crew.assistantChatId === chatId,
      onTurnStarting: (chatId, itemId) => {
        const moved = worktrees.beforeTurn(store.getChat(chatId), itemId, (text) => chats?.note(chatId, text));
        // The assistant changes no files, and chats of a huddle that only give ideas don't either.
        if (crew.assistantChatId === chatId || crew.onlyReads?.(chatId)) return moved;
        const look = () => undoes.before(undoChat(chatId), itemId);
        if (!moved) return look();
        // Not when it was stopped meanwhile: nobody would end that turn.
        return moved.then(() => (chats?.isBusy(chatId) && chats.turnItem(chatId) === itemId ? look() : undefined));
      },
      onOwnTurn: (chatId, itemId) => {
        if (crew.assistantChatId !== chatId && !crew.onlyReads?.(chatId)) undoes.byItself(undoChat(chatId), itemId);
      },
      onTurnEnded: (chatId, stopped) => {
        undoes.after(chatId);
        if (crew.assistantChatId === chatId) crew.assistantTurnEnded?.(chatId, stopped);
        crew.turnEnded?.(chatId, stopped);
        resourceLocks.releaseForChat(chatId, { force: stopped });
      },
      goAheadCode: (chatId) => goAhead.code(chatId),
      onChatsAsked: (chatId, itemId, askers) => crew.asked?.(chatId, itemId, askers),
      store,
      history,
      queue: new MessageQueue(db),
      providers,
      log,
      denyRules: () => [...denyRules(store), ...fixedRules, ...excludedReadRules(root, excludedFolders(database))],
      chatsDir: () => path.join(root, VAULT.chats),
      claudeConfigDir: (chat) =>
        chat.provider === 'codex'
          ? codexAccounts.home(chat.codexAccount)
          : claudeAccounts.configDir(chat.claudeAccount),
      memoryFiles: () => [path.join(root, 'memory', 'about-me.md'), path.join(root, 'memory', 'rules.md')],
      trustedMcpServers: () => [
        'switchboard',
        'lab',
        // Its reading tools skip the card; acting on a page has its own rule (browserAct).
        'browser',
        ...mcpServers
          .views()
          .filter((s) => s.trustReadOnly)
          .map((s) => s.name),
      ],
      toolServer: (name) => mcpServers.views().find((s) => s.name === name) ?? null,
      // Clicking, typing or a key on a page in my browser: a card unless I allowed the site.
      browserAct: (tool, input) => theBrowser?.act(tool, input) ?? null,
      allowBrowserSite: (site) => {
        theBrowser?.allowSite(site);
      },
      // An Android device step: its own gate (the android lock, a fresh card for acting).
      androidAct: (chatId, tool, input) => theAndroid.act(chatId, tool, input),
      memoryWritten: (files) => {
        const dir = path.resolve(root, 'memory').toLowerCase();
        return files.some((f) =>
          path
            .resolve(f)
            .toLowerCase()
            .startsWith(dir + path.sep),
        )
          ? memHistory.check()
          : [];
      },
      apiTarget: (chat) => apiTargetFor(profiles, secrets, chat.profileId),
      versionWords: (chat) => profiles.findVersion(chat.profileId)?.always ?? null,
      workspaceRoot: (chat, cwd) => grantedWorkspace(store, profiles, chat, cwd),
      reviewDiff: (cwd, base) => git.reviewDiff(cwd, base),
      preamble: (projectId, provider) =>
        startText({
          memory: theVault.preamble(projectId),
          projects: store.listProjects(),
          currentId: projectId,
          skipIds: generalIds(),
          provider,
          editor: canEdit(store, provider),
          tier: tiers.get(provider)?.tier,
          lab: provider === 'claude' && lab ? layer.labPreamble : '',
        }),
      // The vault, the graph, the other chats and the local model, by the tools its session really has.
      toolNote: (provider, has) =>
        toolNote(provider, tiers.get(provider)?.tier, (how) => theVault.knowledgeNote(how), has),
      knowledge: (scope, unheard) => memory.sessionKnowledge(scope, unheard),
      sharedMedia: () => sharedMediaDir(root),
      projectFolders: (chat) => otherProjectFolders(store.listProjects(), chat.projectId, generalIds()),
      // Tier 1 (Local) models get the three read-only tools, bound to the chat and the model.
      tier2Tools: (chat) =>
        tiers.get(chat.provider)?.tier === 1
          ? {
              searchHistory: (scope, args) => memory.search(scope, args),
              searchVault: (args) => memory.searchVault(args, { readNote: false }),
              brief: (args) => memory.brief(args),
              proposeHandoff: (args) => {
                const h = propose({ chat, to: args.to, summary: args.summary, body: args.body });
                return `Draft saved for the user to review (handoff ${h.id}, to Tier ${h.targetTier}). Nothing has been sent. Tell the user it is waiting on the Handoffs page.`;
              },
              // My homelab's read-only tools, once /lab (or an earlier call) has listed them.
              lab: lab ? { tools: () => lab!.known(), call: (name, args) => lab!.call(name, args) } : undefined,
              // Images, saved in this chat's own folder.
              image: (args) => localAiTools.makeImage({ ...args, chatId: chat.id, by: chat.provider }),
            }
          : undefined,
      tierOf: (provider) => tiers.get(provider)?.tier,
      proposeHandoff: (p) => void propose(p),
      skills: (provider) => {
        try {
          const folder = absOf(root, VAULT.skills);
          return provider === 'claude'
            ? { plugin: syncSkillsPlugin(root, pluginDir, pluginExtras(root, skillModes())), note: '', folder }
            : { plugin: null, note: skillsNote(skillsNow()), folder };
        } catch (e) {
          log.warn('skills_sync_failed', { error: e instanceof Error ? e.message : String(e) });
          return undefined;
        }
      },
      toolEvent: (entry) => {
        if (entry.event === 'tool_start' && typeof entry.chatId === 'number' && typeof entry.tool === 'string') {
          try {
            const chat = store.getChat(entry.chatId);
            // A chat in its own worktree works on the same files under another folder.
            const root = chat.worktreePath ?? store.getProject(chat.projectId).path;
            watchActivity.record(chat.id, chat.provider, chat.projectId, entry.tool, entry.input, root);
          } catch {
            // Chat may be temporary or already deleted.
          }
        }
        toolLog(entry);
        if (typeof entry.chatId === 'number') {
          const { chatId, ...rest } = entry;
          folders.appendToolLog(chatId, rest);
        }
      },
      folders,
      emit: emitChat,
      inHuddle: (chatId) => crew.inHuddle?.(chatId) ?? false,
      outside: (from, to) => crew.outside?.(from, to) ?? null,
      taskLead: (chatId, item) => crew.taskLead?.(chatId, item) ?? null,
      teamNote: (chatId, chats) => crew.teamNote?.(chatId, chats) ?? '',
      studioNote: (chatId, chats) => crew.studioNote?.(chatId, chats) ?? '',
      leadNote: (chatId, start) => crew.leadNote?.(chatId, start) ?? (() => ''),
      mayHuddle: (chatId) => crew.mayHuddle?.(chatId) ?? false,
      onlyReads: (chatId) => crew.onlyReads?.(chatId) ?? false,
      notify: (title, body, chatId, about = 'needsMe') => {
        if (mainWindow?.isFocused() || !Notification.isSupported() || !store.notices()[about]) return;
        // Recording mode: a Windows notification is on screen too, and it would name the chat.
        const hide = store.getSetting<{ on?: unknown } | null>('recordingMode', null)?.on === true;
        const n = new Notification({ title, body: hide ? 'A chat has something for you.' : body, silent: false });
        n.on('click', () => {
          // The chat it is about, not whatever was open last. The assistant's chat has no page of its own.
          if (chatId !== undefined && chatId !== crew.assistantChatId && quickAsk) quickAsk.focusChatInMain(chatId);
          else mainWindow?.focus();
        });
        n.show();
      },
    });

    // The vault index: a full scan now, then the file watcher keeps it current.
    const manager = chats;
    /** Names background work to the freeze recorder, so a stall in the log says what held things up. */
    const op = (name: string) => perf.beginOp(name);
    indexer = new VaultIndexer({
      root,
      db,
      log,
      op,
      heard: (rel) => skillsHeard(root, rel),
      watch: watchFolders,
      onChange: (changes) => {
        if (changes.some((c) => c.kind === 'research' || c.kind === 'library' || c.kind === 'claude-ai'))
          theVault.writeHome();
        // Research saved from the desktop app shows up in its chat as it arrives.
        for (const c of changes) {
          const saved = c.saved ? Date.parse(c.saved) : NaN;
          if (c.kind !== 'research' || !c.added || !c.chatId || !(Date.now() - saved < 15 * 60_000)) continue;
          try {
            manager.note(c.chatId, `Research came back: "${c.title}". It's under Research in this chat's Files.`);
          } catch {
            // The chat is gone or archived.
          }
        }
      },
    });
    // First: what changes while the vault is read is heard of then.
    indexer.watch();
    try {
      const changed = indexer.scan();
      log.info('vault_indexed', { changed: changed.length });
      theVault.writeHome();
    } catch (e) {
      log.error('vault_index_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    rememberSkills(root);

    const tier2Provider = providers['claude-api'] instanceof ClaudeApiProvider ? providers['claude-api'] : null;
    const providerStatus = () =>
      fakeProviders
        ? Promise.resolve(
            PROVIDER_IDS.map((id) => ({
              id,
              ok: true,
              detail: 'Fake provider',
              signIn: '',
              ...(id === 'claude-api' && !secrets.has('tier2') ? { unused: true } : {}),
            })),
          )
        : providerStatuses(
            providers.ollama instanceof OllamaProvider ? providers.ollama : null,
            { keySet: secrets.has('tier2'), busy: tier2Provider?.busy ?? false },
            layer.statuses,
          );
    /** Whether a model can take a message now: Claude (API) needs a key, no rest, room under its cap. */
    const ready = (p: ProviderId) =>
      p === 'claude-api' && tier2Provider ? tier2Provider.unavailable() === null : true;
    // The router (Phase 10.5): Ollama first, then Haiku through the API on the router key, or the
    // Tier 2 key while Tier 2 can use it. Fake mode uses keyword rules (or a scripted failure).
    const router = new Router({
      db,
      store,
      tiers,
      history,
      ready,
      suggests: {
        on: () => store.getSetting<boolean>('router.suggest', false),
        set: (on) => store.setSetting('router.suggest', on),
      },
      classifiers: () =>
        fakeProviders
          ? [fakeClassifier(process.env.SWITCHBOARD_FAKE_CLASSIFIER)]
          : [
              ...(providers.ollama instanceof OllamaProvider ? [ollamaClassifier(providers.ollama)] : []),
              routerClassifier({
                key: () =>
                  secrets.get('router') ?? (tier2Provider?.unavailable() === null ? secrets.get('tier2') : null),
                paidBy: () => (secrets.get('router') ? 'router' : 'tier2'),
              }),
            ],
      log,
      toolLog: (entry) => toolLog(entry),
    });
    const chatManager = chats;
    statusWriter = new StatusWriter(
      root,
      {
        db,
        tiers,
        ready,
        busy: () => chatManager.busyProviders(),
        waitingPermissions: () => chatManager.waitingPermissions().reduce((n, w) => n + w.count, 0),
        tier2: { spent: tier2Spent, cap: () => tier2Cap(store) },
        op,
      },
      2000,
      (e) => log.warn('status_write_failed', { error: e instanceof Error ? e.message : String(e) }),
      files,
    );
    statusWriter.flush();
    const writer = statusWriter;
    finalStatus = () => {
      writer.stop();
      writer.flush();
    };
    // Tests never open real windows (Explorer, the browser, a terminal): what would open is written
    // to a file instead. With fake providers it is always so, even when a test forgets to name one.
    const recordOpen = app.isPackaged
      ? null
      : (process.env.SWITCHBOARD_E2E_RECORD_OPENS ??
        (fakeProviders ? path.join(app.getPath('userData'), 'e2e-opens.jsonl') : null));
    // My homelab's read-only tools (the private edition's). The tests point it at a stand-in lab.
    lab = layer.lab({
      log,
      version: app.getVersion(),
      // The app key from Settings, decrypted only when a request to the lab needs it.
      appKey: () => secrets.get('lab'),
      // The sign-in page opens in my default browser (or is recorded, in tests).
      open: async (url) => {
        if (recordOpen)
          appendFileSync(
            recordOpen,
            `${JSON.stringify({ kind: 'lab-sign-in', target: url })}
`,
          );
        else await shell.openExternal(url);
      },
      override:
        !app.isPackaged && process.env.SWITCHBOARD_LAB_URL
          ? {
              url: process.env.SWITCHBOARD_LAB_URL,
              caFile: process.env.SWITCHBOARD_LAB_CA,
              authServer: process.env.SWITCHBOARD_LAB_AUTH,
            }
          : undefined,
    });
    const operator = new Operator({
      db,
      store,
      tiers,
      handoffs,
      router,
      setPaused: (id, paused) => chatManager.setPaused(id, paused),
      waitingPermissions: () => chatManager.waitingPermissions(),
      providerStatus,
      tier2: { spent: tier2Spent, cap: () => tier2Cap(store), unavailable: () => tier2Provider?.unavailable() ?? null },
      // /usage: the plan of the chat's model (Claude, Codex or Gemini), reusing a reading up to 10
      // minutes old. Claude's and Codex's are read for the chat's own account.
      plan: async (from, provider) => {
        const p = providers[provider];
        if (!p?.planUsage) return null;
        const home =
          provider === 'claude'
            ? claudeAccounts.configDir(from.claudeAccount)
            : provider === 'codex'
              ? codexAccounts.home(from.codexAccount)
              : null;
        return p.planUsage(10 * 60_000, home);
      },
      lab: lab ?? undefined,
      images: {
        make: (o) => localAi.makeImage({ ...o, by: 'affluent' }),
        preview: imagePreview,
        folder: (chatId) => folders.ensure(chatId),
      },
      log,
    });

    // Phone access: the same calls the window makes, from a paired phone over Tailscale.
    const remoteCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();
    remote = new RemoteService({
      settings: store,
      call: (channel, raw) => remoteCalls.get(channel)?.(raw),
      rendererRoot: devServerUrl ? null : path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`),
      log,
      notify: (title, body) => {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, silent: false });
        n.on('click', () => mainWindow?.focus());
        n.show();
      },
      ...(fakeProviders && process.env.NIGHTPORT_REMOTE_HOST
        ? { hostOverride: process.env.NIGHTPORT_REMOTE_HOST, port: Number(process.env.NIGHTPORT_REMOTE_PORT ?? 0) }
        : {}),
    });

    // The Nightport account (electron/account): only official builds once the service is live, or
    // a development run pointed at a local backend. Nothing connects out until I sign in.
    const devAccountApi = !app.isPackaged ? process.env.NIGHTPORT_ACCOUNT_API : undefined;
    const accountEndpoints: AccountEndpoints | null = devAccountApi
      ? {
          api: devAccountApi,
          site: process.env.NIGHTPORT_ACCOUNT_SITE ?? devAccountApi,
        }
      : officialAccountEndpoints(OFFICIAL_BUILD);
    account = accountEndpoints
      ? new AccountService({
          endpoints: accountEndpoints,
          secrets: { get: (n) => secrets.get(n), set: (n, v) => secrets.set(n, v) },
          settings: store,
          log,
          pcId: () => link?.thisPcId() ?? '',
          // Signed out (by me or by the service refusing the session): the relay stops.
          changed: () => {
            if (account && !account.status().signedIn) link?.accountSignedOut();
          },
          openExternal: async (url) => {
            if (recordOpen)
              appendFileSync(
                recordOpen,
                `${JSON.stringify({ kind: 'account-sign-in', target: url })}
`,
              );
            else await shell.openExternal(url);
          },
        })
      : null;

    // Claude, ChatGPT and Gemini, through their own programs. The tests put one script in the place of all three.
    const pretendAi = fakeProviders ? (process.env.NIGHTPORT_PRETEND_AI ?? null) : null;
    const theSignIns = (signIns = new SignIns({
      find: async (ai) => (fakeProviders ? pretendAi : layer.signInPrograms[ai].again()),
      folder: (ai, id) =>
        ai === 'claude' ? claudeAccounts.configDir(id) : ai === 'codex' ? codexAccounts.home(id) : null,
      model: (ai) => providerDefaults(store)[ai]?.model ?? null,
      open: async (url) => {
        if (recordOpen) appendFileSync(recordOpen, `${JSON.stringify({ kind: 'ai-sign-in', target: url })}\n`);
        else await shell.openExternal(url);
      },
      copy: (text) => {
        if (recordOpen) appendFileSync(recordOpen, `${JSON.stringify({ kind: 'ai-sign-in-copy', target: text })}\n`);
        else clipboard.writeText(text);
      },
      // Any answer means there is a way to it. Asked through Electron, which knows the system's proxy.
      reach: async (url) =>
        fakeProviders ||
        net.fetch(url, { method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(6000) }).then(
          () => true,
          () => false,
        ),
      changed: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('aiSignIn:changed', status);
      },
      forget: () => layer.forgetStatuses(),
      added: newAccounts(store, claudeAccounts, codexAccounts),
      log,
    }));

    // The phone app's Desktop link (docs/contracts.md, section 3): pinned TLS, its own pairing,
    // and the same checked calls, mapped to the v1 shapes.
    link = new LinkService({
      settings: store,
      secrets,
      call: (channel, raw) => remoteCalls.get(channel)?.(raw),
      isTemp: (chatId) => store.isTemp(chatId),
      isHuddleChat: (chatId) => store.isHuddleChat(chatId),
      putAway: (chatId) => store.putAway(chatId),
      log,
      notify: (title, body) => {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, silent: false });
        n.on('click', () => mainWindow?.focus());
        n.show();
      },
      changed: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('computers:changed');
      },
      typed: (view) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('link:typed', view);
      },
      // Never in a real app: for the tests and the emulator while the switch is off.
      ...(fakeProviders && process.env.NIGHTPORT_TYPED_PAIRING === '1' ? { typedPairing: true } : {}),
      computersCache: new SnapshotCache(path.join(userData, 'computers'), cipher),
      appVersion: app.getVersion(),
      edition: EDITION,
      // A picture's preview for a phone: longest side at most `maxSide`, as JPEG.
      scaleImage: (data, maxSide) => {
        const img = nativeImage.createFromBuffer(data);
        if (img.isEmpty()) return null;
        const { width, height } = img.getSize();
        const k = Math.min(1, maxSide / Math.max(width, height, 1));
        const sized = k < 1 ? img.resize({ width: Math.round(width * k), height: Math.round(height * k) }) : img;
        return sized.toJPEG(82);
      },
      // The relay, for the phone app away from home: only with an account to sign in with.
      ...(account && accountEndpoints
        ? {
            relay: { url: relayUrlFor(accountEndpoints.api), token: async () => (await account?.relayToken()) ?? null },
          }
        : {}),
      ...(fakeProviders && process.env.NIGHTPORT_LINK_HOST
        ? { hostOverride: process.env.NIGHTPORT_LINK_HOST, port: Number(process.env.NIGHTPORT_LINK_PORT ?? 0) }
        : {}),
      ...(fakeProviders && process.env.NIGHTPORT_LINK_NAME ? { pcName: process.env.NIGHTPORT_LINK_NAME } : {}),
      ...(fakeProviders && process.env.NIGHTPORT_COMPUTERS_MS
        ? {
            computersEveryMs: Number(process.env.NIGHTPORT_COMPUTERS_MS),
            computersWaitsMs: [Number(process.env.NIGHTPORT_COMPUTERS_MS)],
          }
        : {}),
    });

    // Seed lastSeenVersion on first launch so brand-new installs start clean; existing installs
    // with an older stored version show the post-update "What's new" card on Home until dismissed.
    const appVersion = app.getVersion();
    const storedLastSeen = store.getSetting<string | null>('app.lastSeenVersion', null);
    const initialLastSeen = storedLastSeen ?? appVersion;
    if (storedLastSeen === null) {
      store.setSetting('app.lastSeenVersion', appVersion);
    }

    // The updater: a signed latest.json and a download checked against it. It goes in when I press
    // Restart to update, or as Nightport closes (my switch in Settings). It refuses to run in the
    // private edition and while the release key is the placeholder (electron/update/manifest.ts
    // UPDATE_PUBLIC_KEY).
    const setupLog = path.join(userData, 'updates', SETUP_LOG);
    const appImage = swappable(process.env.APPIMAGE);
    const canInstallAtQuit = process.platform === 'win32' ? setupInstalled(process.execPath) : appImage !== null;
    updater = new Updater({
      edition: EDITION,
      officialBuild: OFFICIAL_BUILD,
      packaged: app.isPackaged,
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      fetch: (url, init) => fetch(url, init),
      settings: store,
      downloadRoot: path.join(userData, 'updates'),
      oldRoot: os.tmpdir(),
      runningFrom: process.env.APPIMAGE ?? null,
      deb:
        process.platform === 'linux' &&
        !process.env.APPIMAGE &&
        process.execPath.startsWith('/usr/') &&
        existsSync('/var/lib/dpkg/info/nightport.list'),
      ...(appImage ? { way: 'restart' as const } : {}),
      canInstallAtQuit,
      wasPutOff: () => wasPutOff(setupLog),
      onChange: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:changed', status);
      },
      log,
      launch: async (file, platform, pkg) => {
        // A little later, so the page hears that it worked.
        const quit = () => {
          restarting = true;
          setTimeout(() => app.quit(), 300);
        };
        if (platform === 'windows') {
          // The Inno Setup installer, with only its small progress window. It waits for Nightport to
          // close, replaces the files and opens the new version.
          await startSetup(file, process.pid, setupLog);
          quit();
          return;
        }
        if (platform === 'linux' && appImage) {
          swapAppImage(file, appImage, pkg);
          openOnceClosed(appImage, process.pid);
          quit();
          return;
        }
        if (platform === 'linux' || platform === 'linux-deb') {
          // An AppImage in a folder I can't write to, or the .deb: shown where it is, for me to use.
          if (platform === 'linux') chmodSync(file, 0o755);
          shell.showItemInFolder(file);
          return;
        }
        const err = await shell.openPath(file);
        if (err) throw new UpdateError(`Couldn't open the update: ${err}`);
      },
    });
    updater.start();
    if (canInstallAtQuit)
      installAtQuit = () => {
        const next = updater?.forQuit();
        if (!next) return null;
        return () => {
          if (process.platform === 'win32') startSetupAtQuit(next.file, process.pid, setupLog);
          else if (appImage) swapAppImage(next.file, appImage, next.pkg);
        };
      };

    quickAsk = new QuickAskManager({
      store,
      preloadPath: path.join(__dirname, 'preload.cjs'),
      devServerUrl,
      mainWindow: () => mainWindow,
      log,
      fakeScreenshot: fakeProviders && process.env.NIGHTPORT_FAKE_SCREENSHOT === '1',
      disableGlobalShortcut: fakeProviders && process.env.NIGHTPORT_DISABLE_GLOBAL_SHORTCUT === '1',
    });
    quickAsk.init();

    const artworkVault = new ArtworkVaultService(db, path.join(userData, 'artwork-vault'));
    const createStudio = new CreateStudioService(db, secrets, path.join(userData, 'create-studio'));

    // The relay comes back on if I left it on; a sign-in the service ended is noticed now, not later.
    link.resumeRelay();
    if (account?.status().signedIn) void account.accessToken().catch(() => undefined);

    const profile = new ProfileStore(store, path.join(userData, 'profile'));
    backups = new Backups({
      userData,
      dbFile,
      vaultRoot: root,
      app: app.getVersion(),
      store,
      log,
      look: async () => {
        // Without a window there would be none of them, and putting that back would take them all away.
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error('There is no window to ask.');
        return {
          choices: theirChoices(await mainWindow.webContents.executeJavaScript(READ_WINDOW)),
          picture: profile.pictureForBackup(),
        };
      },
      script: path
        .join(__dirname, 'backup-worker.cjs')
        .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`),
    });
    const previews = new Previews({
      window: () => mainWindow,
      log,
      ownPorts: () => [...listeningPorts(), ...oauthProxy.ports],
      closed: async (file) =>
        (await folders.refusedSoon(file)) !== null ||
        readGuard([...fixedRules, ...denyRules(store)], os.homedir()).deniedLater(file),
      send: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('running:state', state);
      },
    });
    const ipc = registerIpc({
      previews,
      zestssh,
      undo: undoes,
      perfOp: (name) => perfMonitor?.beginOp(name) ?? (() => undefined),
      watch: watchFolders,
      keepAwake,
      updater,
      backups,
      restart: () => {
        restarting = true;
        // A test starts it again itself. A little later, so the page hears that it worked.
        if (!fakeProviders) {
          if (appImage) openOnceClosed(appImage, process.pid);
          else app.relaunch();
        }
        setTimeout(() => app.quit(), 300);
      },
      quickAsk,
      link,
      ...(account ? { account } : {}),
      // The Official Cloud goes through the account's backend; it answers only once CATALOG_LIVE is on.
      ...(account && accountEndpoints
        ? {
            catalog: new CatalogClient({
              api: accountEndpoints.api,
              accessToken: () => account!.accessToken().catch(() => null),
            }),
          }
        : {}),
      browser,
      locks: resourceLocks,
      budgetLink,
      android,
      terminals,
      artworkVault,
      createStudio,
      ...(fakeProviders && process.env.NIGHTPORT_HUDDLE_LIMIT_MS
        ? { huddleLimitMs: Number(process.env.NIGHTPORT_HUDDLE_LIMIT_MS) }
        : {}),
      goAhead,
      handoffNotes,
      testRun: fakeProviders,
      ...(fakeProviders && process.env.NIGHTPORT_ASSISTANT_WAIT_MS
        ? { assistantWaitMs: Number(process.env.NIGHTPORT_ASSISTANT_WAIT_MS) }
        : {}),
      ...(fakeProviders && process.env.NIGHTPORT_TICK_MS ? { tickMs: Number(process.env.NIGHTPORT_TICK_MS) } : {}),
      profiles,
      edition: EDITION,
      remoteCalls,
      remote,
      store,
      history,
      chats,
      router,
      operator,
      worktrees,
      folders,
      vault: theVault,
      indexer,
      tiers,
      handoffs,
      emitChat,
      watchDrafts: (chatIds) => draftCoalescer.setWatched(chatIds),
      eventMark: (chatId) => draftCoalescer.mark(chatId),
      changed: () => statusWriter?.schedule(),
      secrets,
      labKeyChanged: () => {
        void lab?.keyChanged();
        providers.claude?.refreshMcp?.();
      },
      mcpServers,
      // Open Claude chats pick up a change to the servers at once.
      mcpChanged: () => {
        forgetMissingCommands();
        providers.claude?.refreshMcp?.();
      },
      labTools: async () => {
        if (!lab) throw new UserError('The lab client is not ready yet.');
        return lab.listTools();
      },
      tier2Spent,
      memory,
      fixedDenyRules: fixedRules,
      protocolInstalled: (scheme) => Boolean(app.getApplicationNameForProtocol(`${scheme}://`)),
      // Obsidian's list of its vaults. The tests point it at their own list.
      obsidianConfigFile:
        !app.isPackaged && process.env.SWITCHBOARD_OBSIDIAN_CONFIG
          ? process.env.SWITCHBOARD_OBSIDIAN_CONFIG
          : path.join(app.getPath('appData'), 'obsidian', 'obsidian.json'),
      profile,
      localAi,
      comfy,
      crew,
      claudeAccounts,
      claudeAccountStatus: (folder) =>
        fakeProviders ? Promise.resolve({ signedIn: true, detail: 'Fake provider' }) : layer.accountStatus(folder),
      codexAccounts,
      codexAccountStatus: (folder) =>
        fakeProviders ? Promise.resolve({ signedIn: true, detail: 'Fake provider' }) : layer.codexAccountStatus(folder),
      forgetStatuses: () => layer.forgetStatuses(),
      signIns: theSignIns,
      git,
      // Tests: one script in every engine's place.
      fakeEngine:
        fakeProviders && process.env.NIGHTPORT_FAKE_ENGINE
          ? { node: nodeProgram() ?? 'node', script: process.env.NIGHTPORT_FAKE_ENGINE }
          : null,
      gamesChanged: (projectId) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('games:changed', projectId);
      },
      verificationChanged: (id) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('verification:changed', id);
      },
      studioChanged: (projectId) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('gameStudio:changed', projectId);
      },
      gh: async (args, options) => {
        // Tests answer in GitHub's place with a script of their own.
        const fake = fakeProviders ? process.env.NIGHTPORT_FAKE_GH : undefined;
        if (fake) return runProgram(nodeProgram() ?? 'node', [fake, ...args], options);
        const program = fakeProviders ? null : await ghProgram();
        return program ? runProgram(program, args, options) : null;
      },
      db,
      toolEventLogFile,
      saveDirForTests:
        !app.isPackaged && process.env.SWITCHBOARD_E2E_SAVE_DIR ? process.env.SWITCHBOARD_E2E_SAVE_DIR : null,
      skills: skillsNow,
      skillsPlugin: () => {
        try {
          return syncSkillsPlugin(root, pluginDir, pluginExtras(root, skillModes()));
        } catch {
          return null;
        }
      },
      recordOpenForTests: recordOpen
        ? (kind, target) => appendFileSync(recordOpen, `${JSON.stringify({ kind, target })}\n`)
        : null,
      providerStatus,
      log,
      info: {
        version: appVersion,
        packaged: app.isPackaged,
        officialBuild: OFFICIAL_BUILD,
        lastSeenVersion: initialLastSeen,
        newChatMode: store.newChatMode(),
        userData,
        database: dbFile,
        electron: process.versions.electron,
        node: process.versions.node,
        sqlite: process.versions.sqlite ?? 'unknown',
        fakeProviders,
        folder: folders.root,
      },
      isTrustedSender: (url) => isAppUrl(url, devServerUrl),
      window: () => mainWindow,
    });
    disposeIpc = ipc.dispose;
    // Browser phone access (plain HTTP to a Tailscale or LAN address) is the private edition's: the
    // public edition's phone app uses the Desktop link, which is always TLS with a pinned certificate.
    if (EDITION === 'private') remote.start();
    void link.apply();

    // Dark only: the page's prefers-color-scheme and native menus and dialogs follow this, not Windows.
    nativeTheme.themeSource = 'dark';
    mainWindow = createMainWindow(store, log);
    const page = mainWindow.webContents;
    page.once('did-finish-load', () => {
      if (onTrial)
        try {
          confirmPutBack(place);
          log.info('backup_put_back_done');
        } catch (e) {
          // Still on trial: the next start moves everything back.
          log.error('backup_confirm_failed', { error: e instanceof Error ? e.message : String(e) });
          return;
        }
      // Only now: what the window keeps can't be moved back.
      bringWindowBack({
        store,
        run: (script) => page.executeJavaScript(script),
        reload: () => page.reload(),
        setPicture: (png) => {
          if (!png) return profile.removePicture();
          // Drawn anew, as when it was chosen: a backup may come from anybody.
          const img = nativeImage.createFromBuffer(png);
          if (!img.isEmpty()) profile.setPicture(img.resize({ width: 256, height: 256 }).toPNG());
        },
      }).then(
        (back) => back && log.info('backup_window_back'),
        (e: unknown) => log.error('backup_window_failed', { error: e instanceof Error ? e.message : String(e) }),
      );
    });
    // Windows is shutting down or signing me out: nothing is installed under it. The next quit does.
    mainWindow.on('session-end', () => {
      installAtQuit = null;
    });
    guardClose(
      mainWindow,
      () => closeQuestion(ipc.workNow()),
      () => restarting,
      log,
      ipc.ask.ask,
      fakeProviders ? (process.env.NIGHTPORT_CLOSE_ANSWER ?? 'close') : undefined,
    );
    // The letters to pair a phone with go with the page that showed them (leaving the page tells it itself).
    const codeUnseen = () => link?.typed?.stop();
    mainWindow.webContents.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) codeUnseen();
    });
    mainWindow.webContents.on('render-process-gone', codeUnseen);
    // A reload or a crashed page drops the in-app questions it showed: the native box asks them.
    mainWindow.webContents.on('did-start-loading', () => ipc.ask.reset());
    let crashes: number[] = [];
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      ipc.ask.reset();
      if (details.reason === 'clean-exit') return;
      log.error('page_crashed', { reason: details.reason, code: details.exitCode });
      ipc.pageGone();
      // The chats run on in the main process: the page comes back on its own, unless it keeps crashing.
      crashes = [...crashes.filter((t) => Date.now() - t < 60_000), Date.now()];
      if (crashes.length <= 3 && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
      else
        dialog.showErrorBox(
          'Nightport',
          'The window keeps crashing. Your chats are saved: close Nightport and open it again.',
        );
    });
    mainWindow.on('closed', () => {
      quickAsk?.dispose();
      mainWindow = null;
    });
  });
}

main();
