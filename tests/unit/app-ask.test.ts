import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { createAsker, type AskEvent } from '../../electron/ipc/ask';

// The main process's questions go to Nightport's own dialog; the native box asks only when the
// window can't (no window, still loading, or it never says the question is on screen).
const fakeWindow = (state: { loading?: boolean; crashed?: boolean } = {}) => {
  const sent: AskEvent[] = [];
  const win = {
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => true,
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => state.crashed ?? false,
      isLoading: () => state.loading ?? false,
      send: (_channel: string, e: AskEvent) => sent.push(e),
    },
  } as unknown as BrowserWindow;
  return { win, sent };
};

describe('questions from the main process', () => {
  it('asks in the window and takes its answer, with no native box', async () => {
    const { win, sent } = fakeWindow();
    const native = vi.fn(async () => ({ response: 1 }));
    const asker = createAsker({ window: () => win, native, seenMs: 50 });
    const answer = asker.ask({ title: 'Close?', confirm: 'Close anyway' });
    expect(sent).toHaveLength(1);
    asker.seen(sent[0]!.id);
    await new Promise((r) => setTimeout(r, 80));
    asker.answer(sent[0]!.id, false);
    expect(await answer).toBe(false);
    expect(native).not.toHaveBeenCalled();
  });

  it('falls back to the native box when the window never shows it, and ignores a late answer', async () => {
    const { win, sent } = fakeWindow();
    const native = vi.fn(async () => ({ response: 1 }));
    const asker = createAsker({ window: () => win, native, seenMs: 20 });
    const answer = asker.ask({ title: 'Raise the cap?', confirm: 'Raise cap' });
    expect(await answer).toBe(true);
    expect(native).toHaveBeenCalledTimes(1);
    asker.answer(sent[0]!.id, false);
  });

  it('asks natively when the window reloads after showing a question', async () => {
    const { win, sent } = fakeWindow();
    const native = vi.fn(async () => ({ response: 1 }));
    const asker = createAsker({ window: () => win, native, seenMs: 20 });
    const answer = asker.ask({ title: 'Close?', confirm: 'Close anyway' });
    asker.seen(sent[0]!.id);
    asker.reset();
    expect(await answer).toBe(true);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('asks natively when there is no window or it is still loading', async () => {
    const native = vi.fn(async (_win: unknown, _opts: unknown) => ({ response: 0 }));
    expect(await createAsker({ window: () => null, native }).ask({ title: 'Link?', confirm: 'Link' })).toBe(false);
    const { win, sent } = fakeWindow({ loading: true });
    expect(await createAsker({ window: () => win, native }).ask({ title: 'Link?', confirm: 'Link' })).toBe(false);
    expect(sent).toHaveLength(0);
    expect(native).toHaveBeenCalledTimes(2);
    // Cancel is the first button and the default, so Esc or closing the box never says yes.
    expect(native.mock.calls[0]![1]).toMatchObject({ buttons: ['Cancel', 'Link'], defaultId: 0, cancelId: 0 });
  });
});
