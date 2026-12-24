// Settings & guided "Connect AIs" service for Nightport.
// Detects installed local AI CLIs (Claude Code, Codex, Gemini/Antigravity, local Ollama),
// generates exact copy/paste MCP setup prompts using Nightport's real unpacked stdio-server.cjs
// command (--desktop --db --vault), and optionally runs one-click registration behind a native
// main-process confirmation dialog.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerCommand } from '../memory/service';
import { firstThere } from '../providers/find';
import { KeptRun } from '../store/kept-run';
import type {
  SetupClientId,
  SetupClientInfo,
  SetupConnectResult,
  SetupPasteClientId,
  SetupPasteText,
  SetupState,
} from '../shared/types';

const SETUP_DONE_KEY = 'setup.connectDone';
const CONNECT_TIMEOUT_MS = 20_000;
/** How long what was found counts for whoever asks next. */
const KEEP_MS = 15_000;

export interface SetupConfirmPrompt {
  clientId: SetupClientId;
  clientName: string;
  commandPreview: string;
}

export interface SetupServiceDeps {
  /** Resolves Nightport's real MCP server command (unpacked stdio-server.cjs + --desktop --db --vault). */
  getServerCommand(): ServerCommand | null;
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
  confirmConnect(prompt: SetupConfirmPrompt): Promise<boolean>;
  hasExistingSetup?: () => boolean;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  findExecutable?(id: SetupClientId): string | null;
  runCommand?(cmd: { executable: string; args: string[] }): Promise<{ ok: boolean; stderr?: string; stdout?: string }>;
  probeOllama?(): Promise<string[]>;
}

interface ClientDescriptor {
  id: SetupClientId;
  name: string;
  kind: 'cli' | 'local';
  binariesWin: string[];
  binariesPosix: string[];
}

const CLIENTS: readonly ClientDescriptor[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    kind: 'cli',
    binariesWin: ['claude.exe', 'claude.cmd'],
    binariesPosix: ['claude'],
  },
  { id: 'codex', name: 'Codex', kind: 'cli', binariesWin: ['codex.exe', 'codex.cmd'], binariesPosix: ['codex'] },
  {
    id: 'gemini',
    name: 'Gemini / Antigravity',
    kind: 'cli',
    binariesWin: ['agy.exe', 'gemini.cmd', 'gemini.exe'],
    binariesPosix: ['agy', 'gemini'],
  },
  { id: 'ollama', name: 'Ollama (open models)', kind: 'local', binariesWin: ['ollama.exe'], binariesPosix: ['ollama'] },
];

