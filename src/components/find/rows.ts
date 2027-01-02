// What the box at the top (Ctrl K) shows for the words in it: rows in groups, the group with the best answer first,
// so Enter always does what fits best. No React.
import { commandRank, near } from '../../fuzzy';
import { findSettings, plain } from '../../settings/find';
import type { SettingEntry } from '../../settings/catalog';
import type { ProviderId } from '../../../electron/shared/types';
import type { IconName } from '../Icon';

export type RowGroup = 'waiting' | 'chats' | 'settings' | 'do';

export interface Command {
  id: string;
  label: string;
  /** Second line: where it is, and what it is doing. */
  sub?: string;
  /** At the right: its keys. */
  hint?: string;
  /** Other words it is found by, never shown: names it had before 2.0, the AI of a chat. */
  words?: string;
  /** None: something to open or do. */
  group?: RowGroup;
  icon?: IconName;
  /** For a chat: who answers in it. */
  provider?: ProviderId;
  profileId?: string | null;
  run(): void;
}

export const GROUP_TITLES: Record<RowGroup, string> = {
  waiting: 'Waiting for you',
  chats: 'Chats',
  settings: 'Settings',
  do: 'Open or do',
};
const ORDER: readonly RowGroup[] = ['waiting', 'chats', 'do', 'settings'];
const MOST: Record<RowGroup, number> = { waiting: 3, chats: 5, do: 5, settings: 4 };
/** From here on the letters are only somewhere in the row, in that order. */
const SCATTERED = 100;

/** Names things had before 2.0, and other words for them, by a command's id. What a label says itself isn't here. */
export const OTHER_WORDS: Record<string, string> = {
  'team-up': 'huddle broadcast compare hivemind crew agents together',
  'running-now': 'tasks background working',
  'files-media': 'assets artwork pictures images',
  library: 'brain vault knowledge graph',
  map: 'brain graph knowledge city',
  notes: 'vault memory approve',
  'needs-you': 'permission approve allow deny inbox waiting questions cards review',
  archived: 'put away old closed restore bring back',
  reminders: 'schedules wake later every day timer',
  'quick-question': 'quick ask overlay hotkey',
  broadcast: 'send all message many',
  'huddle-cmd': 'discuss debate meeting',
  'split-work-cmd': 'agents helpers orchestrator delegate',
  compare: 'versus best of arena',
  'undo-point': 'checkpoint rewind restore go back undo change',
  'usage-page': 'usage: tokens and cost by model, plan limits money',
  settings: 'preferences options',
};

/** What a command is called: its label up to what it says about itself, and the names it had ("Was: Team, Crew"). */
function namesOf(c: Command): string[] {
  const was = /\(Was: ([^)]+)\)/.exec(c.label)?.[1]?.split(',') ?? [];
  return [c.label.split(/: | \(/)[0]!, ...was].map(plain);
}

/** How well a row answers: lower is better, null not at all. */
export function rowRank(query: string, c: Command): number | null {
  const typed = plain(query);
  const names = (c.group ?? 'do') === 'do' ? namesOf(c) : [];
  // Its whole name, whatever its label says after that: nothing fits better, and Enter does it.
  if (typed && names.includes(typed)) return 0;
  // By an old name as well as by the one it has: a setting is found that way too.
  const ranks = [
    commandRank(query, { label: c.label, hint: c.hint }),
    ...names.slice(1).map((was) => commandRank(query, { label: was })),
  ].filter((n): n is number => n !== null);
  const own = ranks.length ? Math.min(...ranks) : null;
  if (own !== null && own < SCATTERED) return own;
  const all = `${c.label} ${c.sub ?? ''} ${c.words ?? ''} ${OTHER_WORDS[c.id] ?? ''}`;
  const words = query.trim().toLowerCase().split(/\s+/);
  const has = ` ${all.toLowerCase()}`;
  if (words.every((w) => has.includes(` ${w}`) || has.includes(`(${w}`))) return 4;
  // Its whole name with a typing mistake in it: still before a setting that only has the words.
  const many = typed.split(' ').length;
  if (names.some((n) => n.split(' ').length === many && near(query, n))) return 4.25;
  if (near(query, c.label)) return 5;
  if (near(query, all)) return 6;
  return own;
}

export interface Shown {
  group: RowGroup;
  rows: Command[];
}

/** The rows for these words, in groups; without words, what waits and what I used last. */
export function shownRows(
  query: string,
  commands: readonly Command[],
  settings: readonly SettingEntry[],
  openSetting: (s: SettingEntry) => void,
): Shown[] {
  const groupOf = (c: Command): RowGroup => c.group ?? 'do';
  const take = (rows: readonly Command[], order: readonly RowGroup[]) =>
    order
      .map((group) => ({ group, rows: rows.filter((c) => groupOf(c) === group).slice(0, MOST[group]) }))
      .filter((g) => g.rows.length > 0);
  if (!query.trim()) return take(commands, ORDER);

  const ranked = [
    ...commands.map((c) => ({ c, rank: rowRank(query, c) })),
    ...findSettings(query, settings).map((s, i) => {
      const c: Command = {
        id: `setting-${s.id}`,
        label: s.name,
        sub: s.was ? `Settings. Was: ${s.was}` : 'Settings',
        group: 'settings',
        icon: 'settings',
        run: () => openSetting(s),
      };
      const names = [commandRank(query, c), s.was ? commandRank(query, { label: s.was }) : null].filter(
        (n): n is number => n !== null && n < SCATTERED,
      );
      // A name that fits as well as a command's comes after it: the command is what was here first.
      return { c, rank: names.length ? Math.min(...names) + 0.5 : 4.5 + i / 1000 };
    }),
  ].filter((x): x is { c: Command; rank: number } => x.rank !== null);
  // Letters here and there only when nothing has the words.
  const sure = ranked.filter((x) => x.rank < SCATTERED);
  const rows = (sure.length ? sure : ranked).sort((a, b) => a.rank - b.rank);
  const best = (g: RowGroup) => rows.find((x) => groupOf(x.c) === g)?.rank ?? Infinity;
  const order = [...ORDER].sort((a, b) => best(a) - best(b) || ORDER.indexOf(a) - ORDER.indexOf(b));
  return take(
    rows.map((x) => x.c),
    order,
  );
}
