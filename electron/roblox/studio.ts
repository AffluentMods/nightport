// The way to Roblox Studio, as far as it goes today: which tools its server has, which windows are open, and which one
// of them is a chat's. A chat names a window by its studio_id; none is ever filled in for it, also when only one is
// open. That window then has to show the chat's own game, built from the folder the chat works in, at a place its owner
// named or one that is only on this computer. All of it is asked again each time the choice is about to be used, and
// anything else than the same answer ends the choice: a new connection, a window that closed, another place in it,
// a second window that fits as well, the project turned off, or the lock gone to another chat.
//
// Only list_roblox_studios and inspect_instance are ever called. Nothing here changes Studio or a game, and the app
// doesn't start this yet: connect() is given from outside, and today only tests give one. No Electron imports.
import type { ResourceLockManager } from '../chat/resource-lock';
import type { McpLive } from '../mcp/connect';
import { connectionLost } from '../mcp/hub';
import {
  INSPECT_TOOL,
  LIST_TOOL,
  type ListedTool,
  MARKER_PATH,
  plain,
  readMarker,
  readWindows,
  type StudioCapability,
  studioCapabilities,
  type StudioWindow,
  takes,
} from './studio-policy';
import {
  refuse,
  sameTarget,
  sameWindows,
  type StudioRefusal,
  type StudioTarget,
  type StudioWhy,
  type TargetDeps,
  targetOf,
  verifyWindow,
  windowPrint,
} from './studio-target';

/** A connection to Studio's tool server: what electron/mcp/connect.ts makes for any other one. */
export type StudioLink = Pick<McpLive, 'tools' | 'call' | 'close' | 'onClose'>;

export interface StudioDeps extends TargetDeps {
  connect(): Promise<StudioLink>;
  locks: ResourceLockManager;
  /** Tests: shorter waits. */
  waitMs?: Partial<typeof WAIT>;
}

const WAIT = { connect: 15_000, tools: 8_000, window: 15_000 };

/** A game folder, by its real name, has one chat in Studio at a time. The lock's instanceId is the window. */
export const studioLockFor = (t: StudioTarget): string => `studio:${t.hashes.at(-1)}`;

/** An open window as a chat sees it. */
export interface SeenWindow extends Pick<StudioWindow, 'studioId' | 'name' | 'mode' | 'saved' | 'placeId'> {
  /** null: it shows this chat's game. */
  why: string | null;
  code: StudioWhy | null;
}

export interface ChosenWindow {
  studioId: string;
  gameId: string;
  placeId: number | null;
  /** A place on Roblox, not a copy on this computer. */
  onRoblox: boolean;
  /** The lock's: whoever uses the window later has to hold it still. */
  generation: number;
}

interface Looked {
  window: StudioWindow;
  print: string;
  no: StudioRefusal | null;
}

interface Choice {
  chosen: ChosenWindow;
  target: StudioTarget;
  link: StudioLink;
  lock: string;
  print: string;
  /** Other windows that fit as well, as they were when the owner chose between them. */
  twins: ReadonlySet<string>;
}

class Refused extends Error {
  constructor(readonly refusal: StudioRefusal) {
    super(refusal.why);
  }
}
const stop = (code: StudioWhy, why: string): never => {
  throw new Refused(refuse(code, why));
};

const NOT_CHOSEN = refuse('not-chosen', 'This chat has no Studio window yet. Look at the open ones and choose one.');
const RECONNECTED = 'The connection to Roblox Studio was lost. Look at the open windows again and choose one.';

export class StudioTargets {
  private link: Promise<StudioLink> | null = null;
  private live: StudioLink | null = null;
  private readonly choices = new Map<number, Choice>();
  /** Why a chat lost its window, told once. */
  private readonly lost = new Map<number, StudioRefusal>();
  /** The last time a chat chose or let go: an answer to an older question changes nothing. */
  private readonly turns = new Map<number, number>();
  private readonly wait: typeof WAIT;

  constructor(private readonly d: StudioDeps) {
    this.wait = { ...WAIT, ...d.waitMs };
  }

