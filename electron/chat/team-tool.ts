// team_work: the one tool a team's chats get (teams.ts). The lead writes the work list with it; a builder
// only reads it. Its definition for each kind of chat, and its arguments checked. No Electron imports.
import { z } from 'zod';
import { PROOF_JSON, proofAsks, type ProofInput, proofZod, TEAM_PROOF_WORDS } from '../games/proof-tool';

export const TEAM_TOOL = 'team_work';

export const TEAM_TOOL_DESCRIPTION =
  "Your team's work list. action list: every task, who has it and where it stands (for everyone on the team). The rest " +
  'is for the lead. Only assign to builder IDs returned by list, not every chat with a project role. If rejected, ' +
  'check list and correct the reported problem before retrying. hand_out: put tasks on the list, several at once if you can; each has a title, a brief (what to ' +
  'build and how to tell it works), files (the files and folders it may change: two tasks that share one never run at ' +
  "the same time), to (a builder's chat id; left out, it goes to whoever is free first) and after (numbers of tasks " +
  'you must accept first). Numbers count on from the last task, 1 for the first one ever, so tasks in one call can come ' +
  "after each other. Nightport sends each task as soon as it can go, and the builder's report comes back to you as a " +
  "message: don't poll. accept: you checked it and it is right. send_back: it goes back to its builder with your note " +
  'on what to fix. change: edit one that has not gone out, or give a stuck one to someone else (title, brief, to, ' +
  'files, after). drop: take one off the list. job: give a builder a standing job (to, name, about), such as Level art ' +
  'or Playtester.';

const ACTIONS = ['list', 'hand_out', 'accept', 'send_back', 'change', 'drop', 'job'] as const;

const TASK_FIELDS = {
  title: { type: 'string', minLength: 1, maxLength: 120, description: 'A few words' },
  brief: { type: 'string', minLength: 1, maxLength: 8000, description: 'What to build, and how to tell it works' },
  to: { type: 'integer', minimum: 1, description: "A builder's chat id" },
  files: {
    type: 'array',
    maxItems: 40,
    items: { type: 'string', minLength: 1, maxLength: 300 },
    description: 'Files and folders it may change, from the project folder',
  },
  after: { type: 'array', maxItems: 20, items: { type: 'integer', minimum: 1 }, description: 'Tasks to accept first' },
} as const;

/** The tool for Codex and Gemini chats, over the pipe (JSON Schema). */
export const TEAM_TOOL_DEF = {
  name: TEAM_TOOL,
  description: TEAM_TOOL_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      tasks: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        description: 'hand_out: the new tasks',
        items: { type: 'object', properties: TASK_FIELDS, required: ['title', 'brief'], additionalProperties: false },
      },
      task: { type: 'integer', minimum: 1, description: 'accept, send_back, change, drop: the task number' },
      note: { type: 'string', minLength: 1, maxLength: 4000, description: 'send_back: what to fix' },
      ...TASK_FIELDS,
      name: { type: 'string', minLength: 1, maxLength: 40, description: 'job: its name' },
      about: { type: 'string', maxLength: 600, description: 'job: what it covers' },
    },
    required: ['action'],
    additionalProperties: false,
  },
} as const;

/** In a game each task can say what it has to show (electron/games/proof.ts). No other team is offered that. */
export const TEAM_GAME_DESCRIPTION = TEAM_TOOL_DESCRIPTION + TEAM_PROOF_WORDS;
const GAME_FIELDS = { ...TASK_FIELDS, proof: PROOF_JSON };
export const TEAM_GAME_DEF = {
  name: TEAM_TOOL,
  description: TEAM_GAME_DESCRIPTION,
  inputSchema: {
    ...TEAM_TOOL_DEF.inputSchema,
    properties: {
      ...TEAM_TOOL_DEF.inputSchema.properties,
      tasks: {
        ...TEAM_TOOL_DEF.inputSchema.properties.tasks,
        items: { ...TEAM_TOOL_DEF.inputSchema.properties.tasks.items, properties: GAME_FIELDS },
      },
      proof: PROOF_JSON,
    },
  },
} as const;

/** The same for Claude chats. */
export function teamZodShape(game = false) {
  const n = z.number().int().min(1);
  const task = {
    title: z.string().min(1).max(120),
    brief: z.string().min(1).max(8000),
    to: n.optional(),
    files: z.array(z.string().min(1).max(300)).max(40).optional(),
    after: z.array(n).max(20).optional(),
    ...(game ? { proof: proofZod().optional() } : {}),
  };
  return {
    action: z.enum(ACTIONS),
    tasks: z.array(z.object(task)).min(1).max(20).optional(),
    task: n.optional(),
    note: z.string().min(1).max(4000).optional(),
    title: task.title.optional(),
    brief: task.brief.optional(),
    to: task.to,
    files: task.files,
    after: task.after,
    ...(game ? { proof: proofZod().optional() } : {}),
    name: z.string().min(1).max(40).optional(),
    about: z.string().max(600).optional(),
  };
}

