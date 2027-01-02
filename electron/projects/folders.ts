// Folders for projects: a new, empty one, one from GitHub, and how the folders of my projects are (there or gone,
// with Git, in a cloud drive). The window never says a path: only a name or an address, and where new ones go is
// picked in Windows' own folder window. No Electron imports.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { noHooks } from '../git-look';
import { runProgram } from '../programs';
import { gitProgram } from '../providers/find';
import type { ProjectFolderState } from '../shared/types';
import { UserError } from '../store/repo';

const CLONE_MS = 30 * 60_000;
/** A folder on a drive that sleeps or a network that is away is not waited for longer than this. */
const LOOK_MS = 2_000;
const NAME_MAX = 80;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A folder's name as Windows, macOS and Linux all take it, or why not. */
export function folderName(raw: string): { ok: true; name: string } | { ok: false; why: string } {
  const name = raw.trim();
  if (!name) return { ok: false, why: 'Give the folder a name.' };
  if (name.length > NAME_MAX) return { ok: false, why: `Keep the name under ${NAME_MAX} characters.` };
  const why = badName(name);
  return why ? { ok: false, why } : { ok: true, name };
}

/** What is wrong with it, for one system or another; null when nothing is. */
function badName(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return 'A folder name can\'t have any of these in it: < > : " / \\ | ? *';
  if (/^\.|\.$/.test(name)) return "A folder name can't start or end with a dot.";
  if (RESERVED.test(name)) return `Windows keeps the name "${name}" for itself. Pick another one.`;
  return null;
}

/** What people paste for a repository on GitHub: its page, a page inside it, Git's own address, or owner/name. */
export function githubRepo(raw: string): Repo | null {
  const repo = repoOf(raw);
  return repo && !badName(repo.name) ? repo : null;
}

interface Repo {
  owner: string;
  name: string;
  url: string;
}

function repoOf(raw: string): Repo | null {
  const said = raw.trim().replace(/^<|>$/g, '');
  const m =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)(?:[/?#]\S*)?$/i.exec(said) ??
    /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+)\/?$/i.exec(said) ??
    /^([^/\s:@.]+)\/([^/\s:@]+)$/.exec(said);
  if (!m) return null;
  const owner = m[1]!;
  const name = m[2]!.replace(/\.git$/i, '');
  // GitHub's own rules for both. Neither can be an option or lead out of a folder.
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner) || !/^[\w.-]{1,100}$/.test(name) || /^\.+$/.test(name)) return null;
  return { owner, name, url: `https://github.com/${owner}/${name}.git` };
}

/** What Git said, in words for a person. */
export function cloneWords(stderr: string): string {
  if (/could not resolve host|failed to connect|timed out|connection (was )?reset|network is unreachable/i.test(stderr))
    return "GitHub couldn't be reached. Check the internet connection, then try again.";
  if (/repository not found|authentication failed|could not read username|terminal prompts disabled|403/i.test(stderr))
    return "GitHub doesn't show that project. The address may be wrong, or it is private and Git on this computer isn't signed in to GitHub.";
  if (/no space left|not enough space|disk full/i.test(stderr)) return 'There is not enough room on the disk for it.';
  const line = stderr.split('\n').find((l) => /^(fatal|error):/i.test(l.trim()));
  return `Git couldn't get it${line ? `: ${line.trim().replace(/^(fatal|error):\s*/i, '')}` : '.'}`;
}

