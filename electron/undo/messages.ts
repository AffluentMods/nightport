// Undo around messages: a folder's first copy, and a look before and after each message, for the AIs that can change
// files. Nothing here ever keeps a message from going out: when a look fails or takes too long the message is sent,
// and its chat says in one line that it can't be undone, and why. What the store does: docs/UNDO.md. No Electron
// imports.
import path from 'node:path';
import type {
  AnswerChanges,
  ChangedFile,
  FirstCopy,
  FolderPromise,
  MessageChanges,
  ProviderId,
  UndoFile,
  UndoPoint,
  UndoResult,
  UndoVerdict,
} from '../shared/types';
import { isPhoneSecretPath } from '../link/phone-safe';
import { deleteTargets } from '../shared/delete-targets';
import type { Risk } from '../shared/risk';
import { stepFiles } from '../chat/made-files';
import { askedStep, stepNeeds } from './steps';
import {
  type Answer,
  type Forget,
  type Lines,
  type Look,
  type NotKept,
  type PlannedFile,
  type ProblemCode,
  PROBLEMS,
  type Space,
  type Turn,
  type UndoCopies,
} from './types';

/** The ones with tools that change files. A model on a key or on this PC only reads. */
const CHANGES_FILES: ReadonlySet<ProviderId> = new Set<ProviderId>(['claude', 'codex', 'gemini']);
export const changesFiles = (provider: ProviderId): boolean => CHANGES_FILES.has(provider);

/** A message waits this long for its folder's first copy. Nobody may be there to press "Start without". */
const FIRST_WAIT_MS = 60_000;
/** A first copy that takes less isn't worth showing. */
const SHOW_MS = 500;
const TELL_MS = 200;
/** So many of a chat's newest messages are looked through. */
const TURNS = 500;
/** So many files an undo names in the chat. */
const NAMES = 5;
/** The last answer is among these. */
const NEWEST = 50;
/** Files without a copy that a person would miss come before what a program makes again. */
const LAST: NotKept[] = ['link', 'again'];
const NOT_KEPT = 200;
const WORDS = 80;
/** So many steps are remembered for the question whether one can be undone: those that wait for a yes. */
const STEPS = 300;

export interface MessageChat {
  id: number;
  provider: ProviderId;
  projectId: number;
  /** Where it works: the project's folder, or the chat's own copy of it. */
  folder: string;
  own: boolean;
}

export interface MessagesDeps {
  copies: UndoCopies;
  /** One line in the chat. */
  say(chatId: number, text: string): void;
  /** The first copies under way that are worth showing. */
  copying(now: FirstCopy[]): void;
  /** A message's list of changed files is ready. */
  changed(chatId: number, messageId: number): void;
  /** What a message said, or null when it is gone. */
  words(chatId: number, messageId: number): string | null;
  /** What a chat is called, or null when it is gone. */
  title(chatId: number): string | null;
  log: { info(event: string, more?: object): void; warn(event: string, more?: object): void };
  firstWaitMs?: number;
}

export interface UndoAct {
  how: 'undo' | 'undoTo' | 'bringBack' | 'finish';
  /** The message, or the undo for the last two. */
  turn: number;
  also?: string[];
  only?: string[];
  /** What lies outside the folder stays as it is (UndoCopies.plan). Not for `undo`, which no phone has. */
  inside?: boolean;
  /** Why the app keeps a file closed, or null. The chat's line doesn't name such a one: a phone reads it too. */
  closed?(file: string): Promise<string | null>;
}

type Why = ProblemCode | 'without' | 'late' | 'given up';

const BECAUSE: Record<Why, string> = {
  key: 'Nightport has no safe place on this computer for the key of its saved copies',
  own: "its folder is part of Nightport's own data, and Nightport never copies that",
  full: 'the drive is full, so there is no room for a copy',
  store: "Nightport couldn't write its saved copies",
  away: "its folder can't be reached right now",
  slow: 'looking over its folder took too long',
  big: 'its folder is too big to copy',
  stopped: 'the saved copies stopped for a moment',
  unknown: 'the saved copies are gone',
  busy: 'an AI is at work there',
  without:
    "it started without the folder's first copy. Copying goes on, and later messages can be undone once it is done",
  late: "the folder's first copy isn't done yet. Copying goes on, and later messages can be undone once it is done",
  'given up':
    "looking over its folder takes too long. Nightport leaves it out for this folder until it starts again, so the next messages there can't be undone either",
};