export interface TaskInput {
  title: string;
  brief: string;
  /** A builder's chat id, or null for whoever is free first. */
  to: number | null;
  files: string[];
  after: number[];
  /** In a game: what it has to show. Left out when nothing was said about it. */
  proof?: ProofInput[];
}

export type TeamArgs =
  | { action: 'list' }
  | { action: 'hand_out'; tasks: TaskInput[] }
  | { action: 'accept' | 'drop'; task: number }
  | { action: 'send_back'; task: number; note: string }
  | { action: 'change'; task: number; change: Partial<TaskInput> }
  | { action: 'job'; to: number; name: string; about: string };

function words(v: unknown, what: string, max: number): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t || t.length > max) throw new Error(`${what} must be 1 to ${max.toLocaleString('en-US')} characters.`);
  return t;
}

function listOf<T>(v: unknown, what: string, max: number, each: (x: unknown) => T): T[] {
  if (!Array.isArray(v) || v.length > max) throw new Error(`${what} must be a list of up to ${max}.`);
  return [...new Set(v.map(each))];
}

function number(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error(`${what} must be a whole number.`);
  return v;
}

/** The fields of a task that are there, checked. */
function taskFields(a: Record<string, unknown>): Partial<TaskInput> {
  return {
    ...(a.title === undefined ? {} : { title: words(a.title, 'title', 120).replace(/\s+/g, ' ') }),
    ...(a.brief === undefined ? {} : { brief: words(a.brief, 'brief', 8000) }),
    ...(a.to === undefined ? {} : { to: number(a.to, "to (a builder's chat id)") }),
    ...(a.files === undefined
      ? {}
      : { files: listOf(a.files, 'files', 40, (f) => cleanFile(words(f, 'Each file', 300))) }),
    ...(a.after === undefined ? {} : { after: listOf(a.after, 'after', 20, (n) => number(n, 'Each task in after')) }),
    ...(a.proof === undefined ? {} : { proof: proofAsks(a.proof) }),
  };
}

/** team_work's arguments, checked. */
export function teamArgs(a: Record<string, unknown>): TeamArgs {
  const action = a.action as (typeof ACTIONS)[number];
  switch (action) {
    case 'list':
      return { action };
    case 'hand_out': {
      // One task written straight into the call is taken for a list of one.
      const given: unknown = a.tasks === undefined && a.title !== undefined ? [a] : a.tasks;
      if (!Array.isArray(given) || !given.length || given.length > 20)
        throw new Error('hand_out needs tasks: a list of 1 to 20, each with a title and a brief.');
      const tasks = given.map((t) => {
        const f = taskFields((t ?? {}) as Record<string, unknown>);
        if (!f.title || !f.brief) throw new Error('Each task needs a title and a brief.');
        return {
          title: f.title,
          brief: f.brief,
          to: f.to ?? null,
          files: f.files ?? [],
          after: f.after ?? [],
          ...(f.proof?.length ? { proof: f.proof } : {}),
        };
      });
      return { action, tasks };
    }
    case 'accept':
    case 'drop':
      return { action, task: number(a.task, 'task') };
    case 'send_back':
      return { action, task: number(a.task, 'task'), note: words(a.note, 'note (what to fix)', 4000) };
    case 'change': {
      const change = taskFields(a);
      if (!Object.keys(change).length) throw new Error('change needs a new title, brief, to, files, after or proof.');
      return { action, task: number(a.task, 'task'), change };
    }
    case 'job':
      return {
        action,
        to: number(a.to, "to (a builder's chat id)"),
        name: words(a.name, 'name', 40).replace(/\s+/g, ' '),
        about: a.about === undefined || a.about === '' ? '' : words(a.about, 'about', 600),
      };
    default:
      throw new Error(`action must be ${ACTIONS.slice(0, -1).join(', ')} or ${ACTIONS.at(-1)}.`);
  }
}

/** A path as the list keeps it: forward slashes, no "./" in front and no "/**" behind. */
export function cleanFile(file: string): string {
  const f = file
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/(\/\*{1,2})+$/, '')
    .replace(/\/+$/, '');
  return f === '' || f === '*' || f === '**' ? '.' : f;
}

/** The first file two tasks share: the same one, or one inside the other's folder ('.' is all of them). */
export function sharedFile(a: readonly string[], b: readonly string[]): string | null {
  const holds = (dir: string, file: string) => {
    const [d, f] = [dir.toLowerCase(), file.toLowerCase()];
    return d === '.' || f === d || f.startsWith(`${d}/`);
  };
  for (const x of a)
    for (const y of b) {
      if (holds(x, y)) return y;
      if (holds(y, x)) return x;
    }
  return null;
}