  /** What Studio's server has, with the reason for each tool a chat doesn't get. */
  async capabilities(): Promise<{ ok: true; tools: StudioCapability[] } | StudioRefusal> {
    return this.answer(async () => ({
      ok: true as const,
      tools: studioCapabilities(await this.tools(await this.open())),
    }));
  }

  /** Every open window, and for each whether it shows this chat's game. Chooses none and holds nothing. */
  async look(chatId: number): Promise<{ ok: true; windows: SeenWindow[] } | StudioRefusal> {
    return this.answer(async () => {
      const target = this.target(chatId);
      const seen = await this.windows(await this.open(), target);
      return {
        ok: true as const,
        windows: seen.map(({ window: w, no }) => ({
          studioId: w.studioId,
          name: w.name,
          mode: w.mode,
          saved: w.saved,
          placeId: w.placeId,
          why: no?.why ?? null,
          code: no?.code ?? null,
        })),
      };
    });
  }

  /**
   * Takes the window with this id for the chat, and its lock. `by`: a chat can't decide between two windows that show
   * the same game, only its owner can. Whatever the chat had before is let go first.
   */
  async choose(
    chatId: number,
    studioId: string,
    by: 'chat' | 'owner' = 'chat',
  ): Promise<{ ok: true; window: ChosenWindow } | StudioRefusal> {
    this.release(chatId);
    const turn = this.turns.get(chatId);
    return this.answer(async () => {
      const target = this.target(chatId);
      const link = await this.open();
      const seen = await this.windows(link, target);
      const mine = seen.find((s) => s.window.studioId === studioId);
      if (!mine)
        return stop('window-gone', 'There is no open Studio window with that id. Look at the open ones again.');
      if (mine.no) throw new Refused(mine.no);
      const twins = new Set(seen.filter((s) => s !== mine && !s.no).map((s) => s.window.studioId));
      if (twins.size && by !== 'owner')
        return stop(
          'ambiguous',
          `${twins.size + 1} Studio windows show ${target.gameName} from this folder. Its owner has to pick one, or close the others.`,
        );
      // From here on nothing waits: what was true a moment ago is asked again, and then it is this chat's.
      if (this.turns.get(chatId) !== turn) return stop('changed', 'This chat chose again meanwhile.');
      if (this.live !== link) return stop('reconnected', RECONNECTED);
      if (!sameTarget(this.target(chatId), target))
        return stop('changed', 'The project changed while Studio was asked. Choose the window again.');
      this.sweep();
      const lock = studioLockFor(target);
      const other = this.d.locks
        .list()
        .find(
          (l) =>
            l.resource.startsWith('studio:') && l.resource !== lock && l.state !== 'free' && l.instanceId === studioId,
        );
      if (other) return stop('busy', `${other.holderLabel ?? 'Another chat'} is using that Studio window.`);
      const held = this.d.locks.acquire(lock, {
        chatId,
        holderLabel: this.d.chat(chatId)?.label ?? '',
        gameId: target.gameId,
        gameName: target.gameName,
        worktreePath: target.dir,
        instanceId: studioId,
      });
      if (!held.ok)
        return stop(
          'busy',
          held.state === 'reconciling'
            ? 'Studio has to be looked at before this game can use it again.'
            : `${held.holderLabel ?? 'Another chat'} is using Studio for this folder.`,
        );
      const chosen: ChosenWindow = {
        studioId,
        gameId: target.gameId,
        placeId: mine.window.placeId,
        onRoblox: mine.window.saved === 'roblox',
        generation: held.generation,
      };
      this.choices.set(chatId, { chosen, target, link, lock, print: mine.print, twins });
      return { ok: true as const, window: chosen };
    });
  }