/** Said when the message can be undone, but not all of it. */
const PARTLY: Partial<Record<ProblemCode, string>> = {
  full: "The drive is full, so some files have no copy. What this message changes in those can't be undone.",
  slow: 'Looking over this folder took too long, so some of what this message changes may not be undone.',
  big: PROBLEMS.big,
};

interface Run {
  messageId: number;
  turn: number | null;
  /** Its message is answered, or was stopped. */
  over: boolean;
  /** Stops waiting for the first copy. */
  leave?: () => void;
  /** It goes without a turn of its own: the store knows that it is at work, so that other chats' undos ask. */
  beside?: Promise<Answer<number>>;
}

interface First {
  id: number;
  projectId: number;
  /** The chat whose own copy of the project this is. */
  chatId: number | null;
  from: number;
  done: number;
  all: number | null;
  /** "Start without" was pressed: it goes on, and nobody waits for it. */
  quiet: boolean;
  waiting: Map<number, (how: 'without') => void>;
  stop: AbortController;
  over: Promise<Answer<Look>>;
}

/** A folder's name to compare by. */
export const folderKey = (folder: string): string => {
  const p = path.resolve(folder);
  return process.platform === 'linux' ? p : p.toLowerCase();
};

const labelOf = (messageId: number) => `message ${messageId}`;
const messageOf = (label: string) => Number(/^message (\d+)$/.exec(label)?.[1] ?? 0);

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > WORDS ? `${line.slice(0, WORDS).trimEnd()}...` : line;
};

const stepKey = (chatId: number, turn: number, tool: string, input: unknown) =>
  JSON.stringify([chatId, turn, tool, input]);

export class UndoMessages {
  private readonly runs = new Map<number, Run>();
  /** What was found out right before a step: where it runs, and whether the files it names have a copy. */
  private readonly steps = new Map<string, { cwd: string; kept: boolean }>();
  private readonly firsts = new Map<string, First>();
  /** Folders whose first copy is there. */
  private readonly ready = new Set<string>();
  /** How often in a row a folder was too slow. */
  private readonly slow = new Map<string, number>();
  /** What a chat was told last, so that the same isn't said with every message. */
  private readonly told = new Map<number, string>();
  /** Chats that were told that a step came without its copy. */
  private readonly net = new Set<number>();
  private ids = 0;
  private telling: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(private readonly deps: MessagesDeps) {}

  // ---- the first copy of a folder --------------------------------------------------------------------

  /** A folder was added: its first copy starts, and nobody waits for it. */
  added(projectId: number, folder: string): void {
    if (!this.closed && !this.firsts.has(folderKey(folder))) this.copy(folder, projectId, null);
  }

  /** A project was removed: its first copy stops where it is, and the copies of its folders go at once. */
  async removed(projectId: number, folders: string[]): Promise<void> {
    for (const f of this.firsts.values()) if (f.projectId === projectId) f.stop.abort();
    await this.forget(folders, { force: true });
  }

  /**
   * Deletes the copies of these folders, or with null of all. The next message there makes the first copy again.
   */
  async forget(folders: string[] | null, how?: Forget): Promise<Answer<null>> {
    if (folders?.length === 0 || this.closed) return { ok: true, value: null };
    const keys = folders && new Set(folders.map(folderKey));
    const ours = (key: string) => keys === null || keys.has(key);
    // One that is under way would write on into what is deleted.
    for (const [key, f] of this.firsts) if (ours(key)) f.stop.abort();
    await Promise.all([...this.firsts].filter(([key]) => ours(key)).map(([, f]) => f.over));
    const a = await this.deps.copies.forget(folders, how);
    for (const key of [...this.ready]) if (ours(key)) this.ready.delete(key);
    for (const key of [...this.slow.keys()]) if (ours(key)) this.slow.delete(key);
    this.deps.log.info('undo_forgot', { all: folders === null, problem: a.ok ? null : a.problem.code });
    // Nothing is promised for these folders any more.
    this.tell();
    return a;
  }

