import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p, isRemote: false }));

import { focusEdge, rowAfterKey, tabAfterKey } from '../../src/components/focus-moves';
import type { Handoff, NoteItem, PendingCards } from '../../electron/shared/types';
import { buildHomeNeeds } from '../../src/components/HomePane';
import { needsLede } from '../../src/components/needs/words';
import { needsYouTotal } from '../../src/components/needsYouLogic';
import { scanWords } from '../../src/gameStudio/model';

const read = (file: string) => readFileSync(new URL(`../../src/components/${file}`, import.meta.url), 'utf8');

describe('the keyboard in lists and tabs', () => {
  it('goes through a list and stops at its ends', () => {
    expect(rowAfterKey('ArrowDown', 0, 3)).toBe(1);
    expect(rowAfterKey('ArrowDown', 2, 3)).toBe(2);
    expect(rowAfterKey('ArrowUp', 0, 3)).toBe(0);
    expect(rowAfterKey('End', 0, 3)).toBe(2);
    expect(rowAfterKey('Home', 2, 3)).toBe(0);
    // From outside the list (the search box), down is its first row.
    expect(rowAfterKey('ArrowDown', -1, 3)).toBe(0);
  });

  it('goes round a row of tabs', () => {
    expect(tabAfterKey('ArrowRight', 2, 3)).toBe(0);
    expect(tabAfterKey('ArrowLeft', 0, 3)).toBe(2);
    expect(tabAfterKey('End', 0, 3)).toBe(2);
  });

  it('leaves every other key, and an empty list, alone', () => {
    for (const key of ['Enter', ' ', 'Tab', 'Escape', 'a']) {
      expect(rowAfterKey(key, 0, 3)).toBeNull();
      expect(tabAfterKey(key, 0, 3)).toBeNull();
    }
    expect(tabAfterKey('ArrowDown', 0, 3)).toBeNull();
    expect(rowAfterKey('ArrowDown', -1, 0)).toBeNull();
  });

  it('takes the first or last thing in a dialog that accepts the focus', () => {
    const doc = { activeElement: null as unknown };
    vi.stubGlobal('document', doc);
    const stop = (o: { tabIndex?: number; shown?: boolean; refuses?: boolean } = {}) => {
      const el = {
        tabIndex: o.tabIndex ?? 0,
        checkVisibility: () => o.shown ?? true,
        focus: () => {
          if (!o.refuses) doc.activeElement = el;
        },
      };
      return el;
    };
    const [hidden, off, first, last, refuses] = [
      stop({ shown: false }),
      stop({ tabIndex: -1 }),
      stop(),
      stop(),
      stop({ refuses: true }),
    ];
    const box = { ...stop(), querySelectorAll: () => [hidden, off, first, last, refuses] };
    focusEdge(box as unknown as HTMLElement, 'first');
    expect(doc.activeElement).toBe(first);
    focusEdge(box as unknown as HTMLElement, 'last');
    expect(doc.activeElement).toBe(last);
    vi.unstubAllGlobals();
  });
});

describe('how many things wait for me', () => {
  it('is the same number everywhere: the sidebar, Home, its See all, and what the lists show', () => {
    // One handoff and one note used to say "1 thing needs your answer" above two cards.
    const counts = {
      goAheads: 2,
      deliverablesWaiting: 0,
      handoffsWaiting: 1,
      setupProposals: 1,
      huddlesWaiting: 0,
      notesWaiting: 1,
    };
    const chat = { chatId: 1, chatTitle: 'Runner', projectId: 10, projectName: 'harbor', provider: 'claude' };
    const ask = (requestId: string) => ({ requestId, tool: 'Bash', input: { command: 'npm test' } });
    const home = buildHomeNeeds({
      cards: [{ ...chat, pending: [ask('a'), ask('b')], askedAt: {} } as unknown as PendingCards],
      deliverables: [],
      handoffs: [
        { id: 3, status: 'draft', projectId: 10, proposer: 'gemini', chatTitle: 'Runner', summary: 'x' } as Handoff,
        { id: 4, status: 'sent', projectId: 10, proposer: 'gemini', chatTitle: 'Runner', summary: 'x' } as Handoff,
      ],
      notes: [{ id: 5, status: 'pending', projectId: null, projectName: null, text: 'Use pnpm' } as NoteItem],
      setups: 1,
      waitingChatIds: new Set([1]),
      chatsById: new Map(),
      projectName: () => 'harbor',
      aiName: () => 'Claude',
      maxItems: 99,
    });
    expect(needsYouTotal(counts)).toBe(5);
    expect(home.total).toBe(5);
    expect(home.items).toHaveLength(5);
    // Needs you says it in two parts that add up to it.
    expect(needsLede(1, 5 - 2, 2)).toBe(
      '2 questions from 1 chat wait for an answer, and 3 things wait for a look from you. The rest go on working.',
    );
  });
});

describe('workspace setup', () => {
  it('says it is still looking, and then what came of it', () => {
    expect(scanWords(true, null)).toContain('Looking through the folder');
    expect(scanWords(false, 2)).toContain('detected');
    expect(scanWords(false, 0)).toContain('Nothing in the folder');
    // It could not be read: no claim about what is in it.
    expect(scanWords(false, null)).toBe('Choose all that fit.');
  });
});

describe('kept as they were', () => {
  it('a request that takes the last one’s place still waits 450 ms before it can be pressed', () => {
    const pane = read('NeedsYouPane.tsx');
    expect(read('useCardGuard.ts')).toContain('const SETTLE_MS = 450;');
    expect(pane).toContain('useCardGuard(');
    expect(pane).toMatch(/<fieldset[^>]*disabled=\{/);
  });

  it('the switch over the list has both names, and the list stays when the window is low', () => {
    const sidebar = read('Sidebar.tsx');
    expect(sidebar).toMatch(/label: 'Projects'/);
    expect(sidebar).toMatch(/label: 'Folders'/);
    expect(read('project-rows.css')).toMatch(/@media \(max-height: 520px\)/);
  });
});
