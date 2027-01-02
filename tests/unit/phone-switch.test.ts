// What a chat may do once a phone gave it to another AI: never more than before, over every way there is.
import { describe, expect, it } from 'vitest';
import { modeFromPhone, stricterMode } from '../../electron/link/phone-switch';
import type { ChatPermissionMode, ProviderId } from '../../electron/shared/types';

const AIS: ProviderId[] = ['claude', 'codex', 'gemini', 'ollama', 'api', 'claude-api'];
const MODES: ChatPermissionMode[] = ['plan', 'default', 'acceptEdits', 'auto', 'fullAuto'];

/** What an AI really does in a mode: 0 looks only, 1 asks, 2 works in the folder unasked, 3 and without its fence. */
const free = (ai: ProviderId, mode: ChatPermissionMode): number => {
  const auto = mode === 'auto' || mode === 'fullAuto';
  if (ai === 'claude') return mode === 'plan' ? 0 : auto ? 2 : 1;
  if (ai === 'codex') return mode === 'plan' ? 0 : auto ? 3 : 2;
  return ai === 'gemini' ? 2 : 0;
};

describe('modeFromPhone', () => {
  it('never lets a chat do more with the next AI, from every AI in every mode, also over two switches', () => {
    for (const from of AIS)
      for (const mode of MODES)
        for (const to of AIS) {
          const next = modeFromPhone({ provider: from, permissionMode: mode }, to);
          const way = `${from} ${mode} to ${to}`;
          if (next === null) {
            expect(to, way).toBe('gemini');
            expect(free(from, mode), way).toBeLessThan(2);
            continue;
          }
          expect(free(to, next), way).toBeLessThanOrEqual(free(from, mode));
          for (const last of AIS) {
            const then = modeFromPhone({ provider: to, permissionMode: next }, last);
            if (then) expect(free(last, then), `${way} to ${last}`).toBeLessThanOrEqual(free(from, mode));
          }
        }
  });

  it('puts the chat on the strictest way the next AI has, or says no where it has none', () => {
    const to = (provider: ProviderId, permissionMode: ChatPermissionMode, next: ProviderId) =>
      modeFromPhone({ provider, permissionMode }, next);
    for (const from of ['ollama', 'api', 'claude-api'] as const) {
      expect(to(from, 'auto', 'gemini')).toBeNull();
      expect(to(from, 'auto', 'codex')).toBe('plan');
      expect(to(from, 'default', 'claude')).toBe('plan');
    }
    for (const asks of ['default', 'acceptEdits'] as const) {
      expect(to('claude', asks, 'gemini')).toBeNull();
      expect(to('claude', asks, 'codex')).toBe('plan');
    }
    // One that works without asking goes on doing so, in the project's folder.
    expect(to('claude', 'auto', 'gemini')).toBe('default');
    expect(to('claude', 'auto', 'codex')).toBe('default');
    expect(to('codex', 'auto', 'claude')).toBe('auto');
    expect(to('gemini', 'default', 'claude')).toBe('default');
    // The same AI, another account of it: nothing changes.
    expect(to('claude', 'auto', 'claude')).toBe('auto');
  });

  it('stricterMode takes the one that does less by itself', () => {
    expect(stricterMode('auto', 'plan')).toBe('plan');
    expect(stricterMode('plan', 'auto')).toBe('plan');
    expect(stricterMode('fullAuto', 'default')).toBe('default');
  });
});
