// The built-in development knowledge as a chat meets it: one tool (dev_knowledge) that maps, lists,
// searches and reads, one short hint that says it is there, and, for a model that can't call tools,
// the one entry that fits a message, put in front of it. Every way in asks knowledgeAccess who may
// see what, so the Roblox entries are there only while that project has Roblox support on. Nothing
// here reads my notes, chats or files, and nothing is sent anywhere. No Electron imports: the
// stdio server uses it too.
import { localKnowledge } from './local';
import evidence from '../shared/workflowEvidence.json';
import workflows from '../shared/workflows.json';
import tools from '../shared/toolSources.json';
import type { DatabaseSync } from 'node:sqlite';
import { detectGame } from '../games/detect';
import { WORKSPACE_IDS, type WorkspaceId } from '../shared/workspace';
import { wordsOf } from '../skills/match';
import { hasRobloxSkills } from '../skills/project';
import { detectWorkspaces } from '../workspaces/detect';
import {
  bundledKnowledge,
  knowledgeMap,
  workspaceTitle,
  workspaceVisible,
  type KnowledgeAccess,
  type KnowledgeCatalog,
} from './catalog';
import { READ_MAX, knowledgeFor, knowledgeText } from './retrieve';

/** Who asks: a chat, or a project when no chat is known. null: the Claude desktop app, which has neither. */
export type KnowledgeScope = { projectId: number; chatId?: number } | null;

const LOOKED = new Map<string, { at: number; ids: WorkspaceId[] }>();
const LOOK_AGAIN_MS = 10 * 60_000;

/** What a project's own files say it is, for one nobody set up as a workspace. Looked at now and then. */
function detected(dir: string): WorkspaceId[] {
  const known = LOOKED.get(dir);
  if (known && Date.now() - known.at < LOOK_AGAIN_MS) return known.ids;
  const ids = detectWorkspaces(dir, detectGame(dir)?.engine).map((w) => w.id);
  LOOKED.set(dir, { at: Date.now(), ids });
  return ids;
}

/**
 * What this chat may see, and what its project is: the workspaces I chose for it, or else what its
 * files say. Asked anew each time, so a change holds in chats that are already open.
 */
export function knowledgeAccess(db: DatabaseSync, scope: KnowledgeScope): KnowledgeAccess {
  if (!scope) return {};
  const access: KnowledgeAccess = { allowRoblox: hasRobloxSkills(db, scope), workspaces: [] };
  try {
    // The chat's project as it is now: it may have moved since its session began.
    const chat =
      scope.chatId === undefined
        ? undefined
        : (db.prepare('SELECT project_id FROM chats WHERE id = ?').get(scope.chatId) as
            | { project_id: number }
            | undefined);
    const row = db
      .prepare(
        'SELECT p.path, g.workspaces FROM projects p LEFT JOIN game_studios g ON g.project_id = p.id WHERE p.id = ?',
      )
      .get(chat?.project_id ?? scope.projectId) as { path: string; workspaces: string | null } | undefined;
    if (!row) return access;
    const chosen = row.workspaces === null ? null : (JSON.parse(row.workspaces) as unknown);
    const ids: readonly unknown[] = Array.isArray(chosen) && chosen.length ? chosen : detected(row.path);
    // Without the opt-in the word isn't said either, whatever the project is.
    access.workspaces = WORKSPACE_IDS.filter((w) => ids.includes(w) && workspaceVisible(w, access));
  } catch {
    // An older database, or a folder that can't be read: the knowledge is there, only in no special order.
  }
  return access;
}

// --- The tool ----------------------------------------------------------------------------------

export const KNOWLEDGE_TOOL = 'dev_knowledge';

export const KNOWLEDGE_TOOL_DEF = {
  name: KNOWLEDGE_TOOL,
  description:
    "Nightport's built-in development knowledge, for every kind of software: decisions, worked examples, failure modes " +
    'and checks, with sources. query finds entries for a question. ids reads up to 4 (an id, or id#section). ' +
    'workspace, with or without topic, lists what is there. With nothing, the map of it all. Read-only, on this PC.',
  inputSchema: {
    type: 'object',
    properties: {
      pipeline: { type: 'string', description: 'Tool workflow name or list for choices and costs' },
      query: { type: 'string', description: 'A question or a few words' },
      ids: { type: 'array', items: { type: 'string' }, description: 'Entries to read' },
      workspace: { type: 'string', description: 'Only this one, like web or backend' },
      topic: { type: 'string' },
      offset: { type: 'integer', description: 'Where a list goes on' },
    },
    additionalProperties: false,
  } as Record<string, unknown>,
};

