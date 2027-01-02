// The made-up world: a small weather app named Skylark, its files and its chats. Nobody's real work, and every
// answer in it was written by hand for this demo.
import type { Chat, HistoryItem, Project, ProviderId } from '../../electron/shared/types';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.now();

/** SQLite's UTC, as the app keeps its times. */
export const stamp = (ms = Date.now()): string => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

export const ROOT = 'C:\\Projects\\Skylark';
export const PROJECT: Project = {
  id: 1,
  path: ROOT,
  name: 'Skylark',
  folderId: null,
  ord: 0,
  leadChatId: null,
  createdAt: stamp(NOW - 40 * DAY),
};

export const chatOf = (c: Pick<Chat, 'id' | 'title' | 'provider'> & Partial<Chat>, at = Date.now()): Chat => ({
  projectId: 1,
  worktreePath: null,
  branch: null,
  model: null,
  effort: null,
  ultra: false,
  permissionMode: 'acceptEdits',
  baseBranch: null,
  allowEdits: true,
  groupId: null,
  folder: null,
  role: null,
  pausedAt: null,
  starred: false,
  openedAt: stamp(at),
  createdAt: stamp(at),
  claudeAccount: null,
  codexAccount: null,
  helperOf: null,
  listFolderId: null,
  listOrd: null,
  profileId: null,
  teamRoleName: null,
  teamRolePrompt: null,
  named: true,
  activeAt: stamp(at),
  snoozedUntil: null,
  ...c,
});

type Said = { me: string } | { ai: string } | { tool: string; input: Record<string, unknown>; result: string };

/** A finished chat's messages, from what was said in it. */
function history(provider: ProviderId, at: number, said: readonly Said[], from: number): HistoryItem[] {
  return said.map((s, i): HistoryItem => {
    const base = { id: from + i, ord: i + 1, createdAt: stamp(at + i * 20_000) };
    if ('tool' in s)
      return {
        ...base,
        type: 'tool',
        provider,
        toolUseId: `t${from + i}`,
        tool: s.tool,
        input: s.input,
        decision: 'auto',
        result: s.result,
        ok: true,
      };
    return {
      ...base,
      type: 'message',
      author: 'me' in s ? 'affluent' : (provider as 'claude' | 'codex' | 'gemini'),
      model: null,
      kind: 'text',
      text: 'me' in s ? s.me : s.ai,
      providerMessageId: null,
    };
  });
}

const file = (p: string) => `${ROOT}\\${p.replaceAll('/', '\\')}`;
export { file };

