// The three things a visitor can start with one press. Each is a script: what is said, done and asked, with the
// waits between. Every answer was written beforehand; no AI is connected to this page.
import type { Team, TeamTask } from '../../electron/shared/types';
import type { CompareAttempt, ComparePick, CompareRun } from '../../electron/shared/compare';
import { AGE, CACHE, SEARCH_LONG, SEARCH_SHORT, SHOW, UNITS, added, counts, removed, type Change } from './diffs';
import { Left, startRun, type Run } from './player';
import {
  addMessage,
  compares,
  emit,
  live,
  makeChat,
  mustChat,
  open,
  quiet,
  say,
  setBusy,
  setChat,
  step,
  teams,
} from './state';
import { file } from './world';

export type StoryId = 'change' | 'compare' | 'team';

/** What the bar at the bottom says while one goes on, and the button it offers for it. */
export interface Coach {
  story: StoryId | null;
  text: string;
  /** Still going by itself, so it can be skipped. */
  going: boolean;
  act?: { label: string; run(): void };
}
let tell: (c: Coach) => void = () => undefined;
export const onCoach = (listener: (c: Coach) => void): void => void (tell = listener);

const press = (testId: string): boolean => {
  const b = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  b?.click();
  return Boolean(b);
};
/** Waits for something the page is about to draw. */
async function seen(testId: string): Promise<HTMLElement> {
  for (let n = 0; n < 100; n++) {
    const el = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (el) return el;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Not on the page: ${testId}`);
}

let run: Run = startRun();
/** Something was typed: the bar at the bottom offers the three again. */
export const onTyped = (): void => {
  if (run.over || !now) tell({ story: null, text: 'Pick one of the three to see it work.', going: false });
};
/** Whose script runs, for what the visitor does in its chats meanwhile. */
let now: StoryId | null = null;

/** Ends what is going on and starts another script. */
export function begin(story: StoryId): void {
  run.end();
  quiet();
  run = startRun();
  now = story;
  const mine = run;
  const script = { change: changeStory, compare: compareStory, team: teamStory }[story];
  script(mine).catch((e: unknown) => {
    if (!(e instanceof Left)) throw e;
  });
}

/** Stop was pressed: the script ends where it is. */
export function halt(): void {
  if (!run.over) {
    run.end();
    tell({ story: now, text: 'Stopped. Start it again, or try another one.', going: false });
  }
  quiet();
}

// ---- 1. Ask for a change, allow a command, read the diff, undo it ----

export const CHANGE_CHAT = 110;
let asked = 0;

async function changeStory(r: Run): Promise<void> {
  const c = makeChat({ id: CHANGE_CHAT, title: 'Keep the unit for each city', provider: 'claude' });
  open({ chatId: CHANGE_CHAT });
  tell({ story: 'change', text: 'You asked for a change. Watch the AI read the code and edit it.', going: true });
  asked = addMessage(
    CHANGE_CHAT,
    'me',
    'When I pick Fahrenheit for Austin, Lisbon changes too, and after a restart it is all Celsius again. Keep the unit for each city.',
  );
  setBusy(CHANGE_CHAT, true);
  await r.wait(1200);
  await say(r, CHANGE_CHAT, "I'll look at how the unit is stored first.");
  await step(r, CHANGE_CHAT, {
    tool: 'Read',
    input: { file_path: file('src/units.ts') },
    result:
      "let unit: Unit = 'celsius';\n\nexport const setUnit = (next: Unit) => {\n  unit = next;\n};\n\nexport const unitFor = () => unit;",
  });
  await step(r, CHANGE_CHAT, {
    tool: 'Grep',
    input: { pattern: 'unitFor|setUnit' },
    result: 'src/units.ts:3\nsrc/units.ts:7\ntests/units.test.ts:2',
  });
  await say(
    r,
    CHANGE_CHAT,
    'There is one unit for the whole app, and it lives in memory only. I will keep one for each city and save it.',
  );
  await step(r, CHANGE_CHAT, {
    tool: 'Edit',
    input: {
      file_path: file('src/units.ts'),
      old_string:
        "let unit: Unit = 'celsius';\n\nexport const setUnit = (next: Unit) => {\n  unit = next;\n};\n\nexport const unitFor = () => unit;",
      new_string:
        "const units = new Map<City, Unit>(load());\n\nexport const setUnit = (city: City, next: Unit) => {\n  units.set(city, next);\n  save([...units]);\n};\n\nexport const unitFor = (city: City) => units.get(city) ?? 'celsius';",
    },
    result: 'File updated',
  });
  c.changes = [UNITS[0]!];
  await step(r, CHANGE_CHAT, {
    tool: 'Edit',
    input: {
      file_path: file('tests/units.test.ts'),
      old_string: "  expect(unitFor()).toBe('celsius');\n});",
      new_string:
        "  expect(unitFor('lisbon')).toBe('celsius');\n});\n\ntest('a city keeps its own unit', () => {\n  setUnit('austin', 'fahrenheit');\n  expect(unitFor('austin')).toBe('fahrenheit');\n  expect(unitFor('lisbon')).toBe('celsius');\n});",
    },
    result: 'File updated',
  });
  c.changes = UNITS;
  tell({
    story: 'change',
    text: 'It wants to run a command, so it asks you first. Say yes or no on the card in the chat.',
    going: false,
  });
  const ran = await step(r, CHANGE_CHAT, {
    tool: 'Bash',
    input: { command: 'npm test -- units', description: 'Run the tests for the units' },
    ask: 'Run the tests for the units',
    result: 'PASS  tests/units.test.ts\n  starts in Celsius\n  a city keeps its own unit\n\nTests: 2 passed, 2 total',
    ms: 1800,
    allowed: () => tell({ story: 'change', text: 'You said yes, so the tests run.', going: true }),
  });
  if (!ran) tell({ story: 'change', text: 'You said no, so nothing ran.', going: true });
  await say(
    r,
    CHANGE_CHAT,
    ran
      ? 'Done. Each city now keeps its own unit, also after a restart.\n\n- `src/units.ts` saves one unit for each city. A new city starts in Celsius.\n- `tests/units.test.ts` checks that Austin can be in Fahrenheit while Lisbon stays in Celsius.\n\nBoth tests pass.'
      : 'I left the tests alone, as you said. The change is in `src/units.ts` and `tests/units.test.ts`, but nobody has checked yet that it works.',
  );
  setBusy(CHANGE_CHAT, false);
  tell({
    story: 'change',
    text: 'Now read what changed, line by line.',
    going: false,
    act: { label: 'Show the changes', run: () => void showChanges().catch(() => undefined) },
  });
}

/** Back to the story's chat, for someone who went elsewhere meanwhile. False when they put the chat away. */
function backToChange(): boolean {
  if (live.has(CHANGE_CHAT)) {
    open({ chatId: CHANGE_CHAT });
    return true;
  }
  tell({ story: 'change', text: 'That chat is put away. Press "Change some code" to start it again.', going: false });
  return false;
}

async function showChanges(): Promise<void> {
  if (!backToChange()) return;
  const toggle = await seen('toggle-changes');
  if (!document.querySelector('[data-testid="changes-pane"]')) toggle.click();
  tell({
    story: 'change',
    text: 'Don\'t like it? "Undo to an earlier point" puts the files back, and you can come forward again.',
    going: false,
    act: { label: 'Undo it', run: () => void undo().catch(() => undefined) },
  });
  // The first file, opened: a visitor came for the lines.
  await seen('undo-changes');
  for (let n = 0; n < 40 && !document.querySelector('.diff-view'); n++) {
    if (n % 20 === 0) document.querySelector<HTMLElement>('[data-testid^="change-code-"]')?.click();
    await new Promise((done) => setTimeout(done, 50));
  }
}

async function undo(): Promise<void> {
  if (!backToChange()) return;
  // On a small screen the panel covers the chat; the question about the files is asked over both.
  for (let n = 0; n < 100; n++) {
    const button = document.querySelector<HTMLElement>('.msg-action[title^="Undo file changes"]');
    if (button) return button.click();
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The files went back, or came forward again. */
export function undone(chatId: number, back: boolean, to: Change[] = []): void {
  mustChat(chatId).changes = to;
  // The count on the Changes button is taken when a turn ends.
  setBusy(chatId, true);
  setTimeout(() => live.has(chatId) && setBusy(chatId, false), 50);
  if (chatId === CHANGE_CHAT)
    tell({
      story: 'change',
      text: back
        ? 'The files are back as they were, and the chat is still here. That was the whole round.'
        : 'The change is there again. You can go back and forth as often as you like.',
      going: false,
    });
}
export const askedIn = (chatId: number): number | null => (chatId === CHANGE_CHAT ? asked : null);

// ---- 2. The same task for two AIs, side by side ----

const COMPARE_TASK =
  'Searching for a city only works when it is typed exactly. Make "sao p" find São Paulo: ignore accents, capitals and the rest of the name.';

/** To "Try it side by side", as a visitor would: from Team up. */
async function openCompare(): Promise<void> {
  open({ page: 'team' });
  (await seen('team-up-compare')).click();
}

/** What each try changed, also for someone who has gone to another page meanwhile. */
async function showTries(): Promise<void> {
  const it = compares[0];
  if (!it) return;
  if (!document.querySelector('[data-testid="compare-run"]')) {
    await openCompare();
    (await seen(`compare-open-${it.id}`)).click();
    await seen('compare-run');
  }
  if (!document.querySelector('[data-testid="compare-diffs"]'))
    (await seen(`compare-see-${it.attempts[0]!.chatId}`)).click();
  (await seen('compare-diffs')).scrollIntoView({ block: 'center' });
}

async function compareStory(r: Run): Promise<void> {
  tell({ story: 'compare', text: 'One task goes to two AIs. Each works on its own copy of the project.', going: true });
  await openCompare();
  const box = (await seen('compare-task')) as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, COMPARE_TASK);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await r.wait(1800);
  (await seen('compare-go')).click();
}

const files = (all: readonly Change[]) => all.map((c) => ({ path: c.path, added: added(c), removed: removed(c) }));

/** The start button of the form: the two written attempts, whoever was picked. */
export function startCompare(input: {
  id: string;
  projectId: number;
  task: string;
  picks: ComparePick[];
  tests: boolean;
}) {
  const ids = input.picks.map((_, i) => 130 + compares.length * 10 + i);
  const attempts = input.picks.map(
    (p, i): CompareAttempt => ({
      chatId: ids[i]!,
      name: p.name,
      provider: p.provider,
      branch: `try/${p.provider}-${i + 1}`,
      state: 'working',
      reason: null,
      ms: null,
      files: [],
      reply: null,
      tests: null,
    }),
  );
  const it: (typeof compares)[number] = {
    id: input.id,
    task: input.task,
    projectId: 1,
    base: 'main',
    createdAt: Date.now(),
    kept: null,
    attempts,
    changes: Object.fromEntries(ids.map((id, i) => [id, i === 0 ? SEARCH_SHORT : SEARCH_LONG])),
  };
  compares.unshift(it);
  input.picks.forEach((p, i) => {
    makeChat({
      id: ids[i]!,
      title: `City search, try ${i + 1}`,
      provider: p.provider,
      groupId: input.id,
      worktreePath: `C:\\Projects\\Skylark-tries\\${i + 1}`,
      branch: `try/${p.provider}-${i + 1}`,
      baseBranch: 'main',
    });
    addMessage(ids[i]!, 'me', input.task);
  });
  // The story's own run, or a new one when the form was filled in by hand.
  if (now !== 'compare' || run.over) {
    run.end();
    run = startRun();
    now = 'compare';
  }
  const mine = run;
  Promise.all(attempts.map((a, i) => attempt(mine, it, a, i, input.tests)))
    .then(() => {
      tell({
        story: 'compare',
        text: 'Both are done and both tests pass. Read the two side by side, and keep the one you like.',
        going: false,
        act: {
          label: 'Show what each changed',
          run: () => void showTries().catch(() => undefined),
        },
      });
    })
    .catch((e: unknown) => {
      if (!(e instanceof Left)) throw e;
      for (const a of attempts)
        if (a.state === 'working') {
          a.state = 'failed';
          a.reason = 'Stopped.';
        }
    });
  return it;
}

async function attempt(r: Run, it: CompareRun, a: CompareAttempt, i: number, tests: boolean): Promise<void> {
  const short = i === 0;
  const changes = short ? SEARCH_SHORT : SEARCH_LONG;
  const l = mustChat(a.chatId);
  const from = Date.now();
  setBusy(a.chatId, true);
  tell({ story: 'compare', text: 'Both are working on the same task, without seeing each other.', going: true });
  // Two scripts share one clock: the second one starts when the first has had its turn.
  await turn(r, 900 + i * 400);
  await quietStep(
    r,
    a.chatId,
    'Read',
    { file_path: file('src/search.ts') },
    'return cities.filter((c) => c.name === typed);',
    1500,
  );
  for (const c of changes) {
    await quietStep(
      r,
      a.chatId,
      c.isNew ? 'Write' : 'Edit',
      c.isNew
        ? { file_path: file(c.path), content: plus(c) }
        : { file_path: file(c.path), old_string: minus(c), new_string: plus(c) },
      c.isNew ? 'File created' : 'File updated',
      short ? 1500 : 1900,
    );
    l.changes = [...l.changes, c];
    a.files = files(l.changes);
  }
  if (tests) await quietStep(r, a.chatId, 'Bash', { command: 'npm test' }, 'Tests: 2 passed, 2 total', 1800);
  const reply = short
    ? 'City search now ignores accents and capitals, and finds a city from its first letters. It uses what the language already has for accents, so there is no list to keep up to date.'
    : 'City search now ignores accents and capitals. I made a small table of accented letters in its own file, so it is easy to add more.';
  addMessage(a.chatId, 'ai', reply);
  setBusy(a.chatId, false);
  a.reply = reply;
  a.tests = tests ? { passed: true, command: 'npm test', changedSince: false } : null;
  a.ms = Math.max(Date.now() - from, (short ? 74 : 118) * 1000);
  a.state = 'done';
  emit(a.chatId, { kind: 'chats-changed', projectIds: [it.projectId] });
}

const plus = (c: Change) =>
  c.diff
    .split('\n')
    .filter((l) => /^\+(?!\+\+)/.test(l))
    .map((l) => l.slice(1))
    .join('\n');
const minus = (c: Change) =>
  c.diff
    .split('\n')
    .filter((l) => /^-(?!--)/.test(l))
    .map((l) => l.slice(1))
    .join('\n');

/** Scripts that run side by side take turns at the one clock. */
let line: Promise<unknown> = Promise.resolve();
function turn(r: Run, ms: number): Promise<void> {
  const mine = line.then(() => r.wait(ms / 2));
  line = mine.catch(() => undefined);
  return mine;
}
async function quietStep(
  r: Run,
  chatId: number,
  tool: string,
  input: Record<string, unknown>,
  result: string,
  ms: number,
) {
  await turn(r, ms);
  await step(r, chatId, { tool, input, result, ms: 0 });
}

export function keepAttempt(id: string, chatId: number): number {
  const it = compares.find((c) => c.id === id);
  if (!it) throw new Error('That comparison is gone.');
  it.kept = chatId;
  tell({
    story: 'compare',
    text: 'Kept: its work is now in the project. The other try stays in its own copy until you put it away.',
    going: false,
  });
  return 1;
}

/** The other tries were put away. */
export const putAway = (): void =>
  tell({ story: 'compare', text: 'The other try is put away, and the project has the one you kept.', going: false });

// ---- 3. A lead and a small team ----

export const LEAD = 120;
const RADAR = 121;
const WORDS = 122;

const task = (t: Pick<TeamTask, 'n' | 'title' | 'brief' | 'files'> & Partial<TeamTask>): TeamTask => ({
  after: [],
  chatId: null,
  state: 'waiting',
  note: null,
  report: null,
  holds: null,
  ...t,
});

async function teamStory(r: Run): Promise<void> {
  teams.length = 0;
  const lead = makeChat({
    id: LEAD,
    title: 'Offline forecasts',
    provider: 'claude',
    teamRoleName: 'Lead',
  });
  // The builder that asks has to be one whose AI shows a card for its commands: ChatGPT never does (guide.ts).
  makeChat({
    id: RADAR,
    title: 'Storage',
    provider: 'claude',
    teamRoleName: 'Storage',
  });
  makeChat({
    id: WORDS,
    title: 'Wording',
    provider: 'gemini',
    teamRoleName: 'Wording',
  });
  void lead;
  const team: Team = {
    id: 1,
    projectId: 1,
    folderId: null,
    leadChatId: LEAD,
    builders: [RADAR, WORDS],
    jobs: {
      [RADAR]: { name: 'Storage', about: 'What is kept on the phone' },
      [WORDS]: { name: 'Wording', about: 'What people read on the screen' },
    },
    ideas: false,
    paused: null,
    stopAt: null,
    tasks: [],
  };
  teams.push(team);
  const list = (to: (t: Team) => void) => {
    to(team);
    emit(LEAD, { kind: 'team' });
  };
  const set = (n: number, to: Partial<TeamTask>) =>
    list((t) => {
      t.tasks = t.tasks.map((x) => (x.n === n ? { ...x, ...to } : x));
    });
  open({ chatId: LEAD });
  tell({ story: 'team', text: 'You talk to one AI, the lead. It splits the work and hands it out.', going: true });
  addMessage(
    LEAD,
    'me',
    'Build the offline forecasts from our plan. Split it over the team, and check what comes back.',
  );
  setBusy(LEAD, true);
  await r.wait(1200);
  await step(r, LEAD, {
    tool: 'Read',
    input: { file_path: file('docs/offline-plan.md') },
    result:
      '# Offline forecasts\n\n- One record per city\n- Shown at once, refreshed behind it\n- Six hours, then marked as old',
  });
  list((t) => {
    t.tasks = [
      task({
        n: 1,
        title: 'Keep the last forecast for each city',
        brief:
          'Add keep, kept and isOld to cache.ts. Works when a forecast can be read back, and is old after six hours.',
        files: ['src/cache.ts'],
        chatId: RADAR,
      }),
      task({
        n: 2,
        title: 'Say how old a forecast is',
        brief: 'A short line: "just updated", or "updated 2 h ago".',
        files: ['src/age.ts'],
        chatId: WORDS,
      }),
      task({
        n: 3,
        title: 'Show the kept forecast at once',
        brief: 'forecast() gives the kept one first and refreshes it. Needs task 1.',
        files: ['src/forecast.ts'],
        after: [1],
        chatId: RADAR,
        holds: 'after task 1',
      }),
    ];
  });
  await say(
    r,
    LEAD,
    'Three tasks are on the list. Storage and Wording start now, side by side, because they touch different files. The third one waits for the first.',
  );
  setBusy(LEAD, false);
  // Opened for the visitor where there is room for it beside the chat.
  if (innerWidth > 620 && !document.querySelector('[data-testid="team-tasks"]')) press('team-toggle');

  tell({ story: 'team', text: 'Two builders work at the same time, each in its own chat.', going: true });
  set(1, { state: 'doing' });
  set(2, { state: 'doing' });
  for (const [id, n] of [
    [RADAR, 1],
    [WORDS, 2],
  ] as const) {
    addMessage(id, 'demo', `From the lead: task ${n}. ${team.tasks.find((t) => t.n === n)!.brief}`);
    setBusy(id, true);
  }
  await r.wait(1500);
  await step(r, RADAR, { tool: 'Edit', input: editOf(CACHE[0]!), result: 'File updated', ms: 1500 });
  mustChat(RADAR).changes = CACHE;
  await step(r, WORDS, {
    tool: 'Write',
    input: { file_path: file('src/age.ts'), content: plus(AGE[0]!) },
    result: 'File created',
    ms: 1500,
  });
  mustChat(WORDS).changes = AGE;
  await say(r, WORDS, 'Done: `ageWords` gives "just updated", or "updated 2 h ago".');
  setBusy(WORDS, false);
  set(2, { state: 'check', report: 'ageWords gives "just updated", or "updated 2 h ago".' });

  tell({
    story: 'team',
    text: 'A builder needs your yes. You answer it here, without leaving the lead.',
    going: false,
  });
  const ran = await step(r, RADAR, {
    tool: 'Bash',
    input: { command: 'npm test -- cache', description: 'Run the tests for the cache' },
    ask: 'Run the tests for the cache',
    result: 'PASS  tests/cache.test.ts\n\nTests: 3 passed, 3 total',
    ms: 1500,
    allowed: () => tell({ story: 'team', text: 'You said yes, so the tests run.', going: true }),
  });
  tell({
    story: 'team',
    text: 'The lead reads each report and checks the work before the next task goes out.',
    going: true,
  });
  const first = ran
    ? 'The cache keeps one forecast for each city, and its tests pass.'
    : 'The cache keeps one forecast for each city. Its tests did not run: you said no.';
  await say(r, RADAR, first);
  setBusy(RADAR, false);
  set(1, { state: 'check', report: first });
  setBusy(LEAD, true);
  await r.wait(900);
  await step(r, LEAD, {
    tool: 'Bash',
    input: { command: 'git diff --stat' },
    result: ' src/age.ts   | 4 ++++\n src/cache.ts | 4 ++++\n 2 files changed',
    ms: 1200,
  });
  set(1, { state: 'done' });
  set(2, { state: 'done' });
  await say(r, LEAD, 'Both are good. Storage goes on with the third task, now that it can read a kept forecast.');
  setBusy(LEAD, false);
  set(3, { state: 'doing', holds: null });
  addMessage(RADAR, 'demo', `From the lead: task 3. ${team.tasks[2]!.brief}`);
  setBusy(RADAR, true);
  await r.wait(1200);
  await step(r, RADAR, { tool: 'Edit', input: editOf(SHOW[0]!), result: 'File updated', ms: 1800 });
  mustChat(RADAR).changes = [...CACHE, ...SHOW];
  await say(r, RADAR, 'The kept forecast shows at once, and a new one is fetched when it is older than six hours.');
  setBusy(RADAR, false);
  set(3, { state: 'check', report: 'The kept forecast shows at once.' });
  setBusy(LEAD, true);
  await r.wait(1200);
  set(3, { state: 'done' });
  const n = counts([...CACHE, ...AGE, ...SHOW]);
  await say(
    r,
    LEAD,
    `All three tasks are done: ${n.files} files, ${n.added} lines added and ${n.removed} removed.\n\n- The last forecast of each city opens at once, also without a signal.\n- After six hours it is fetched again, and the page says how old it is.\n${ran ? '' : '- **Not checked:** the tests of the cache did not run, because you said no.\n'}\nNothing is committed. Have a look, and tell me what to change.`,
  );
  setBusy(LEAD, false);
  setChat(LEAD, {});
  tell({
    story: 'team',
    text: 'Done. Open a builder from the list to see what it did, or try another one.',
    going: false,
  });
}

const editOf = (c: Change) => ({ file_path: file(c.path), old_string: minus(c), new_string: plus(c) });