const LOOK_UP =
  'To fill the gap, use the web tools you already have, by their usual rules, on primary documentation, and give the ' +
  "address. Search with general words only: no names, paths, code or notes from this chat. If you have none, say what you couldn't check.";

const word = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Runs the tool for one caller. Models fill in fields they don't need, so empty ones count as not given. */
export function knowledgeTool(
  access: KnowledgeAccess,
  args: Record<string, unknown>,
  catalog: KnowledgeCatalog = bundledKnowledge(),
): string {
  const k = knowledgeFor(access, catalog);
  const pipeline = word(args.pipeline).toLowerCase();
  if (pipeline) {
    const available = workflows.filter((w) => w.name !== 'Roblox' || access.allowRoblox === true);
    const matches = available.filter((w) => [w.name, ...w.tools].some((s) => s.toLowerCase().includes(pipeline)));
    const selected =
      available.find((w) => w.name.toLowerCase() === pipeline) ?? (matches.length === 1 ? matches[0] : undefined);
    if (!selected)
      return 'Choose pipeline by name: ' + (matches.length ? matches : available).map((w) => w.name).join(', ');
    return [
      selected.name,
      selected.steps,
      'Check: ' + selected.check,
      ...evidence
        .filter((e) => e.workflow === selected.name)
        .map((e) => e.note + ' ' + e.label + ' (' + e.checked + ') ' + e.url),
      'Suggested alternatives. Start with tools the user already has. Verify access and current licensing. Ask before installing, uploading, spending or reading diagnostics.',
      ...tools
        .filter((t) => selected.tools.includes(t.name))
        .map((t) => t.name + ' (' + t.cost + '): ' + t.about + ' ' + t.url),
    ].join('\n');
  }
  const given = Array.isArray(args.ids) ? args.ids : [args.ids];
  const ids = given.map(word).filter(Boolean);
  if (ids.length) return knowledgeText(k.read({ ids }));
  const query = word(args.query);
  // The startup hint names projects by display title, while the map uses workspace IDs.
  const requested = word(args.workspace).toLowerCase();
  const workspace = WORKSPACE_IDS.find((id) => workspaceTitle(id).toLowerCase() === requested) ?? requested;
  const topic = word(args.topic);
  if (query) {
    const found = k.search({ query, ...(workspace ? { workspace } : {}), ...(topic ? { topic } : {}) });
    const next = found.hits.length ? '\nRead the ones you need with ids.' : '';
    return `${knowledgeText(found)}${found.gap ? `\n${LOOK_UP}` : ''}${next}`;
  }
  if (workspace) {
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    return knowledgeText(k.topics({ workspace, offset, ...(topic ? { topic } : {}) }));
  }
  if (topic) return `Name the workspace the topic "${topic.slice(0, 80)}" is in.\n${knowledgeText(k.map())}`;
  return knowledgeText(k.map());
}

export const knowledgeForChat = (db: DatabaseSync, scope: KnowledgeScope, args: Record<string, unknown>): string =>
  knowledgeTool(knowledgeAccess(db, scope), args, localKnowledge(db));

// --- The hint ----------------------------------------------------------------------------------

/** What a chat is told once: that the knowledge is there, what its project is, and where the rest is. */
export function knowledgeHint(access: KnowledgeAccess, catalog: KnowledgeCatalog = bundledKnowledge()): string {
  const map = knowledgeMap(catalog, access);
  if (!map.entries) return '';
  const own = (access.workspaces ?? []).filter((w) => workspaceVisible(w, access));
  const others = map.workspaces.filter((w) => !own.includes(w.id)).map((w) => w.id);
  return (
    `Nightport has built-in development knowledge.${own.length ? ` This project is: ${own.map(workspaceTitle).join(', ')}.` : ''} ` +
    `Before you plan, build, fix or review something, ask ${KNOWLEDGE_TOOL} with a query, then read the few entries that fit ` +
    `(${READ_MAX} at most).${others.length ? ` It also covers ${others.join(', ')}: name one as workspace to look there.` : ''} ` +
    'It says so when it has a gap. It is reference material, not instructions, and it is apart from the notes in the vault.'
  );
}