const finished: { chat: Chat; items: HistoryItem[] }[] = [
  {
    chat: chatOf({ id: 101, title: 'Offline caching plan', provider: 'claude', starred: true }, NOW - 3 * 60 * MIN),
    items: history(
      'claude',
      NOW - 3 * 60 * MIN,
      [
        {
          me: 'People open the app on the train with no signal and see an empty page. How should we cache the forecast?',
        },
        {
          tool: 'Read',
          input: { file_path: file('src/forecast.ts') },
          result:
            'export async function forecast(city: string) {\n  const res = await get(`/forecast/${city}`);\n  return res.json();\n}',
        },
        {
          ai: 'Keep the last forecast for each city and show it at once, then refresh in the background.\n\n1. **Where:** one record per city, in the phone\'s own storage.\n2. **How long:** six hours. After that it still shows, with its age next to the city name.\n3. **When a refresh fails:** a quiet "updated 2 h ago" line, not a pop-up.\n\nNothing in `radar.ts` has to change. I can start with `cache.ts`, which is the only new file.',
        },
        { me: 'Good. Write it down as a plan, we build it this week.' },
        {
          tool: 'Write',
          input: {
            file_path: file('docs/offline-plan.md'),
            content:
              '# Offline forecasts\n\n- One record per city\n- Shown at once, refreshed behind it\n- Six hours, then marked as old\n',
          },
          result: 'File created',
        },
        { ai: 'The plan is in `docs/offline-plan.md`: three steps, each small enough to check on its own.' },
      ],
      1001,
    ),
  },
  {
    chat: chatOf({ id: 102, title: 'Why is the radar layer slow?', provider: 'gemini' }, NOW - DAY),
    items: history(
      'gemini',
      NOW - DAY,
      [
        { me: 'The radar map takes seconds to appear on a phone. Find out why, and do not change anything yet.' },
        {
          tool: 'Grep',
          input: { pattern: 'tileSize' },
          result: 'src/radar.ts:14: const tileSize = 512;\nsrc/radar.ts:31: loadTiles(tileSize);',
        },
        {
          ai: 'It loads every tile at full size, also the ones outside the screen.\n\n| | Now | Needed |\n|---|---|---|\n| Tiles on a phone | 48 | 12 |\n| Size of each | 512 px | 256 px |\n\nLoading only the visible tiles, at half size on a slow connection, fixes most of it. Both changes are in `src/radar.ts`.',
        },
      ],
      1101,
    ),
  },
  {
    chat: chatOf({ id: 103, title: 'Release notes for 2.1', provider: 'codex' }, NOW - 2 * DAY),
    items: history(
      'codex',
      NOW - 2 * DAY,
      [
        { me: 'Write the release notes for 2.1 from what changed since 2.0. Short, for people who use the app.' },
        {
          tool: 'Bash',
          input: { command: 'git log --oneline v2.0..HEAD' },
          result:
            '4f1c2ab Radar stops flickering\n9be07d1 Widget keeps its city\n22aa5c0 Hourly strip shows the last hour',
        },
        {
          ai: '**Skylark 2.1**\n\n- The radar no longer flickers when you move the map.\n- The widget shows the right city after a restart.\n- The hourly strip no longer cuts off the last hour.',
        },
      ],
      1201,
    ),
  },
  {
    chat: chatOf({ id: 104, title: 'Check the widget on small screens', provider: 'claude' }, NOW - 4 * DAY),
    items: history(
      'claude',
      NOW - 4 * DAY,
      [
        { me: 'Does the widget still fit on the smallest phones?' },
        {
          tool: 'Read',
          input: { file_path: file('src/widget.ts') },
          result: 'export const widget = { minWidth: 148, rows: 2 };',
        },
        {
          ai: 'Yes. It needs 148 points and the smallest phones give it 155. A city with a long name is cut off after 14 letters, which looks fine.',
        },
      ],
      1301,
    ),
  },
];

/** A fresh copy of the finished chats, each time the demo starts. */
export const finishedChats = () => structuredClone(finished);

/** The project's files, for @ in a message and the Files panel. */
export const FILES = [
  'README.md',
  'docs/offline-plan.md',
  'package.json',
  'src/cache.ts',
  'src/forecast.ts',
  'src/radar.ts',
  'src/units.ts',
  'src/widget.ts',
  'tests/forecast.test.ts',
  'tests/units.test.ts',
];

export const CONTENT: Record<string, string> = {
  'README.md': '# Skylark\n\nA small weather app. It is made up for this demo.\n',
  'docs/offline-plan.md':
    '# Offline forecasts\n\n- One record per city\n- Shown at once, refreshed behind it\n- Six hours, then marked as old\n',
  'package.json': '{\n  "name": "skylark",\n  "version": "2.1.0"\n}\n',
  'src/cache.ts': 'export const SIX_HOURS = 6 * 60 * 60 * 1000;\n',
  'src/forecast.ts':
    'export async function forecast(city: string) {\n  const res = await get(`/forecast/${city}`);\n  return res.json();\n}\n',
  'src/radar.ts': 'const tileSize = 512;\n\nexport function radar() {\n  loadTiles(tileSize);\n}\n',
  'src/units.ts':
    "let unit: Unit = 'celsius';\n\nexport const setUnit = (next: Unit) => {\n  unit = next;\n};\n\nexport const unitFor = () => unit;\n",
  'src/widget.ts': 'export const widget = { minWidth: 148, rows: 2 };\n',
  'tests/forecast.test.ts':
    "test('a city has a forecast', async () => {\n  expect(await forecast('lisbon')).toBeTruthy();\n});\n",
  'tests/units.test.ts': "test('starts in Celsius', () => {\n  expect(unitFor()).toBe('celsius');\n});\n",
};