  /** Nothing stays of folders nobody works in, unless one of `working` is the same folder by another name. */
  async forgetGone(gone: string[], working: string[]): Promise<void> {
    if (!gone.length) return;
    const now = new Set<string>();
    for (const f of working) now.add(folderKey(await this.place(f)));
    await this.forget(
      gone.filter((f) => !now.has(folderKey(f))),
      { force: true, listed: true },
    );
  }

  space(): Promise<Answer<Space>> {
    return this.deps.copies.space();
  }

  freeBig(): Promise<Answer<{ files: number; bytes: number }>> {
    return this.deps.copies.freeBig();
  }

  /** Where a folder really is, or where it was when it can't be reached. */
  async place(folder: string): Promise<string> {
    const real = await this.deps.copies.place(folder);
    return real.ok ? real.value : path.resolve(folder);
  }

  /** Other limits hold from now on, and what is over them goes right away. */
  async limits(days: number, capBytes: number): Promise<Answer<{ turns: number; fits: boolean }>> {
    const a = await this.deps.copies.limits(days, capBytes);
    return a.ok ? this.deps.copies.tidy() : a;
  }

  /**
   * What may be said about undo in a folder. `ready` only when its first copy is there to its end: before that, and
   * whenever it can't be told, nothing is promised.
   */
  async promise(folder: string): Promise<FolderPromise> {
    const key = folderKey(folder);
    if (this.closed || this.firsts.has(key) || this.slow.has(key)) return 'not yet';
    const a = await this.deps.copies.standing(folder);
    if (!a.ok || this.closed || this.firsts.has(key)) return 'not yet';
    return a.value === 'done' ? 'ready' : a.value === 'big' ? 'big' : 'not yet';
  }

  /** The first copies to show. */
  copying(): FirstCopy[] {
    const now = Date.now();
    return [...this.firsts.values()]
      .filter((f) => !f.quiet && now - f.from >= SHOW_MS)
      .map((f) => ({
        id: f.id,
        projectId: f.projectId,
        chatId: f.chatId,
        done: f.done,
        all: f.all,
        waiting: [...f.waiting.keys()],
      }));
  }

  /** The messages that wait for this copy go out. It goes on behind them. */
  startWithout(id: number): void {
    const f = [...this.firsts.values()].find((x) => x.id === id);
    if (!f) return;
    f.quiet = true;
    for (const go of f.waiting.values()) go('without');
    this.tell();
  }

  private copy(folder: string, projectId: number, chatId: number | null): First {
    const key = folderKey(folder);
    const stop = new AbortController();
    const from = Date.now();
    const first: First = {
      id: ++this.ids,
      projectId,
      chatId,
      from,
      done: 0,
      all: null,
      quiet: false,
      waiting: new Map(),
      stop,
      over: this.deps.copies
        .baseline(folder, {
          signal: stop.signal,
          onProgress: (done, all) => {
            first.done = done;
            first.all = all;
            this.tell();
          },
        })
        .then((a) => {
          this.firsts.delete(key);
          // Cut off, it goes on with the next message.
          if (a.ok && a.value.problem?.code !== 'stopped') this.ready.add(key);
          this.deps.log.info('undo_first_copy', {
            ms: Date.now() - from,
            files: a.ok ? a.value.files : null,
            problem: a.ok ? (a.value.problem?.code ?? null) : a.problem.code,
          });
          this.tell();
          return a;
        }),
    };
    this.firsts.set(key, first);
    setTimeout(() => this.tell(), SHOW_MS).unref();
    return first;
  }

  private tell(): void {
    if (this.closed) return;
    this.telling ??= setTimeout(() => {
      this.telling = undefined;
      if (!this.closed) this.deps.copying(this.copying());
    }, TELL_MS);
    this.telling.unref();
  }

