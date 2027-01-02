import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const demo = { id: 'p1', name: 'Harbor', icon: 'leaf', color: '#22aa66' };
vi.mock('../../src/public-ui/profilesStore', () => ({
  useProfilesStore: () => ({ profileById: new Map([[demo.id, demo]]) }),
}));

import { ChatMark, useModelName } from '../../src/components/ChatMark';
import { ModelIcon } from '../../src/components/Icon';
import { ProfileGlyph } from '../../src/components/ProfileGlyph';

it('a chat on a model profile is called what I called the profile, and any other by its model', () => {
  const Name = ({ chat }: { chat: Parameters<ReturnType<typeof useModelName>>[0] }) => useModelName()(chat);
  const said = (chat: Parameters<typeof Name>[0]['chat']) => renderToStaticMarkup(createElement(Name, { chat }));
  expect(said({ provider: 'api', profileId: 'p1' })).toBe('Harbor');
  expect(said({ provider: 'api', profileId: 'gone' })).toBe('Model');
  expect(said({ provider: 'codex', profileId: null })).toBe('ChatGPT');
});

it("a chat in a list has its model profile's own shape, and any other its model's mark", () => {
  const own = ChatMark({ chat: { provider: 'api', profileId: 'p1' } });
  expect(own.type).toBe(ProfileGlyph);
  expect(own.props).toMatchObject({ icon: 'leaf', color: '#22aa66' });
  // A profile that was removed since, and a chat that is on none.
  expect(ChatMark({ chat: { provider: 'api', profileId: 'gone' } }).type).toBe(ModelIcon);
  expect(ChatMark({ chat: { provider: 'claude', profileId: null, claudeAccount: 'work' } }).props).toMatchObject({
    account: 'work',
  });
});
