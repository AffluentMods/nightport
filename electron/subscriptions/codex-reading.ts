// What a ChatGPT chat reads with on "Looks only" on Windows, where its own program has no shell (codex-windows.ts):
// list, read and search files as an API chat does, and look at git. Nothing here writes or runs anything of the
// project's, and Nightport's read rules hold, which they don't in a shell. No Electron imports.
import os from 'node:os';
import path from 'node:path';
import type { PipeToolDef } from '../chat/seat';
import { gitLook, lookAt } from '../git-look';
import { holdsSecrets, type ReadGuard, readGuard } from '../providers/read-guard';
import { filtersOffNote } from '../shared/filters-off';
import { UserError } from '../store/repo';
import { runWorkspaceTool, WORKSPACE_TOOLS, type WorkspaceToolResult } from '../providers/workspace-tools';

/** What the AI is told when its tools change with the level. */
export const LOOKS_NOTE =
  'This chat only looks: you have no shell here, and nothing you do can change a file. Read with the tools of the ' +
  '"switchboard" server instead: list_files, read_file, search_files and git_look (look for them with your tool search ' +
  'when they are not listed). When you are asked for a change, ' +
  'say what you would change, and that the chat has to be taken off "Looks only" first.';
export const WORKS_NOTE =
  'This chat no longer only looks: you can change files and run commands again, within its sandbox.';

const GIT_LOOK = 'git_look';
const PLACE =
  'A path in the project, or a whole path in a folder this chat may read (beside the project, its chat folder).';

const DEFS: PipeToolDef[] = [
  ...WORKSPACE_TOOLS.map((t) => ({
    name: t.name,
    description: `${t.description} ${PLACE}`,
    inputSchema: t.schema,
  })),
  {
    name: GIT_LOOK,
    description:
      "Look at the project's git: 'status' for what changed, 'log' for the last 30 commits, 'diff' for the changes " +
      'that are not committed, or those of one commit. Read only.',
    inputSchema: {
      type: 'object',
      properties: {
        show: { type: 'string', enum: ['status', 'log', 'diff'] },
        commit: { type: 'string', description: 'A commit, branch or tag, for log and diff.' },
        path: { type: 'string', description: 'Only this file or folder.' },
      },
      required: ['show'],
    },
  },
];