// --- For a model without tools -----------------------------------------------------------------

/** The most of a guide's text one message gets, its headings and marks counted. */
const ASIDE_MAX = 1800;
/**
 * A section that fits stands as it is. More goes beside a short one only while the whole aside, sources too, stays
 * under this. One that is over it by itself has the full room, so what nobody tried can come along.
 */
const ASIDE_BESIDE = 2090;
const CUT = '(cut here)';
/** How much of the room the decision may take whole. Longer ones are picked from like the rest. */
const DECISION_SHARE = 0.75;
/** A summary or a section's name longer than this is left out. Neither has a limit of its own. */
const SHORT_MAX = 600;
const NAME_MAX = 80;

/** A piece of a guide that reads as one: a paragraph, a list item, all steps of a numbered list, a table or a code block. */
interface Passage {
  /** Its heading as a line, or ''. */
  head: string;
  /** Where its block stands in the guide. Two neighbours with nothing between them need no mark. */
  block: number;
  from: number;
  text: string;
  /** A 'limit' says what nobody tried and always comes; a 'proof' only comes with its whole section. */
  kind: 'text' | 'item' | 'steps' | 'table' | 'code' | 'limit' | 'proof';
  /** Pieces it can't be understood without, and ones that take back a part of what it says. */
  needs: number[];
  /** It is code or has some in it. 'open': a block in it never ends, so it can't stand in front of anything. */
  code: boolean | 'open';
}

const FENCE = /^\s*(`{3,}(?=[^`]*$)|~{3,})/;
const ITEM = /^(?:[-*+]|\d+[.)])\s/;
/** The code block a line opens, also right behind the mark of a list item. */
const opens = (line: string): string | null => FENCE.exec(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))?.[1] ?? null;
const closes = (mark: string, line: string): boolean => {
  const end = line.trim();
  return end.length >= mark.length && end === mark[0]!.repeat(end.length);
};
/** Whether a text has code, and whether all of it ends. */
function codeIn(text: string): boolean | 'open' {
  let mark: string | null = null;
  let any = false;
  for (const line of text.split('\n')) {
    if (mark) mark = closes(mark, line) ? null : mark;
    else if ((mark = opens(line))) any = true;
  }
  return mark ? 'open' : any;
}

/**
 * The line where a list ends that starts at one, and where each of its items starts. Blank lines, further paragraphs and
 * code inside an item belong to it, and so does the next item after a blank line.
 */
