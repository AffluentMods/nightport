import { describe, expect, it, vi } from 'vitest';
import type { ProviderAccountInfo, ProviderStatus } from '../../electron/shared/types';

vi.stubGlobal('window', { switchboard: {} });
const { readyNames, readyWords } = await import('../../src/settings/useAis');

const account = (provider: 'claude' | 'codex', signedIn: boolean) => ({ provider, signedIn }) as ProviderAccountInfo;
const status = (id: string, ok: boolean) => ({ id, ok }) as ProviderStatus;

describe('which AIs are ready, as Common and Your AIs say it', () => {
  const accounts = [account('claude', false), account('claude', true), account('codex', false)];

  it('Gemini only when its own program says so, not because it is installed', () => {
    const statuses = [status('gemini', true), status('ollama', false)];
    expect(readyNames({ accounts, statuses, gemini: 'sign-in' })).toEqual(['Claude']);
    expect(readyNames({ accounts, statuses, gemini: 'ready' })).toEqual(['Claude', 'Gemini']);
  });

  it('says nothing yet until every one of them has answered', () => {
    expect(readyNames({ accounts, statuses: [], gemini: null })).toBeNull();
    expect(readyNames({ accounts: null, statuses: [], gemini: 'ready' })).toBeNull();
    expect(readyWords(null)).toBe('Looking which are ready');
    expect(readyWords(null, true)).toBe('Could not look which are ready');
    expect(readyWords([])).toBe('None is ready yet');
    expect(readyWords(['Claude', 'ChatGPT', 'Gemini'])).toBe('Claude, ChatGPT and Gemini are ready');
  });
});
