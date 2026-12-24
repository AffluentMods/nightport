import { describe, expect, it, vi } from 'vitest';
import { uncaughtHandler } from '../../electron/uncaught';

const setup = (state: { closing?: boolean; ready?: boolean }) => {
  const error = vi.fn();
  const box = vi.fn();
  const note = vi.fn();
  const handle = uncaughtHandler({
    log: { file: 'main.log', info: vi.fn(), warn: vi.fn(), error },
    closing: () => state.closing ?? false,
    ready: () => state.ready ?? true,
    box,
    note,
  });
  return { handle, error, box, note };
};

describe('an error nothing caught', () => {
  it('is in the log every time, and said once over the window', () => {
    const t = setup({});
    t.handle('exception', new Error('the disk is full'));
    t.handle('exception', new Error('the disk is full'));
    expect(t.error).toHaveBeenCalledTimes(2);
    expect(t.error.mock.calls[0]![0]).toBe('uncaught_exception');
    expect(t.error.mock.calls[0]![1]).toMatchObject({ error: 'the disk is full', closing: false });
    expect(t.note).toHaveBeenCalledTimes(1);
    expect(t.note.mock.calls[0]![0]).toContain('the disk is full');
    expect(t.box).not.toHaveBeenCalled();
  });

  it('never holds up the way out', () => {
    const t = setup({ closing: true });
    t.handle('exception', new Error('database is not open'));
    expect(t.error).toHaveBeenCalledTimes(1);
    expect(t.note).not.toHaveBeenCalled();
    expect(t.box).not.toHaveBeenCalled();
  });

  it('before the window is there it says so in a box', () => {
    const t = setup({ ready: false });
    t.handle('exception', 'no window yet');
    expect(t.box).toHaveBeenCalledWith('Nightport had a problem while starting: no window yet');
  });

  it('a promise nobody waited for is a line in the log', () => {
    const t = setup({});
    t.handle('rejection', new Error('gone'));
    expect(t.error.mock.calls[0]![0]).toBe('unhandled_rejection');
    expect(t.note).not.toHaveBeenCalled();
  });
});
