// The free AI on this computer, joined to the app: its folder, its settings, what the window hears of it, and the
// model new chats with it use. The work itself is in electron/free-ai.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { type BrowserWindow, Notification } from 'electron';
import type { ProgramFile } from '../free-ai/catalog';
import { MODELS } from '../free-ai/catalog';
import { Stop } from '../free-ai/problems';
import { FREE_AI_KEY, FreeAi, type FreeAiDeps } from '../free-ai/service';
import type { Logger } from '../log';
import { DEFAULTS_KEY, providerDefaults } from '../settings';
import type { Store } from '../store/repo';

/** What a test run is given instead of the internet and a real Ollama (tests/e2e/free-ai.spec.ts). */
interface Pretend {
  base: string;
  releases: string;
  host: string;
  program: ProgramFile;
  /** Bytes of the small model. */
  model: number;
  memory: number;
  card: number | null;
  free: number;
}

/** In a test run nothing of this computer's own Ollama is touched, and nothing is fetched from the internet. */
function forTests(root: string): Partial<FreeAiDeps> {
  const text = process.env.NIGHTPORT_FREE_AI_FAKE;
  const p = text ? (JSON.parse(text) as Pretend) : null;
  const ask = (what: string) => fetch(`http://${p!.host}/${what}`).then((r) => r.ok);
  let up = false;
  return {
    // Nothing listens on port 9 here: without a pretend maker there is no Ollama and no way to one.
    base: p?.base ?? 'http://127.0.0.1:9',
    releases: p?.releases ?? 'http://127.0.0.1:9',
    net: { hosts: [], ...(p ? { plainHost: p.host } : {}) },
    computer: async () => ({ memory: p?.memory ?? 32e9, card: p?.card ?? null, shared: false }),
    space: async () => ({ free: p?.free ?? 100e9, disk: '1' }),
    installed: async () => null,
    modelsDir: path.join(root, 'models'),
    ...(p
      ? {
          program: p.program,
          models: { ...MODELS, small: { ...MODELS.small, bytes: p.model } },
        }
      : {}),
    // The signature the pretend program carries.
    check: async (dir) => {
      const exe = readdirSync(dir).find((n) => n.startsWith('ollama'));
      if (!exe || !readFileSync(path.join(dir, exe), 'latin1').startsWith('MZ signed by Ollama Inc.'))
        throw new Stop('notSigned');
    },
    tryOut: async () => true,
    server: {
      start: () => {
        up = true;
        void ask('start');
      },
      stop: () => {
        up = false;
        void ask('stop').catch(() => undefined);
      },
      close: () => undefined,
      endLeftOver: async () => undefined,
      get running() {
        return up;
      },
    },
    waits: [300],
  };
}

export function createFreeAi(o: {
  userData: string;
  store: Store;
  log: Logger;
  testRun: boolean;
  window(): BrowserWindow | null;
  /** What was known of the AIs here is old: a model came or went. */
  changed(): void;
}): FreeAi {
  const { store } = o;
  const root = path.join(o.userData, 'free-ai');
  return new FreeAi({
    root,
    log: o.log,
    get: () => store.getSetting<unknown>(FREE_AI_KEY, null),
    set: (v) => store.setSetting(FREE_AI_KEY, v),
    onChange: (status) => {
      const win = o.window();
      if (win && !win.isDestroyed()) win.webContents.send('freeAi:changed', status);
    },
    onReady: (model) => {
      const defaults = providerDefaults(store);
      // A model I picked myself stays the one for new chats.
      if (!defaults.ollama?.model) store.setSetting(DEFAULTS_KEY, { ...defaults, ollama: { model, effort: null } });
      o.changed();
      if (o.testRun || !Notification.isSupported()) return;
      const n = new Notification({
        title: 'Your private AI is ready',
        body: 'It is on this computer and works with no internet.',
      });
      n.on('click', () => {
        const win = o.window();
        if (win?.isMinimized()) win.restore();
        win?.show();
        win?.focus();
      });
      n.show();
    },
    onRemoved: (model) => {
      const defaults = providerDefaults(store);
      if (defaults.ollama?.model === model)
        store.setSetting(DEFAULTS_KEY, { ...defaults, ollama: { model: null, effort: null } });
      o.changed();
    },
    ...(o.testRun ? forTests(root) : {}),
  });
}
