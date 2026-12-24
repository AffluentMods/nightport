import { describe, expect, it } from 'vitest';
import { stepStatus, toolConnection, type LiveTools } from '../../src/getStarted/liveStatus';
import type { NextStep } from '../../src/getStarted/recommend';
import { defaultWizardState, parseWizardState } from '../../src/getStarted/wizardState';

describe('Get started remembers where I was', () => {
  it('reads back the step and what I picked', () => {
    const saved = JSON.stringify({
      step: 2,
      seen: [0, 1, 2],
      plan: 'max',
      creative: ['tripo', 'elevenlabs'],
      focus: ['roblox'],
      client: 'gemini',
      applied: { before: [{ taskDomain: 'coding', ranking: [{ provider: 'claude' }] }] },
    });
    const s = parseWizardState(saved, false);
    expect(s.step).toBe(2);
    expect(s.plan).toBe('max');
    expect(s.creative).toEqual(['tripo', 'elevenlabs']);
    expect(s.focus).toEqual(['roblox']);
    expect(s.client).toBe('gemini');
    expect(s.applied?.before).toHaveLength(1);
  });

  it('drops what it does not know and falls back to the start', () => {
    expect(parseWizardState(null, false)).toEqual(defaultWizardState(false));
    expect(parseWizardState('not json', true)).toEqual(defaultWizardState(true));
    const s = parseWizardState(JSON.stringify({ step: 9, plan: 'gold', creative: ['tripo', 'x', 'tripo'] }), false);
    expect(s.step).toBe(0);
    expect(s.plan).toBe('none');
    expect(s.creative).toEqual(['tripo']);
    expect(s.applied).toBeNull();
  });

  it('the step it opens on always counts as seen', () => {
    expect(parseWizardState(JSON.stringify({ step: 3, seen: [0] }), false).seen).toEqual([0, 3]);
  });
});

const server = (over: Partial<LiveTools['servers'][number]>): LiveTools['servers'][number] => ({
  name: 'x',
  enabled: true,
  transport: 'stdio',
  secretNames: [],
  oauthSignedIn: false,
  oauthExpired: false,
  ...over,
});
const step = (key: string): NextStep => ({ key, text: 'Turn it on.', target: 'tools', action: 'Open Tools and MCP' });

describe("Next steps see what's already connected", () => {
  it('an enabled Roblox Studio server is Connected; a turned-off one is not', () => {
    const on: LiveTools = { servers: [server({ name: 'roblox_studio', transport: 'http' })], createKeys: [] };
    expect(toolConnection('roblox-studio', on)).toBe('connected');
    const st = stepStatus(step('roblox'), [], on);
    expect(st.done).toBe(true);
    expect(st.connected[0]!.words).toBe('Connected');
    const off: LiveTools = { servers: [server({ name: 'roblox_studio', enabled: false })], createKeys: [] };
    expect(stepStatus(step('roblox'), [], off).done).toBe(false);
  });

  it('a Tripo or ElevenLabs server signed in through the browser is Connected (OAuth)', () => {
    const live: LiveTools = {
      servers: [
        server({ name: 'tripo', transport: 'http', oauthSignedIn: true }),
        server({ name: 'elevenlabs', transport: 'http', oauthSignedIn: true, oauthExpired: true }),
      ],
      createKeys: [],
    };
    expect(toolConnection('tripo', live)).toBe('oauth');
    // An expired sign-in and no key is not connected.
    expect(toolConnection('elevenlabs', live)).toBeNull();
    const st = stepStatus({ ...step('create'), target: 'create' }, ['tripo', 'elevenlabs'], live);
    expect(st.done).toBe(false);
    expect(st.connected.map((c) => c.words)).toEqual(['Connected (OAuth)']);
    expect(st.text).toContain('Add your ElevenLabs key');
  });

  it('a key saved in Create Studio counts too, and steps about no tool stay as they were', () => {
    const live: LiveTools = { servers: [], createKeys: ['elevenlabs'] };
    const st = stepStatus({ ...step('create'), target: 'create' }, ['elevenlabs'], live);
    expect(st.done).toBe(true);
    expect(st.connected[0]!.words).toBe('Connected');
    expect(stepStatus(step('assets'), ['elevenlabs'], live)).toEqual({
      done: false,
      connected: [],
      text: 'Turn it on.',
    });
  });
});
