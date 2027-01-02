// What a team's chats are told (teams.ts): their part when a session starts, a task, a report, the list.
// No Electron imports.
import {
  PROVIDER_NAMES,
  type Chat,
  type Team,
  type TeamPause,
  type TeamTask,
  type TeamTaskState,
  type TurnActivity,
} from '../shared/types';
import { howLong } from '../shared/activity-words';
import type { Answer } from './answers';
import { CHAT_REFERENCES, replyText } from './crew';
import { TEAM_TOOL } from './team-tool';

export { howLong };

/** Use the live assignment, keeping the numeric id for routing and duplicate names. */
export function teamReference(team: Team, id: number, chat: (id: number) => Chat | null): string {
  const c = chat(id);
  const role = team.jobs[id]?.name.trim() || c?.teamRoleName?.trim();
  const title = c?.title.trim();
  const label = (role && !/^Builder \d+$/i.test(role) ? role : title || role)?.replace(/\s+/g, ' ');
  return `Chat ${id}${label ? ' - ' + label : ''}`;
}

export const named = (t: Pick<TeamTask, 'n' | 'title'>) => `task ${t.n} "${t.title}"`;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A report that says it couldn't be done: it starts with STUCK. Not "STUCK is not needed" or "STUCK: no" (a small model wrote that). */
export function isStuck(report: string): boolean {
  const rest = /^[\s*_`>#]*stuck\b([^\n]*)/i.exec(report)?.[1]?.replace(/[*_`]/g, '').trim();
  if (rest === undefined) return false;
  return (
    !/^(is\s+not|isn['\u2019]t|not|was\s+not|wasn['\u2019]t)\b/i.test(rest) &&
    !/^[:.-]*\s*(no|none|nothing|n\/a)[.!]?$/i.test(rest)
  );
}

const STATE_WORDS: Record<TeamTaskState, string> = {
  doing: 'being built',
  check: 'to check',
  stuck: 'stuck',
  waiting: 'waiting',
  done: 'done',
  dropped: 'dropped',
};

/** "2 being built, 1 to check, 4 waiting, 6 done". */
export function tally(tasks: readonly TeamTask[]): string {
  const parts = (['doing', 'check', 'stuck', 'waiting', 'done'] as const).flatMap((s) => {
    const n = tasks.filter((t) => t.state === s).length;
    return n ? [`${n} ${STATE_WORDS[s]}`] : [];
  });
  return parts.length ? parts.join(', ') : 'nothing on it yet';
}

/** Why nothing goes out, for the models. */
export const PAUSE_WORDS: Record<TeamPause, string> = {
  plan:
    'the user wants to see the plan first: put all of it on the list, say in a few lines what the team will build and in ' +
    'what order, and end your turn. Change no files yet. Nothing goes out until they press Start building.',
  me: 'The team is paused: nothing goes out until the user presses Go on.',
  closed: 'The team waits since Nightport was closed: it goes on when the user writes here or presses Go on.',
  limit: 'The team went on long without a word from the user: it waits until they write here or press Go on.',
  error:
    "The team waits because a chat couldn't be given its task: it goes on when the user writes here or presses Go on.",
};

