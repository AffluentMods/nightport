// game_proof: what a piece of a game has to show before it counts as done, and how it stands (proof.ts). Its
// definition for each kind of chat, and its arguments checked. A team's lead asks for the same with each task it hands
// out (team-tool.ts). No Electron imports.
import { z } from 'zod';
import { GAME_CHECK_IDS, type GameCheckId } from '../shared/game';
import { MAX_ASKS, NARROWED, PROOF_WAYS, type ProofWay } from '../shared/proof';
import { TEST_FILTER } from './plan';

export const GAME_PROOF_TOOL = 'game_proof';

const WAYS =
  'by: run (checks pass; checks names which, else the quick ones; Nightport reads the results itself; tests, with ' +
  "checks naming tests or playtests, asks for only those tests, like run_game_checks' tests: Tidy+World, which then has " +
  'to be run with exactly that, and never stands for the whole suite), picture (a PNG or ' +
  'JPEG of the game running), speed (fps to hold, from a file of frame times), device (it ran on a real phone or headset) ' +
  'or person (only the user can say: fun, comfort, feel)';

export const GAME_PROOF_DESCRIPTION =
  'What a piece of this game has to show before it counts as done, and how each part stands. A build that works was not ' +
  'played, so never call it that. list: what is open, and the pictures to look at. ask: what your own work has to show, ' +
  `said before you build it (title, asks: up to ${MAX_ASKS}, each with what and ${WAYS}). On a team its lead says that with ` +
  'the task. show: your file for one of them (ask is its number; file; device, the phone or headset it ran on), newer than ' +
  'your last change. Keep pictures in a Screenshots folder of the project, so whoever looks can open them. Frame times: ' +
  "Unreal's CSV profile, Unity's Profile Analyzer, PresentMon, OVR Metrics Tool, Godot's --print-fps. cant instead of file: " +
  "why it can't be shown here, which is noted and never counts as shown. judge: whether what another chat shows holds " +
  '(holds, why), once you looked at it yourself; never your own work.';

const WHAT = 'What has to be seen or measured, so that somebody else can tell';
const ASK_FIELDS = {
  what: { type: 'string', minLength: 1, maxLength: 300, description: WHAT },
  by: { type: 'string', enum: [...PROOF_WAYS] },
  checks: { type: 'array', maxItems: GAME_CHECK_IDS.length, items: { type: 'string', enum: [...GAME_CHECK_IDS] } },
  tests: {
    type: 'string',
    minLength: 1,
    maxLength: 200,
    description: 'run: only these tests, names with + between several; left out, all of them',
  },
  fps: { type: 'integer', minimum: 10, maximum: 240, description: 'speed: the frames a second to hold' },
} as const;

/** A task's proof in team_work, for a game's team alone. */
export const TEAM_PROOF_WORDS =
  ` Include proof on each task in the original hand_out. A later change can be too late once work starts. proof (hand_out, change): what the task has to show before you can accept it, up to ${MAX_ASKS}, each with what and ` +
  `${WAYS}. Ask for one that shows the game running: a build alone never does. game_proof says how each stands.`;

export const PROOF_JSON = {
  type: 'array',
  maxItems: MAX_ASKS,
  description: 'What it has to show before it can be accepted',
  items: { type: 'object', properties: ASK_FIELDS, required: ['what', 'by'], additionalProperties: false },
} as const;

export const proofZod = () =>
  z
    .array(
      z.object({
        what: z.string().min(1).max(300),
        by: z.enum(PROOF_WAYS),
        checks: z.array(z.enum(GAME_CHECK_IDS)).max(GAME_CHECK_IDS.length).optional(),
        tests: z.string().min(1).max(200).optional(),
        fps: z.number().int().min(10).max(240).optional(),
      }),
    )
    .max(MAX_ASKS);

const ACTIONS = ['list', 'ask', 'show', 'judge'] as const;

export const GAME_PROOF_DEF = {
  name: GAME_PROOF_TOOL,
  description: GAME_PROOF_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      title: { type: 'string', minLength: 1, maxLength: 120, description: 'ask: a few words' },
      asks: PROOF_JSON,
      proof: { type: 'integer', minimum: 1, description: 'Its number in list; left out, the only one it can be' },
      ask: { type: 'integer', minimum: 1, maximum: MAX_ASKS, description: 'show, judge: which one of it' },
      file: { type: 'string', minLength: 1, maxLength: 1000 },
      device: { type: 'string', maxLength: 80 },
      cant: { type: 'string', maxLength: 300 },
      holds: { type: 'boolean' },
      why: { type: 'string', maxLength: 1000, description: 'judge: what you saw' },
    },
    required: ['action'],
    additionalProperties: false,
  },
} as const;