  /** The chat's window, when everything is still as it was chosen. To be asked right before each use. */
  async check(chatId: number): Promise<{ ok: true; window: ChosenWindow } | StudioRefusal> {
    const c = this.choices.get(chatId);
    if (!c) return this.whyNone(chatId);
    const r = await this.answer(async () => {
      this.still(chatId, c);
      const seen = await this.windows(c.link, c.target);
      const mine = seen.find((s) => s.window.studioId === c.chosen.studioId);
      if (!mine) return stop('window-gone', 'The chosen Studio window was closed. Look at the open ones again.');
      if (mine.no) throw new Refused(mine.no);
      if (mine.print !== c.print)
        return stop('changed', 'Another place, or a new build, is open in the chosen Studio window. Choose it again.');
      if (seen.some((s) => s !== mine && !s.no && !c.twins.has(s.window.studioId)))
        return stop(
          'ambiguous',
          `Another Studio window shows ${c.target.gameName} from this folder now. Choose again.`,
        );
      this.still(chatId, c);
      return { ok: true as const, window: c.chosen };
    });
    if (!r.ok) {
      if (this.choices.get(chatId) === c) this.drop(chatId, null);
      this.lost.delete(chatId);
    }
    return r;
  }

  /** What the chat chose, as far as that can be told without asking Studio. */
  chosen(chatId: number): ChosenWindow | null {
    this.sweep();
    return this.choices.get(chatId)?.chosen ?? null;
  }

  /** Lets go of the chat's window: its turn is over, it was closed, or it chooses another. */
  release(chatId: number): void {
    this.turns.set(chatId, (this.turns.get(chatId) ?? 0) + 1);
    this.drop(chatId, null);
    this.lost.delete(chatId);
  }

  async close(): Promise<void> {
    const link = this.live;
    this.gone(link);
    await link?.close();
  }

  // ---- The chat's side ----

  private target(chatId: number): StudioTarget {
    let t: ReturnType<typeof targetOf>;
    try {
      t = targetOf(this.d, chatId);
    } catch {
      return stop('changed', "This chat's project can't be read right now, so it has no Studio window.");
    }
    if (!t.ok) throw new Refused(t);
    return t.target;
  }

  /** The part of a choice that needs no answer from Studio. Throws what is wrong with it. */
  private still(chatId: number, c: Choice): void {
    if (this.choices.get(chatId) !== c) throw new Refused(this.whyNone(chatId));
    if (this.live !== c.link) stop('reconnected', RECONNECTED);
    if (!sameTarget(this.target(chatId), c.target))
      stop('changed', "This chat's folder or its game changed. Choose the Studio window again.");
    if (!this.d.locks.isLeaseValid(c.lock, chatId, c.chosen.generation))
      stop('let-go', 'This chat no longer holds its Studio window. Choose it again.');
  }

  private whyNone(chatId: number): StudioRefusal {
    const why = this.lost.get(chatId);
    this.lost.delete(chatId);
    return why ?? NOT_CHOSEN;
  }

  /** Ends each choice that is plainly over, so that it keeps no window from another chat. */
  private sweep(): void {
    for (const [chatId, c] of [...this.choices]) {
      try {
        this.still(chatId, c);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        this.drop(chatId, e.refusal);
      }
    }
  }

  private drop(chatId: number, why: StudioRefusal | null): void {
    const c = this.choices.get(chatId);
    if (!c) return;
    this.choices.delete(chatId);
    // Only this choice's own hold: whoever has the lock since keeps it.
    this.d.locks.release(c.lock, chatId, c.chosen.generation);
    if (why) this.lost.set(chatId, why);
  }

  // ---- Studio's side ----

  private open(): Promise<StudioLink> {
    if (this.link) return this.link;
    let late = false;
    const made = Promise.resolve().then(() => this.d.connect());
    const link: Promise<StudioLink> = within(made, this.wait.connect).then(
      (l) => {
        // close() was called while it connected.
        if (this.link !== link) {
          void l.close().catch(() => undefined);
          return stop('no-connection', 'The connection to Roblox Studio was closed.');
        }
        this.live = l;
        l.onClose?.(() => this.gone(l));
        return l;
      },
      (e: unknown) => {
        late = true;
        if (this.link === link) this.link = null;
        return stop('no-connection', `Nightport can't reach Roblox Studio's tool server. ${said(e)}`);
      },
    );
    // One that comes after nobody waits for it any more.
    void made.then(
      (l) => (late ? l.close().catch(() => undefined) : undefined),
      () => undefined,
    );
    return (this.link = link);
  }

  /** A connection ended. Every window chosen over it is up for a new choice, whatever ids come back. */
  private gone(link: StudioLink | null): void {
    if (link !== this.live) return;
    this.link = null;
    this.live = null;
    for (const [chatId, c] of [...this.choices])
      if (c.link === link) this.drop(chatId, refuse('reconnected', RECONNECTED));
  }