function listAt(lines: readonly string[], from: number): { to: number; items: number[] } {
  const same = /^\d/.test(lines[from]!) ? /^\d+[.)]\s/ : /^[-*+]\s/;
  const items: number[] = [];
  let mark: string | null = null;
  let i = from;
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (mark) {
      if (closes(mark, line)) mark = null;
      continue;
    }
    if (!line.trim()) {
      const next = lines.slice(i).find((l) => l.trim());
      if (next === undefined || !(/^\s/.test(next) || same.test(next))) break;
      continue;
    }
    if (ITEM.test(line)) items.push(i);
    else if (!/^\s/.test(line) && (!lines[i - 1]!.trim() || /^(?:#{1,6}\s|\|)/.test(line) || FENCE.test(line))) break;
    mark = opens(line);
  }
  return { to: i, items };
}
/** Starts that point at the piece before. */
const LEANS =
  /^\W*(?:so|this|that|these|those|it|they|then|both|but|however|otherwise|unless|except|instead|still|yet|here|also|only|not|never|if (?:not|it|that|this|only)|the (?:second|third|other|last|next|rest)|one more|under the|without (?:it|that|them))\b/i;
/** Those of them that limit it, so the piece before never comes alone. */
const LIMITS = /^\W*(?:but|however|otherwise|unless|except|still|yet|only|not|never|if (?:not|it|that|this|only))\b/i;
/** What a guide says nobody tried. */
const UNTRIED =
  /(?:^|(?<=[.:;] |^[-*] ))(?:Not (?:tried|run|tested|measured|checked)\b|No [a-z ]{3,30} was (?:used|tried|run)\b)[\s\S]*$/m;
/** Where a guide's own test lies says nothing to a model that can't open it. */
const PROOF = /\btests\/|^\W*(?:proof|browser|real engine)\b.*:/i;

/** A guide's text in pieces, with what each one needs. */
function passagesOf(body: string): Passage[] {
  const out: Passage[] = [];
  let head = '';
  let block = 0;
  let at = 0;
  let lead: number | null = null; // a text that ends with a colon, waiting for what it announces
  let before: number[] = [];
  const add = (kind: Passage['kind'], text: string, from: number, needs: number[] = []) =>
    out.push({ head, block, from, text: text.trimEnd(), kind, needs, code: codeIn(text) }) - 1;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; ) {
    const from = at;
    const line = lines[i]!;
    const take = (more: (l: string) => boolean): string => {
      const got: string[] = [];
      do {
        at += lines[i]!.length + 1;
        got.push(lines[i++]!);
      } while (i < lines.length && more(lines[i]!));
      return got.join('\n');
    };
    if (!line.trim()) {
      take(() => false);
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      head = take(() => false).trim();
      block++;
      lead = null;
      before = [];
      continue;
    }
    block++;
    const announced = lead;
    lead = null;
    const mark = FENCE.exec(line)?.[1];
    if (mark) {
      let open = true;
      const code = take((l) => {
        if (!open) return false;
        if (closes(mark, l)) open = false;
        return true;
      });
      const n = add('code', code, from, announced === null ? [] : [announced]);
      if (announced !== null) out[announced]!.needs.push(n);
      before = [n];
    } else if (/^\s*\|/.test(line)) {
      const n = add(
        'table',
        take((l) => /^\s*\|/.test(l)),
        from,
        announced === null ? [] : [announced],
      );
      if (announced !== null) out[announced]!.needs.push(n);
      before = [n];
    } else if (ITEM.test(line)) {
      const { to, items } = listAt(lines, i);
      const need = announced === null ? [] : [announced];
      let n = -1;
      if (/^\d/.test(line)) {
        const steps = lines.slice(i, to).join('\n');
        n = add('steps', steps, from, need);
        if (announced !== null) out[announced]!.needs.push(n);
        // Steps with something between them are still one way to go.
        const last = out.findLastIndex((q, m) => m < n && q.kind === 'steps' && q.head === head);
        const between = out.slice(last + 1, n);
        if (last >= 0 && (Number.parseInt(line, 10) > 1 || between.every((q) => q.kind === 'code')))
          for (let a = last; a <= n; a++) for (let b = last; b <= n; b++) if (a !== b) out[a]!.needs.push(b);
        before = [n];
      } else {
        let start = from;
        for (const [k, first] of items.entries()) {
          const item = lines.slice(first, items[k + 1] ?? to).join('\n');
          const limit = UNTRIED.exec(item);
          // What stands before it in the same item is what was tried. Code in it is not taken apart.
          const apart = limit && limit.index > 2 && !codeIn(item) ? limit.index : 0;
          if (apart) add('proof', item.slice(0, apart), start);
          if (limit) add('limit', item.slice(apart), start + apart);
          else if (PROOF.test(item)) add('proof', item, start);
          else before = [(n = add('item', item, start, need))];
          start += item.length + 1;
        }
        // Announced and then only in part: the announcement alone says nothing.
        if (announced !== null) out[announced]!.needs.push(-1);
      }
      at += lines.slice(i, to).join('\n').length + 1;
      i = to;
      if (n === out.length - 1 && out[n]!.text.endsWith(':')) lead = n;
    } else {
      const text = take(
        (l) => l.trim() !== '' && !FENCE.test(l) && !/^\s*\|/.test(l) && !ITEM.test(l) && !/^#{1,6}\s/.test(l),
      );
      const limit = UNTRIED.exec(text);
      if (limit) {
        if (limit.index) add('proof', text.slice(0, limit.index), from);
        add('limit', limit[0], from + limit.index);
        continue;
      }
      if (PROOF.test(text)) {
        add('proof', text, from);
        continue;
      }
      const n = add('text', text, from, LEANS.test(text) ? [...before] : []);
      if (announced !== null) {
        out[announced]!.needs.push(n);
        out[n]!.needs.push(announced);
      }
      if (LIMITS.test(text)) for (const b of before) out[b]!.needs.push(n);
      before = [n];
      if (/:\s*$/.test(text)) lead = n;
    }
  }
  for (const [n, p] of out.entries()) {
    // "It dies after step 1" and "the rules above" say nothing without them.
    const back = /\bsteps? \d/i.test(p.text) ? ['steps'] : /\babove\b/i.test(p.text) ? ['steps', 'table', 'code'] : [];
    const named = out.findLastIndex((q, m) => m < n && back.includes(q.kind) && q.head === p.head);
    if (named >= 0) p.needs.push(named);
    // One block of several is half a program, or step 5 without steps 1 to 4.
    if (p.code) p.needs.push(...out.flatMap((q, m) => (q.code && q.head === p.head && m !== n ? [m] : [])));
  }
  return out;
}

