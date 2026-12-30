import { describe, expect, it } from 'vitest';
import { stepLabel, stepFailed, shortPath, toolSummary } from '../../src/components/ToolCard';

describe('tool summaries', () => {
  it('keeps the end of a long path, which says what the file is', () => {
    const long = 'C:\\Users\\me\\Nightport\\chats\\2026-11-16 Login page polish (12)\\artifacts\\notes.md';
    expect(shortPath(long)).toBe('...\\2026-11-16 Login page polish (12)\\artifacts\\notes.md');
    expect(shortPath('src/app.ts')).toBe('src/app.ts');
    expect(shortPath(`/a/${'x'.repeat(80)}/file.md`)).toBe('.../file.md');
    expect(toolSummary('Write', { file_path: long })).toMatch(/artifacts\\notes\.md$/);
    expect(toolSummary('Bash', { command: 'npm test' })).toBe('npm test');
  });
});

it('keeps external tools distinct and separates permission decisions from failed attempts', () => {
  expect(stepLabel('mcp__switchboard__team_work')).toBe('Team tasks');
  expect(stepLabel('mcp__switchboard__game_proof')).toBe('Game proof');
  expect(stepLabel('mcp__external__team_work')).toBe('mcp__external__team_work');
  expect(stepFailed({ decision: 'rule_denied', ok: false })).toBe(false);
  expect(stepFailed({ decision: 'denied', ok: false })).toBe(false);
  expect(stepFailed({ decision: 'allowed', ok: false })).toBe(true);
});
