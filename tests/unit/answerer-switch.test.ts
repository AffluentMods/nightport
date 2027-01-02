import { expect, it, vi } from 'vitest';
import { isAnswering, type Answerer } from '../../src/answerers';

vi.mock('../../src/claudeAccounts', () => ({}));
vi.mock('../../src/public-ui/profilesStore', () => ({}));
vi.mock('../../src/recording', () => ({}));

for (const provider of ['claude', 'codex'] as const) {
  it(provider + ' keeps replacement accounts visible if a saved account is missing', () => {
    const field = provider === 'claude' ? 'claudeAccount' : 'codexAccount';
    const choices: Answerer[] = [null, 'work'].map((id) => ({
      key: id ?? 'default',
      provider,
      name: id ?? 'Personal',
      [field]: id,
    }));
    const available = (id: string | null) =>
      choices
        .filter(
          (a) =>
            !isAnswering(a, {
              provider,
              claudeAccount: provider === 'claude' ? id : null,
              codexAccount: provider === 'codex' ? id : null,
              profileId: null,
            }),
        )
        .map((a) => a.key);
    expect(available('removed')).toEqual(['default', 'work']);
    expect(available(null)).toEqual(['work']);
    expect(available('work')).toEqual(['default']);
  });
}

it('api matches only the chat profile and offers every saved profile when the active one is missing', () => {
  const choices: Answerer[] = [
    { key: 'claude', provider: 'claude', name: 'Claude', claudeAccount: null },
    { key: 'profile-p1', provider: 'api', name: 'Fast Local', profileId: 'p1' },
    { key: 'profile-p2', provider: 'api', name: 'Deep Cloud', profileId: 'p2' },
  ];
  const available = (profileId: string | null) =>
    choices
      .filter(
        (a) =>
          !isAnswering(a, {
            provider: 'api',
            claudeAccount: null,
            codexAccount: null,
            profileId,
          }),
      )
      .map((a) => a.key);

  expect(available('p1')).toEqual(['claude', 'profile-p2']);
  expect(available('p2')).toEqual(['claude', 'profile-p1']);
  expect(available('deleted-profile')).toEqual(['claude', 'profile-p1', 'profile-p2']);
  expect(available(null)).toEqual(['claude', 'profile-p1', 'profile-p2']);
});
