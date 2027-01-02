import { existsSync, type Stats, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const WIN = process.platform === 'win32';

/** The entries of a PATH as the system reads them. On Windows one in quotes may hold a ";". */
function entriesOf(envPath: string, win: boolean): string[] {
  if (!win) return envPath.split(':');
  // A quote that is never closed: then each ";" counts, so that nothing hides behind it.
  const closed = (envPath.match(/"/g) ?? []).length % 2 === 0;
  const parts = closed ? (envPath.match(/(?:"[^"]*"|[^;"])+/g) ?? []) : envPath.split(';');
  return parts.map((p) => p.replaceAll('"', '').trim());
}

/**
 * The folders of a PATH that are named in full. Any other (".", nothing at all, "bin", "C:") counts from wherever a
 * program happens to run, a project say, so it is passed over.
 */
export const foldersOnPath = (envPath: string, win = WIN): string[] =>
  entriesOf(envPath, win).filter((dir) => (win ? path.win32 : path.posix).isAbsolute(dir));

/** A PATH with only those, to hand to a program. Never an empty one: that can mean the folder it runs in again. */
export function fullPath(envPath: string, win = WIN): string {
  const dirs = foldersOnPath(envPath, win);
  if (!dirs.length) return win ? path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  return win ? dirs.map((d) => (d.includes(';') ? `"${d}"` : d)).join(';') : dirs.join(':');
}

/** Where an executable may be on PATH, in PATH's order. Asks nothing of the disk. */
export const placesOnPath = (exe: string, envPath = process.env.PATH ?? ''): string[] =>
  foldersOnPath(envPath).map((dir) => path.join(dir, exe));

/** Finds an executable on PATH without a shell. */
export const findOnPath = (exe: string, envPath?: string): string | null =>
  placesOnPath(exe, envPath).find((p) => existsSync(p)) ?? null;

/** What existsSync says, without blocking. access() would say yes to a link whose target is gone, on Windows. */
export const isThere = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

/**
 * Whether the system would run it. Along PATH it passes over a folder with a program's name, and on Linux and macOS a
 * file that isn't marked as a program.
 */
export const canRun = (st: Stats): boolean => st.isFile() && (process.platform === 'win32' || (st.mode & 0o111) !== 0);

/** The first of these files that is there, asked one after the other without holding up the caller. */
export async function firstThere(files: readonly string[], is = isThere): Promise<string | null> {
  for (const f of files) if (await is(f)) return f;
  return null;
}

/** How long a found program is used without asking whether its file is still there. */
export const CHECK_MS = 30_000;
/** How long "not installed" is believed, so an install is noticed soon after. */
export const MISS_MS = 20_000;

/**
 * Where a program is, remembered. A look asks for a file in every folder of PATH, and on a full PC
 * each question can take many milliseconds, so a found one costs a single question at most every
 * CHECK_MS, and a new look only when that file is gone.
 */
export class Program {
  private kept: { at: number; file: string | null } | null = null;
  /** The newest look's number: an older one that ends later is not kept. */
  private looks = 0;
  private looking: Promise<string | null> | null = null;

  constructor(
    /** Where it may be, best first. */
    private readonly places: () => readonly string[],
    /** Where else, when it's at none of those: places that take a question of their own to list. */
    private readonly elsewhere?: () => Promise<string | null>,
    /** Which of what is there counts: everything, when left out. */
    private readonly counts?: (st: Stats) => boolean,
  ) {}

  private isNow(file: string): boolean {
    if (!this.counts) return existsSync(file);
    try {
      return this.counts(statSync(file));
    } catch {
      return false;
    }
  }

  private isLater(file: string): Promise<boolean> {
    const { counts } = this;
    return counts ? stat(file).then(counts, () => false) : isThere(file);
  }

  private known(): string | null | undefined {
    const k = this.kept;
    return k && Date.now() - k.at < (k.file ? CHECK_MS : MISS_MS) ? k.file : undefined;
  }

  private keep(file: string | null): string | null {
    this.looks++;
    this.kept = { at: Date.now(), file };
    return file;
  }

  /** For a caller that can't wait. Doesn't ask `elsewhere`. */
  now(): string | null {
    const known = this.known();
    if (known !== undefined) return known;
    const had = this.kept?.file;
    if (had && this.isNow(had)) return this.keep(had);
    return this.keep(this.places().find((p) => this.isNow(p)) ?? null);
  }

  /** The same without blocking; asked twice at the same time, it looks once. */
  async find(): Promise<string | null> {
    const known = this.known();
    if (known !== undefined) return known;
    this.looking ??= this.look(this.kept?.file).finally(() => (this.looking = null));
    return this.looking;
  }

  /** Looks everywhere again, whatever is remembered: for a page that shows whether it's installed. */
  again(): Promise<string | null> {
    return this.look();
  }

  private async look(had?: string | null): Promise<string | null> {
    const mine = ++this.looks;
    const file =
      had && (await this.isLater(had))
        ? had
        : ((await firstThere(this.places(), (p) => this.isLater(p))) ??
          (await this.elsewhere?.().catch(() => null)) ??
          null);
    if (mine === this.looks) this.keep(file);
    return file;
  }

  /** "Not installed" is asked again next time: something may have been installed. */
  forgetMiss(): void {
    if (this.kept && !this.kept.file) this.kept = null;
  }
}

const onPath = new Map<string, Program>();

/**
 * A program on PATH, for its full path. Windows looks for one that is named without its folder in the folder it
 * is started in before it goes along PATH: a git.exe lying in a project would be run in git's place.
 */
function programOnPath(name: string): Program {
  const along = process.env.PATH ?? '';
  const key = `${name}|${along}`;
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const p = onPath.get(key) ?? new Program(() => placesOnPath(exe, along), undefined, canRun);
  onPath.set(key, p);
  return p;
}

/** Git, wherever a call to it is started. */
export const gitProgram = (): Promise<string | null> => programOnPath('git').find();
/** GitHub's own program, for pull requests. */
export const ghProgram = (): Promise<string | null> => programOnPath('gh').find();
/** Node, for a program that is a script. */
export const nodeProgram = (): string | null => programOnPath('node').now();
/** Windows' own command prompt. */
export const cmdProgram = (): string => path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