const fail = (text: string): WorkspaceToolResult => ({ ok: false, text });
const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const inside = (root: string, p: string) => {
  const rel = path.relative(fold(root), fold(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** What keeps a project's settings from starting a program is in git-look.ts. */
const SAFE = ['core.quotepath=false', 'color.ui=false'].flatMap((c) => ['-c', c]);
const PLAIN = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--no-relative'];
const MOST_FILES = 200;
/** Their names go on a command line, which Windows ends at 32,000 characters. */
const MOST_NAMES = 20_000;
const MOST_TEXT = 60_000;

export class ReadingTools {
  private readonly guard: ReadGuard;
  private readonly roots: string[];

  constructor(
    private readonly cwd: string,
    /** The other folders this chat may read. */
    more: (string | undefined)[],
    denyRules: readonly string[],
  ) {
    this.guard = readGuard(denyRules, os.homedir());
    // The deepest first: a path is looked up from the folder closest to it.
    this.roots = [cwd, ...more.filter((r): r is string => Boolean(r))].sort((a, b) => b.length - a.length);
  }

  readonly defs = DEFS;

  has(name: unknown): boolean {
    return DEFS.some((d) => d.name === name);
  }

  async run(name: string, args: Record<string, unknown>): Promise<WorkspaceToolResult> {
    const at = this.place(args.path);
    if (!at) return fail("That's outside the folders this chat may read.");
    if (name !== GIT_LOOK) return runWorkspaceTool(at.root, this.guard, name, { ...args, path: at.rel });
    try {
      return await this.git(args, args.path === undefined ? null : path.join(at.root, at.rel));
    } catch (e) {
      // Git wasn't asked: the project's settings can't be held.
      if (e instanceof UserError) return fail(e.message);
      throw e;
    }
  }

  /** The folder a path is in, and the rest of it. What it really is on the disk is asked after this. */
  private place(given: unknown): { root: string; rel: string } | null {
    if (given !== undefined && typeof given !== 'string') return null;
    const p = (given ?? '').trim();
    if (!p || p === '.') return { root: this.cwd, rel: '.' };
    // A relative one that stays in the project goes on as it is, so that every rule about names sees it.
    const abs = path.resolve(this.cwd, p);
    if (!path.isAbsolute(p) && !p.split(/[\\/]/).includes('..')) return { root: this.cwd, rel: p };
    const root = this.roots.find((r) => inside(r, abs));
    return root ? { root, rel: path.relative(root, abs) || '.' } : null;
  }

  private async gitSays(args: string[]): Promise<string | null> {
    const r = await gitLook([...SAFE, ...args], {
      cwd: this.cwd,
      timeout: 20_000,
      maxBuffer: 16_000_000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
    if (r.error instanceof UserError) throw r.error;
    return r.error ? null : r.stdout;
  }

  private async filtersOff(): Promise<string[]> {
    const { off } = await lookAt(this.cwd, ['status']);
    return off.length ? [`(${filtersOffNote(off)})`] : [];
  }

  private async git(args: Record<string, unknown>, only: string | null): Promise<WorkspaceToolResult> {
    const top = (await this.gitSays(['rev-parse', '--show-toplevel']))?.trim();
    if (!top) return fail("This project has no git here, or git isn't installed.");
    const paths = only ? ['--', `:(literal)${path.relative(this.cwd, only).split(path.sep).join('/') || '.'}`] : ['--'];
    let commit: string | null = null;
    if (args.commit !== undefined && args.commit !== '') {
      const named = typeof args.commit === 'string' ? args.commit : '';
      if (/^[\w@][\w./@{}^~+-]{0,200}$/.test(named))
        commit = (await this.gitSays(['rev-parse', '--verify', '--quiet', `${named}^{commit}`]))?.trim() || null;
      if (!commit) return fail(`There's no commit ${named.slice(0, 80)} here.`);
    }
    if (args.show === 'status')
      return this.said(
        await this.gitSays(['status', '--short', '--branch', '--ignore-submodules=all', ...paths]),
        await this.filtersOff(),
      );
    if (args.show === 'log')
      return this.said(
        await this.gitSays([
          ...['log', '-n', '30', '--no-show-signature', '--date=short', '--format=%h %ad %an: %s'],
          ...(commit ? [commit] : []),
          ...paths,
        ]),
      );
    if (args.show !== 'diff') return fail("Say what to show: 'status', 'log' or 'diff'.");
    const diff = commit
      ? ['show', '--no-show-signature', '--format=', '-m', '--first-parent', ...PLAIN, commit]
      : ['diff', ...PLAIN, 'HEAD'];
    const names = await this.gitSays([...diff.slice(0, -1), '--name-only', '-z', diff.at(-1)!, ...paths]);
    if (names === null) return fail("Git couldn't show that. A project without a commit has no diff yet.");
    const all = names.split('\0').filter((n) => n.trim());
    const open = all.filter((n) => !holdsSecrets(n) && !this.guard.denied(path.resolve(top, n), { real: true }));
    let long = 0;
    const shown = open.slice(0, MOST_FILES).filter((n) => (long += n.length + 20) < MOST_NAMES);
    const left = [
      ...(commit ? [] : await this.filtersOff()),
      ...(all.length > open.length ? [`(${all.length - open.length} files with keys or a sign-in are left out)`] : []),
      ...(open.length > shown.length
        ? [`(${open.length - shown.length} more files: ask for one file or folder with path)`]
        : []),
    ];
    if (!shown.length) return { ok: true, text: [...left, 'No changes.'].join('\n') };
    return this.said(await this.gitSays([...diff, '--', ...shown.map((n) => `:(top,literal)${n}`)]), left);
  }

  private said(text: string | null, more: string[] = []): WorkspaceToolResult {
    if (text === null) return fail("Git couldn't show that.");
    const cut = text.length > MOST_TEXT ? [`${text.slice(0, MOST_TEXT)}\n(cut: ask for one file with path)`] : [text];
    return { ok: true, text: [...more, ...cut].join('\n').trim() || 'Nothing.' };
  }
}
