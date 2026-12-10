import { ASSISTANT_BRIEF } from './chat/assistant';
import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  dialog,
  nativeImage,
  nativeTheme,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron';
import { GO_AHEAD_SECRET_KEY, GoAhead, newSecret } from './chat/go-ahead';
import type { DatabaseSync } from 'node:sqlite';
import { watchActivity } from './graph/watch';
import os from 'node:os';
import path from 'node:path';
import { huddleOutput, setDownloadsFolder } from './providers/attachments';
import started from 'electron-squirrel-startup';
import { configureUserData, switchboardFolder } from './paths';
import { createLogger, type Logger } from './log';
import { hardenSession, installContentsGuards, registerAppScheme, servePreviews, serveRenderer } from './security';
import { APP_ENTRY, isAppUrl } from './security-policy';
import { openDatabase } from './store/db';
import { Store, UserError } from './store/repo';
import { History } from './store/history';
import { MessageQueue } from './store/queue';
import { GENERAL_PROJECT_KEY, registerIpc } from './ipc/handlers';
import { workWords } from './chat/busy-guard';
import { spentThisMonth } from './brain/assistant';
import { graphNote, otherProjectFolders, projectsNote } from './projects-note';
import { ChatManager } from './chat/manager';
import { ResourceLockManager } from './chat/resource-lock';
import { AndroidService } from './android/service';
import { WINDOW_KEY, denyRules, providerDefaults, savedWindowBounds, tier2Cap, toolEventLogEnabled } from './settings';
import { redactValue } from './store/redact';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { UpdateError, Updater } from './update/updater';
import { FakeProvider } from './providers/fake';
import { OLLAMA_SYSTEM, OllamaProvider, ollamaClassifier } from './providers/ollama';
import { ClaudeApiProvider, routerClassifier } from './providers/claude-api';
import { TRUST_RULES, tierLine } from './providers/tier2';
import { canEdit, isEditorProvider, roleLine } from './editors';
import { ProfileStore } from './profile';
import { Secrets } from './secrets';
import { ArtworkVaultService } from './assets/vault';
import { CreateStudioService } from './create/service';
// The edition's own parts (electron/edition-layer.ts): the private build's subscription sign-ins and
// lab, or nothing in the public build. Picked when the app is bundled (edition.config.ts).
import { layer } from '#edition-layer';
import type { BudgetLink } from './budgets/pacer';
import type { BrowserApi, LabApi, McpLink } from './edition-layer';
import { EDITION } from './edition';
import { Profiles } from './store/profiles';
import { apiTargetFor } from './chat/api-target';
import { grantedWorkspace } from './chat/workspace-grant';
import { ApiProvider } from './providers/api-chat';
import { providerStatuses } from './providers/status';
import { createMemoryService, type MemoryService } from './memory/service';
import type { Provider } from './providers/types';
import { MemoryHistory } from './vault/memory-history';
import { Vault } from './vault/vault';
import { VaultIndexer } from './vault/indexer';
import {
  accountFolderRules,
  excludedReadRules,
  listFolderEditRules,
  secretFolderRules,
  vaultDenyRules,
} from './vault/rules';
import { excludedFolders } from './vault/search';
import { syncSkillsPlugin } from './vault/skills';
import { VAULT, absOf } from './vault/layout';
import { PROVIDER_IDS, PROVIDER_NAMES, type Chat, type ProviderId, type Result, type UiEvent } from './shared/types';
import { GitOps } from './git-ops';
import { Worktrees } from './chat/worktrees';
import { ChatFolders } from './chat/folders';
import { discardAllEmpty } from './chat/discard';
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
import { type LocalAiTools, firstLocalModel } from './local-ai/ask';
import { fakeLocalFetch } from './local-ai/fake';
import type { CrewLink } from './chat/crew';
import { CrewBridge } from './chat/crew-bridge';
import type { PipeAccess } from './chat/seat';
import { McpHub } from './mcp/hub';
import { LAB_FOR_CLAUDE_KEY, McpServers } from './mcp/servers';
import { claudeConfig, connectMcp } from './mcp/connect';
import { RemoteService } from './remote/service';
import { LinkService } from './link/service';
import { QuickAskManager } from './quick-ask/manager';