function quoteArg(value: string): string {
  if (!/[\s"&|<>^()]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function defaultSearchDirs(homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const dirs: string[] = [];
  const rawPath = env.PATH ?? env.Path ?? '';
  for (const seg of rawPath.split(platform === 'win32' ? ';' : ':')) {
    const t = seg.trim();
    if (t) dirs.push(t);
  }
  if (platform === 'win32') {
    const appData = env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local');
    dirs.push(
      path.join(localAppData, 'agy', 'bin'),
      path.join(localAppData, 'Programs', 'Ollama'),
      path.join(homeDir, '.local', 'bin'),
      path.join(appData, 'npm'),
      path.join(localAppData, 'Programs', 'nodejs'),
      path.join(env.ProgramFiles ?? 'C:\\Program Files', 'nodejs'),
    );
  } else {
    dirs.push(path.join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  }
  return [...new Set(dirs)];
}

const findInDirs = (names: string[], dirs: string[]): Promise<string | null> =>
  firstThere(dirs.flatMap((dir) => names.map((name) => path.join(dir, name))));

async function hasServerInJsonConfig(filePath: string, key: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8')) as { mcpServers?: Record<string, unknown> };
    return Boolean(parsed?.mcpServers && Object.prototype.hasOwnProperty.call(parsed.mcpServers, key));
  } catch {
    return false;
  }
}

async function hasServerInCodexToml(filePath: string, key: string): Promise<boolean> {
  try {
    const text = await readFile(filePath, 'utf8');
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^\\s*\\[mcp_servers\\.(?:"${escaped}"|'${escaped}'|${escaped})\\]`, 'm').test(text);
  } catch {
    return false;
  }
}

function runSubprocess(
  cmd: { executable: string; args: string[] },
  platform: NodeJS.Platform,
): Promise<{ ok: boolean; stderr?: string; stdout?: string }> {
  return new Promise((resolve) => {
    const isWinCmd = platform === 'win32' && /\.(?:cmd|bat)$/i.test(cmd.executable);
    const execTarget = isWinCmd ? (process.env.ComSpec ?? 'cmd.exe') : cmd.executable;
    // cmd.exe /d /s /c strips the outermost pair of quotes when multiple quoted tokens exist.
    const innerCmd = [quoteArg(cmd.executable), ...cmd.args.map(quoteArg)].join(' ');
    const execArgs = isWinCmd ? ['/d', '/s', '/c', `"${innerCmd}"`] : cmd.args;
    execFile(
      execTarget,
      execArgs,
      {
        timeout: CONNECT_TIMEOUT_MS,
        windowsHide: true,
        windowsVerbatimArguments: isWinCmd,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            stdout: stdout ? String(stdout).trim() : '',
            stderr: (stderr ? String(stderr).trim() : '') || error.message,
          });
          return;
        }
        resolve({ ok: true, stdout: stdout ? String(stdout).trim() : '', stderr: stderr ? String(stderr).trim() : '' });
      },
    );
  });
}

export async function defaultProbeOllama(): Promise<string[]> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return [];
    const body = (await res.json()) as { models?: { name?: string }[] };
    return (body.models ?? []).map((m) => m.name).filter((x): x is string => Boolean(x));
  } catch {
    return [];
  }
}

export class SetupService {
  private readonly homeDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly found = new KeptRun<SetupClientInfo[]>(KEEP_MS);

  constructor(private readonly deps: SetupServiceDeps) {
    this.homeDir = deps.homeDir ?? os.homedir();
    this.env = deps.env ?? process.env;
    this.platform = deps.platform ?? process.platform;
  }

  private async findClient(id: SetupClientId): Promise<string | null> {
    if (this.deps.findExecutable) return this.deps.findExecutable(id);
    const desc = CLIENTS.find((c) => c.id === id);
    if (!desc) return null;
    const dirs = defaultSearchDirs(this.homeDir, this.env, this.platform);
    return findInDirs(this.platform === 'win32' ? desc.binariesWin : desc.binariesPosix, dirs);
  }

  private async isMcpConnected(id: SetupClientId): Promise<boolean> {
    if (id === 'claude') {
      return (
        (await hasServerInJsonConfig(path.join(this.homeDir, '.claude.json'), 'nightport')) ||
        (await hasServerInJsonConfig(path.join(this.homeDir, '.claude', 'settings.json'), 'nightport'))
      );
    }
    if (id === 'codex') {
      return hasServerInCodexToml(path.join(this.homeDir, '.codex', 'config.toml'), 'nightport');
    }
    if (id === 'gemini') {
      return (
        (await hasServerInJsonConfig(path.join(this.homeDir, '.gemini', 'settings.json'), 'nightport')) ||
        (await hasServerInJsonConfig(
          path.join(this.homeDir, '.gemini', 'antigravity-cli', 'settings.json'),
          'nightport',
        ))
      );
    }
    return false;
  }

  state(): SetupState {
    const stored = this.deps.getSetting<boolean>(SETUP_DONE_KEY, false);
    const done = stored || Boolean(this.deps.hasExistingSetup?.());
    return { done };
  }

  markDone(done = true): SetupState {
    this.deps.setSetting(SETUP_DONE_KEY, done);
    return { done };
  }

  /** What was found until now doesn't count any more. */
  forget(): void {
    this.found.forget();
  }

  /** What is on this PC, kept for some seconds; `again`: looked for anew ("Check again"). */
  detectClients(again = false): Promise<SetupClientInfo[]> {
    if (again) this.forget();
    return this.found.get('', () => this.lookForClients());
  }

  private async lookForClients(): Promise<SetupClientInfo[]> {
    const ollamaModels = await (this.deps.probeOllama ?? defaultProbeOllama)();
    const look = async (c: ClientDescriptor): Promise<SetupClientInfo> => {
      const bin = await this.findClient(c.id);
      if (c.id === 'ollama') {
        const running = ollamaModels.length > 0;
        return {
          id: c.id,
          name: c.name,
          found: Boolean(bin) || running,
          connected: running,
          models: ollamaModels.slice(0, 50),
          detail: running
            ? `Running (${ollamaModels.length} local model${ollamaModels.length === 1 ? '' : 's'}: ${ollamaModels.slice(0, 3).join(', ')})`
            : bin
              ? 'Installed locally (start Ollama to use open models)'
              : 'Not installed (install from ollama.com for free local models)',
        };
      }
      const connected = await this.isMcpConnected(c.id);
      return {
        id: c.id,
        name: c.name,
        found: Boolean(bin),
        connected,
        detail: connected
          ? 'Installed and Nightport tools linked'
          : bin
            ? 'Found on this computer'
            : 'Not detected on PATH',
      };
    };
    return Promise.all(CLIENTS.map(look));
  }

  pasteText(id: SetupPasteClientId): SetupPasteText {
    const srv = this.deps.getServerCommand();
    if (!srv) {
      return {
        command: '',
        prompt: 'Node.js was not found on PATH. Install Node.js first so external AIs can launch Nightport tools.',
      };
    }
    const argLine = [quoteArg(srv.command), ...srv.args.map(quoteArg)].join(' ');
    let command: string;
    if (id === 'claude') {
      command = `claude mcp add nightport -- ${argLine}`;
    } else if (id === 'codex') {
      command = `codex mcp add nightport -- ${argLine}`;
    } else if (id === 'gemini') {
      command = `gemini mcp add nightport ${argLine}`;
    } else {
      command = JSON.stringify(
        {
          mcpServers: {
            nightport: {
              command: srv.command,
              args: srv.args,
            },
          },
        },
        null,
        2,
      );
    }

    const prompt =
      id === 'cursor' || id === 'other'
        ? `Please connect yourself to Nightport's local tools.\n\n1. Add this entry to your MCP settings (stays 100% local on this computer):\n${command}\n\n2. If you cannot edit your own MCP config directly, tell me the exact file path and where to paste it. Do not change any other setting.\n\n3. Restart or reload tools if required, then list the Nightport tools you can see.`
        : `Please connect yourself to Nightport's local tools.\n\n1. Run this command to register Nightport in your MCP settings:\n${command}\n\n2. If you cannot run it or edit your own settings, tell me the exact command or config line to paste. Do not change anything else.\n\n3. If you need a restart to load the tools, say so, then verify the connection by calling search_vault.`;

    return { command: id === 'cursor' || id === 'other' ? argLine : command, prompt };
  }

  async connectClient(id: SetupClientId): Promise<SetupConnectResult> {
    if (id === 'ollama') {
      const models = await (this.deps.probeOllama ?? defaultProbeOllama)();
      return {
        clientId: id,
        connected: models.length > 0,
        message:
          models.length > 0
            ? `Ollama is running with ${models.length} local model${models.length === 1 ? '' : 's'}.`
            : 'Ollama was not reachable at http://127.0.0.1:11434. Start Ollama first, then click Check again.',
      };
    }
    const srv = this.deps.getServerCommand();
    if (!srv) {
      return {
        clientId: id,
        connected: false,
        message: 'Node.js was not found on PATH, so the Nightport tool server cannot be registered automatically.',
      };
    }
    const desc = CLIENTS.find((c) => c.id === id);
    if (!desc) return { clientId: id, connected: false, message: 'Unknown AI client.' };
    const bin = await this.findClient(id);
    if (!bin) {
      return {
        clientId: id,
        connected: false,
        message: `${desc.name} was not found on this computer. Use the copy/paste prompt instead.`,
      };
    }
    const args =
      id === 'gemini'
        ? ['mcp', 'add', 'nightport', srv.command, ...srv.args]
        : ['mcp', 'add', 'nightport', '--', srv.command, ...srv.args];
    const commandPreview = `${path.basename(bin)} ${args.map(quoteArg).join(' ')}`;
    const ok = await this.deps.confirmConnect({ clientId: id, clientName: desc.name, commandPreview });
    if (!ok) return { clientId: id, connected: false, message: 'Cancelled.' };

    const runner = this.deps.runCommand ?? ((cmd) => runSubprocess(cmd, this.platform));
    const res = await runner({ executable: bin, args });
    this.forget();
    if (!res.ok) {
      return {
        clientId: id,
        connected: false,
        message: res.stderr || `Could not link Nightport tools in ${desc.name}. Use the copy/paste prompt instead.`,
      };
    }
    return {
      clientId: id,
      connected: true,
      message: `Linked Nightport tools in ${desc.name}.`,
    };
  }
}
