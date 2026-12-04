import { describe, expect, it } from 'vitest';
import { stepsWords } from '../../src/words';

// The one line a run of steps folds into, as Claude's app sums them up.

describe('steps in a few words', () => {
  it('says what each kind of step did, in the order they ran, and counts repeats', () => {
    expect(stepsWords(['WebSearch', 'WebFetch', 'WebFetch', 'Grep'])).toBe(
      'Searched the web, read 2 web pages, searched the code',
    );
    expect(stepsWords(['Bash'])).toBe('Ran a command');
    expect(stepsWords(['Write', 'Write'])).toBe('Wrote 2 files');
  });

  it("treats Edit and MultiEdit as one kind, and keeps Nightport's and the lab's tool words", () => {
    expect(stepsWords(['Edit', 'MultiEdit'])).toBe('Edited 2 files');
    expect(stepsWords(['mcp__switchboard__search_vault', 'mcp__lab__run_tool'])).toBe(
      'Searched the vault, looked something up in the lab',
    );
  });

  it("names another server's tool by its own name, and counts kinds past three", () => {
    expect(stepsWords(['mcp__brave_search__web_search', 'mcp__brave_search__web_search'])).toBe(
      'Used web_search 2 times',
    );
    expect(stepsWords(['Read', 'Grep', 'Bash', 'WebSearch', 'Glob'])).toBe(
      'Read a file, searched the code, ran a command, and 2 more kinds of step',
    );
  });
});
