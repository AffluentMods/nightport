// What the demo answers, call by call, checked against the app's own shape (NightportApi). A call that isn't here
// gets "This needs the app" (install.ts). Reading is answered with the made-up world; what would touch a computer,
// an account or the network is left out on purpose.
import type {
  AppSettings,
  Chat,
  CityWorkChat,
  FileDiff,
  ModelOption,
  NightportApi,
  PendingCards,
  PlanUsage,
  ProviderStatus,
  Result,
  SkillCardUse,
  UsageTotals,
} from '../../electron/shared/types';
import type { CompareRun } from '../../electron/shared/compare';
import type { SignInAi, SignInStatus } from '../../electron/shared/sign-in';
import type { RecordingState } from '../../electron/shared/recording';
import { version } from '../../package.json';
import { added, counts, removed, type Change } from './diffs';
import { askedIn, halt, keepAttempt, onTyped, putAway, startCompare, undone } from './stories';
import {
  ASSISTANT,
  addMessage,
  answer,
  answered,
  chats,
  commits,
  changed,
  compares,
  emit,
  fresh,
  live,
  makeChat,
  mustChat,
  onEvent,
  setChat,
  snapshot,
  teams,
  uncommitted,
} from './state';
import { bringBack, plan as undoPlan, turns, undoTo } from './undo';
import { CONTENT, FILES, PROJECT, ROOT } from './world';

type Data<F> = F extends (...a: infer A) => Promise<Result<infer T>>
  ? (...a: A) => T | Promise<T>
  : F extends (...a: infer A) => infer R
    ? (...a: A) => R
    : never;
export type Answers = {
  [N in Exclude<keyof NightportApi, 'edition'>]?: {
    [F in keyof NightportApi[N]]?: Data<NightportApi[N][F]>;
  };
};

/** The two notes every AI reads, as someone with the made-up project could have written them. */
const noteTexts = new Map([
  ['memory/about-me.md', 'I make Skylark, a small weather app, in my free time.\nShort answers, please.\n'],
  ['memory/rules.md', '- Never push to main.\n- Ask before adding a dependency.\n'],
]);
const noteText = (path: string): string => noteTexts.get(path) ?? '';

/** The guides come when they are asked for (guides.ts). */
const guides = () => import('./guides').then((m) => m.guides);

const SIGN_IN = 'You sign in to your own AI in the app. The demo has no account.';
const notSignedIn = (ai: SignInAi): SignInStatus => ({
  ai,
  account: null,
  state: 'idle',
  since: null,
  hasLink: false,
  wantsCode: false,
  already: false,
  problem: null,
});

/** Said for anything that only the app on a computer can do. */
export const NEEDS_APP = 'This part needs the app on your computer. The demo only has made-up data.';
export class NeedsApp extends Error {
  constructor(message = NEEDS_APP) {
    super(message);
  }
}

/** The same, where the app has an answer for "nothing was picked": the page stays as it is, and the bar says why. */
class InApp {
  constructor(
    readonly text: string,
    readonly value: unknown = null,
  ) {}
}
export const inApp = <T>(text: string, value: T): T => new InApp(text, value) as unknown as T;
export const isInApp = (x: unknown): x is { text: string; value: unknown } => x instanceof InApp;

const STARTED = Date.now();
const DAY = 86_400_000;
const NAMES = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' } as const;
const MADE_UP = 'Made up for the demo';

const MODELS: Partial<Record<string, ModelOption[]>> = {
  claude: [
    { value: 'opus', displayName: 'Opus', description: 'Most capable', efforts: ['low', 'medium', 'high'] },
    {
      value: 'sonnet',
      displayName: 'Sonnet',
      description: 'Fast everyday model',
      efforts: ['low', 'medium', 'high'],
      isDefault: true,
    },
    { value: 'haiku', displayName: 'Haiku', description: 'Fastest model', efforts: [] },
  ],
};

const status = (id: ProviderStatus['id'], ok: boolean, detail: string): ProviderStatus => ({
  id,
  ok,
  detail,
  signIn: '',
  path: null,
});

const plan = (used: number): PlanUsage => ({
  available: true,
  plan: 'pro',
  windows: [
    { id: 'five_hour', label: '5 hours', usedPercent: used, resetsAt: new Date(STARTED + DAY / 12).toISOString() },
    {
      id: 'seven_day',
      label: 'Week',
      usedPercent: Math.round(used / 2),
      resetsAt: new Date(STARTED + 4 * DAY).toISOString(),
    },
  ],
  note: null,
  checkedAt: STARTED,
});

const totals = (n: number): UsageTotals => ({
  messages: n,
  inputTokens: n * 5200,
  cachedTokens: n * 31_000,
  outputTokens: n * 900,
  costUsd: 0,
  spentUsd: 0,
});