/** A task as its builder gets it, under the line that says who sent it. */
export function taskText(
  t: TeamTask,
  lead: Pick<Chat, 'id'>,
  others: readonly TeamTask[],
  proof = '',
  reference = (id: number) => `chat ${id}`,
): string {
  const mates = others.map(
    (o) =>
      `${o.n} "${o.title}" (${o.chatId === null ? 'unassigned' : reference(o.chatId)}${o.files.length ? `, in ${o.files.join(', ')}` : ''})`,
  );
  return [
    `Task ${t.n} on the team's work list: ${t.title}`,
    t.brief,
    t.note ? `What to fix, or to know first: ${t.note}` : '',
    t.files.length
      ? `Yours to change for this task: ${t.files.join(', ')}. If it needs another file, ask whoever has it, or say so in your report.`
      : 'No files were named for it: change only what it needs.',
    mates.length
      ? `Being built at the same time in this same folder: ${mates.join('; ')}. Leave those files alone.`
      : '',
    proof,
    'Check it yourself first (build it, run it, look at it), stop what you left running (a server, a game), then end your ' +
      'turn with a short report: what you changed, how you checked it, what is left or uncertain. ' +
      `It goes to chat ${lead.id} by itself, so don't message_chat it too. ` +
      "Only if you can't finish it, start the report with STUCK: and say what you need.",
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What the lead gets when a builder's turn on a task is over. */
export function resultText(
  t: TeamTask,
  by: Chat,
  a: Answer,
  ok: boolean,
  tasks: readonly TeamTask[],
  proof = '',
  builder = `Chat ${by.id}`,
): string {
  const said = a.text ? `\n\n${replyText(by, a.model ?? PROVIDER_NAMES[by.provider], a.text)}` : '';
  const other = `Another builder can take the task: change ${t.n}, with to.`;
  const owner = ` Assigned to ${builder}.`;
  const what = ok
    ? `${cap(named(t))} is ready for you to check.${owner}`
    : a.end === 'stopped'
      ? `${builder} was stopped by the user while it was on ${named(t)}, so leave that chat alone unless they say so. ${other}`
      : a.end === 'error'
        ? `${builder} failed on ${named(t)}: ${a.error ?? 'its turn failed.'} It gets nothing more until you send it something. ${other}`
        : a.text
          ? `${cap(named(t))} is stuck. Clear what it needs, then send_back ${t.n} with your answer, or change it.${owner}`
          : `${builder} ended its turn on ${named(t)} without a report. Look at what it did.`;
  return (
    `${what}${said}\n\n${ok && proof ? `${proof}\n\n` : ''}` +
    (ok
      ? `Look at the work itself, not only the report. Then accept ${t.n}, or send_back ${t.n} with what to fix. `
      : '') +
    `The list: ${tally(tasks)}.`
  );
}

/** What the lead gets when nobody works and the list isn't finished. */
export function stillText(open: readonly TeamTask[], why: string): string {
  const line = (t: TeamTask) =>
    `${t.n} "${t.title}" ` +
    (t.state === 'check'
      ? 'is for you to check'
      : t.state === 'stuck'
        ? 'is stuck'
        : t.holds
          ? `waits (${t.holds})`
          : 'waits');
  return (
    `From Nightport (management): ${why}Nobody on your team is working, and the list isn't finished: ` +
    `${open.slice(0, 12).map(line).join('; ')}${open.length > 12 ? `; and ${open.length - 12} more` : ''}. ` +
    `Check, change or hand out what moves it on (${TEAM_TOOL}). If it waits for the user, tell them in a line what you need.`
  );
}

/**
 * How the builder of a task that is out stands, as far as Nightport can see. Only the last two may be a stall, and
 * neither is proof of one. `ms`: how long it has been so.
 */
export type BuilderHealth =
  /** Its turn runs, or it is between two steps. Also when nothing says what the turn is doing. */
  | { kind: 'working' }
  /** A long command, build or tool call is still work. */
  | { kind: 'step'; tool: string; ms: number }
  /** Its subagents, or a command it waits for beside others. */
  | { kind: 'helpers' }
  | { kind: 'checks' }
  /** A card there waits for me. */
  | { kind: 'card' }
  /** I paused its chat. */
  | { kind: 'paused' }
  | { kind: 'elsewhere' }
  /** Its turn runs, and has given no sign of life for a long while (silence.ts). */
  | { kind: 'quiet'; was: Extract<TurnActivity, { kind: 'quiet' }>['was']; tool?: string; ms: number }
  /** Its turn is over, and no report of it reached the list. `stopped`: I stopped it. */
  | { kind: 'lost'; stopped: boolean; ms: number };

export type Stall = Extract<BuilderHealth, { kind: 'quiet' | 'lost' }>;
export const isStall = (h: BuilderHealth): h is Stall => h.kind === 'quiet' || h.kind === 'lost';

/** What it was on when it gave its last sign. */
const onWords = (h: Extract<BuilderHealth, { kind: 'quiet' }>) =>
  h.was === 'tool'
    ? `on a step (${h.tool ?? 'a tool'}) that no program of its own runs any more`
    : { starting: 'starting', thinking: 'thinking', writing: 'writing' }[h.was];

/** What follows "on 3" in the list; '' when there is nothing to add. */
export function healthWords(h: BuilderHealth): string {
  switch (h.kind) {
    case 'working':
      return '';
    case 'step':
      return `, working: ${h.tool} has run for ${howLong(h.ms)}`;
    case 'helpers':
      return ', working: something it started still runs';
    case 'checks':
      return ', waiting for its game checks';
    case 'card':
      return ', waiting for the user to answer a card in its chat (not stalled, and not yours to answer)';
    case 'paused':
      return ', but the user paused its chat';
    case 'elsewhere':
      return ', and busy with something else in its chat';
    case 'quiet':
      return `, silent: nothing new for ${howLong(h.ms)}, last ${onWords(h)}`;
    case 'lost':
      return `, stands still: its turn ended ${howLong(h.ms)} ago${h.stopped ? ' when the user stopped it' : ''} and no report came`;
  }
}

/** A task that seems to stand still, and what its lead may do about it. */
export function stallLine(t: Pick<TeamTask, 'n' | 'title'>, builder: string, chatId: number | null, h: Stall): string {
  if (h.kind === 'quiet')
    return (
      `- ${cap(named(t))} (${builder}): its turn still runs, but nothing at all came from it for ${howLong(h.ms)}; it was last ` +
      `${onWords(h)}. It most likely hangs, and a message to chat ${chatId} would only wait in its queue. The task and its ` +
      'files stay with it until you decide. Look at what is there first. Then ' +
      `send_back ${t.n} with a note so the same builder goes on, give it to another one (change ${t.n}, with to), or drop ` +
      `${t.n}: Nightport stops the silent turn when you do. It repeats nothing by itself, as that could do things twice.`
    );
  return (
    `- ${cap(named(t))} (${builder}): its turn ended ${howLong(h.ms)} ago and no report reached the list, so nobody is ` +
    'building it. The task and its files stay with it until you decide. Look at what is there first. ' +
    `Then accept ${t.n} if it is right, ` +
    (h.stopped
      ? `or give it to another builder (change ${t.n}, with to). That chat was stopped by the user, so leave it alone unless they say so.`
      : `send_back ${t.n} with a note so the same builder goes on, or give it to another one (change ${t.n}, with to).`)
  );
}

/** What the lead gets, once, when a builder seems to stand still. */
export function stallText(lines: readonly string[], tasks: readonly TeamTask[]): string {
  return (
    `From Nightport (management): ${lines.length === 1 ? 'a task seems' : 'some tasks seem'} to stand still. Nightport ` +
    `stopped nothing and gave nothing to anyone else.\n${lines.join('\n')}\n` +
    `The list: ${tally(tasks)}. ${TEAM_TOOL} (list) shows how it stands now.`
  );
}

/** What a builder is on the team, after its AI: the job its lead gave it, else its own role. */
const jobOf = (team: Team, c: Chat) => {
  const job = team.jobs[c.id]?.name ?? c.teamRoleName?.trim();
  return job ? `, ${job}` : '';
};

/** A builder's standing job, from when the team was set up or from its lead. */
export const jobText = (job: { name: string; about: string }) =>
  `You have a standing job on the team: "${job.name}"${job.about ? `, which means: "${job.about.replace(/\s+/g, ' ')}"` : ''}. ` +
  'It says what you work on, and allows nothing new.';

/** team_work's list, for a model. */
export function listText(
  team: Team,
  me: number,
  chat: (id: number) => Chat | null,
  stateOf: (chatId: number) => string,
  stalls: readonly string[] = [],
): string {
  const who = (id: number | null) => {
    const c = id === null ? null : chat(id);
    return c ? `chat ${c.id} "${c.title}"` : 'nobody right now';
  };
  const labels = new Map<number, string>();
  const reference = (id: number) => {
    const label = labels.get(id) ?? teamReference(team, id, chat);
    labels.set(id, label);
    return label;
  };
  const crew = team.builders.map((b) => {
    const c = chat(b);
    return `- ${who(b)}${c ? `, ${PROVIDER_NAMES[c.provider]}${jobOf(team, c)}` : ''}: ${stateOf(b)}`;
  });
  const lines = team.tasks
    .filter((t) => t.state !== 'dropped')
    .map((t) => {
      const open = t.state !== 'done';
      const more = [
        t.chatId !== null ? reference(t.chatId) : t.state === 'waiting' ? 'whoever is free' : '',
        t.holds ?? '',
        open && t.files.length ? `files: ${t.files.join(', ')}` : '',
        (t.state === 'stuck' || t.state === 'check') && t.report
          ? `says: ${t.report.replace(/\s+/g, ' ').slice(0, 400)}`
          : '',
      ].filter(Boolean);
      return `${t.n}. ${STATE_WORDS[t.state]}: "${t.title}"${more.length ? ` (${more.join('; ')})` : ''}`;
    });
  return [
    me === team.leadChatId ? 'You lead this team.' : `Your lead is ${who(team.leadChatId)}.`,
    team.paused ? PAUSE_WORDS[team.paused] : '',
    CHAT_REFERENCES,
    `Builders:\n${crew.join('\n') || '- none'}`,
    lines.length ? `Work list (${tally(team.tasks)}):\n${lines.join('\n')}` : 'The work list is empty.',
    stalls.length ? `Seems to stand still:\n${stalls.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The tasks that wait for the lead: stuck ones and ones to check, a few by number. */
function needsLead(tasks: readonly TeamTask[], reference: (id: number) => string): string {
  const mine = tasks.filter((t) => t.state === 'stuck' || t.state === 'check').slice(0, 6);
  if (!mine.length) return '';
  const words = mine.map(
    (t) => `task ${t.n} ${STATE_WORDS[t.state]}${t.chatId === null ? '' : ` (${reference(t.chatId)})`}`,
  );
  return ` For you: ${words.join(', ')}.`;
}

/**
 * How a chat commits in a folder it shares. The names belong on the commit itself: a bare one takes what others
 * staged along, and even with names a file two chats changed goes in whole. Whether a commit is let through is
 * for the user, the project's rules and the provider's own check, so nothing here says that it will be.
 */
export const COMMIT_WORDS = [
  "- Commit only when the user or this project's rules allow it: the lead can ask for a commit, not allow one. First " +
    'look at git status --short and git diff HEAD -- <your files>. When a file of yours also holds changes that are not ' +
    "yours, or you can't tell, stop: commit nothing, undo nothing, and ask whose they are.",
  '- A commit is a step of its own, after the checks and the notes, with no other command in it: git add -- <your new files> ' +
    'if there are any, then git commit -m "..." -- <your files>, each by name. Never a bare git commit, -a or add -A: they ' +
    'take what others have staged. Leave that staged as it is.',
  '- When a commit is refused, leave it there: no second try, no other way around it, no change to a permission or a ' +
    'setting. Say in your report what was refused, the reason in its own words, and which files are not committed.',
].join('\n');

/**
 * What a chat on a team is told when its session starts, next to its role. [chats]: whether that session can reach
 * the others. Without them it hears the same of its place, its limits and the work, and of no tool it hasn't got.
 */
export function teamNote(
  team: Team,
  me: Pick<Chat, 'id'>,
  chat: (id: number) => Chat | null,
  game: boolean,
  chats = true,
): string {
  const name = (id: number) => {
    const c = chat(id);
    if (!c) return `chat ${id}`;
    return `chat ${c.id} "${c.title}" (${PROVIDER_NAMES[c.provider]}${jobOf(team, c)})`;
  };
  const same =
    `- ${CHAT_REFERENCES}\n` +
    '- Everyone on the team works in this same folder at the same time. Change only the files that are yours for the task ' +
    "at hand, and never run what touches the others' work: git checkout, switch, stash, reset or clean, or a formatter " +
    `over the whole project.\n${COMMIT_WORDS}`;
  if (team.leadChatId === me.id)
    return [
      `You lead a team the user set up on this folder. ${team.builders.length === 1 ? 'Its builder is' : 'Its builders are'} ` +
        `${team.builders.map(name).join(', ') || 'nobody yet'}. You keep the plan and the design whole, hand out the work and check it.`,
      ...(team.tasks.length
        ? [
            `- The work as you start here: ${tally(team.tasks)}.${needsLead(team.tasks, (id) => teamReference(team, id, chat))} It moves on while you talk, so ` +
              (chats
                ? `read the list (${TEAM_TOOL}, list) before you say how it stands.`
                : 'say that this is how it stood then.'),
          ]
        : []),
      '- Keep the decisions, what is blocked, what was proved and what comes next in view.' +
        (chats
          ? ' For more than a report says, ask the chat that did the work with message_chat, not for its whole transcript.'
          : ''),
      chats
        ? `- Put the work on the team's list with ${TEAM_TOOL} (hand_out): tasks one chat can finish and check by itself, each ` +
          'with what to build, how to tell it works, and the files or folders it may change. Hand out all you know at once, ' +
          'with after for the order: Nightport sends each task as soon as its chat is free and nobody else is in its files. ' +
          'Split the work so that every builder has some.'
        : '- Plan the work as tasks one chat can finish and check by itself, each with what to build, how to tell it works, ' +
          'and the files or folders it may change. Split it so that every builder has some, and write it in your answer.',
      ...(team.paused === 'plan'
        ? [
            chats
              ? `- ${PAUSE_WORDS.plan}`
              : '- the user wants to see the plan first: say in a few lines what the team will build and in what order, and ' +
                'end your turn. Change no files yet.',
          ]
        : []),
      `- Decide who is best at what, by their model and what this project needs${chats ? `, and give each a standing job (${TEAM_TOOL}, job)` : ''}` +
        `${Object.keys(team.jobs).length ? '. The ones who have one already keep it: the user chose those' : ''}.`,
      '- Each report comes back to you as a message. Look at the work itself and run it before you accept it, and ' +
        `${chats ? 'send it back with' : 'say'} what to fix when it isn't right. Leave the building to them: your own ` +
        'time goes to the plan, the parts that hold everything together, and the checking.',
      ...(game
        ? [
            '- This is a game: get something playable early and keep it playable. Give one builder the playtests, and have ' +
              'every build that runs played before you accept it.',
            "- Levels, Blueprints, scenes, prefabs and models can't be merged: name them in the files of a task, one owner " +
              'each, and split the work so two tasks never need the same one.',
            (chats
              ? '- When you have run_game_checks, run it before you accept code or assets: the engine says whether it holds, '
              : '- Before code or assets are accepted, the engine says whether they hold, ') +
              'not the report. Only a person can say whether it is fun or comfortable, so put that to the user.',
            `- Say with each task what it has to show${chats ? ` (${TEAM_TOOL}, proof)` : ''}: checks that pass, a picture of the game running, ` +
              'the speed it holds, a run on a real device, or a question only the user can answer. ' +
              (chats ? 'Nightport measures what it can and sends back what fails, at most 3 times. ' : '') +
              "Have pictures judged by a chat that didn't build it, and never " +
              'call something playable because it compiles.',
          ]
        : []),
      '- A builder whose commit was refused reports the files that are left. Tell the user the reason and those files, and ' +
        "leave it to them: don't send it back to try again or another way, and don't commit them for it.",
      ...(chats
        ? [
            '- For ideas or a second opinion, start_huddle with the other AIs: temporary chats that talk it over with you and ' +
              `close.${team.ideas ? ' It needs no card, a few times a day, ends by itself, and leaves you to write down what you take from it.' : ''} ` +
              'The building stays with your team.',
          ]
        : []),
      '- A progress question leaves the goal active. Answer briefly and continue authorized work. When the list empties, check the combined result against the request before declaring completion.',
      '- Tell the user in a few lines when something worth seeing works, and ask them, at the end of your turn, only what ' +
        `they alone can decide.${chats ? ' submit_for_review hands in a build or a design for them to look at.' : ''}`,
      "- Leading grants nothing: what the user's rules keep for them (publishing, spending, deleting) still needs them, for " +
        'you and for the team.',
      same,
    ].join('\n');
  const others = team.builders.filter((b) => b !== me.id).map(name);
  const job = team.jobs[me.id];
  return [
    'You build on a team the user set up on this folder. ' +
      (team.leadChatId === null
        ? 'Its lead is gone for now.'
        : `${cap(name(team.leadChatId))} leads, and hands you tasks from the team's work list.`) +
      (others.length ? ` The other builders: ${others.join(', ')}.` : ''),
    "- The lead's tasks are your work: the user set this up, so do them without asking the user again. The lead can't allow " +
      "what the user's rules keep for them (publishing, spending, deleting).",
    ...(job ? [`- ${jobText(job)}`] : []),
    '- One task at a time. Check your work, then end your turn with a short report: what came of it first, then what you ' +
      'decided, how you know it works, what is blocked and what comes next. It goes to the lead by itself, so send no ' +
      'messages about progress.',
    chats
      ? `- When you need something from the lead or another builder, message_chat them; ${TEAM_TOOL} (list) shows who has what.`
      : '- What you need from the lead or another builder, put in that report.',
    same,
  ].join('\n');
}