  private async tools(link: StudioLink): Promise<ListedTool[]> {
    const listed = await this.ask(link, link.tools(), this.wait.tools);
    // Its server answers with no tools at all until a Studio with it turned on is open.
    if (!listed.length)
      return stop(
        'no-windows',
        'No Roblox Studio window answers. Open the place in Studio, and turn on its tool server in the Assistant settings, under MCP Servers.',
      );
    return listed.map(({ name, inputSchema }) => ({ name, inputSchema }));
  }

  private async list(link: StudioLink): Promise<StudioWindow[]> {
    const list = await this.ask(link, link.call(LIST_TOOL, {}, this.wait.window), this.wait.window);
    if (!list.ok) return stop('no-answer', `Roblox Studio wouldn't list its windows. ${said(list.text)}`);
    const open = readWindows(list.text);
    if (!open) return stop('unreadable', "Nightport can't read Roblox Studio's list of windows, so it uses none.");
    if (!open.length)
      return stop(
        'no-windows',
        'No Roblox Studio window is open. One that just opened takes a few seconds to show up.',
      );
    return open;
  }

  /**
   * Every open window with its marker. One that doesn't answer is not this game, and holds up no other. The list comes
   * before the markers and once more after them: only when both name the same places do a marker and a place belong
   * together.
   */
  private async windows(link: StudioLink, target: StudioTarget): Promise<Looked[]> {
    const tools = await this.tools(link);
    const need = [LIST_TOOL, INSPECT_TOOL].map((name) => {
      const tool = tools.find((t) => t.name === name);
      if (!tool) return stop('missing-tools', `This Roblox Studio has no ${name}, so its windows can't be told apart.`);
      if (name === INSPECT_TOOL && !(takes(tool, 'studio_id') && takes(tool, 'path')))
        return stop('missing-tools', `This Roblox Studio's ${name} can't be told which window to look at.`);
      return tool;
    });
    const open = await this.list(link);
    const args = {
      path: MARKER_PATH,
      // The place itself, also while it is being played.
      ...(takes(need[1]!, 'datamodel_type') ? { datamodel_type: 'Edit' } : {}),
    };
    const seen = await Promise.all(
      open.map(async (window): Promise<Looked> => {
        try {
          const answer = await this.ask(
            link,
            link.call(INSPECT_TOOL, { ...args, studio_id: window.studioId }, this.wait.window),
            this.wait.window,
          );
          const marker = readMarker(answer);
          return { window, print: windowPrint(window, marker), no: verifyWindow(target, window, marker) };
        } catch (e) {
          // The whole connection is another matter than one window.
          if (this.live !== link || !(e instanceof Refused)) throw e;
          return { window, print: '', no: refuse('no-answer', `"${window.name}" doesn't answer.`) };
        }
      }),
    );
    if (!sameWindows(open, await this.list(link)))
      return stop(
        'changed',
        "Roblox Studio's windows, or a place in one, changed during the look. Look at them again.",
      );
    return seen;
  }

  /** One question over a connection, with an end to the waiting. */
  private async ask<T>(link: StudioLink, asked: Promise<T>, ms: number): Promise<T> {
    let r: T;
    try {
      r = await within(asked, ms);
    } catch (e) {
      // Its server is gone, whether or not the connection has said so itself.
      if (connectionLost(e)) {
        this.gone(link);
        void link.close().catch(() => undefined);
      }
      if (this.live !== link) return stop('reconnected', RECONNECTED);
      return stop('no-answer', `Roblox Studio didn't answer. ${said(e)}`);
    }
    return this.live === link ? r : stop('reconnected', RECONNECTED);
  }

  private async answer<T extends { ok: true }>(run: () => Promise<T>): Promise<T | StudioRefusal> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof Refused) return e.refusal;
      throw e;
    }
  }
}

const said = (e: unknown) => plain(e instanceof Error ? e.message : e, 200);

function within<T>(asked: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    asked,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Nothing came within ${Math.round(ms / 1000)} seconds.`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
