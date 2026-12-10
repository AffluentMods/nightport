import { describe, expect, it } from 'vitest';
import { caretAfterArrow } from '../../src/selectAllArrows';

const none = { shift: false, ctrl: false, alt: false, meta: false };
const box = (value: string, selectionStart: number, selectionEnd: number) => ({ value, selectionStart, selectionEnd });

describe('arrows with everything selected', () => {
  it('Up goes to the very start and Down to the very end', () => {
    const text = 'first line\nsecond line\nthird';
    expect(caretAfterArrow('ArrowUp', box(text, 0, text.length), none)).toBe(0);
    expect(caretAfterArrow('ArrowDown', box(text, 0, text.length), none)).toBe(text.length);
  });

  it('leaves every other case to the browser', () => {
    const text = 'first line\nsecond line';
    // A caret, or part of the text selected.
    expect(caretAfterArrow('ArrowUp', box(text, 5, 5), none)).toBeNull();
    expect(caretAfterArrow('ArrowUp', box(text, 0, 5), none)).toBeNull();
    expect(caretAfterArrow('ArrowUp', box(text, 3, text.length), none)).toBeNull();
    // Shift+Up changes the selection; other keys and an empty box are not ours.
    expect(caretAfterArrow('ArrowUp', box(text, 0, text.length), { ...none, shift: true })).toBeNull();
    expect(caretAfterArrow('ArrowLeft', box(text, 0, text.length), none)).toBeNull();
    expect(caretAfterArrow('ArrowUp', box('', 0, 0), none)).toBeNull();
  });
});
