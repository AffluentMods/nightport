import { describe, expect, it } from 'vitest';
import type { Chat } from '../../electron/shared/types';
import { grantedWorkspace, setWorkspaceGrant } from '../../electron/chat/workspace-grant';

// Project access for API chats: off until turned on, and tied to the folder and the connection
// it was given for.
describe('project access', () => {
  const settings = new Map<string, unknown>();
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  };
  const conns: Record<string, { id: string; kind: string; baseUrl: string | null }> = {
    a: { id: 'a', kind: 'openai-compatible', baseUrl: 'https://box.example/v1' },
    b: { id: 'b', kind: 'anthropic', baseUrl: null },
  };
  const profileConn: Record<string, string> = { p1: 'a', p2: 'b' };
  const profiles = {
    getProfile: (id: string) => ({ connectionId: profileConn[id]! }),
    bareConnection: (id: string) => conns[id]!,
  } as never;
  const chat = (profileId: string | null, provider = 'api') => ({ id: 7, provider, profileId }) as unknown as Chat;

  it('is off until turned on, then only for that folder and connection', () => {
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/repo')).toBeNull();
    setWorkspaceGrant(store, profiles, chat('p1'), 'C:/repo', true);
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/repo')).toBe('C:/repo');
    // Another folder (a worktree), another profile's connection: off.
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/other')).toBeNull();
    expect(grantedWorkspace(store, profiles, chat('p2'), 'C:/repo')).toBeNull();
    // The connection's address changed: off.
    conns.a!.baseUrl = 'https://elsewhere.example/v1';
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/repo')).toBeNull();
    conns.a!.baseUrl = 'https://box.example/v1';
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/repo')).toBe('C:/repo');
    setWorkspaceGrant(store, profiles, chat('p1'), 'C:/repo', false);
    expect(grantedWorkspace(store, profiles, chat('p1'), 'C:/repo')).toBeNull();
  });

  it('is only for chats on a model profile', () => {
    expect(() => setWorkspaceGrant(store, profiles, chat(null, 'claude'), 'C:/repo', true)).toThrow('model profile');
    expect(grantedWorkspace(store, profiles, chat('p1', 'claude'), 'C:/repo')).toBeNull();
  });
});