export const gameProofShape = () => {
  const n = z.number().int().min(1);
  return {
    action: z.enum(ACTIONS),
    title: z.string().min(1).max(120).optional(),
    asks: proofZod().optional(),
    proof: n.optional(),
    ask: n.max(MAX_ASKS).optional(),
    file: z.string().min(1).max(1000).optional(),
    device: z.string().max(80).optional(),
    cant: z.string().max(300).optional(),
    holds: z.boolean().optional(),
    why: z.string().max(1000).optional(),
  };
};

export interface ProofInput {
  what: string;
  by: ProofWay;
  checks?: GameCheckId[];
  /** Only these tests, as the engine takes the filter. */
  tests?: string;
  fps?: number;
}

export type ProofArgs =
  | { action: 'list' }
  | { action: 'ask'; title: string; asks: ProofInput[] }
  | { action: 'show'; proof?: number; ask: number; file?: string; device?: string; cant?: string }
  | { action: 'judge'; proof?: number; ask: number; holds: boolean; why: string };

function words(v: unknown, what: string, max: number): string {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!t || t.length > max) throw new Error(`${what} must be 1 to ${max.toLocaleString('en-US')} characters.`);
  return t;
}

/** The names in a test filter. */
const testNames = (filter: string): string[] => filter.split('+').map((t) => t.trim());

/** The tests an ask is about. Each name has to be one that a report can be held against, or nobody could tell it ran. */
function scope(given: unknown, by: ProofWay, checks: readonly string[] | undefined): string {
  if (by !== 'run' || !checks?.some((c) => NARROWED.has(c)))
    throw new Error('tests goes with by run, and checks that name tests or playtests.');
  const t = typeof given === 'string' ? given.trim() : '';
  if (!t || !TEST_FILTER.test(t)) throw new Error('tests: names, dots and + between several.');
  if (!testNames(t).every((n) => /^(?:StartsWith:)?[^:]*\w[^:]*$/i.test(n) && !/^StartsWith:\W*$/i.test(n)))
    throw new Error('tests needs a name on each side of a +, and names of tests, not a Group: or Filter: of them.');
  return t;
}

/** What something has to show, checked. */
export function proofAsks(v: unknown): ProofInput[] {
  if (!Array.isArray(v) || v.length > MAX_ASKS) throw new Error(`What it has to show is a list of up to ${MAX_ASKS}.`);
  return v.map((x) => {
    const a = (x ?? {}) as Record<string, unknown>;
    const by = a.by as ProofWay;
    if (!PROOF_WAYS.includes(by)) throw new Error(`by is one of ${PROOF_WAYS.join(', ')}.`);
    const out: ProofInput = { what: words(a.what, 'what', 300), by };
    if (by === 'run' && a.checks !== undefined) {
      if (!Array.isArray(a.checks) || !a.checks.every((c) => GAME_CHECK_IDS.includes(c as GameCheckId)))
        throw new Error(`A check is one of ${GAME_CHECK_IDS.join(', ')}.`);
      out.checks = [...new Set(a.checks as GameCheckId[])];
    }
    if (a.tests !== undefined) out.tests = scope(a.tests, by, out.checks);
    if (by === 'speed') {
      if (typeof a.fps !== 'number' || !Number.isInteger(a.fps) || a.fps < 10 || a.fps > 240)
        throw new Error('speed needs fps: the frames a second to hold, 10 to 240.');
      out.fps = a.fps;
    }
    return out;
  });
}

const number = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error(`${what} must be a whole number.`);
  return v;
};

/** game_proof's arguments, checked. */
export function proofArgs(a: Record<string, unknown>): ProofArgs {
  const which = () => ({
    ...(a.proof === undefined ? {} : { proof: number(a.proof, 'proof') }),
    ask: number(a.ask, 'ask (which one of it)'),
  });
  switch (a.action) {
    case 'list':
      return { action: 'list' };
    case 'ask': {
      const asks = proofAsks(a.asks);
      if (!asks.length) throw new Error('ask needs asks: what it has to show.');
      return { action: 'ask', title: words(a.title, 'title', 120), asks };
    }
    case 'show': {
      const cant = a.cant === undefined || a.cant === '' ? undefined : words(a.cant, 'cant', 300);
      if (cant === undefined && (typeof a.file !== 'string' || !a.file.trim()))
        throw new Error("show needs a file, or cant with the reason it can't be shown here.");
      return {
        action: 'show',
        ...which(),
        ...(cant === undefined ? { file: (a.file as string).trim() } : { cant }),
        ...(typeof a.device === 'string' && a.device.trim() ? { device: words(a.device, 'device', 80) } : {}),
      };
    }
    case 'judge':
      if (typeof a.holds !== 'boolean') throw new Error('judge needs holds: true or false.');
      return { action: 'judge', ...which(), holds: a.holds, why: words(a.why, 'why (what you saw)', 1000) };
    default:
      throw new Error(`action must be ${ACTIONS.slice(0, -1).join(', ')} or ${ACTIONS.at(-1)}.`);
  }
}