const within = <T>(p: Promise<T>, ms: number, late: T): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<T>((done) => {
      timer = setTimeout(() => done(late), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

export interface ProjectFoldersDeps {
  /** Where new folders go until I pick another place. */
  documents(): string;
  place: { get(): string | null; set(dir: string): void };
  home: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  log?(event: string, data: Record<string, unknown>): void;
  /** Tests only: where a repository is got from, and by which of Git's ways. */
  source?: { url(repo: { owner: string; name: string }): string; protocol: string };
}

export class ProjectFolders {
  private getting: { stop(): void } | null = null;
  private roots: Promise<string[]> | null = null;
  private readonly platform: NodeJS.Platform;

  constructor(private readonly d: ProjectFoldersDeps) {
    this.platform = d.platform ?? process.platform;
  }

  /** The folder that new ones are made in. One that is gone falls back to Documents. */
  place(): string {
    const own = this.d.place.get();
    return own && existsSync(own) ? own : this.d.documents();
  }

  setPlace(dir: string): void {
    this.d.place.set(path.normalize(dir));
  }

  private async free(name: string): Promise<string> {
    const place = this.place();
    await mkdir(place, { recursive: true }).catch(() => undefined);
    const dir = path.join(place, name);
    if (await stat(dir).catch(() => null))
      throw new UserError(`There is already a "${name}" in ${place}. Pick another name, or add that folder.`);
    return dir;
  }

  async create(raw: string): Promise<string> {
    const r = folderName(raw);
    if (!r.ok) throw new UserError(r.why);
    const dir = await this.free(r.name);
    try {
      await mkdir(dir);
    } catch (e) {
      throw new UserError(`The folder couldn't be made in ${this.place()}: ${(e as NodeJS.ErrnoException).code ?? e}.`);
    }
    return dir;
  }

  /**
   * Gets a repository into a folder of its own. Into one beside it first, so a download that fails or is stopped
   * leaves nothing that looks finished, and only what this made is removed. Nothing in it is started: no hooks, no
   * submodules, and only over https.
   */
  async clone(address: string): Promise<string> {
    const repo = repoOf(address);
    if (!repo)
      throw new UserError("That isn't the address of a project on GitHub. It looks like github.com/name/project.");
    // GitHub allows a few names that not every computer can have as a folder.
    if (badName(repo.name))
      throw new UserError(
        `A project called "${repo.name}" can't be a folder here: ${/^\.|\.$/.test(repo.name) ? 'its name starts or ends with a dot' : 'Windows keeps that name for itself'}. Get it with Git under another name, then add that folder.`,
      );
    if (this.getting) throw new UserError('Another one is on its way. Wait for it, or stop it first.');
    let stopped = false;
    let kill: () => void = () => undefined;
    this.getting = {
      stop: () => {
        stopped = true;
        kill();
      },
    };
    try {
      const git = await gitProgram();
      if (!git)
        throw new UserError("Getting one from GitHub needs Git, and it isn't on this computer. Get it at git-scm.com.");
      const dir = await this.free(repo.name);
      const part = path.join(path.dirname(dir), `.${repo.name}.${randomBytes(4).toString('hex')}.part`);
      const from = this.d.source?.url(repo) ?? repo.url;
      const args = [
        ...['-c', 'core.longpaths=true', '-c', 'protocol.allow=never'],
        ...['-c', `protocol.${this.d.source?.protocol ?? 'https'}.allow=always`],
        ...[...(await noHooks()), '-c', 'core.fsmonitor=false'],
        ...['clone', '--quiet', '--template=', '--no-recurse-submodules', '--', from, part],
      ];
      try {
        const { code, said } = await new Promise<{ code: number | null; said: string }>((done, failed) => {
          if (stopped) return done({ code: null, said: '' });
          const child = spawn(git, args, {
            cwd: path.dirname(dir),
            env: { ...(this.d.env ?? process.env), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe'],
          });
          let err = '';
          const late = setTimeout(() => child.kill(), CLONE_MS);
          kill = () => child.kill();
          child.stderr.setEncoding('utf8').on('data', (s: string) => (err = (err + s).slice(-8000)));
          child.on('error', failed);
          child.on('close', (code) => {
            clearTimeout(late);
            done({ code, said: err });
          });
        });
        if (stopped) throw new UserError('Stopped. Nothing was kept.');
        if (code !== 0) {
          this.d.log?.('project_clone_failed', { code });
          throw new UserError(cloneWords(said));
        }
        await rename(part, dir);
        return dir;
      } catch (e) {
        // Git's own programs can hold a file a moment longer on Windows.
        await rm(part, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
        throw e;
      }
    } finally {
      this.getting = null;
    }
  }

  stopClone(): void {
    this.getting?.stop();
  }

  /** The cloud drives' folders on this computer, asked once. */
  private cloudRoots(): Promise<string[]> {
    this.roots ??= (async () => {
      const env = this.d.env ?? process.env;
      const found = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial];
      if (this.platform === 'darwin')
        found.push(path.join(this.d.home, 'Library/Mobile Documents'), path.join(this.d.home, 'Library/CloudStorage'));
      if (this.platform === 'win32') {
        const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager';
        const reg = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
        const { stdout } = await runProgram(reg, ['query', key, '/s'], { timeout: 5_000 });
        let inRoots = false;
        for (const line of stdout.split(/\r?\n/)) {
          if (/^HKEY_/.test(line)) inRoots = /\\UserSyncRoots$/i.test(line.trim());
          else if (inRoots) found.push(/\sREG_(?:EXPAND_)?SZ\s+(.+)$/.exec(line)?.[1]?.trim());
        }
      }
      return found.filter((d): d is string => Boolean(d)).map((d) => this.fold(path.resolve(d)) + path.sep);
    })().catch(() => []);
    return this.roots;
  }

  private fold(p: string): string {
    return this.platform === 'linux' ? p : p.toLowerCase();
  }

  /** How one project's folder is. Git counts from a folder above it too, as Git itself does. */
  async look(projectId: number, dir: string): Promise<ProjectFolderState> {
    const cloud = (await this.cloudRoots()).some((r) => (this.fold(path.resolve(dir)) + path.sep).startsWith(r));
    const late: ProjectFolderState = { projectId, state: 'unknown', git: false, cloud, empty: false };
    return within(
      (async (): Promise<ProjectFolderState> => {
        try {
          if (!(await stat(dir)).isDirectory()) return { ...late, state: 'gone' };
        } catch (e) {
          // Only "there is nothing there" says it is gone: a folder that may not be read is still there.
          const code = (e as NodeJS.ErrnoException).code;
          return { ...late, state: code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'unknown' };
        }
        const empty = (await readdir(dir).catch(() => ['?'])).length === 0;
        for (let at = path.resolve(dir); ; at = path.dirname(at)) {
          if (await stat(path.join(at, '.git')).catch(() => null)) return { ...late, state: 'here', git: true, empty };
          if (path.dirname(at) === at) return { ...late, state: 'here', empty };
        }
      })(),
      LOOK_MS,
      late,
    );
  }

  lookAll(projects: readonly { id: number; path: string }[]): Promise<ProjectFolderState[]> {
    return Promise.all(projects.map((p) => this.look(p.id, p.path)));
  }
}
