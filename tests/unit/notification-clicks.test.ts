import { runInNewContext } from 'node:vm';
import pack from '../../electron/knowledge/packs/notification-clicks.json';

import { expect, it, vi } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'desktop/window-lifecycle/notification-clicks';
const query = 'clicking the notification opens the wrong window';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['desktop'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'stop desktop alerts during quiet hours',
      'toast click opens the wrong chat',
      'silent notification still shows a banner',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    expect(reader.read({ ids: [id] }).entries[0]?.body).toContain('22:00');
  }
});
// Exercise only the checked-in example. The context contains no Electron or OS API.
const code = pack[0]!.body.split('```js\n')[1]!.split('```')[0]!;
type Route = { account: string; workspace: string; chat: string; expires: number };
function fakeWindow(account = 'alice') {
  return {
    account,
    ready: true,
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: vi.fn(),
    show: vi.fn(),
    openChat: vi.fn(),
  };
}
const { delivery, activate } = runInNewContext(code + '\n;({delivery,activate})', {}, { timeout: 1000 }) as {
  delivery: (now: number, start: number, end: number, muted: boolean, sound: boolean) => string;
  activate: (
    key: string,
    routes: Map<string, Route>,
    account: string,
    windows: Map<string, ReturnType<typeof fakeWindow>>,
    now: number,
  ) => string;
};

it('uses half-open quiet hours and keeps mute distinct from a silent banner', () => {
  for (let minute = 0; minute < 1440; minute++) {
    const overnight = (minute + 120) % 1440 < 540;
    expect(delivery(minute, 1320, 420, false, true)).toBe(overnight ? 'inbox' : 'banner');
    expect(delivery(minute, 720, 780, false, false)).toBe(Math.floor(minute / 60) === 12 ? 'inbox' : 'silent');
    expect(delivery(minute, 30, 30, false, true)).toBe('banner');
    expect(delivery(minute, 30, 30, true, true)).toBe('inbox');
  }
});
function fixture() {
  const harbor = fakeWindow(),
    orchard = fakeWindow();
  const windows = new Map([['Orchard', orchard]]);
  const routes = new Map([['k', { account: 'alice', workspace: 'Harbor', chat: 'build', expires: 10 }]]);
  const click = (account = 'alice', now = 5, key = 'k') => activate(key, routes, account, windows, now);
  return { windows, harbor, orchard, click };
}
it('waits for the intended renderer and consumes the click before a second callback', () => {
  const { windows, harbor, orchard, click } = fixture();
  expect(click()).toBe('wait');
  windows.set('Harbor', harbor);
  harbor.ready = false;
  expect(click()).toBe('wait');
  harbor.ready = true;
  expect(click('bob')).toBe('ignore');
  expect(harbor.show).not.toHaveBeenCalled();
  harbor.show.mockImplementationOnce(() => expect(click()).toBe('ignore'));
  expect(click()).toBe('opened');
  expect(click()).toBe('ignore');
  expect(harbor.restore).toHaveBeenCalledBefore(harbor.show);
  expect(harbor.show).toHaveBeenCalledBefore(harbor.openChat);
  expect(harbor.openChat.mock.calls).toEqual([['build']]);
  expect(orchard.show).not.toHaveBeenCalled();
  expect(orchard.openChat).not.toHaveBeenCalled();
});
it('rejects stale or unknown routes and skips closed or mismatched windows', () => {
  const { windows, harbor, click } = fixture();
  windows.set('Harbor', harbor);
  expect(click('alice', 10)).toBe('ignore');
  expect(click('alice', 5, 'missing')).toBe('ignore');
  harbor.account = 'bob';
  expect(click()).toBe('wait');
  harbor.account = 'alice';
  harbor.isDestroyed = () => true;
  expect(click()).toBe('wait');
  expect(harbor.show).not.toHaveBeenCalled();
  expect(harbor.openChat).not.toHaveBeenCalled();
});