/** What every chat model can call on, whatever it may edit. */
const CREW_LINE =
  'Quick text jobs a small local model does well (summaries, rewording, sorting) can go to ask_local. You can work with the other chats in this project or sidebar folder: list_chats shows them and message_chat asks one and waits for its answer. usage shows how much of each plan is used. remind_me wakes this chat later, rename_chat retitles it. submit_for_review hands finished work (a design doc, a build, an asset) in to the review feed; the verdict comes back here.';

const devServerUrl =
  !app.isPackaged && typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string' && MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? MAIN_WINDOW_VITE_DEV_SERVER_URL
    : undefined;

/** Scripted providers for tests. Never available in packaged builds. */
const fakeProviders = !app.isPackaged && process.env.SWITCHBOARD_FAKE_PROVIDERS === '1';

/**
 * The window draws its own top edge (src/components/TitleBar.tsx); Windows keeps the caption
 * buttons, painted over the page's top bar in these colors. Keep them in step with --color-page,
 * --color-text-2 and --titlebar-h in src/styles.css. Nightport is dark only, whatever Windows uses.
 */
const CHROME = { color: '#191919', symbolColor: '#a3a3a3' } as const;
const TITLE_BAR_HEIGHT = 44;
/** How long a pasted screenshot is kept (it was a quick fix, not a file to keep). */
const PASTED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function createMainWindow(store: Store): BrowserWindow {
  // Reopen where it was, unless that spot is no longer on any screen.
  const saved = savedWindowBounds(store);
  const visible =
    saved &&
    screen.getAllDisplays().some(({ workArea: a }) => {
      const w = Math.min(a.x + a.width, saved.x + saved.width) - Math.max(a.x, saved.x);
      const h = Math.min(a.y + a.height, saved.y + saved.height) - Math.max(a.y, saved.y);
      return w >= 120 && h >= 80;
    });
  const win = new BrowserWindow({
    ...(saved && visible
      ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
      : { width: 1280, height: 820 }),
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Nightport',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...CHROME, height: TITLE_BAR_HEIGHT },
    backgroundColor: CHROME.color,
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
  if (saved && visible && saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    store.setSetting(WINDOW_KEY, { ...win.getNormalBounds(), maximized: win.isMaximized() });
  });
  void win.loadURL(devServerUrl ?? APP_ENTRY);
  return win;
}

/**
 * Closing the window quits Nightport and stops every chat that's working: if one is, it asks first
 * ("Keep Nightport open" is the default). Windows shutting down or signing out closes it anyway.
 * `testAnswer` (fake providers only) answers in place of the dialog: keep or close (tests that
 * close mid-turn get close unless they ask for keep, so no real dialog ever waits on a test).
 */
function guardClose(win: BrowserWindow, busy: () => string | null, log: Logger, testAnswer?: string): void {
  let closing = false;
  win.on('session-end', () => {
    closing = true;
  });
  win.on('close', (e) => {
    if (closing) return;
    const words = busy();
    if (!words) return;
    e.preventDefault();
    log.info('close_held', {});
    const decide =
      testAnswer === 'keep' || testAnswer === 'close'
        ? Promise.resolve(testAnswer === 'close' ? 1 : 0)
        : dialog
            .showMessageBox(win, {
              type: 'warning',
              title: 'Nightport',
              message: 'Close Nightport while chats are working?',
              detail: `${words} Closing stops them.`,
              buttons: ['Keep Nightport open', 'Close anyway'],
              defaultId: 0,
              cancelId: 0,
              noLink: true,
            })
            .then((r) => r.response);
    void decide.then((choice) => {
      if (choice !== 1 || win.isDestroyed()) return;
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

/** JSON lines of tool calls, for a Wazuh agent to read. Only written when the setting is on. */
function toolEventWriter(file: string, enabled: () => boolean) {
  return (entry: Record<string, unknown>) => {
    if (!enabled()) return;
    try {
      try {
        if (statSync(file).size > 20 * 1024 * 1024) renameSync(file, `${file}.1`);
      } catch {
        // No file yet.
      }
      const line = JSON.stringify({
        t: new Date().toISOString(),
        app: 'switchboard',
        ...(redactValue(entry).value as object),
      });
      appendFileSync(file, `${line}\n`);
    } catch {
      // Never let logging break a chat.
    }
  };
}

/** The stdio memory server runs under the system Node, which can't read inside app.asar. */
function memoryServerScript(): string {
  return path
    .join(__dirname, 'stdio-server.cjs')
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
    // Claude, Codex and Gemini on their subscriptions: the private edition's only.
    ...layer.providers({ log, appVersion: app.getVersion(), memory, localAi, crew, mcp, pipe, agyHome }),
    ollama,
    // Model profiles: API keys typed into Settings, any provider (docs/PUBLIC-PLAN.md).
    api: new ApiProvider(),
    'claude-api': new ClaudeApiProvider({
      log,
      key: tier2.key,
      budget: tier2.budget,
      // Ollama answers in Claude's place, with the same tools and the same instructions.
      fallback: (o) =>
        ollama.complete({
          messages: [{ role: 'system', content: `${OLLAMA_SYSTEM}\n\n${o.system}` }, ...o.history],
          signal: o.signal,
          onDelta: o.onDelta,
          tools: o.tools ? { deps: o.tools, scope: o.scope, onStart: o.onToolStart, onEnd: o.onToolEnd } : undefined,
          callsUsed: o.callsUsed,
        }),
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
  return path.join(local, app.isPackaged ? 'Nightport' : 'Nightport-dev', 'worktrees');
}

function main(): void {
  // Squirrel installer events (Phase 6): create or remove shortcuts, then quit.
  if (started) {
    app.quit();
    return;
  }

  const userData = configureUserData();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  registerAppScheme();
  app.enableSandbox();

  const log = createLogger(path.join(userData, 'logs'));
  log.info('app_start', { version: app.getVersion(), packaged: app.isPackaged });
  installContentsGuards(log, devServerUrl);

  let mainWindow: BrowserWindow | null = null;
  let db: DatabaseSync | null = null;
  let chats: ChatManager | null = null;
  let indexer: VaultIndexer | null = null;
  let lab: LabApi | null = null;
  let memoryHistory: MemoryHistory | null = null;
  /** ComfyUI, when Nightport started it for an image: stopped on the way out. */
  let comfy: Comfy | null = null;
  let crewBridge: CrewBridge | null = null;
  /** The Settings MCP servers Nightport runs for Codex and Gemini chats: stopped on the way out. */
  let mcpHub: McpHub | null = null;
  /** My browser through the Nightport extension (private edition): its port closes on the way out. */
  let browser: BrowserApi | null = null;
  /** Embedded Android emulator and USB device bridge: stops streams and managed emulators on quit. */
  let android: AndroidService | null = null;
  /** Stops any IPC-owned helpers on quit. */
  let disposeIpc: (() => void) | null = null;
  /** Rewrites _status.json once more on the way out, with nothing running, so no model shows as working. */
  let finalStatus: (() => void) | null = null;
  /** Removes the huddles' own chats (electron/ipc/handlers.ts huddleChat): at start, and on the way out. */
  let removeHuddleChats: (() => void) | null = null;
  /** Phone access (electron/remote): stopped on the way out. */
  let remote: RemoteService | null = null;
  let link: LinkService | null = null;
  /** The public edition's updater (electron/update): its timers stop on the way out. */
  let updater: Updater | null = null;
  /** Global Quick-Ask overlay and shortcut manager. */
  let quickAsk: QuickAskManager | null = null;

  app.on('second-instance', () => {
    log.info('second_instance');
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => app.quit());
  // The overlay hides instead of closing; on the way out it must close, or it would cancel the quit.
  app.on('before-quit', () => quickAsk?.dispose());
  app.on('before-quit', () => void browser?.dispose());
  app.on('before-quit', () => void android?.dispose());
  app.on('before-quit', () => disposeIpc?.());
  app.on('will-quit', () => {
    quickAsk?.dispose();
    void remote?.stop();
    void link?.close();
    updater?.stop();
    crewBridge?.close();
    mcpHub?.close();
    void lab?.dispose();
    comfy?.stop();
    indexer?.close();
    memoryHistory?.close();
    chats?.closeAll();
    removeHuddleChats?.();
    finalStatus?.();
    db?.close();
  });

  void app.whenReady().then(() => {
    const dbFile = path.join(userData, 'switchboard.db');
    try {
      db = openDatabase(dbFile);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      log.error('db_open_failed', { error: message });
      dialog.showErrorBox("Nightport can't open its database", `${message}\n\nDatabase: ${dbFile}`);
      app.exit(1);
      return;
    }

    hardenSession(session.defaultSession, log, devServerUrl);
    servePreviews(log);
    if (!devServerUrl) serveRenderer(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`), log);
    if (app.isPackaged) Menu.setApplicationMenu(null);

    const store = new Store(db);
    const history = new History(db);
    const git = new GitOps(path.join(userData, 'empty-hooks'));
    const worktrees = new Worktrees(store, git, worktreesRoot(userData), log);
    const interrupted = store.recoverInterrupted();
    if (interrupted.length) log.warn('chats_interrupted', { chatIds: interrupted });
    const toolEventLogFile = path.join(userData, 'logs', 'tool-events.jsonl');
    const root = switchboardFolder(userData);
    // My Claude accounts beyond the default: each signs in to a folder of its own here.
    const claudeAccounts = layer.accounts(store, path.join(userData, 'claude-accounts'));
    const secretDirs = [path.join(userData, 'keys')];
    // The vault needs the folders and the folders tell the vault about renames, so it's made second.
    let vault: Vault | null = null;
    const folders = new ChatFolders({
      root,
      store,
      history,
      log,
      secretDirs,
      accountDirs: [claudeAccounts.root],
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
    // Pasted screenshots are temporary: a week after they were pasted they go (at start, then daily).
    const sweepPasted = () => {
      try {
        const gone = folders.sweepTemp(PASTED_KEEP_MS);
        if (gone) log.info('pasted_images_removed', { count: gone });
      } catch (e) {
        log.warn('pasted_sweep_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    };
    sweepPasted();
    setInterval(sweepPasted, 24 * 60 * 60 * 1000).unref();
    vault = new Vault({ root, store, db, log, folders });
    removeHuddleChats = () => {
      for (const c of store.tempChats()) {
        // Only ever a folder under .huddles: nothing of mine is in one.
        const dir = c.folder?.startsWith('.huddles/') ? folders.existing(c)?.dir : undefined;
        try {
          chats?.closeChat(c.id);
          // Anything a model still put in the temporary artifacts folder goes to my Downloads first.
          const left = dir ? path.join(dir, 'artifacts') : null;
          const out = dir ? huddleOutput(dir) : null;
          if (left && out && existsSync(left) && readdirSync(left).length)
            cpSync(left, out, { recursive: true, force: false });
          // A huddle that made nothing leaves nothing in Downloads.
          if (out && existsSync(out) && !readdirSync(out).length) rmSync(out, { recursive: true, force: true });
          store.purgeTempChat(c.id);
          if (dir) rmSync(dir, { recursive: true, force: true });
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
      const lost = discardAllEmpty({ store, folders, log });
      for (const p of lost) theVault.writeProjectIndex(p);
      if (lost.length) theVault.writeHome();
    } catch (e) {
      log.warn('empty_chats_discard_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    const wazuh = toolEventWriter(toolEventLogFile, () => toolEventLogEnabled(store));
    const memory = createMemoryService({
      db,
      dbFile,
      script: memoryServerScript(),
      dataDir: userData,
      vaultRoot: root,
    });
    const secrets = new Secrets(path.join(userData, 'keys'), {
      // On Linux, Electron falls back to a fixed, built-in password ("basic_text") when there's no
      // keyring: that isn't protection, so it counts as unavailable.
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
    });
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
    const mcpLink: McpLink = {
      servers: (projectId) => Object.fromEntries(chatServers(projectId).map((s) => [s.name, claudeConfig(s)])),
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
    // Claude's crew tools (other chats, helpers): the IPC layer fills them in once chats exist.
    const crew: CrewLink = { tools: null };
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
    // _status.json (Phase 10.6): set up once the router can say who's ready; every chat event nudges it.
    let statusWriter: StatusWriter | null = null;
    const emitChat = (chatId: number, event: UiEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('chat:event', { chatId, event });
      quickAsk?.forwardChatEvent(chatId, event);
      remote?.broadcast('chat:event', { chatId, event });
      link?.chatEvent(chatId, event);
      statusWriter?.schedule();
      if (event.kind === 'busy' && !event.busy) refreshPlan(chatId);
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
    // The Claude API key's spend this month: chats and the router on it, and the Brain's assistant.
    const tier2Spent = () =>
      history.spentSince('claude-api', monthStart()) + (db ? spentThisMonth(db, monthStart()) : 0);
    // The pipe Codex's and Gemini's tool server uses for the other chats and my Settings servers
    // (electron/chat/crew-bridge.ts, electron/chat/seat.ts).
    const bridge = new CrewBridge();
    crewBridge = bridge;
    bridge
      .start()
      .catch((e: unknown) => log.warn('crew_bridge_failed', { error: e instanceof Error ? e.message : String(e) }));
    // My Settings servers for Codex and Gemini: Nightport connects to them itself, so their keys stay here.
    let onMcpTokenUpdated: (() => void) | undefined;
    const hub = new McpHub(
      (projectId) => chatServers(projectId),
      (s) => connectMcp(s, { version: app.getVersion(), secrets, onTokenUpdated: () => onMcpTokenUpdated?.() }),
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
    );
    onMcpTokenUpdated = () => providers.claude?.refreshMcp?.();
    // No model reads or changes Nightport's keys or a Claude account's sign-in.
    const fixedRules = [
      ...vaultDenyRules(root),
      ...secretFolderRules(secretDirs),
      ...accountFolderRules(claudeAccounts.root),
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
      { fake: fakeProviders || process.env.SWITCHBOARD_FAKE_ANDROID === '1' },
    );
    const theAndroid = android;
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
    chats = new ChatManager({
      turnUsage: (chatId, usage) => budgetLink.usage?.(chatId, usage),
      budgetGuard: (chatId) => budgetLink.guard?.(chatId) ?? null,
      forModel: (chatId, text) =>
        // The assistant's brief rides along with each message: the model reads it, nothing stores it.
        crew.assistantChatId === chatId
          ? `${ASSISTANT_BRIEF}\n\nthe user says:\n${goAhead.reveal(chatId, text)}`
          : goAhead.reveal(chatId, text),
      isAssistant: (chatId) => crew.assistantChatId === chatId,
      onTurnEnded: (chatId, stopped) => {
        resourceLocks.releaseForChat(chatId, { force: stopped });
      },
      goAheadCode: (chatId) => goAhead.code(chatId),
      store,
      history,
      queue: new MessageQueue(db),
      providers,
      log,
      denyRules: () => [
        ...denyRules(store),
        ...fixedRules,
        ...listFolderEditRules(root, folders.listFolderDirNames()),
        ...excludedReadRules(root, excludedFolders(database)),
      ],
      claudeConfigDir: (chat) => claudeAccounts.configDir(chat.claudeAccount),
      memoryFiles: () => [path.join(root, 'memory', 'about-me.md'), path.join(root, 'memory', 'rules.md')],
      trustedMcpServers: () => [
        'switchboard',
        'lab',
        // Its reading tools skip the card; acting on a page has its own rule (browserAct).
        'browser',
        ...mcpServers
          .list()
          .filter((s) => s.trustReadOnly)
          .map((s) => s.name),
      ],
      // Clicking, typing or a key on a page in my browser: a card unless I allowed the site.
      browserAct: (tool, input) => theBrowser?.act(tool, input) ?? null,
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
      workspaceRoot: (chat, cwd) => grantedWorkspace(store, profiles, chat, cwd),
      reviewDiff: (cwd, base) => git.reviewDiff(cwd, base),
      preamble: (projectId, provider) =>
        [
          theVault.preamble(projectId),
          // The knowledge base, when the vault has one: where to start reading, in one paragraph.
          theVault.knowledgeNote(),
          // Where my other projects are, so "check skylark" works from any chat. Chats itself isn't one.
          projectsNote(store.listProjects(), projectId, generalIds()),
          // Claude, Gemini and Codex are told what I let them do, not a tier; local models keep Tier 1's.
          isEditorProvider(provider)
            ? `${TRUST_RULES}

${roleLine(provider, canEdit(store, provider))}

${CREW_LINE}`
            : tierLine(tiers.get(provider)?.tier),
          provider === 'claude' && lab ? layer.labPreamble : '',
          graphNote(tiers.get(provider)?.tier),
        ]
          .filter(Boolean)
          .join('\n\n'),
      projectFolders: (chat) => otherProjectFolders(store.listProjects(), chat.projectId, generalIds()),
      // Tier 1 (Local) models get the three read-only tools, bound to the chat and the model.
      tier2Tools: (chat) =>
        tiers.get(chat.provider)?.tier === 1
          ? {
              searchHistory: (scope, args) => memory.search(scope, args),
              searchVault: (args) => memory.searchVault(args),
              brief: (args) => memory.graph('project_brief', args),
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
            ? { plugin: syncSkillsPlugin(root, pluginDir), note: '', folder }
            : {
                plugin: null,
                // My skills and Claude Code's own (default ~/.claude and each Claude account's).
                note: theVault.skillsNote([
                  path.join(os.homedir(), '.claude'),
                  ...claudeAccounts
                    .list()
                    .map((a) => claudeAccounts.configDir(a.id))
                    .filter((d): d is string => Boolean(d)),
                ]),
                folder,
              };
        } catch (e) {
          log.warn('skills_sync_failed', { error: e instanceof Error ? e.message : String(e) });
          return undefined;
        }
      },
      toolEvent: (entry) => {
        if (entry.event === 'tool_start' && typeof entry.chatId === 'number' && typeof entry.tool === 'string') {
          try {
            const chat = store.getChat(entry.chatId);
            watchActivity.record(chat.id, chat.provider, chat.projectId, entry.tool, entry.input);
          } catch {
            // Chat may be temporary or already deleted.
          }
        }
        wazuh(entry);
        if (typeof entry.chatId === 'number') {
          const { chatId, ...rest } = entry;
          folders.appendToolLog(chatId, rest);
        }
      },
      folders,
      emit: emitChat,
      notify: (title, body) => {
        if (mainWindow?.isFocused() || !Notification.isSupported()) return;
        const n = new Notification({ title, body, silent: false });
        n.on('click', () => mainWindow?.focus());
        n.show();
      },
    });

    // The vault index: a full scan now, then the file watcher keeps it current.
    const manager = chats;
    indexer = new VaultIndexer({
      root,
      db,
      log,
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
    try {
      const changed = indexer.scan();
      log.info('vault_indexed', { changed: changed.length });
      theVault.writeHome();
    } catch (e) {
      log.error('vault_index_failed', { error: e instanceof Error ? e.message : String(e) });
    }
    indexer.watch();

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
      wazuh: (entry) => wazuh(entry),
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
      },
      2000,
      (e) => log.warn('status_write_failed', { error: e instanceof Error ? e.message : String(e) }),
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
      // minutes old. Claude's is read for the chat's own Claude account.
      plan: async (from, provider) => {
        const p = providers[provider];
        if (!p?.planUsage) return null;
        return p.planUsage(10 * 60_000, provider === 'claude' ? claudeAccounts.configDir(from.claudeAccount) : null);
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

    // The phone app's Desktop link (docs/contracts.md, section 3): pinned TLS, its own pairing,
    // and the same checked calls, mapped to the v1 shapes.
    link = new LinkService({
      settings: store,
      secrets,
      call: (channel, raw) => remoteCalls.get(channel)?.(raw),
      log,
      notify: (title, body) => {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, silent: false });
        n.on('click', () => mainWindow?.focus());
        n.show();
      },
      appVersion: app.getVersion(),
      edition: EDITION,
      ...(fakeProviders && process.env.NIGHTPORT_LINK_HOST
        ? { hostOverride: process.env.NIGHTPORT_LINK_HOST, port: Number(process.env.NIGHTPORT_LINK_PORT ?? 0) }
        : {}),
    });

    // The updater: a signed latest.json, a download checked against it, and the file run only
    // when I press Install. It refuses to run in the private edition and while the release key is
    // the placeholder (electron/update/manifest.ts UPDATE_PUBLIC_KEY).
    updater = new Updater({
      edition: EDITION,
      packaged: app.isPackaged,
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      fetch: (url, init) => fetch(url, init),
      settings: store,
      tempRoot: os.tmpdir(),
      log,
      launch: async (file, platform) => {
        if (platform === 'windows') {
          // The Inno Setup installer, on its own; Nightport quits so it can replace the files.
          spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
          setTimeout(() => app.quit(), 500);
          return;
        }
        if (platform === 'linux') {
          // An AppImage replaces itself by hand: it is made runnable and shown in its folder.
          chmodSync(file, 0o755);
          shell.showItemInFolder(file);
          return;
        }
        const err = await shell.openPath(file);
        if (err) throw new UpdateError(`Couldn't open the update: ${err}`);
      },
    });
    updater.start();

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
    const createStudio = new CreateStudioService(db, secrets, path.join(userData, 'create-studio'), () =>
      store.getSetting<string>('comfyUrl', 'http://127.0.0.1:8188'),
    );

    const ipc = registerIpc({
      updater,
      quickAsk,
      link,
      browser,
      locks: resourceLocks,
      budgetLink,
      android,
      artworkVault,
      createStudio,
      ...(fakeProviders && process.env.NIGHTPORT_HUDDLE_LIMIT_MS
        ? { huddleLimitMs: Number(process.env.NIGHTPORT_HUDDLE_LIMIT_MS) }
        : {}),
      goAhead,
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
      changed: () => statusWriter?.schedule(),
      secrets,
      labKeyChanged: () => {
        void lab?.keyChanged();
        providers.claude?.refreshMcp?.();
      },
      mcpServers,
      // Open Claude chats pick up a change to the servers at once.
      mcpChanged: () => providers.claude?.refreshMcp?.(),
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
      profile: new ProfileStore(store, path.join(userData, 'profile')),
      localAi,
      comfy,
      crew,
      claudeAccounts,
      claudeAccountStatus: (folder) =>
        fakeProviders ? Promise.resolve({ signedIn: true, detail: 'Fake provider' }) : layer.accountStatus(folder),
      // Claude Code's own sign-in, in a console window of its own, with the account's folder. I finish
      // it in the browser it opens; Nightport never sees the sign-in.
      claudeSignIn: async (folder) => {
        if (recordOpen) {
          appendFileSync(recordOpen, `${JSON.stringify({ kind: 'claude-sign-in', target: folder ?? 'default' })}\n`);
          return;
        }
        await layer.claudeSignIn(folder);
      },
      git,
      db,
      toolEventLogFile,
      saveDirForTests:
        !app.isPackaged && process.env.SWITCHBOARD_E2E_SAVE_DIR ? process.env.SWITCHBOARD_E2E_SAVE_DIR : null,
      skillsPlugin: () => {
        try {
          return syncSkillsPlugin(root, pluginDir);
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
        version: app.getVersion(),
        packaged: app.isPackaged,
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
    mainWindow = createMainWindow(store);
    guardClose(
      mainWindow,
      () => workWords(ipc.workNow()),
      log,
      fakeProviders ? (process.env.NIGHTPORT_CLOSE_ANSWER ?? 'close') : undefined,
    );
    mainWindow.on('closed', () => {
      quickAsk?.dispose();
      mainWindow = null;
    });
  });
}

main();
