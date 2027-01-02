import { describe, expect, it } from 'vitest';
import type { GitFile, HistoryItem } from '../../electron/shared/types';
import { changeKind, changeSentences, noteFrom, overallSentence, plainSentence } from '../../src/changeWords';
import { localAddresses, nextSteps } from '../../src/nextSteps';

let id = 0;
const says = (text: string, author = 'claude') =>
  ({ type: 'message', id: ++id, author, text, createdAt: '' }) as unknown as HistoryItem;
const step = (tool: string, input: unknown, more: object = {}) =>
  ({ type: 'tool', id: ++id, tool, input, ok: true, decision: 'allowed', ...more }) as unknown as HistoryItem;
const edit = (path: string) => step('Edit', { file_path: path });
const file = (more: Partial<GitFile> = {}): GitFile => ({
  path: 'a.ts',
  index: ' ',
  worktree: 'M',
  untracked: false,
  origPath: null,
  added: 2,
  removed: 1,
  ...more,
});

describe('the sentence for a changed file', () => {
  const of = (answer: string, path = 'src/forecast.ts', all = [path]) =>
    changeSentences([says('please', 'affluent'), edit(`C:\\work\\skylark\\${path}`), says(answer)], all).get(path);

  it.each([
    ['- `forecast.ts`: shows the saved forecast first. Then asks.', 'Shows the saved forecast first.'],
    ['- **src/forecast.ts** (changed): shows the saved forecast', 'Shows the saved forecast.'],
    ['1. [forecast.ts](src/forecast.ts#L4) - shows the saved forecast', 'Shows the saved forecast.'],
    ['| File | What |\n|---|---|\n| `forecast.ts` | Shows the saved forecast |', 'Shows the saved forecast.'],
    ['### forecast.ts\nIt shows the saved forecast.', 'It shows the saved forecast.'],
    ['All done. I made `forecast.ts` show the saved one.', 'I made forecast.ts show the saved one.'],
    // A path, a file name or code is written the way it is, also where a sentence begins.
    ['`src/forecast.ts` saves one unit for each city.', 'src/forecast.ts saves one unit for each city.'],
    ['forecast.ts now shows the saved one.', 'forecast.ts now shows the saved one.'],
    ['- `forecast.ts`: `load` reads the saved one first.', 'load reads the saved one first.'],
    ['- `forecast.ts`: loadSaved() runs first.', 'loadSaved() runs first.'],
  ])('comes from what the AI wrote: %s', (answer, sentence) => expect(of(answer)).toBe(sentence));

  it.each([
    ['a plan', "I'll make `forecast.ts` show the saved one."],
    ['a question', 'Should `forecast.ts` show the saved one?'],
    ['another file', '`myforecast.ts`: shows the saved one. `forecast.tsx`: shows it too.'],
    ['code', '```\nforecast.ts: shows the saved one\n```'],
  ])('is never taken from %s', (_what, answer) => expect(of(answer)).toBeUndefined());

  it('is not taken from before the file was touched, nor after only reading it', () => {
    const before = says('`forecast.ts`: crashes with no internet.');
    expect(changeSentences([before, edit('forecast.ts'), says('Done now.')], ['forecast.ts']).size).toBe(0);
    expect(changeSentences([step('Read', { file_path: 'forecast.ts' }), before], ['forecast.ts']).size).toBe(0);
    expect(
      changeSentences([step('Edit', { file_path: 'forecast.ts' }, { ok: false }), before], ['forecast.ts']).size,
    ).toBe(0);
  });

  it('tells two files of one name apart by their folder', () => {
    const answer = '- `a/index.ts`: opens the map.\n- `b/index.ts`: closes the map.\n- `index.ts`: something.';
    const items = [edit('a/index.ts'), edit('b/index.ts'), says(answer)];
    expect([...changeSentences(items, ['a/index.ts', 'b/index.ts']).values()]).toEqual([
      'Opens the map.',
      'Closes the map.',
    ]);
  });

  it('is the newest one, and never mine', () => {
    const items = [
      edit('a.ts'),
      says('`a.ts`: counts to ten.'),
      says('`a.ts`: counts to twenty.'),
      says('a.ts: breaks a lot', 'affluent'),
    ];
    expect(changeSentences(items, ['a.ts']).get('a.ts')).toBe('Counts to twenty.');
  });

  it('falls back to what Git counted', () => {
    expect(plainSentence(file())).toBe('2 lines added, 1 removed.');
    expect(plainSentence(file({ untracked: true, added: 1, removed: 0 }))).toBe('A new file, 1 line.');
    expect(plainSentence(file({ worktree: 'D', removed: 9 }))).toBe('This file was deleted.');
    expect(plainSentence(file({ added: null, removed: null }))).toBe('A file that is not text. It is different now.');
    expect(plainSentence(file({ index: 'R', origPath: 'old/b.ts', added: 0, removed: 0 }))).toBe('Was called b.ts.');
    expect([changeKind(file()), changeKind(file({ untracked: true })), changeKind(file({ index: 'U' }))]).toEqual([
      'Changed',
      'New',
      'Needs a choice',
    ]);
  });
});

describe('the sentence over all of them', () => {
  it('is the first whole one of the answer after the last change', () => {
    const items = [
      says('I will start with the cache.'),
      edit('a.ts'),
      says('## Done\n\nDone.\n\nForecasts are kept for 6 hours. More here.'),
    ];
    expect(overallSentence(items)).toBe('Forecasts are kept for 6 hours.');
  });
  it('is nothing when no answer came after a change', () => {
    expect(overallSentence([says('The map loads large pictures.')])).toBeNull();
    expect(overallSentence([says('Forecasts are kept for 6 hours.'), edit('a.ts')])).toBeNull();
  });
  it('makes a note for the commit only when it is short', () => {
    expect(noteFrom('Forecasts work with no internet.')).toBe('Forecasts work with no internet');
    expect(noteFrom('x '.repeat(60))).toBe('');
  });
});

describe('the next steps under an answer', () => {
  const list =
    '1. **Load smaller pictures on phones.** One small change.\n2. Keep the pictures.\n3. Load only what you see.';
  it('offers the first of a list of options', () => {
    expect(nextSteps(`The map is slow. Three ways to fix it, easiest first:\n\n${list}`)).toEqual([
      {
        id: 'first',
        label: 'Do the first one',
        send: 'Do the first one: Load smaller pictures on phones',
        question: 'The map is slow. Three ways to fix it, easiest first:',
      },
    ]);
  });
  it.each([
    ['a list of what it did', `I changed three things:\n\n${list}`],
    ['a list in the middle of a long answer', `Three ways to fix it:\n\n${list}\n\nOne.\n\nTwo.\n\nThree.`],
    ['options in a code block', `Ways:\n\`\`\`\n${list}\n\`\`\``],
    ['a question with two sides', 'Shall I delete it or keep it?'],
    ['a plain answer', 'The map loads large pictures.'],
  ])('offers nothing under %s', (_what, text) => expect(nextSteps(text)).toEqual([]));
  it('offers a yes to one clear question at the end', () => {
    expect(nextSteps('All of it works. Want me to add a test for it?').map((s) => s.send)).toEqual(['Yes, do it.']);
  });
  it('finds the addresses on this computer, and no others', () => {
    expect(
      localAddresses(
        'Open http://localhost:5173/map. Or https://example.com, http://127.0.0.1:8080, http://localhost.example.com',
      ),
    ).toEqual(['http://localhost:5173/map', 'http://127.0.0.1:8080']);
  });
});
