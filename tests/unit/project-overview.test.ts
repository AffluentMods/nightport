import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const asked = vi.hoisted(() => ({
  tasks: vi.fn(),
  assets: vi.fn(),
  diffStat: vi.fn(),
  deliverables: vi.fn(),
  devices: vi.fn(),
}));
vi.mock('../../src/api', () => ({
  api: {
    tasks: { list: asked.tasks },
    graph: { watchActivity: async () => [] },
    artworkVault: { listProjectAssets: asked.assets, projectMedia: async () => null },
    git: { projectDiffStat: asked.diffStat },
    deliverables: { list: asked.deliverables },
    handoffs: { list: async () => [] },
    // What Nightport remembers of the phones, and what it finds when it asks for them.
    skills: { list: async () => ({ cards: [] }) },
    android: { status: async () => ({ devices: [], adbFound: true }), refresh: asked.devices },
  },
  unwrap: <T>(p: T) => p,
}));
vi.mock('../../src/recording', () => ({ useRedactor: () => ({ name: (n: string) => n, text: (n: string) => n }) }));
vi.mock('../../src/public-ui/profilesStore', () => ({ useProfilesStore: () => ({ profileById: new Map() }) }));

import type { Chat, DiffStat, HuddleSummary, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { ProjectOverviewPane } from '../../src/components/ProjectOverviewPane';
import { calls, draw, words } from '../fakes/page-hooks';

const asset = (name: string) =>
  ({ id: name, name, kind: '3d', relPath: `assets/${name}`, mtimeMs: 1 }) as ProjectAssetEntry;
/** The page's own interval, and what the list of working chats takes. */
const POLL = 2600;

describe("a project's page while its agents work", () => {
  let assets = calls<ProjectAssetEntry[]>();
  let counts = calls<DiffStat | null>();
  /** The chats working now, with the turn each is in. */
  let working: Record<number, number>;
  let hidden: boolean;
  const open = (profile: 'mobile' | null = null, huddles: HuddleSummary[] = [], more: object = {}) => {
    const pane = draw(ProjectOverviewPane, {
      project: { id: 1, name: 'Game', path: 'C:\\game' } as Project,
      profile,
      chats: [1, 2, 3].map((id) => ({ id, title: `Chat ${id}`, provider: 'claude' }) as Chat),
      folderNames: [],
      activity: {},
      huddles,
      onOpenChat: vi.fn(),
      onOpenHuddle: vi.fn(),
      onOpenShip: vi.fn(),
      game: null,
      onOpenChecks: vi.fn(),
      onOpenAssets: vi.fn(),
      onOpenNeeds: vi.fn(),
      onOpenSkills: vi.fn(),
      onNewChat: vi.fn(),
      onError: vi.fn(),
      ...more,
    });
    return {
      ...pane,
      page: () => words(pane.find('project-overview')?.children),
      wait: async (ms: number) => {
        vi.advanceTimersByTime(ms);
        await pane.settle();
        await pane.settle();
      },
    };
  };
  const answer = async (pane: { settle(): Promise<void> }, n: number, ...names: string[]) => {
    assets.answer(n, names.map(asset));
    counts.answer(n, { files: names.length, added: n, removed: 0 });
    await pane.settle();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    assets = calls();
    counts = calls();
    working = {};
    hidden = false;
    asked.assets.mockReset().mockImplementation(() => assets.call());
    asked.diffStat.mockReset().mockImplementation(() => counts.call());
    asked.deliverables.mockReset().mockImplementation(async () => []);
    asked.devices.mockReset().mockImplementation(async () => ({ devices: [], adbFound: true }));
    asked.tasks.mockReset().mockImplementation(async () => ({
      turns: Object.entries(working).map(([chatId, startedAt]) => ({
        chatId: Number(chatId),
        startedAt,
        activity: { kind: 'starting' },
      })),
    }));
    const listeners = { addEventListener: () => undefined, removeEventListener: () => undefined };
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
    vi.stubGlobal('window', { setInterval, clearInterval, ...listeners });
    vi.stubGlobal('document', {
      get hidden() {
        return hidden;
      },
      ...listeners,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says that a huddle of this project waits for me, and not one of another project', async () => {
    const huddle = (id: number, chatId: number) =>
      ({ id, folderId: 0, chatId, topic: `Topic ${id}`, ready: true }) as HuddleSummary;
    const quiet = open(null, [huddle(1, 99)]);
    await quiet.settle();
    expect(quiet.page()).toContain('Nothing is waiting here');
    expect(quiet.find('ov-approvals')).toBeNull();
    const waits = open(null, [huddle(1, 99), huddle(2, 3)]);
    await waits.settle();
    expect(waits.page()).toContain('1 thing is waiting');
    // What is counted is listed, with its name.
    expect(words(waits.find('ov-approvals')?.children)).toContain('Topic 2');
    expect(waits.find('ov-huddle-1')).toBeNull();
  });

  it('offers the workspace in one place at a time', async () => {
    const onOpenGameStudio = vi.fn();
    const at = async (studioStatus: object | null) => {
      const pane = open(null, [], { studioStatus, onOpenGameStudio });
      await pane.settle();
      return ['ov-game-studio', 'ov-studio-upgrade-banner', 'ov-workspace-setup-nudge'].filter((id) => pane.find(id));
    };
    expect(await at(null)).toEqual(['ov-workspace-setup-nudge']);
    expect(await at({ state: 'none', version: null, news: [] })).toEqual(['ov-workspace-setup-nudge']);
    expect(await at({ state: 'current', version: 2, mode: null, news: [] })).toEqual(['ov-game-studio']);
    expect(await at({ state: 'upgrade', version: 1, news: [] })).toEqual(['ov-studio-upgrade-banner']);
    // Put away: the button in the header is there instead.
    vi.stubGlobal('localStorage', { getItem: () => '[1]', setItem: () => undefined });
    expect(await at(null)).toEqual(['ov-game-studio']);
  });

  it('says what an upgrade brings, the first lines of it', async () => {
    const news = ['One', 'Two', 'Three', 'Four', 'Five'];
    const pane = open(null, [], {
      studioStatus: { state: 'upgrade', version: 1, news },
      onOpenGameStudio: vi.fn(),
    });
    await pane.settle();
    const said = words(pane.find('ov-studio-upgrade-banner')?.children);
    expect(said).toContain('Three');
    expect(said).not.toContain('Four');
    expect(said).toMatch(/2\s*more in the review/);
  });

  it('shows every agent at work or waiting, and the idle ones past the first few when asked', async () => {
    const chats = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: `Chat ${i + 1}`, provider: 'claude' }));
    const pane = open(null, [], {
      chats,
      activity: { 11: { busy: true, waiting: 1 }, 12: { busy: true, waiting: 0 } },
    });
    await pane.settle();
    const seen = () => chats.filter((c) => pane.find(`ov-agent-${c.id}`)).map((c) => c.id);
    expect(seen()).toEqual([1, 2, 3, 4, 5, 11, 12]);
    (pane.find('ov-agents-more') as unknown as { onClick(): void }).onClick();
    await pane.settle();
    expect(seen()).toHaveLength(12);
    expect(pane.find('ov-agents-more')).toBeNull();
  });

  it("goes through the project's folder when it opens and once an agent finished, not when one starts", async () => {
    const pane = open();
    await pane.settle();
    expect([assets.count, counts.count]).toEqual([1, 1]);
    await answer(pane, 0, 'old.glb');
    expect(pane.page()).toContain('old.glb');
    working = { 1: 100 };
    await pane.wait(POLL);
    working = { 1: 100, 2: 200, 3: 300 };
    await pane.wait(POLL);
    expect(pane.page()).toContain('3 agents are working now');
    expect([assets.count, counts.count]).toEqual([1, 1]);
    // One of them is done, then the last ones.
    working = { 1: 100, 2: 200 };
    await pane.wait(POLL);
    expect([assets.count, counts.count]).toEqual([2, 2]);
    working = {};
    await pane.wait(POLL);
    // It looked before those two ended: once more, right after.
    expect([assets.count, counts.count]).toEqual([2, 2]);
    await answer(pane, 1, 'old.glb');
    expect([assets.count, counts.count]).toEqual([3, 3]);
    await answer(pane, 2, 'new.glb', 'old.glb');
    expect(pane.page()).toContain('new.glb');
    await pane.wait(15_000);
    expect([assets.count, counts.count]).toEqual([3, 3]);
  });

  it('sees a turn that ended and one that began between two looks', async () => {
    const pane = open();
    working = { 1: 100 };
    await pane.settle();
    await answer(pane, 0);
    await pane.wait(POLL);
    working = { 1: 900 };
    await pane.wait(POLL);
    expect(assets.count).toBe(2);
  });

  it('looks again now and then, one look at a time, and not while the window is hidden', async () => {
    const pane = open();
    await pane.settle();
    await pane.wait(30_000);
    await pane.wait(25_000);
    expect([assets.count, counts.count]).toEqual([1, 1]);
    // That one took most of a minute: half a minute of rest after it.
    await answer(pane, 0);
    await pane.wait(29_000);
    expect(assets.count).toBe(1);
    await pane.wait(1000);
    expect(assets.count).toBe(2);
    await answer(pane, 1);
    hidden = true;
    await pane.wait(120_000);
    expect(assets.count).toBe(2);
  });

  it('looks for a phone itself on a mobile project, and only there', async () => {
    const phone = { serial: 'S1', state: 'device', model: 'Pixel 9', isEmulator: false, avdName: null };
    asked.devices.mockImplementation(async () => ({ devices: [phone], adbFound: true }));
    const pane = open('mobile');
    await pane.settle();
    expect(pane.page()).toContain('Pixel 9 is connected');
    // Unplugged: gone with the next look, which chats that start or end don't bring about.
    asked.devices.mockImplementation(async () => ({ devices: [], adbFound: true }));
    working = { 1: 100, 2: 200 };
    await pane.wait(POLL);
    expect(asked.devices).toHaveBeenCalledTimes(1);
    await pane.wait(30_000);
    expect(asked.devices).toHaveBeenCalledTimes(2);
    expect(pane.page()).toContain('No phone or emulator is connected');
    asked.devices.mockClear();
    await open().settle();
    expect(asked.devices).not.toHaveBeenCalled();
  });

  it('asks who is working once at a time', async () => {
    const turns = calls<{ turns: [] }>();
    asked.tasks.mockImplementation(() => turns.call());
    const pane = open();
    await pane.wait(4 * POLL);
    expect(turns.count).toBe(1);
    turns.fail(0, 'busy');
    await pane.settle();
    await pane.wait(25_000);
    expect(turns.count).toBe(2);
  });
});
