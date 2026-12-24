// The files a chat wrote, wherever they are: from its steps (Claude's and Gemini's Write and Edit,
// Codex's patches). The Files panel lists them under "Made in this chat", and the viewer may show
// them even outside the chat's project and folder, since the chat made them.
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { ChatFileEntry } from '../shared/types';
import type { FinishedStep, History } from '../store/history';

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Enough for the panel; the newest are kept. */
const MAX = 200;
/** How many steps' files are remembered, over all chats: paths only, so a few MB at the most. */
const REMEMBERED = 20_000;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

/** The files one step wrote, as given (relative paths are relative to the chat's working folder). */
export function stepFiles(tool: string, input: unknown): string[] {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  if (WRITES.has(tool)) {
    const f = str(i.file_path) ?? str(i.notebook_path);
    return f ? [f] : [];
  }
  if (tool === 'Patch' && Array.isArray(i.changes))
    return i.changes
      .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
      .filter((c) => c.kind !== 'delete')
      .map((c) => str(c.path))
      .filter((p): p is string => p !== null);
  return [];
}

const key = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** Every file these steps wrote (each step's files, oldest step first), absolute, newest first, without repeats. */
export function writtenPaths(steps: readonly (readonly string[])[], cwd: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let n = steps.length - 1; n >= 0 && out.length < MAX; n--) {
    for (const f of steps[n]!) {
      const abs = path.resolve(cwd, f);
      if (seen.has(key(abs))) continue;
      seen.add(key(abs));
      out.push(abs);
    }
  }
  return out;
}

/** SQLite can give the id of a step that was taken back out again, so what else tells it apart counts too. */
const stampOf = (s: FinishedStep) => `${s.createdAt} ${s.tool} ${s.toolUseId ?? ''}`;

/**
 * The files each finished step of a chat wrote. A step holds the whole text it wrote, and the Files panel
 * and a huddle's room ask every few seconds, so each step is read once and only its paths are remembered.
 */
export class WrittenFiles {
  /** By chat and the time asked from, then by step; the one asked about last is at the end. */
  private readonly known = new Map<string, Map<number, { stamp: string; files: string[] }>>();

  constructor(
    private readonly history: Pick<History, 'finishedSteps' | 'stepInputs'>,
    private readonly max = REMEMBERED,
  ) {}

  /** Each step's files as given, oldest step first (since: from then on, a SQLite UTC time). */
  of(chatId: number, since?: string): string[][] {
    const steps = this.history.finishedSteps(chatId, [...WRITES, 'Patch'], since);
    const asked = `${chatId} ${since ?? ''}`;
    const before = this.known.get(asked);
    const unread = steps.filter((s) => before?.get(s.id)?.stamp !== stampOf(s));
    const inputs = this.history.stepInputs(unread.map((s) => s.id));
    // Only the steps the chat has now: one taken back out is forgotten here.
    const now = new Map(
      steps.map((s) => {
        const had = before?.get(s.id);
        const files = had?.stamp === stampOf(s) ? had.files : stepFiles(s.tool, inputs.get(s.id));
        return [s.id, { stamp: stampOf(s), files }];
      }),
    );
    this.known.delete(asked);
    if (now.size) this.known.set(asked, now);
    this.forgetOldest();
    return [...now.values()].map((s) => s.files);
  }

  /** Keeps what is remembered within its size: what was asked about longest ago goes first. */
  private forgetOldest(): void {
    let steps = 0;
    for (const chat of this.known.values()) steps += chat.size;
    for (const [asked, chat] of this.known) {
      if (steps <= this.max) return;
      steps -= chat.size;
      this.known.delete(asked);
    }
  }
}

/** Whether `file` is one of `written` (Windows paths match whatever their case). */
export function isWritten(written: readonly string[], file: string): boolean {
  const k = key(path.resolve(file));
  return written.some((w) => key(w) === k);
}

/** The written files that are still there, for the panel. `skip`: folders already listed. */
export async function madeEntries(written: readonly string[], skip: readonly string[]): Promise<ChatFileEntry[]> {
  const out: ChatFileEntry[] = [];
  const inside = (dir: string, f: string) => {
    const rel = path.relative(dir, f);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  for (const f of written) {
    if (skip.some((d) => inside(d, f))) continue;
    try {
      const st = await stat(f);
      if (st.isFile()) out.push({ path: f, name: path.basename(f), size: st.size, modifiedAt: st.mtime.toISOString() });
    } catch {
      // Gone since: not listed.
    }
  }
  return out;
}