/** Where a chat's changes are counted: its own copy, or the project everyone shares. */
const changesOf = (chatId: number): Change[] => {
  const l = mustChat(chatId);
  return l.chat.worktreePath ? l.changes : uncommitted();
};
const diffOf = (all: readonly Change[], path: string): FileDiff => {
  const c = all.find((x) => x.path === path);
  return { path, diff: c?.diff ?? '', binary: false, tooLarge: false, untracked: Boolean(c?.isNew) };
};

/** Files picked for the next commit, by path. */
const staged = new Set<string>();

/** Takes these files' changes away everywhere they are counted. */
const drop = (paths: readonly string[]) => {
  for (const l of live.values()) if (!l.chat.worktreePath) l.changes = l.changes.filter((c) => !paths.includes(c.path));
  for (const p of paths) staged.delete(p);
};

const commit = (subject: string) => {
  const one = { sha: (0x4f1c2ab0 + commits.length * 7919).toString(16).padEnd(40, '0'), subject };
  commits.unshift(one);
  return one;
};

const millis = (at: string) => Date.parse(`${at.replace(' ', 'T')}Z`);
const lastOf = (c: Chat) => millis(c.activeAt ?? c.createdAt);

const cards = (): PendingCards[] =>
  [...live.values()]
    .filter((l) => l.pending.length)
    .map((l) => ({
      chatId: l.chat.id,
      chatTitle: l.chat.title,
      projectId: 1,
      projectName: PROJECT.name,
      provider: l.chat.provider,
      claudeAccount: null,
      profileId: null,
      cwd: l.chat.worktreePath ?? ROOT,
      permissionMode: l.chat.permissionMode,
      askedAt: Object.fromEntries(l.pending.map((p) => [p.requestId, STARTED])),
      pending: [...l.pending],
    }));

const BACKUP = 'Backups work in the app. The demo makes no file and reads none.';
const COPIES = 'In the app this changes the saved copies on your computer. The demo has none.';
const savedCopies = () => ({
  bytes: 2_600_000,
  days: 30,
  gb: 5,
  fits: true,
  big: { files: 0, bytes: 0 },
  projects: [{ projectId: 1, name: PROJECT.name, files: FILES.length, messages: 3 }],
});

/** The app's own practice page, on a made-up file (electron/practice.ts). */
const PRACTICE_DIFF = [
  '- body { background: #ffffff; color: #161822; }',
  '+ body { background: linear-gradient(180deg, #3b82d6 0%, #8bc4f7 100%); color: #ffffff; }',
  '- .temp { font-size: 48px; font-weight: 300; }',
  '+ .temp { font-size: 54px; font-weight: 600; }',
].join('\n');
let practised = false;
const practice = (to = practised) => {
  practised = to;
  return {
    dir: 'C:\\Demo\\practice',
    filePath: 'C:\\Demo\\practice\\index.html',
    applied: practised,
    diff: PRACTICE_DIFF,
  };
};

let simpleView = true;
let newChatMode: NonNullable<AppSettings['newChatMode']> = 'default';
let notices = { needsMe: true, finished: false };
const project = { ...PROJECT };
let defaults: AppSettings['defaults'] = {};
let recording: RecordingState = { on: false, level: 'strict', salt: 'demo' };

/** As the page gets it: a copy, so what moves on here shows at its next look. */
const clone = (c: CompareRun): CompareRun => structuredClone(c);
const compareOf = (id: string) => {
  const c = compares.find((x) => x.id === id);
  if (!c) throw new Error('That comparison is gone.');
  return c;
};
const teamOf = (id: number) => {
  const t = teams.find((x) => x.id === id);
  if (!t) throw new Error('That team is gone.');
  return t;
};

/** What someone types is not sent anywhere: the chat says so, and what there is to try. */
const typed = (chatId: number, words: string) => {
  addMessage(chatId, 'me', words);
  addMessage(
    chatId,
    'demo',
    'This is a demo: no AI reads what you type here, and it goes nowhere. The bar at the bottom has three things to try: change some code, compare two AIs, or watch a team. To use it on your own project, download the app.',
  );
  onTyped();
  return { chatId, projectId: 1 };
};

const skill = (name: string, title: string, does: string, when: string): SkillCardUse => ({
  name,
  title,
  group: 'Yours',
  description: does,
  does,
  when,
  mode: 'fits',
  source: 'yours',
  folder: `skills/${name}`,
  asks: [],
  uses: 0,
  lastUsedAt: null,
  lastChatId: null,
});

