import { describe, expect, it } from 'vitest';
import { shortPath, toolSummary } from '../../src/components/ToolCard';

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
