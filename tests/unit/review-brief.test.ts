import { expect, it } from 'vitest';
import { reviewBrief } from '../../electron/knowledge/review-brief';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import type { WorkspaceId } from '../../electron/shared/workspace';

it.each([
  ['improve this', 'desktop', 'keyboard focus'],
  ['make it better', 'web', 'keyboard focus'],
  ['This looks like shit, make it better', 'game', 'input and seed'],
  ['The HUD feels clunky', 'game', 'reading order'],
  ['these textures look muddy', 'desktop', 'UV checker'],
  ['polish this', 'vr', 'tracking loss'],
  ['make it better', 'backend', 'realistic input'],
  ['make it less generic', 'roblox', 'roblox/quality-evaluation'],
] as const)('routes %s in %s to readable guides', (text, ws, expected) => {
  const access = { workspaces: [ws as WorkspaceId], allowRoblox: ws === 'roblox' };
  const brief = reviewBrief(text, () => access);
  expect(brief).toContain(expected);
  expect(brief).toContain('two attempts');
  expect(brief).toContain('baseline artifact');
  expect(brief).toContain('Repeat baseline');
  expect(brief).toContain('unstable or missing evidence');
  if (expected === 'keyboard focus') expect(brief).toContain('320 CSS px');
  if (expected === 'input and seed') expect(brief).toContain('frame pacing');
  expect(brief).toContain('frame time or interaction cost');
  expect(brief).toContain('taste and feel');
  expect(brief).toContain('intended mood');
  expect(brief).toContain('change nothing');
  expect(brief).toContain('established style');
  expect(brief).toContain('proceed without asking again');
  expect(brief).toContain('ask which part');
  expect(brief).toContain('two concrete options');
  expect(brief).toContain('Wait for confirmation before editing');
  expect(brief).toContain('both orders');
  expect(brief).toContain('split verdict is no gain');
  expect(brief.length).toBeLessThan(1600);
  const ids = brief.match(/[a-z-]+\/[a-z-]+\/[a-z-]+/g)!;
  expect(ids.length).toBeGreaterThan(0);
  expect(
    knowledgeFor(access)
      .read({ ids })
      .entries.map((e) => e.id),
  ).toEqual(ids);
});
it('keeps gated material out when access changes', () => {
  expect(reviewBrief('make it better', () => ({ workspaces: ['roblox'], allowRoblox: false }))).not.toContain('roblox');
});
it('leaves unrelated messages and explicit exclusions alone', () => {
  for (const text of [
    'Hello',
    'Translate "make it better"',
    'Do not make it better',
    '/help make it better',
    'what does AI slop mean?',
    'Write a regex for looks bad',
    'The build failed',
    'make it better\ncode sample',
  ])
    expect(
      reviewBrief(text, () => {
        throw Error('unexpected lookup');
      }),
    ).toBe('');
});
