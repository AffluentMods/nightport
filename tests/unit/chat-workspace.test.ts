// The chat's top line and message box: what is said once, what stays private in recording mode, and
// what the box offers while the chat works. Sizes are looked at in the window (tests/e2e).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
// What goes to the window's bars is drawn in place.
vi.mock('react-dom', async (real) => ({ ...(await real<object>()), createPortal: (what: unknown) => what }));
const page = vi.hoisted(() => ({
  snap: null as unknown,
  accounts: [] as { id: string; name: string; isDefault: boolean }[],
  recording: { redactor: null as unknown, version: 0 },
}));
vi.mock('../../src/api', () => {
  const never = () => new Promise(() => undefined);
  const part = new Proxy({}, { get: (_, name) => (String(name).startsWith('on') ? () => () => undefined : never) });
  return { api: new Proxy({}, { get: () => part }), unwrap: <T>(p: T) => p };
});
vi.mock('../../src/chat/useChat', () => ({
  useChat: () => ({ snap: page.snap, replaceChat: vi.fn(), loadMore: vi.fn(), failed: false, retry: vi.fn() }),
}));
vi.mock('../../src/public-ui/profilesStore', () => ({
  useProfilesStore: () => ({ loaded: true, profiles: [], versions: [], profileById: new Map() }),
}));
vi.mock('../../src/claudeAccounts', async (real) => ({
  ...(await real<object>()),
  useClaudeAccounts: () => page.accounts,
  useProviderAccounts: () => [],
}));
vi.mock('../../src/recording', () => ({
  useRecording: () => ({ ...page.recording, state: { on: false }, set: vi.fn(), register: vi.fn() }),
  useRedactor: () => page.recording.redactor,
}));

import { Redactor } from '../../electron/shared/recording';
import { ChatPane } from '../../src/components/ChatPane';
import { answererDisplayName } from '../../src/components/chat20/aiPermissions';
import { WhoAnswersPopover } from '../../src/components/chat20/ChatPopups';
import { Composer } from '../../src/components/Composer';
import { draw, words } from '../fakes/page-hooks';

type PaneProps = Parameters<typeof ChatPane>[0];
type Node = { type?: unknown; props?: Record<string, unknown> };

/** Every element in a drawn tree, in the order it is on the page. */
function all(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(all);
  const n = node as Node | null;
  return n?.props ? [n, ...all(n.props.children)] : [];
}
const ids = (node: unknown) => all(node).map((n) => n.props!['data-testid']);

const chat = {
  id: 1,
  title: 'Checkout rework',
  provider: 'claude',
  projectId: 1,
  claudeAccount: null,
  model: 'some-model',
  starred: false,
};
const snapshot = (more: object = {}) => ({
  chat,
  items: [],
  interrupted: false,
  busy: false,
  draft: '',
  pending: [],
  session: { model: null, credential: null },
  usage: null,
  queue: [],
  ...more,
});
const pane = (more: Partial<PaneProps> = {}) => {
  const drawn = draw(ChatPane, {
    chatId: 1,
    project: { id: 1, name: 'harbor-shop', path: 'C:\\work\\harbor-shop' },
    onOpenProject: vi.fn(),
    ...more,
  } as unknown as PaneProps);
  const box = () => drawn.find((p) => 'controls' in p && 'meter' in p)!;
  return {
    ...drawn,
    header: () => drawn.find((p) => p.className === 'chat-header')!.children,
    controls: () => box().controls,
    /** The button beside the message box that says who answers. */
    who: () => all(box().controls).find((n) => n.props!['data-testid'] === 'model-button')!.props!,
    /** The list it opens. */
    list: () => {
      const open = () => all(box().controls).find((n) => n.type === WhoAnswersPopover);
      if (!open())
        (all(box().controls).find((n) => n.props!['data-testid'] === 'model-button')!.props!.onClick as () => void)();
      drawn.props({});
      return open()!.props as unknown as Parameters<typeof WhoAnswersPopover>[0];
    },
  };
};

beforeEach(() => {
  page.snap = snapshot();
  page.accounts = [{ id: 'a', name: 'Work', isDefault: true }];
  page.recording = { redactor: new Redactor({ on: false, level: 'strict', salt: 'x' }), version: 0 };
  const listeners = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', { getSelection: () => null, ...listeners });
  vi.stubGlobal('document', { hidden: false, getElementById: () => ({}), querySelector: () => null, ...listeners });
});

afterEach(() => vi.unstubAllGlobals());

