import { describe, expect, it } from 'vitest';
import { quoteOf, withQuote } from '../../src/chat/quote';

describe('reply quotes', () => {
  it('quotes each line, keeps blank lines inside the quote, and trims the ends', () => {
    expect(quoteOf('\n first\r\n\r\nsecond \n')).toBe('> first\n>\n> second');
  });

  it('goes below what was typed, with a blank line after it for the reply', () => {
    expect(withQuote('', 'hi')).toBe('> hi\n\n');
    expect(withQuote('my note  \n', 'hi')).toBe('my note\n\n> hi\n\n');
  });

  it('cuts a very long quote', () => {
    const q = quoteOf('a'.repeat(5000));
    expect(q.length).toBeLessThan(4010);
    expect(q.endsWith('...')).toBe(true);
  });
});
