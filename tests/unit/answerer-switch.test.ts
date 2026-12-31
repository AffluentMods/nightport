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
            }),
        )
        .map((a) => a.key);
    expect(available('removed')).toEqual(['default', 'work']);
    expect(available(null)).toEqual(['work']);
    expect(available('work')).toEqual(['default']);
  });
}