describe("the chat's top line", () => {
  it('has the project once, as the way to its crew, and the title', () => {
    const onOpenProject = vi.fn();
    const p = pane({ onOpenProject });
    const crew = p.find('chat-open-crew')!;
    expect(words(crew.children)).toBe('harbor-shop');
    expect(crew['aria-label']).toContain('harbor-shop');
    crew.onClick!();
    expect(onOpenProject).toHaveBeenCalledOnce();
    expect(all(p.header()).filter((n) => n.props!.className === 'chat-crumb')).toHaveLength(1);
    expect(p.find('chat-title')!.value).toBe('Checkout rework');
  });

  it('names a project that has no page to open, without a button', () => {
    const p = pane({ onOpenProject: undefined });
    expect(p.find('chat-open-crew')).toBeNull();
    expect(words(p.header())).toContain('harbor-shop');
  });

  it('says a lead once, and not who answers', () => {
    const p = pane({ leadsProject: true });
    expect(words(p.header()).match(/Lead/g)).toHaveLength(1);
    expect(ids(p.header())).not.toContain('chat-who');
    page.snap = snapshot({ chat: { ...chat, teamRoleName: 'Lead' } });
    p.props({});
    expect(words(p.header()).match(/Lead/g)).toHaveLength(1);
  });
});

describe('who answers', () => {
  const several = () => {
    page.accounts = [...page.accounts, { id: 'b', name: 'Home', isDefault: false }];
  };

  it("is beside the message box; the account's name shows only when there are several", () => {
    expect(words(pane().who().children)).toBe('Claude');
    several();
    const p = pane();
    expect(words(p.who().children)).toBe('Claude (Work)');
    expect(p.who().title).toContain('Claude (Work)');
  });

  it('the list names the one that answers, and each other one once', () => {
    several();
    const list = pane().list();
    expect(list.name).toBe('Claude (Work)');
    expect(list.others.map(answererDisplayName)).toEqual(['Claude (Home)', 'ChatGPT', 'Gemini', 'Private AI']);
  });

  it('hides the names as soon as recording mode goes on, and shows them again after', () => {
    several();
    const p = pane();
    const mask = page.recording.redactor as Redactor;
    const turn = (on: boolean) => {
      mask.update({ on, level: 'strict', salt: 'x' });
      page.recording = { redactor: mask, version: page.recording.version + 1 };
      p.props({});
    };
    turn(true);
    expect(`${words(p.who().children)} ${String(p.who().title)}`).not.toContain('Work');
    const list = p.list();
    expect(`${list.name} ${list.others.map((o) => o.name).join()}`).not.toMatch(/Work|Home/);
    expect(JSON.stringify(p.find('chat-open-crew'), (k, v) => (k === '_owner' ? undefined : v))).not.toContain(
      'harbor-shop',
    );
    turn(false);
    expect(words(p.who().children)).toBe('Claude (Work)');
  });
});

describe('the message box', () => {
  const Box = (Composer as unknown as { type: (p: Parameters<typeof Composer>[0]) => unknown }).type;
  const box = (busy: boolean, draft: string) => {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (/draft/.test(k) && !/files/.test(k) ? draft : null),
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    const act = { onSend: vi.fn(async () => true), onSendNow: vi.fn(async () => true), onInterrupt: vi.fn() };
    const drawn = draw(Box, {
      chatId: 7,
      cwd: 'C:\\work',
      busy,
      started: true,
      providerName: 'Claude',
      controls: 'the pickers',
      meter: 'the ring',
      onError: vi.fn(),
      onOpenSettings: vi.fn(),
      ...act,
    } as unknown as Parameters<typeof Composer>[0]);
    return { ...drawn, ...act, tools: drawn.find((p) => p.className === 'composer-tools')! };
  };

  it('holds the pickers and the ring in its own row, beside + and send', () => {
    const b = box(false, '');
    const pickers = b.find((p) => p.className === 'chat-controls')!;
    expect(words(pickers.children)).toBe('the pickersthe ring');
    expect(all(b.tools.children).some((n) => n.props === pickers)).toBe(true);
    expect(ids(b.tools.children)).toEqual(expect.arrayContaining(['attach', 'send']));
    expect(ids(pickers.children)).not.toContain('attach');
    expect(b.find('send')!.disabled).toBe(true);
  });

  it('while the chat works: Stop, and with words in the box Send now and Queue by name', async () => {
    const empty = box(true, '');
    expect(ids(empty.tools.children)).toContain('stop');
    expect(empty.find('queue-send')).toBeNull();
    empty.find('stop')!.onClick!();
    expect(empty.onInterrupt).toHaveBeenCalledOnce();

    const typed = box(true, 'One more thing');
    expect(words(typed.find('queue-send')!.children)).toBe('Queue');
    expect(words(typed.find('send-now')!.children)).toBe('Send now');
    typed.find('queue-send')!.onClick!();
    await typed.settle();
    expect(typed.onSend).toHaveBeenCalledOnce();
    expect(typed.onSendNow).not.toHaveBeenCalled();
  });
});

describe('the queue', () => {
  it('sits right on the message box, after everything else above it', () => {
    const p = pane();
    const main = p.find((x) => String(x.className ?? '').startsWith('chat-main'))!;
    const parts = (main.children as unknown[]).filter((c): c is Node => Boolean((c as Node | null)?.props));
    const at = parts.findIndex((n) => 'controls' in n.props!);
    expect(at).toBeGreaterThan(0);
    expect('queue' in parts[at - 1]!.props!).toBe(true);
  });
});