  /** Null once the copy is there, or why its message goes without. */
  private async waitFor(first: First, run: Run, chatId: number): Promise<Why | null> {
    if (first.quiet) return 'without';
    let timer: NodeJS.Timeout | undefined;
    const how = await Promise.race([
      first.over,
      new Promise<'without'>((go) => {
        run.leave = () => go('without');
        first.waiting.set(chatId, go);
      }),
      new Promise<'late'>((go) => {
        timer = setTimeout(() => go('late'), this.deps.firstWaitMs ?? FIRST_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    first.waiting.delete(chatId);
    run.leave = undefined;
    this.tell();
    if (typeof how === 'string') return how;
    if (!how.ok) return how.problem.code;
    return how.value.problem?.code === 'stopped' ? 'stopped' : null;
  }

  // ---- around a message ------------------------------------------------------------------------------

  /** The look before a message. The AI gets it when this is over, however it went. */
  before(chat: MessageChat, messageId: number): Promise<void> | undefined {
    if (this.closed || !CHANGES_FILES.has(chat.provider)) return undefined;
    this.after(chat.id);
    const run: Run = { messageId, turn: null, over: false };
    this.runs.set(chat.id, run);
    return this.start(chat, run, true);
  }

  /** The AI began by itself (a background job of its own ended). There is no message to wait. */
  byItself(chat: MessageChat, messageId: number): void {
    if (this.closed || !CHANGES_FILES.has(chat.provider) || this.runs.has(chat.id)) return;
    const run: Run = { messageId, turn: null, over: false };
    this.runs.set(chat.id, run);
    void this.start(chat, run, false);
  }

  private async start(chat: MessageChat, run: Run, waits: boolean): Promise<void> {
    const key = folderKey(chat.folder);
    if (this.slow.get(key) === 2) return this.without(chat, run, 'given up');
    let first = this.firsts.get(key);
    if (!first && !this.ready.has(key)) {
      const r = await this.deps.copies.ready(chat.folder);
      if (run.over) return;
      if (!r.ok) return this.without(chat, run, r.problem.code);
      if (r.value) this.ready.add(key);
      else first = this.firsts.get(key) ?? this.copy(chat.folder, chat.projectId, chat.own ? chat.id : null);
    }
    if (first) {
      const why = waits ? await this.waitFor(first, run, chat.id) : 'late';
      if (run.over) return;
      if (why) return this.without(chat, run, why);
    }
    const t = await this.deps.copies.turnStart(chat.folder, String(chat.id), labelOf(run.messageId));
    if (!t.ok) {
      if (run.over) return;
      if (t.problem.code !== 'slow') return this.without(chat, run, t.problem.code);
      const times = (this.slow.get(key) ?? 0) + 1;
      this.slow.set(key, times);
      return this.without(chat, run, times === 2 ? 'given up' : 'slow');
    }
    this.slow.delete(key);
    run.turn = t.value.turn;
    // Stopped while this looked.
    if (run.over) return this.end(chat.id, run);
    const partly = t.value.look.problem && PARTLY[t.value.look.problem.code];
    if (partly) this.say(chat.id, partly);
    else this.told.delete(chat.id);
  }

  /** A message was answered or stopped, or its chat closed. */
  after(chatId: number): void {
    const run = this.runs.get(chatId);
    if (!run) return;
    this.runs.delete(chatId);
    run.over = true;
    run.leave?.();
    if (run.turn !== null) this.end(chatId, run);
    void run.beside?.then((a) => {
      if (a.ok) void this.deps.copies.besideEnd(a.value);
    });
  }

  private end(chatId: number, run: Run): void {
    void this.deps.copies.turnEnd(run.turn!).then((a) => {
      if (this.closed) return;
      if (a.ok) {
        if (a.value.length) this.deps.changed(chatId, run.messageId);
        return;
      }
      this.deps.log.warn('undo_end_failed', { chatId, problem: a.problem.code });
      // Its project was removed, and the copies with it.
      if (a.problem.code === 'unknown') return;
      // The next look in this folder finishes its list.
      this.say(chatId, `What the last message changed can't be undone for now, because ${BECAUSE[a.problem.code]}.`);
    });
  }

  private without(chat: MessageChat, run: Run, why: Why): void {
    if (!run.over) run.beside = this.deps.copies.beside(chat.folder, String(chat.id));
    this.deps.log.warn('undo_without', { chatId: chat.id, why });
    const text = `This message can't be undone, because ${BECAUSE[why]}.`;
    // These two are about this one message, and not the same again.
    if (why === 'without' || why === 'late') this.told.delete(chat.id);
    this.say(chat.id, text);
  }

  private say(chatId: number, text: string): void {
    if (this.closed || this.told.get(chatId) === text) return;
    this.told.set(chatId, text);
    this.deps.say(chatId, text);
  }

  // ---- what changed ----------------------------------------------------------------------------------

  /** The turn a chat's AI is in now. */
  turnOf(chatId: number): number | null {
    return this.runs.get(chatId)?.turn ?? null;
  }

  /**
   * Right before a step of the AI, which waits for it: a copy of the files it names, or one more look before a
   * command. A step is never kept back: without a copy it goes on, and the chat says so once.
   */
  async beforeStep(chatId: number, tool: string, input: unknown, cwd: string): Promise<void> {
    const turn = this.turnOf(chatId);
    const needs = turn === null ? null : stepNeeds(tool, input, cwd);
    if (turn === null || !needs || this.closed) return;
    const a =
      needs === 'look'
        ? await this.deps.copies.beforeCommand(turn)
        : await this.deps.copies.beforeStep(turn, needs.files);
    const kept = a.ok && 'notKept' in a.value && a.value.notKept.length === 0;
    this.steps.set(stepKey(chatId, turn, tool, input), { cwd, kept });
    if (this.steps.size > STEPS) this.steps.delete(this.steps.keys().next().value!);
    if (a.ok || this.closed) return;
    this.deps.log.warn('undo_step_failed', { chatId, problem: a.problem.code });
    this.say(
      chatId,
      `Nightport couldn't save a copy before a step, because ${BECAUSE[a.problem.code]}. Some of what this message changes may not be undone.`,
    );
  }

  /** An AI did a step without asking first. Said once, and only where there is a copy from before the message. */
  missed(chatId: number, who: string): void {
    if (this.closed || this.turnOf(chatId) === null) return;
    this.deps.log.warn('undo_step_missed', { chatId });
    if (this.net.has(chatId)) return;
    this.net.add(chatId);
    this.deps.say(
      chatId,
      `${who} didn't wait for Nightport's copy before a step, so undo uses the copy from before each message. A file that is made and deleted again within one message may be gone for good.`,
    );
  }

  /** The step is over. Nobody waits for this: the next copy comes after it by itself. */
  afterStep(chatId: number, tool: string, input: unknown, cwd: string): void {
    const turn = this.turnOf(chatId);
    const needs = turn === null ? null : stepNeeds(tool, input, cwd);
    if (turn !== null && needs && needs !== 'look' && !this.closed)
      void this.deps.copies.afterStep(turn, needs.files).catch(() => undefined);
  }

  /**
   * Whether Undo could take a step back that still waits for a yes. Only what the store holds right now counts: where
   * that can't be told, the answer is never yes.
   */
  async canUndo(chatId: number, asked: string, said: unknown, risk: Risk | null): Promise<UndoVerdict> {
    const { tool, input } = askedStep(asked, said);
    const turn = this.turnOf(chatId);
    const needs = stepNeeds(tool, input, '');
    if (!needs) return 'not files';
    if (turn === null || this.closed) return 'no copies';
    const step = this.steps.get(stepKey(chatId, turn, tool, input));
    /** The places it names, when it is known where the step runs. */
    const at = (files: string[]) =>
      step || files.every((f) => path.isAbsolute(f)) ? files.map((f) => path.resolve(step?.cwd ?? '', f)) : null;
    if (needs !== 'look') {
      if (step) return step.kept ? 'yes' : 'no';
      const files = at(stepFiles(tool, input));
      const a = files && (await this.deps.copies.kept(files));
      // A file that isn't there yet goes again with Undo.
      return a?.ok && a.value.every((k) => k.has === 'all' || k.has === 'nothing there') ? 'yes' : 'no';
    }
    const targets = deleteTargets(tool, input);
    const places = targets && at(targets);
    if (places) {
      const a = await this.deps.copies.kept(places);
      if (!a.ok || this.turnOf(chatId) !== turn) return 'no copies';
      const has = a.value.map((k) => k.has).filter((h) => h !== 'nothing there');
      if (!has.length) return 'some files';
      return has.every((h) => h === 'all') ? 'yes' : has.every((h) => h === 'none') ? 'no' : 'part';
    }
    // A command can do anything. The files of the project that have a copy are all that is sure.
    return !risk || /^(?:Deletes files|Throws away changes)$/.test(risk.label) ? 'some files' : 'no';
  }

  private turnsOf(chatId: number, folder: string, limit = TURNS): Promise<Answer<Turn[]>> {
    return this.deps.copies.turns(folder, limit, String(chatId));
  }

  /** One turn of this chat, or null when it is another one's or gone. */
  private async mine(chatId: number, folder: string, turn: number): Promise<Answer<Turn | null>> {
    const all = await this.turnsOf(chatId, folder);
    return all.ok ? { ok: true, value: all.value.find((t) => t.turn === turn) ?? null } : all;
  }

  private wordsOf(chatId: number, t: Pick<Turn, 'label'>): string | null {
    const words = this.deps.words(chatId, messageOf(t.label));
    return words === null ? null : short(words);
  }

  /** Whether a folder is Nightport's own data, where nothing is copied and nothing goes back. */
  async isOwn(folder: string): Promise<boolean> {
    const real = await this.deps.copies.place(folder);
    return !real.ok && real.problem.code === 'own';
  }

  /** How a file is called below the chat's folder. The store has real places, which may differ from the project's. */
  private async namer(folder: string): Promise<(file: string) => { name: string; outside: boolean }> {
    const real = await this.deps.copies.place(folder);
    const top = real.ok ? real.value : folder;
    return (file) => {
      const rel = path.relative(top, file);
      const outside = rel === '' || rel.startsWith('..') || path.isAbsolute(rel);
      return { name: outside ? file : rel.split(path.sep).join('/'), outside };
    };
  }

  /** A chat's messages that changed files, the newest first. */
  async list(chatId: number, folder: string): Promise<Answer<MessageChanges[]>> {
    const all = await this.turnsOf(chatId, folder);
    if (!all.ok) return all;
    return {
      ok: true,
      value: all.value
        .filter((t) => t.files > 0 && t.undoes === null)
        .map((t) => ({
          turn: t.turn,
          messageId: messageOf(t.label),
          words: this.wordsOf(chatId, t),
          at: t.at,
          running: t.ended === null,
          files: t.files,
          undone: t.undone,
        })),
    };
  }

  /** The files one of them changed, or null when it isn't this chat's. */
  async files(chatId: number, folder: string, turn: number): Promise<Answer<ChangedFile[] | null>> {
    const t = await this.mine(chatId, folder, turn);
    if (!t.ok || !t.value) return t as Answer<null>;
    const changes = await this.deps.copies.changes(turn);
    if (!changes.ok) return changes;
    const nameOf = await this.namer(folder);
    return {
      ok: true,
      value: changes.value.map((c) => {
        const { name, outside } = nameOf(c.file);
        return { file: name, outside, kind: c.kind, sure: c.sure };
      }),
    };
  }

  /** The turns of one message, the oldest first: an AI that went on by itself has more than one. */
  private async ofMessage(chatId: number, folder: string, messageId: number): Promise<Answer<Turn[]>> {
    const all = await this.turnsOf(chatId, folder, NEWEST);
    if (!all.ok) return all;
    const own = all.value.filter((t) => t.undoes === null && messageOf(t.label) === messageId);
    return { ok: true, value: own.reverse() };
  }

  /**
   * What a chat's last answer changed and what still stands of it, for the part under that answer where there is no
   * Git. Worked out as the undo of it would be, so the two never say different things.
   */
  async answer(chatId: number, folder: string, messageId: number): Promise<Answer<AnswerChanges>> {
    const own = await this.ofMessage(chatId, folder, messageId);
    // Copies are off here: no key, no store, or Nightport's own folder.
    if (!own.ok && ['key', 'own', 'store'].includes(own.problem.code))
      return { ok: true, value: { state: 'no copies', turn: null, files: [] } };
    if (!own.ok) return own;
    const turns = own.value;
    const say = (state: AnswerChanges['state'], files: AnswerChanges['files'] = []): Answer<AnswerChanges> => ({
      ok: true,
      value: { state, turn: turns.at(-1)?.turn ?? null, files },
    });
    if (!turns.length) return say('no copies');
    if (turns.some((t) => t.ended === null)) return say('running');
    const stand = turns.filter((t) => t.files > 0 && !t.undone);
    if (!stand.length) return say('ready');
    const changed = new Map<string, ChangedFile['kind']>();
    for (const t of stand) {
      const a = await this.deps.copies.changes(t.turn);
      if (!a.ok) return a;
      for (const c of a.value) changed.set(c.file, c.kind);
    }
    const plan = await this.deps.copies.planTo(stand[0]!.turn);
    if (!plan.ok) return plan;
    const nameOf = await this.namer(folder);
    return say(
      'ready',
      plan.value
        // What was put back by hand is no change any more, and neither is what was made and deleted again.
        .filter((f) => changed.has(f.file) && f.what !== 'same' && f.why !== 'made')
        .map((f) => ({
          file: f.file,
          name: nameOf(f.file).name,
          kind: changed.get(f.file) === 'deleted' ? 'deleted' : f.does === 'delete' ? 'made' : 'changed',
          stays: f.what === 'cannot' ? (f.why as NotKept) : null,
          chats: f.why === 'other chat' ? this.shown(f, nameOf).chats : [],
        })),
    );
  }

  /** The old and the new lines of one file of a message. Null when that message didn't change it. */
  async lines(chatId: number, folder: string, messageId: number, file: string): Promise<Answer<Lines | null>> {
    const own = await this.ofMessage(chatId, folder, messageId);
    if (!own.ok) return own;
    const a = await this.deps.copies.lines(
      own.value.map((t) => t.turn),
      file,
    );
    return !a.ok && a.problem.code === 'unknown' ? { ok: true, value: null } : a;
  }

  // ---- undo ------------------------------------------------------------------------------------------

  /** A chat's messages and undos, named after what was asked, the newest first. */
  async points(chatId: number, folder: string, limit?: number): Promise<Answer<UndoPoint[]>> {
    const all = await this.turnsOf(chatId, folder, limit);
    if (!all.ok) return all;
    return {
      ok: true,
      value: all.value.map((t) => ({
        turn: t.turn,
        messageId: messageOf(t.label),
        label: this.wordsOf(chatId, t) ?? '',
        at: t.at,
        ended: t.ended,
        files: t.files,
        undoes: t.undoes,
        undone: t.undone,
        halfway: t.halfway,
      })),
    };
  }

  /** When a message of this chat began, or null when it isn't this chat's. */
  async from(chatId: number, folder: string, turn: number): Promise<Answer<number | null>> {
    const t = await this.mine(chatId, folder, turn);
    return t.ok ? { ok: true, value: t.value?.at ?? null } : t;
  }

  private shown<T extends PlannedFile>(f: T, nameOf: (file: string) => { name: string }): T & UndoFile {
    return {
      ...f,
      name: nameOf(f.file).name,
      chats: f.chats.flatMap((c) => this.deps.title(Number(c)) ?? []),
    };
  }

  /** What undoing one message would do, or with `to` that one and every later one of the chat. */
  async plan(
    chatId: number,
    folder: string,
    turn: number,
    to = false,
    inside = false,
  ): Promise<Answer<UndoFile[] | null>> {
    const t = await this.mine(chatId, folder, turn);
    if (!t.ok || !t.value) return t as Answer<null>;
    const plan = await (to ? this.deps.copies.planTo(turn, inside) : this.deps.copies.plan(turn, inside));
    if (!plan.ok) return plan;
    const nameOf = await this.namer(folder);
    return { ok: true, value: plan.value.map((f) => this.shown(f, nameOf)) };
  }

  /** Does it, and says it in the chat. Null when that turn isn't this chat's. */
  async act(
    chatId: number,
    folder: string,
    { how, turn, also, only, inside, closed }: UndoAct,
  ): Promise<Answer<UndoResult | null>> {
    const t = await this.mine(chatId, folder, turn);
    if (!t.ok || !t.value) return t as Answer<null>;
    const { copies } = this.deps;
    const a = await (how === 'undo' ? copies.undo(turn, also, only) : copies[how](turn, also, inside));
    if (!a.ok) {
      this.deps.log.warn('undo_failed', { chatId, how, problem: a.problem.code });
      // It may have begun.
      this.deps.changed(chatId, messageOf(t.value.label));
      return a;
    }
    const nameOf = await this.namer(folder);
    const files = a.value.files.map((f) => this.shown(f, nameOf));
    const done = files.filter((f) => f.done);
    const moved: string[] = [];
    for (const f of done)
      if (moved.length < NAMES && !isPhoneSecretPath(f.name) && !(await closed?.(f.file))) moved.push(f.name);
    this.deps.log.info('undo_done', { chatId, how, files: done.length, left: files.length - done.length });
    if (done.length) {
      const rest = done.length - moved.length;
      const named = moved.length
        ? `${moved.join(', ')}${rest ? ` and ${rest} more` : ''}`
        : `${rest} file${rest === 1 ? '' : 's'}`;
      const words = this.wordsOf(chatId, t.value);
      const point = words === null ? 'an earlier message' : `"${words}"`;
      const out = files.filter((f) => f.why === 'outside').length;
      const stays = out
        ? ` ${out} file${out === 1 ? '' : 's'} outside this project's folder stayed as now. Undo on the computer can change ${out === 1 ? 'it' : 'them'} too.`
        : '';
      this.deps.say(
        chatId,
        (how === 'bringBack'
          ? `Took an undo back. Files as they were before it: ${named}.`
          : how === 'undo'
            ? `Undid what ${point} changed in: ${named}.`
            : `Files went back to before ${point}: ${named}.`) + stays,
      );
    }
    this.deps.changed(chatId, messageOf(t.value.label));
    return { ok: true, value: { turn: a.value.turn, files } };
  }

  /** Files without a copy, those that a person would miss first. Git's own folder is nobody's to miss. */
  async notKept(folder: string): Promise<Answer<{ file: string; name: string; why: NotKept }[]>> {
    const all = await this.deps.copies.notKept(folder);
    if (!all.ok) return all;
    const nameOf = await this.namer(folder);
    const rank = (w: NotKept) => LAST.indexOf(w);
    const sorted = all.value
      .filter((n) => n.why !== 'git')
      .sort((a, b) => rank(a.why) - rank(b.why))
      .slice(0, NOT_KEPT);
    return { ok: true, value: sorted.map((n) => ({ ...n, name: nameOf(n.file).name })) };
  }

  /** What is too old or too much goes. */
  async tidy(): Promise<void> {
    if (this.closed) return;
    const a = await this.deps.copies.tidy();
    this.deps.log.info('undo_tidied', a.ok ? a.value : { problem: a.problem.code });
  }

  /** Nightport quits. A copy or a look under way is cut off, and goes on with the next message. */
  close(): void {
    this.closed = true;
    clearTimeout(this.telling);
    for (const f of this.firsts.values()) f.stop.abort();
    void this.deps.copies.close();
  }
}
