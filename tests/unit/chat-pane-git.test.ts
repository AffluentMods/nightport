import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
type Told = (m: { chatId: number; event: { kind: string; busy?: boolean } }) => void;
const asked = vi.hoisted(() => ({
  diffStat: vi.fn(),
  helpers: vi.fn(),
  snap: null as unknown,
  listeners: new Set<Told>(),
}));
vi.mock('../../src/api', () => {
  /** Everything else the page asks for is never answered. */
  const never = () => new Promise(() => undefined);
  const rest = (own: Record<string, unknown>) =>
    new Proxy(own, { get: (o, name) => (name in o ? o[name as string] : never) });
  const own: Record<string, unknown> = {
    git: rest({ diffStat: asked.diffStat }),
    chats: rest({
      helpers: asked.helpers,
      onEvent: (cb: Told) => {
        asked.listeners.add(cb);
        return () => asked.listeners.delete(cb);
      },
    }),
  };
  return { api: new Proxy(own, { get: (o, name) => o[name as string] ?? rest({}) }), unwrap: <T>(p: T) => p };
});
vi.mock('../../src/chat/useChat', () => ({
  useChat: () => ({ snap: asked.snap, replaceChat: vi.fn(), loadMore: vi.fn(), failed: false, retry: vi.fn() }),
}));
vi.mock('../../src/public-ui/profilesStore', () => ({
  useProfilesStore: () => ({ loaded: true, profiles: [], versions: [], profileById: new Map() }),
}));

import type { DiffStat, HelperInfo } from '../../electron/shared/types';
import { ChatPane } from '../../src/components/ChatPane';
import { calls, draw, words } from '../fakes/page-hooks';

const snapshot = (busy: boolean) => ({
  chat: { id: 1, title: 'A chat', provider: 'claude', projectId: 1, claudeAccount: null },
  items: [],
  interrupted: false,
  busy,
  draft: '',
  pending: [],
  session: { model: null, credential: null },
  usage: null,
  queue: [],
});
const helper = (commits: number) =>
  ({
    chatId: 2,
    projectId: 1,
    title: 'Helper: retries',
    accountName: 'Work',
    branch: 'nightport/retries-2',
    base: 'main',
    busy: false,
    commits: Array.from({ length: commits }, (_, i) => ({ sha: String(i), subject: `Commit ${i}` })),
  }) as HelperInfo;

let counts = calls<DiffStat | null>();
let strip = calls<HelperInfo[]>();
const open = () => {
  const pane = draw(ChatPane, { chatId: 1, project: { id: 1, name: 'Project', path: 'C:\\p' } } as Parameters<
    typeof ChatPane
  >[0]);
  return {
    ...pane,
    busy: (busy: boolean) => {
      asked.snap = snapshot(busy);
      pane.props({});
    },
    click: async (id: string) => {
      pane.find(id)!.onClick!();
      await pane.settle();
    },
    count: () => words(pane.find('chat-diffstat')?.children),
    strip: () => words(pane.find('helpers')?.children),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  counts = calls();
  strip = calls();
  asked.listeners.clear();
  asked.snap = snapshot(false);
  asked.diffStat.mockReset().mockImplementation(() => counts.call());
  asked.helpers.mockReset().mockImplementation(() => strip.call());
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  const listeners = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal('window', { getSelection: () => null, ...listeners });
  vi.stubGlobal('document', { hidden: false, getElementById: () => null, querySelector: () => null, ...listeners });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a chat's count of changed lines", () => {
  it('is shown even when the next turn has begun by the time it comes', async () => {
    const pane = open();
    expect(counts.count).toBe(1);
    pane.busy(true);
    counts.answer(0, { files: 1, added: 4, removed: 2 });
    await pane.settle();
    expect(pane.count()).toContain('+4');
    // And again when that turn ends.
    pane.busy(false);
    expect(counts.count).toBe(2);
    counts.answer(1, { files: 1, added: 7, removed: 2 });
    await pane.settle();
    expect(pane.count()).toContain('+7');
  });

  it('is asked for again when Changes opens or closes, not for the other side panels', async () => {
    const pane = open();
    await pane.click('toggle-files');
    await pane.click('toggle-device');
    await pane.click('toggle-device');
    expect(counts.count).toBe(1);
    await pane.click('toggle-changes');
    expect(counts.count).toBe(2);
    await pane.click('toggle-changes');
    expect(counts.count).toBe(3);
  });
});

describe("a chat's strip of helpers", () => {
  const tell = (chatId: number, event: { kind: string; busy?: boolean }) =>
    asked.listeners.forEach((l) => l({ chatId, event }));

  it('asks every five seconds, but not while an answer is still to come', async () => {
    const pane = open();
    expect(strip.count).toBe(1);
    vi.advanceTimersByTime(1000);
    strip.answer(0, [helper(0)]);
    await pane.settle();
    expect(pane.strip()).toContain('nothing to merge yet');
    vi.advanceTimersByTime(4900);
    expect(strip.count).toBe(1);
    vi.advanceTimersByTime(200);
    expect(strip.count).toBe(2);
    // One that takes long: nothing meanwhile, and a longer rest after it.
    vi.advanceTimersByTime(10_000);
    expect(strip.count).toBe(2);
    strip.answer(1, [helper(1)]);
    await pane.settle();
    expect(pane.strip()).toContain('1 commit ready to merge');
    vi.advanceTimersByTime(19_000);
    expect(strip.count).toBe(2);
    vi.advanceTimersByTime(1300);
    expect(strip.count).toBe(3);
    // A poll that failed is over too.
    strip.fail(2, 'no answer');
    await pane.settle();
    vi.advanceTimersByTime(5100);
    expect(strip.count).toBe(4);
  });

  it('asks at once when a turn here or in a helper ended, and not for other chats or steps', async () => {
    const pane = open();
    strip.answer(0, [helper(0)]);
    await pane.settle();
    tell(2, { kind: 'busy', busy: true });
    tell(2, { kind: 'item' });
    tell(99, { kind: 'busy', busy: false });
    expect(strip.count).toBe(1);
    tell(2, { kind: 'busy', busy: false });
    expect(strip.count).toBe(2);
    // My own turn ends while that one is still asked: one more, for what it may have missed.
    tell(1, { kind: 'busy', busy: false });
    expect(strip.count).toBe(2);
    strip.answer(1, [helper(0)]);
    await pane.settle();
    expect(strip.count).toBe(3);
    strip.answer(2, [helper(1)]);
    await pane.settle();
    expect(pane.strip()).toContain('1 commit ready to merge');
  });
});