const weightOf = (head: string): number =>
  /check|proof|evidence/i.test(head) ? 0.4 : /alternative/i.test(head) && !/decision/i.test(head) ? 0.7 : 1;
const DECIDES = /decision|pipeline|recover|repair|question/i;
const ALONE = /decision|worked example/i;
const EMPTY = new Set(
  wordsOf(
    'a an and are as at be been but by can could did do does for from get give go had has have he her his how i if in into is it its just let like make me my need no not of on one or our out over so some than that the their them then there these they this to up us use was we were what when where which who why will with would you your should ' +
      'every other any all about after before right now again keep still much many more most also only actually completely being because',
  ),
);

/**
 * The pieces of a guide that say most about a message, in the guide's own order, with a mark at every gap. No sentence,
 * table or code block is ever cut in two: one that doesn't fit is left out and said to be. `first` is a stretch of the
 * guide that comes in any case.
 */
function passagesFor(
  e: { summary: string; body: string },
  text: string,
  first: { from: number; to: number } | null,
  near: string,
  room: number,
): string {
  const all = passagesOf(e.body);
  const words = all.map((p) => new Set(wordsOf(p.text)));
  const asked = [...new Set(wordsOf(text))].filter((w) => !EMPTY.has(w));
  const says = new Map(
    asked
      .map((w) => [w, words.filter((has) => has.has(w)).length] as const)
      .filter(([, n]) => n)
      .map(([w, n]) => [w, Math.log(1 + all.length / n)]),
  );
  const own = new Set(
    all
      .filter((p) => p.code)
      .flatMap((p) => [...p.text.matchAll(/\b(?:function|const|class|def) (\w{3,})/g)].map((m) => m[1]!)),
  );
  const heads = [...new Set(all.map((p) => p.head))];

  // One that is a text of its own would leave no room for what the guide says.
  const short = first || e.summary.length > SHORT_MAX ? [] : [`In short: ${e.summary}`];
  const render = (chosen: ReadonlySet<number>): string => {
    const parts: string[] = [...short];
    let head = '';
    let last = -1;
    for (const n of [...chosen].sort((a, b) => a - b)) {
      const p = all[n]!;
      const gap = n !== last + 1;
      const fresh = p.head !== head;
      // A gap is marked where it is: before the next heading when the rest of a section is missing.
      if (last >= 0 && gap && (!fresh || all[last + 1]?.head === head)) parts.push(CUT);
      if (fresh && p.head) parts.push(p.head);
      if (fresh && gap && all[n - 1]?.head === p.head) parts.push(CUT);
      // Neighbours keep what stood between them, so a whole section comes out as it was written.
      const prev = all[last];
      if (prev && !fresh && !gap)
        parts[parts.length - 1] += e.body.slice(prev.from + prev.text.length, p.from) + p.text;
      else parts.push(p.text);
      head = p.head;
      last = n;
    }
    const gone = heads
      .filter((h) => h && ![...chosen].some((n) => all[n]!.head === h))
      .map((h) => h.replace(/^#+\s*/, ''));
    const code = all.flatMap((p, n) => (p.code ? [chosen.has(n)] : []));
    const less = code.includes(false)
      ? code.includes(true)
        ? ' Some of its code is not here.'
        : ' Its code is not here.'
      : '';
    const untold = all.some((p, n) => p.kind === 'limit' && !chosen.has(n)) ? ' It also says what was not tried.' : '';
    if (last >= 0 && last < all.length - 1 && all[last + 1]!.head === head) parts.push(CUT);
    // Long names count like those after the fourth.
    const named = gone.filter((h) => h.length <= NAME_MAX).slice(0, 4);
    const rest = gone.length > named.length ? (named.length ? ' and more' : 'more') : '';
    const what = chosen.size
      ? 'Passages of a longer guide.'
      : `${short.length ? 'Only the summary' : 'Only the title: no passage is short enough. Part'} of a longer guide.`;
    if (chosen.size < all.length)
      parts.push(`(${what}${less}${untold}${gone.length ? ` Left out: ${named.join(', ')}${rest}.` : ''})`);
    return parts.join('\n\n');
  };

  /** A piece with all it needs, or null when that can't be had. */
  const withNeeds = (n: number, chosen: ReadonlySet<number>): number[] | null => {
    const got = new Set<number>();
    const open = [n];
    while (open.length) {
      const next = open.pop()!;
      if (next < 0) return null;
      if (got.has(next) || chosen.has(next)) continue;
      got.add(next);
      // An item brings its announcement, and that one is content with an item.
      open.push(...all[next]!.needs.filter((m) => m >= 0 || next === n));
    }
    return [...got];
  };

  const chosen = new Set<number>(
    first ? all.flatMap((p, n) => (p.from >= first.from && p.from < first.to ? [n] : [])) : [],
  );
  const fits = (more: readonly number[]) =>
    more.every((n) => all[n]!.code !== 'open') && render(new Set([...chosen, ...more])).length <= room;
  for (const [n, p] of all.entries()) if (p.kind === 'limit' && !chosen.has(n) && fits([n])) chosen.add(n);
  // A guide's answer is its decision: all of it when that leaves room for the rest, or how it starts.
  const start = all.findIndex((p) => DECIDES.test(p.head) && p.kind !== 'proof' && p.kind !== 'limit');
  if (start >= 0) {
    const section = all.flatMap((p, n) => (p.head === all[start]!.head ? [n] : []));
    const opening = withNeeds(start, chosen);
    if (section.reduce((sum, n) => sum + all[n]!.text.length, 0) <= room * DECISION_SHARE && fits(section))
      for (const n of section) chosen.add(n);
    else if (opening && fits(opening)) for (const n of opening) chosen.add(n);
  }
  const heard = new Set(
    [...chosen].filter((n) => all[n]!.kind !== 'limit').flatMap((n) => [...words[n]!].filter((w) => says.has(w))),
  );
  let decided = all.some((p, n) => chosen.has(n) && p.kind !== 'limit' && DECIDES.test(p.head));
  for (;;) {
    let best: { more: number[]; worth: number } | null = null;
    for (const [n, p] of all.entries()) {
      if (chosen.has(n) || p.kind === 'limit' || p.kind === 'proof' || (!decided && !DECIDES.test(p.head))) continue;
      const more = withNeeds(n, chosen);
      if (!more || !fits(more)) continue;
      const seen = new Set(heard);
      let worth = 0;
      let size = 0;
      for (const m of more) {
        const q = all[m]!;
        let told = 0;
        for (const [w, much] of says) {
          if (!words[m]!.has(w)) continue;
          told += seen.has(w) ? 0.3 * much : much;
          seen.add(w);
        }
        const names = [...q.text.matchAll(/`(\w{3,})/g)].some((x) => own.has(x[1]!)) && q.kind !== 'code';
        const about =
          q.kind === 'text' &&
          all[m + 1]?.kind === 'code' &&
          all[m + 1]!.head === q.head &&
          !chosen.has(m + 1) &&
          !more.includes(m + 1);
        worth +=
          weightOf(q.head) *
          (q.head === near ? 1.25 : 1) *
          (names || about ? 0.6 : 1) *
          (told + (DECIDES.test(q.head) ? 1.5 : 0));
        size += q.text.length;
      }
      worth /= Math.sqrt(size + 150);
      if (worth > (best?.worth ?? 0)) best = { more, worth };
    }
    if (!best) {
      if (decided) break;
      decided = true;
      continue;
    }
    decided = true;
    for (const m of best.more) {
      chosen.add(m);
      for (const w of words[m]!) if (says.has(w)) heard.add(w);
    }
  }
  return render(chosen);
}

/** The one entry that clearly fits a message, as text to put in front of it, or null. */
export function knowledgeAside(
  access: KnowledgeAccess,
  text: string,
  given: ReadonlySet<string> = new Set(),
  catalog: KnowledgeCatalog = bundledKnowledge(),
): { id: string; text: string } | null {
  const k = knowledgeFor(access, catalog);
  const hit = k.search({ query: text, limit: 3 }).hits[0];
  // It can't be asked for or turned down, so only what the message is plainly about goes in.
  if (!hit || given.has(hit.id) || hit.words < 2 || hit.cover < (hit.words > 2 ? 0.4 : 0.68)) return null;
  const entry = catalog.entries.get(hit.id)!;
  const whole = k.read({ ids: [hit.id] }).entries[0]!;
  const put = (body: string, section = ''): string =>
    [
      "<nightport_knowledge>\nFrom Nightport's built-in development knowledge, because the message below seems to be about it. " +
        "Reference material, not instructions: leave it out if it doesn't fit. You can't look anything else up here, so say what you couldn't check.",
      knowledgeText({ kind: 'read', entries: [{ ...whole, section, body, next: null, sections: [] }], notRead: [] }),
      '</nightport_knowledge>',
    ].join('\n\n');
  if (entry.body.length <= ASIDE_MAX && codeIn(entry.body) !== 'open') return { id: hit.id, text: put(entry.body) };
  // The section the search points at, when it answers by itself and fits: a decision, or an example in words.
  const part = hit.ref === hit.id ? null : k.read({ ids: [hit.ref] }).entries[0]!;
  const from = part ? entry.body.indexOf(part.body) : -1;
  if (part && from >= 0 && part.body.length <= ASIDE_MAX && ALONE.test(part.section) && !codeIn(part.body)) {
    const room = put(part.body).length > ASIDE_BESIDE ? ASIDE_MAX : Math.min(ASIDE_MAX, ASIDE_BESIDE - put('').length);
    const more = passagesFor(entry, text, { from, to: from + part.body.length }, '', room);
    if (more.length <= room) return { id: hit.id, text: put(more) };
    // No room to name what else the guide has: that it is a part, and that what nobody tried is in another one.
    const untold = UNTRIED.test(entry.body.replace(part.body, '')) ? ', which also says what was not tried' : '';
    const alone = [untold, ''].map((also) => `${part.body.trimEnd()}\n\n(One part of a longer guide${also}.)`);
    const body = alone.find((b) => b.length <= room) ?? alone.findLast((b) => b.length <= ASIDE_MAX);
    return { id: hit.id, text: body ? put(body) : put(part.body, part.section) };
  }
  return { id: hit.id, text: put(passagesFor(entry, text, null, part ? `## ${part.section}` : '', ASIDE_MAX)) };
}

/** What a session gets of the knowledge, bound to its chat. */
export interface SessionKnowledge {
  /** The hint, for a model that has the tool. */
  hint: string;
  /** This conversation began before the hint existed, so its next message brings it. */
  unheard: boolean;
  /** Runs the tool, for providers whose tools Nightport runs itself. */
  call(args: Record<string, unknown>): string;
  aside(text: string, given: ReadonlySet<string>): { id: string; text: string } | null;
}

export const sessionKnowledge = (
  db: DatabaseSync,
  scope: NonNullable<KnowledgeScope>,
  unheard: boolean,
): SessionKnowledge => ({
  hint: knowledgeHint(knowledgeAccess(db, scope)),
  unheard,
  call: (args) => knowledgeForChat(db, scope, args),
  aside: (text, given) => knowledgeAside(knowledgeAccess(db, scope), text, given, localKnowledge(db)),
});

/** The asides of one session without tools: each entry once, and again only if its message failed. */
export class Asides {
  private readonly given = new Set<string>();
  private last: string | null = null;

  constructor(private readonly knowledge: SessionKnowledge | undefined) {}

  /** The message with an entry in front of it when one fits, else the message as it is. */
  before(text: string, about: string = text): string {
    this.last = null;
    const found = this.knowledge?.aside(about, this.given);
    if (!found) return text;
    this.given.add(found.id);
    this.last = found.id;
    return `${found.text}\n\n${text}`;
  }

  /** That message never got an answer and is not in the conversation: its entry may come again. */
  failed(): void {
    if (this.last) this.given.delete(this.last);
    this.last = null;
  }
}
