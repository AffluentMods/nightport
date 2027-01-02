// One name for each AI on every screen, and what was saved under an old one.
import { expect, it } from 'vitest';
import { inNewWords, nameOfToday, providerCalled, searchNames } from '../../electron/shared/ai-names';
import { looksLikeCode, startWithCapital } from '../../electron/shared/sentence';
import { PROVIDER_NAMES } from '../../electron/shared/types';
import { NAMES } from '../../electron/memory/export';
import { MODEL_NAMES } from '../../src/components/Icon';

it('ChatGPT has one name, on every list', () => {
  expect(PROVIDER_NAMES.codex).toBe('ChatGPT');
  expect(MODEL_NAMES.codex).toBe('ChatGPT');
  expect(NAMES.codex).toBe('ChatGPT');
});

it.each([
  ['Switched from Claude to Codex, which reads this chat.', 'Switched from Claude to ChatGPT, which reads this chat.'],
  [
    "Codex: The plan is used up. Codex's limit is back at 5.",
    "ChatGPT: The plan is used up. ChatGPT's limit is back at 5.",
  ],
  ['You left Codex ("Codex tests") out.', 'You left ChatGPT ("Codex tests") out.'],
])('a saved line is shown in the words of today: %s', (saved, shown) => expect(inNewWords(saved)).toBe(shown));

it.each([
  "Codex isn't installed. Install the Codex app, or run npm i -g @openai/codex, then send again.",
  'Unable to locate Codex CLI binaries.',
  'The model gpt-5-codex is busy.',
  'See src/Codex/run.ts and Codex.md.',
])('but the program keeps its name: %s', (line) => expect(inNewWords(line)).toBe(line));

it("a saved name changes, and the account's own name in it does not", () => {
  expect(nameOfToday('Codex')).toBe('ChatGPT');
  expect(nameOfToday('Codex (Home Codex)')).toBe('ChatGPT (Home Codex)');
  expect(nameOfToday('Codex, GPT-5')).toBe('ChatGPT, GPT-5');
  expect(nameOfToday('Codex helper')).toBe('Codex helper');
});

it('the old name still finds it', () => {
  expect([providerCalled('Codex'), providerCalled('ChatGPT'), providerCalled('Claude')]).toEqual([
    'codex',
    'codex',
    'claude',
  ]);
  expect(providerCalled('Lantern')).toBeNull();
  expect(providerCalled(null)).toBeNull();
  expect(searchNames('codex')).toBe('ChatGPT Codex');
  expect(searchNames('gemini')).toBe('Gemini');
});

it.each([
  'src/units.ts',
  'units.ts:',
  '(src\\units.ts)',
  '.env',
  '@scope/name',
  'loadCity',
  'max_wind',
  'run()',
  'a::b',
])('%s looks like code and keeps its first letter', (word) => {
  expect(looksLikeCode(word)).toBe(true);
  expect(startWithCapital(`${word} saves it.`)).toBe(`${word} saves it.`);
});

it.each(['shows', 'done.', 'it’s', '"saved"', 'well-known', 'a'])('%s is a word', (word) =>
  expect(looksLikeCode(word)).toBe(false),
);

it('a sentence of plain words begins with a capital', () => {
  expect(startWithCapital('shows src/units.ts first.')).toBe('Shows src/units.ts first.');
  expect(startWithCapital('')).toBe('');
});
