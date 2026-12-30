import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p, isRemote: false }));

import { focusEdge, rowAfterKey, tabAfterKey } from '../../src/components/focus-moves';
import { homeAsking } from '../../src/components/HomePane';
import { needsYouTotal } from '../../src/components/needsYouLogic';
import { linksMatching } from '../../src/components/SettingsPane';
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
  it('is the same on Home as on Needs you, with the setup another AI proposed in it', () => {
    const page = needsYouTotal({
      goAheads: 3,
      deliverablesWaiting: 2,
      handoffsWaiting: 1,
      setupProposals: 2,
      huddlesWaiting: 1,
    });
    // What Home lists (all but the setup), and its live counts.
    expect(homeAsking({ listed: 7, requests: 3, handoffs: 1, huddles: 1, setups: 2 })).toBe(page);
  });

  it('goes by the live counts while the lists are still loading', () => {
    expect(homeAsking({ listed: 0, requests: 2, handoffs: 1, huddles: 1, setups: 0 })).toBe(4);
  });
});

describe('searching Settings', () => {
  it('finds the pages that open on their own', () => {
    expect(linksMatching('skills').map((l) => l.page)).toEqual(['skills']);
    expect(linksMatching('usage LIMIT').map((l) => l.page)).toEqual(['orchestrator']);
    expect(linksMatching('memory').map((l) => l.page)).toEqual(['notes']);
  });

  it('finds none without a search, or for one that fits none', () => {
    expect(linksMatching('  ')).toEqual([]);
    expect(linksMatching('zzqqxx')).toEqual([]);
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
    expect(pane).toContain('const SETTLE_MS = 450;');
    expect(pane).toMatch(/<fieldset disabled=\{arriving\} key=\{current\.key\}>/);
  });

  it('the switch over the list has both names, and the list stays when the window is low', () => {
    const sidebar = read('Sidebar.tsx');
    expect(sidebar).toMatch(/label: 'Projects'/);
    expect(sidebar).toMatch(/label: 'Folders'/);
    expect(read('project-rows.css')).toMatch(/@media \(max-height: 520px\)/);
  });
});