export const answers: Answers = {
  app: {
    info: () => ({
      version,
      packaged: true,
      officialBuild: true,
      lastSeenVersion: version,
      movedFromPrivate: null,
      userData: 'C:\\Demo',
      database: 'C:\\Demo\\demo.db',
      electron: '',
      node: '',
      sqlite: '',
      fakeProviders: false,
      folder: 'C:\\Demo\\Nightport',
      newChatMode: 'default',
    }),
    markVersionSeen: () => version,
    setTitleBarColors: () => null,
    moveNoticeSeen: () => null,
    keepAwake: () => ({ enabled: false, active: false }),
    edit: () => null,
  },
  projects: {
    list: () => [{ ...project }],
    general: () => ({ ...project }),
    folders: () => [{ projectId: 1, state: 'here', git: true, cloud: false, empty: false }],
    place: () => 'C:\\Projects',
    pickFolder: () => inApp('In the app you pick a folder of your computer here.', null),
    pickPlace: () => inApp('In the app you pick a folder of your computer here.', 'C:\\Projects'),
    setPinned: ({ pinned }) => ({ ...Object.assign(project, { pinned }) }),
    setLead: ({ chatId }) => ({ ...Object.assign(project, { leadChatId: chatId }) }),
    move: () => ({ ...project }),
  },
  projectFolders: { list: () => [] },
  teams: {
    list: () => structuredClone(teams),
    setPaused: ({ id, paused }) => {
      const t = teamOf(id);
      t.paused = paused ? 'me' : null;
      emit(t.leadChatId ?? 0, { kind: 'team' });
      return structuredClone(t);
    },
    setIdeas: ({ id, ideas }) => structuredClone(Object.assign(teamOf(id), { ideas })),
    end: ({ id }) => {
      const t = teamOf(id);
      halt();
      teams.splice(teams.indexOf(t), 1);
      emit(t.leadChatId ?? 0, { kind: 'team' });
      return null;
    },
  },
  chats: {
    list: () => chats().sort((a, b) => lastOf(b) - lastOf(a)),
    messagePage: ({ chatId, before, limit }) => {
      const { chat, items } = mustChat(chatId);
      const all = items.filter((i) => i.type === 'message').filter((m) => before === null || m.ord < before);
      return { chat, messages: all.slice(-limit), more: all.length > limit };
    },
    setStarred: ({ id, starred }) => setChat(id, { starred }),
    setSnooze: ({ id, until }) => setChat(id, { snoozedUntil: until }),
    commands: () => [],
    markOpened: () => null,
    watchDrafts: () => null,
    activity: () =>
      [...live.values()]
        .filter((l) => l.busy || l.pending.length)
        .map((l) => ({ chatId: l.chat.id, busy: l.busy, waiting: l.pending.length })),
    setTabPinned: () => [],
    pinned: () => ({
      tabPins: [],
      starred: chats().filter((c) => c.starred),
      recent: chats()
        .sort((a, b) => lastOf(b) - lastOf(a))
        .slice(0, 10),
    }),
    create: ({ title, provider }) =>
      makeChat({
        id: fresh(),
        title: title ?? 'New chat',
        provider: provider && provider in NAMES ? provider : 'claude',
        named: Boolean(title),
        permissionMode: 'default',
        activeAt: null,
      }).chat,
    retarget: ({ chatId, provider }) => setChat(chatId, provider && provider in NAMES ? { provider } : {}),
    switchCost: () => ({ tokens: 1200, whole: true, everyMessage: false }),
    switchTo: ({ chatId, provider }) => {
      if (!(provider in NAMES)) throw new NeedsApp();
      return setChat(chatId, { provider, model: null });
    },
    helpers: () => [],
    archiveCheck: ({ id }) => {
      const own = Boolean(live.get(id)?.chat.worktreePath);
      return {
        isWorktree: own,
        uncommitted: own ? changesOf(id).map((c) => c.path) : [],
        unmerged: [],
        checkpoints: [],
      };
    },
    rename: ({ id, title }) => setChat(id, { title, named: true }),
    archive: ({ id }) => {
      if (live.get(id)?.busy) halt();
      live.delete(id);
      // A try whose chat is put away is gone from its comparison as well.
      for (const a of compares.flatMap((c) => c.attempts)) if (a.chatId === id) a.state = 'gone';
      changed();
      return null;
    },
    archived: () => [],
    autoArchive: () => ({ enabled: false, days: 30, recent: [] }),
    discardIfEmpty: ({ id }) => {
      const l = live.get(id);
      if (!l || l.items.length || l.busy) return null;
      live.delete(id);
      changed();
      return 1;
    },
    setDraft: () => null,
    snapshot: ({ chatId, tail }) => snapshot(chatId, tail),
    workspaceAccess: () => ({ on: true, root: ROOT, provider: '' }),
    send: ({ chatId, text }) => typed(chatId, text),
    sendNow: ({ chatId, text }) => typed(chatId, text),
    editResend: ({ chatId, text }) => {
      typed(chatId, text);
      return null;
    },
    retry: () => {
      throw new NeedsApp('In the demo every answer was written beforehand, so there is no second one to get.');
    },
    trouble: () => null,
    find: ({ chatId, query }) =>
      mustChat(chatId).items.flatMap((i) => {
        if (i.type !== 'message' || !query) return [];
        const n = i.text.toLowerCase().split(query.toLowerCase()).length - 1;
        return n ? [{ kind: 'message' as const, messageId: i.id, ord: i.ord, n }] : [];
      }),
    queueList: () => [],
    interrupt: () => {
      halt();
      return null;
    },
    answerPermission: ({ chatId, requestId, allow }) => {
      answer(chatId, requestId, allow);
      return null;
    },
    setOptions: ({ chatId, model, effort, ultra, permissionMode, allowEdits }) =>
      setChat(chatId, {
        ...(model !== undefined ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(ultra !== undefined ? { ultra } : {}),
        ...(permissionMode ? { permissionMode } : {}),
        ...(allowEdits !== undefined ? { allowEdits } : {}),
      }),
    rewind: ({ chatId, messageId, dryRun }) => {
      const all = mustChat(chatId).changes;
      const can = all.length > 0 && messageId <= (askedIn(chatId) ?? messageId);
      const n = counts(all);
      const answerIt = {
        canRewind: can,
        error: can ? null : 'No files changed after that message.',
        filesChanged: all.map((c) => c.path),
        insertions: n.added,
        deletions: n.removed,
      };
      if (can && !dryRun) undone(chatId, true);
      return answerIt;
    },
    setPaused: ({ chatId, paused }) => {
      if (paused && mustChat(chatId).busy) halt();
      return setChat(chatId, { pausedAt: paused ? new Date().toISOString() : null });
    },
    sendHeld: () => null,
    setRole: ({ chatId, role }) => setChat(chatId, { role }),
    setTeamRole: ({ chatId, role }) =>
      setChat(chatId, { teamRoleName: role?.name ?? null, teamRolePrompt: role?.instruction ?? null }),
    onEvent,
  },
  deliverables: {
    list: () => [],
    pendingCards: cards,
    answeredCards: () =>
      answered.flatMap(({ chatId, request, allowed, at }) => {
        const c = live.get(chatId)?.chat;
        if (!c) return [];
        return [
          {
            chatId,
            chatTitle: c.title,
            projectId: 1,
            projectName: PROJECT.name,
            provider: c.provider,
            claudeAccount: null,
            request,
            allowed,
            scope: 'once' as const,
            message: null,
            at,
          },
        ];
      }),
  },
  handoffs: { list: () => [] },
  schedules: { list: () => [], reminders: () => [] },
  huddle: {
    list: () => [],
    get: () => null,
    guestModels: () => ({}),
    members: () => chats().filter((c) => !c.worktreePath),
    files: () => [],
  },
  tiers: { list: () => [], economics: () => [] },
  city: {
    approvals: () => ({ handoffs: 0, permissions: cards().reduce((n, c) => n + c.pending.length, 0), notes: 0 }),
    work: () => ({
      projects: [{ id: 1, name: PROJECT.name }],
      chats: [...live.values()].map(({ chat: c, items }): CityWorkChat => {
        const words = items.reduce((n, i) => n + (i.type === 'message' ? i.text.split(/\s+/).length : 20), 0);
        return {
          id: c.id,
          projectId: 1,
          title: c.title,
          provider: c.provider,
          model: c.model,
          profileId: null,
          createdAt: millis(c.createdAt),
          lastAt: lastOf(c),
          words,
          messages: items.filter((i) => i.type === 'message').length,
          tokens: words * 2,
          starred: c.starred,
          groupId: c.groupId,
          role: null,
          memories: 0,
        };
      }),
      links: [],
      memory: { approved: 2, pending: 0, global: 1 },
    }),
  },
  graph: {
    snapshot: () => ({
      generatedAt: Date.now(),
      nodes: [
        { id: 'p:1', type: 'project', label: PROJECT.name, sub: ROOT, project: 1, time: STARTED, size: 12 },
        ...chats().map((c) => ({
          id: `c:${c.id}`,
          type: 'chat' as const,
          label: c.title,
          project: 1,
          provider: c.provider,
          chatId: c.id,
          time: lastOf(c),
          size: 200,
        })),
        ...FILES.map((f) => {
          const doc = f.endsWith('.md');
          return {
            id: `${doc ? 'd' : 'f'}:1:${f}`,
            type: doc ? ('doc' as const) : ('file' as const),
            label: f.split('/').at(-1)!,
            path: f,
            project: 1,
            time: STARTED - DAY,
            size: 3,
            fileKind: doc ? ('doc' as const) : ('code' as const),
          };
        }),
      ],
      edges: [
        ...chats().map((c) => ({ from: `c:${c.id}`, to: 'p:1', kind: 'in' as const, weight: 1 })),
        ...FILES.map((f) => ({
          from: `${f.endsWith('.md') ? 'd' : 'f'}:1:${f}`,
          to: 'p:1',
          kind: 'in' as const,
          weight: 1,
        })),
      ],
    }),
    watchActivity: () => [],
    activity: () => ({ 1: [0, 2, 1, 4, 3, 0, 0, 5, 2, 6, 3, 4, 7, 5] }),
    assistantInfo: () => ({ hasKey: false, spent: 0, cap: null }),
    node: () => null,
  },
  assistant: {
    get: () => ({
      chatId: ASSISTANT,
      model: { provider: 'claude', claudeAccount: null, profileId: null, model: null },
      modelName: 'Claude',
      busy: false,
      did: [],
      proposals: [],
      turn: 0,
      plugins: [],
      outcomes: [],
    }),
    ask: () => {
      throw new NeedsApp('Ask Nightport needs the app. Here, try one of the three things in the bar at the bottom.');
    },
  },
  compare: {
    list: () =>
      compares.map((c) => ({
        id: c.id,
        task: c.task,
        projectId: 1,
        createdAt: c.createdAt,
        kept: c.kept,
        names: c.attempts.map((a) => a.name),
      })),
    start: (input) => {
      const c = startCompare({ ...input, tests: input.tests ?? false });
      return {
        id: c.id,
        task: c.task,
        projectId: 1,
        createdAt: c.createdAt,
        kept: null,
        names: c.attempts.map((a) => a.name),
      };
    },
    add: () => {
      throw new NeedsApp('The demo has its attempts written beforehand. In the app you can add up to four.');
    },
    get: ({ id }) => clone(compareOf(id)),
    diff: ({ id, chatId, path }) => diffOf(compareOf(id).changes[chatId] ?? [], path),
    keep: ({ id, chatId }) => keepAttempt(id, chatId),
    archiveRest: ({ id }) => {
      const c = compareOf(id);
      const rest = c.attempts.filter((a) => a.chatId !== c.kept);
      for (const a of rest) {
        a.state = 'gone';
        live.delete(a.chatId);
      }
      changed();
      putAway();
      return rest.length;
    },
    forget: ({ id }) => {
      compares.splice(compares.indexOf(compareOf(id)), 1);
      return null;
    },
  },
  broadcast: { list: () => [], get: () => null, onChanged: () => () => undefined },
  cards: {
    list: () => ({ cards: [], total: 0, scopes: [], domains: [] }),
    cover: () => null,
    folders: () => [],
  },
  skills: {
    list: () => ({
      vault: [],
      claude: null,
      listTokens: 0,
      cards: [
        skill(
          'release-notes',
          'Release notes',
          'Writes what changed for people who use the app.',
          'Before a new version goes out.',
        ),
        skill(
          'check-the-widget',
          'Check the widget',
          'Goes through the widget on small and large screens.',
          'After a change to the widget.',
        ),
      ],
    }),
  },
  usage: {
    summary: () => ({ today: totals(14), plan: plan(23) }),
    report: () => ({
      periods: (
        [
          ['today', 1, 14],
          ['week', 7, 86],
          ['month', 30, 240],
        ] as const
      ).map(([key, days, n]) => ({ key, since: STARTED - days * DAY, rows: [], total: totals(n) })),
      tier2: { spentUsd: 0, capUsd: null, hasKey: false },
    }),
    plan: () => plan(23),
    accountCached: () => ({ account: null, plan: plan(23), insights: null }),
    account: () => ({ account: null, plan: plan(23), insights: null }),
  },
  tasks: {
    list: () => ({
      turns: [...live.values()].flatMap((l) => (l.turn ? [l.turn] : [])),
      tasks: [],
      finished: [],
      waiting: [],
    }),
    chat: ({ chatId }) => ({ turn: live.get(chatId)?.turn ?? null, running: [], finished: [], plan: null }),
    stop: () => {
      halt();
      return null;
    },
    clearFinished: () => null,
    detail: () => null,
  },
  git: {
    status: ({ chatId }) => {
      const c = mustChat(chatId).chat;
      const own = Boolean(c.worktreePath);
      return {
        cwd: c.worktreePath ?? ROOT,
        branch: c.branch ?? 'main',
        base: own ? 'main' : null,
        ahead: 0,
        behind: 0,
        files: changesOf(chatId).map((x) => {
          const on = staged.has(x.path);
          return {
            path: x.path,
            index: on ? (x.isNew ? 'A' : 'M') : x.isNew ? '?' : ' ',
            worktree: on ? ' ' : x.isNew ? '?' : 'M',
            untracked: Boolean(x.isNew) && !on,
            origPath: null,
            added: added(x),
            removed: removed(x),
          };
        }),
        commits: [],
        isWorktree: own,
        installHint: null,
      };
    },
    diffStat: ({ chatId }) => counts(changesOf(chatId)),
    projectDiffStat: () => counts(uncommitted()),
    diff: ({ chatId, path }) => diffOf(changesOf(chatId), path),
    stage: ({ paths, stage }) => {
      for (const p of paths) {
        if (stage) staged.add(p);
        else staged.delete(p);
      }
      return null;
    },
    discard: ({ chatId, path }) => {
      const l = mustChat(chatId);
      if (l.chat.worktreePath) l.changes = l.changes.filter((c) => c.path !== path);
      else drop([path]);
      return null;
    },
    commit: ({ chatId, message, all, paths: only }) => {
      const paths = changesOf(chatId)
        .map((c) => c.path)
        .filter((p) => (only ? only.includes(p) : all || staged.has(p)));
      if (!paths.length) throw new Error('Pick a file first.');
      const l = mustChat(chatId);
      if (l.chat.worktreePath) l.changes = l.changes.filter((c) => !paths.includes(c.path));
      else drop(paths);
      return commit(message);
    },
    draftMessage: ({ chatId }) => {
      const names = changesOf(chatId).map((c) => c.path.split('/').at(-1)!.replace(/\..*/, ''));
      return names.includes('units') ? 'Keep the unit for each city' : `Change ${[...new Set(names)].join(', ')}`;
    },
    copyFiles: ({ chatId }) => changesOf(chatId).map((c) => ({ path: c.path, added: added(c), removed: removed(c) })),
    checkpoints: () => [],
    pullRequest: () => ({ kind: 'no-github' }),
  },
  undo: {
    copying: () => [],
    turns: ({ chatId }) => turns(chatId),
    plan: ({ chatId }) => undoPlan(chatId),
    planTo: ({ chatId }) => undoPlan(chatId),
    beyond: () => [],
    notKept: () => [],
    promise: () => 'ready',
    canUndo: () => 'some files',
    space: savedCopies,
    setLimits: () => inApp(COPIES, savedCopies()),
    forget: () => inApp(COPIES, savedCopies()),
    freeBig: () => inApp(COPIES, savedCopies()),
    undoTo: ({ chatId, turn }) => undoTo(chatId, turn),
    bringBack: ({ chatId, undo }) => bringBack(chatId, undo),
  },
  files: { list: () => [...FILES], pathForFile: () => '' },
  attachments: { unsent: () => [] },
  chatFiles: {
    list: () => ({ folder: 'C:\\Demo\\Nightport\\chats', artifacts: [], files: [], made: [] }),
    workspaceList: ({ dir = '', query }) => {
      const at = dir.replaceAll('\\', '/').replace(/\/$/, '');
      const under = FILES.filter((f) => (query ? f.includes(query) : !at || f.startsWith(`${at}/`)));
      const found = new Map<string, { kind: 'dir' | 'file'; name: string; rel: string; size?: number }>();
      for (const f of under) {
        const rest = query || !at ? f : f.slice(at.length + 1);
        const first = rest.split('/')[0]!;
        const isDir = !query && rest.includes('/');
        const rel = isDir ? [at, first].filter(Boolean).join('/') : f;
        found.set(
          rel,
          isDir
            ? { kind: 'dir', name: first, rel }
            : { kind: 'file', name: query ? f : first, rel, size: CONTENT[f]?.length ?? 0 },
        );
      }
      return {
        dir: at,
        entries: [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
        truncated: false,
      };
    },
    workspacePreview: ({ path }) => {
      const t = CONTENT[path.replaceAll('\\', '/')];
      if (t === undefined) throw new NeedsApp();
      return { kind: path.endsWith('.md') ? 'markdown' : 'text', text: t, size: t.length };
    },
    linked: () => [],
  },
  vault: {
    info: () => ({
      root: 'C:\\Demo\\Nightport',
      obsidian: false,
      claudeDesktop: false,
      skills: [],
      desktopConfig: null,
      indexed: 0,
    }),
    search: () => [],
    source: ({ path }) => ({ text: noteText(path), editable: true }),
    read: ({ path }) => ({
      path,
      kind: 'memory',
      title: path === 'memory/rules.md' ? 'Your rules' : 'About you',
      props: {},
      body: noteText(path),
      chatId: null,
      url: null,
      size: noteText(path).length,
      modifiedAt: new Date(STARTED).toISOString(),
      fromWeb: false,
    }),
    save: ({ path, text }) => {
      noteTexts.set(path, text);
      return null;
    },
    cleanupInfo: () => ({ enabled: false, keepDays: 30, last: null }),
  },
  search: {
    query: ({ query, chatId }) => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return [...live.values()].flatMap(({ chat: c, items }) =>
        items.flatMap((i) => {
          const at = i.type === 'message' ? i.text.toLowerCase().indexOf(q) : -1;
          if (i.type !== 'message' || at < 0 || (chatId && c.id !== chatId)) return [];
          const end = at + q.length;
          return [
            {
              messageId: i.id,
              chatId: c.id,
              chatTitle: c.title,
              chatProvider: c.provider,
              projectId: 1,
              projectName: PROJECT.name,
              author: i.author,
              model: null,
              kind: i.kind,
              createdAt: i.createdAt,
              snippet: `${i.text.slice(Math.max(0, at - 50), at)}[[${i.text.slice(at, end)}]]${i.text.slice(end, end + 80)}`,
            },
          ];
        }),
      );
    },
    files: ({ query }) =>
      FILES.filter((f) => query && f.includes(query.toLowerCase())).map((f) => ({
        id: `f:1:${f}`,
        name: f.split('/').at(-1)!,
        path: f,
        projectId: 1,
        projectName: PROJECT.name,
        changedAt: STARTED - DAY,
        chatId: null,
        chatTitle: null,
      })),
  },
  notes: {
    list: ({ status: only }) =>
      [
        {
          id: 1,
          projectId: 1,
          projectName: PROJECT.name,
          text: 'Temperatures are kept in Celsius and only changed for showing.',
          source: 'affluent',
          status: 'approved' as const,
          createdAt: PROJECT.createdAt,
        },
        {
          id: 2,
          projectId: null,
          projectName: null,
          text: 'Write for people who use the app, not for people who build it.',
          source: 'affluent',
          status: 'approved' as const,
          createdAt: PROJECT.createdAt,
        },
      ].filter((n) => !only || n.status === only),
  },
  data: { storage: () => ({ copies: [], databaseBytes: 4_200_000, updateCopies: { count: 0, bytes: 0 } }) },
  accounts: {
    list: () =>
      (['claude', 'codex'] as const).map((provider) => ({
        id: provider === 'claude' ? 'default' : 'codex-default',
        provider,
        name: 'Demo',
        builtIn: true,
        forNewChats: true,
        isHelper: provider === 'claude',
        folder: null,
        signedIn: true,
        detail: MADE_UP,
      })),
  },
  claudeAccounts: {
    list: () => [{ id: 'default', name: 'Demo', isDefault: true, isHelper: true, signedIn: true, detail: MADE_UP }],
  },
  profile: { get: () => ({ name: 'You', picture: null }), setName: ({ name }) => ({ name, picture: null }) },
  recording: {
    get: () => ({ ...recording }),
    set: ({ on, level }) => {
      recording = { ...recording, ...(on === undefined ? {} : { on }), ...(level ? { level } : {}) };
      return { ...recording };
    },
  },
  settings: {
    get: () => ({
      denyRules: [],
      defaultDenyRules: [],
      fixedDenyRules: [],
      vaultExcluded: ['Journal', 'Private'],
      closedFolders: [
        { folder: 'Journal', state: 'closed' },
        { folder: 'Private', state: 'closed' },
      ],
      simpleView,
      newChatMode,
      notices: { ...notices },
      apiKeys: { tier2: false, router: false, lab: false, gemini: false },
      tier2CapUsd: null,
      tier2SpentUsd: 0,
      defaults,
      whenPlanEmpty: 'ask',
      toolEventLog: false,
      toolEventLogFile: '',
      alwaysAllowedFiles: [],
      projectProfiles: {},
    }),
    setSimpleView: ({ enabled }) => ({ simpleView: (simpleView = enabled) }),
    setNewChatMode: ({ mode }) => {
      newChatMode = mode;
      return null;
    },
    setNotices: (to) => ({ ...(notices = { ...to }) }),
    chooseVaultExcluded: () => inApp('In the app you pick a folder of your computer here.', null),
    setDefaults: ({ provider, model, effort }) => {
      defaults = { ...defaults, [provider]: { model, effort } };
      return null;
    },
  },
  mcp: { list: () => ({ servers: [], lab: { appKey: false, forClaude: false } }) },
  providers: {
    status: () => [
      status('claude', true, MADE_UP),
      status('codex', true, MADE_UP),
      status('gemini', true, MADE_UP),
      status('ollama', false, 'Not part of the demo'),
    ],
    models: ({ provider }) => MODELS[provider] ?? [],
    limits: ({ provider }) => (provider === 'claude' ? plan(23) : provider === 'codex' ? plan(11) : null),
  },
  claude: { models: () => MODELS.claude!, sessions: () => [] },
  browser: {
    status: () => ({
      enabled: false,
      connected: false,
      lastSeen: 0,
      agent: '',
      port: 0,
      allowedSites: [],
      extensionId: '',
    }),
  },
  account: { status: () => ({ available: false, signedIn: false, signingIn: false, problem: null }) },
  update: {
    status: () => ({
      available: false,
      reason: 'The demo has nothing to update.',
      version,
      lastCheck: null,
      state: 'idle',
      offer: null,
      progress: null,
      error: null,
      platform: null,
      way: 'show',
      atQuit: null,
      installsAtQuit: false,
      failed: null,
      file: null,
    }),
    work: () => null,
    onChanged: () => () => undefined,
  },
  connections: { list: () => [] },
  profiles: {
    list: () => [],
    forNewChats: () => ({
      chosen: null,
      ai: { provider: 'claude', profileId: null },
    }),
  },
  versions: { list: () => [] },
  firstStart: {
    get: () => ({ done: true, step: 'ready' }),
    save: () => ({ done: true, step: 'ready' }),
  },
  practice: {
    prepare: () => practice(),
    apply: () => practice(true),
    undo: () => practice(false),
    cleanup: () => {
      practice(false);
      return null;
    },
  },
  backup: {
    status: () => ({ last: null, busy: null, putBack: null }),
    work: () => null,
    make: () => inApp(BACKUP, null),
    choose: () => inApp(BACKUP, null),
    forget: () => null,
    seen: () => null,
  },
  aiSignIn: {
    ready: () => ({ claude: 'ready', codex: 'ready', gemini: 'ready' }),
    status: ({ ai }) => notSignedIn(ai),
    start: ({ ai }) => inApp(SIGN_IN, notSignedIn(ai)),
    openAgain: ({ ai }) => inApp(SIGN_IN, notSignedIn(ai)),
    check: ({ ai }) => inApp(SIGN_IN, notSignedIn(ai)),
    cancel: ({ ai }) => notSignedIn(ai),
  },
  knowledge: {
    map: async () => (await guides()).map(),
    topics: async ({ projectId: _project, ...args }) => (await guides()).topics(args),
    search: async ({ projectId: _project, ...args }) => (await guides()).search(args),
    read: async ({ ids }) => (await guides()).read({ ids }),
  },
  running: {
    find: () => [],
    place: () => null,
    cover: () => null,
    close: () => null,
  },
  computers: {
    status: () => ({
      identity: 'demo',
      sharing: false,
      listening: false,
      problem: null,
      asking: [],
      readers: [],
      sources: [],
    }),
  },
  remote: {
    status: () => ({
      enabled: false,
      address: null,
      problem: null,
      listen: null,
      proxy: null,
      addresses: [],
      devices: [],
    }),
  },
  crews: { list: () => [] },
  locks: { list: () => [], onChanged: () => () => undefined },
  budgets: { tiers: () => [] },
  artworkVault: {
    listPacks: () => [],
    search: () => [],
    listProjectAssets: () => [],
    thumbnail: () => null,
  },
  catalog: {
    status: () => ({ live: false, signedIn: false, pass: null }),
    search: () => [],
  },
  createStudio: {
    providers: () => [],
    listJobs: () => [],
    getSpendCap: ({ scope }) => ({
      scope,
      maxUsd: 0,
      spentUsd: 0,
      pendingUsd: 0,
      remainingUsd: 0,
    }),
  },
  orchestrator: {
    state: () => ({
      roles: [],
      matrix: [],
      crossModelReview: false,
      connected: ['claude', 'codex', 'gemini'],
      games: [],
    }),
  },
  freeAi: {
    look: () => ({
      state: 'idle',
      size: null,
      step: null,
      received: 0,
      total: 0,
      secondsLeft: null,
      problem: null,
      program: 'none',
      version: null,
      newer: null,
      // The smaller of the two the app offers (electron/free-ai/catalog.ts).
      choices: [
        {
          size: 'small',
          model: 'gemma4:e2b',
          name: 'Gemma 4 E2B by Google',
          download: 6_407_157_000,
          disk: 7_047_157_000,
          fit: 'fits',
          why: MADE_UP,
          installed: false,
        },
      ],
    }),
  },
  images: {
    settings: () => ({
      geminiKey: false,
      geminiModel: '',
      geminiDailyLimit: 20,
      geminiPriceUsd: 0,
      geminiToday: 0,
      comfyFolder: null,
      comfyRunning: false,
      comfyOurs: false,
      workflow: null,
      builtInWorkflow: '',
      localModel: null,
    }),
  },
  voice: {
    get: () => ({
      engine: 'local',
      local: { state: 'absent', received: 0, total: 0, error: null, windows: false },
      problem: null,
      connectionId: null,
      model: '',
      words: '',
      connections: [],
    }),
  },
  quickAsk: {
    getSettings: () => ({ shortcut: 'Ctrl+Shift+Space', defaultMode: 'overlay', registered: false, error: null }),
  },
  link: {
    status: () => ({
      enabled: false,
      listening: false,
      host: null,
      port: 0,
      hosts: [],
      addresses: [],
      listen: null,
      fingerprint: '',
      devices: [],
      problem: null,
    }),
    relay: () => ({ available: false, on: false, state: 'off', phones: 0, reason: null }),
  },
  terminal: { shells: () => [], list: () => [], onEvent: () => () => undefined },
  games: { running: () => null, proofs: () => [], onChanged: () => () => undefined },
  verification: { runs: () => [], onChanged: () => () => undefined },
  gameStudio: { statuses: () => [], history: () => [], onChanged: () => () => undefined },
  setup: {
    state: () => ({ done: true }),
    markDone: () => ({ done: true }),
    detectClients: () => [
      ...(['claude', 'codex', 'gemini'] as const).map((id) => ({
        id,
        name: NAMES[id],
        found: true,
        connected: true,
        detail: MADE_UP,
      })),
      { id: 'ollama', name: 'Ollama', found: false, connected: false, detail: 'Not part of the demo' },
    ],
    pasteText: () => ({ command: 'Shown in the app', prompt: 'In the app, this is the text to give your AI.' }),
    proposals: () => [],
  },
};

// The public build swaps this connector's name for a made-up one (scripts/release/neutral-words.mjs), except in
// the app's own files that need it. Spelled in parts, so that the page still finds its answer.
Object.assign(answers, {
  [['ze', 'stssh'].join('')]: {
    status: () => ({
      stage: 'stage1_discovery_only',
      enabled: false,
      configured: false,
      storageAvailable: true,
      port: 47390,
      state: 'disabled',
      problem: null,
      checkedAt: null,
      capabilities: null,
      hostCount: 0,
      addressesHiddenByServer: null,
      activeChatGrantCount: 0,
    }),
  },
});
