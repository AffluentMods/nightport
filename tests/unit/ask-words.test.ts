import { expect, test } from 'vitest';
import { askedFor } from '../../electron/chat/ask-words';

test('a notification says what is asked in plain words, whichever AI asks', () => {
  for (const tool of ['Bash', 'PowerShell', 'Shell']) expect(askedFor(tool)).toBe('wants to run a command');
  for (const tool of ['Edit', 'Patch', 'write_to_file']) expect(askedFor(tool)).toBe('wants to change a file');
  expect(askedFor('mcp__calendar__add_event')).toBe('wants to use add_event (calendar)');
  expect(askedFor('draw_map')).toBe('wants to use draw_map');
});
