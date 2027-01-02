import { expect, test } from 'vitest';
import { fenceNote } from '../../electron/browser/protocol';
import { failureReason } from '../../src/components/failureReason';

test('a failed browser step says why, not the note for the AI over it', () => {
  expect(failureReason(`Error: ${fenceNote('The browser took too long to answer.')}`)).toBe(
    'The browser took too long to answer.',
  );
  expect(failureReason('exit code 1\nmore')).toBe('exit code 1');
  expect(failureReason(null)).toBe('');
});
