import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { WORKSPACE_IDS, type WorkspaceId } from '../../electron/shared/workspace';

interface BeginnerQuestion {
  set: 'dev' | 'held-out';
  workspace: WorkspaceId;
  kind: 'answer' | 'none';
  query: string;
  expect: string[];
}

const questions = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'knowledge-beginner-sets.json'), 'utf8'),
) as BeginnerQuestion[];
const catalog = bundledKnowledge();
const NOW = new Date('2026-12-31T12:00:00Z');

function evaluate(set: 'dev' | 'held-out', scoped: boolean) {
  const list = questions.filter((q) => q.set === set);
  let answerTotal = 0;
  let firstRight = 0;
  let inFive = 0;
  let sureRight = 0;
  let sureWrongAnswer = 0;
  let noneTotal = 0;
  let sureWrongNone = 0;
  const devMisses: string[] = [];
  const devSureWrong: string[] = [];

  for (const q of list) {
    const res = searchKnowledge(
      catalog,
      { query: q.query },
      { allowRoblox: q.workspace === 'roblox', workspaces: scoped ? [q.workspace] : [] },
      NOW,
    );
    const top = res.hits[0]?.id ?? '';
    const isSure = res.hits.length > 0 && !res.gap;
    if (q.kind === 'answer') {
      answerTotal++;
      const rank = res.hits.findIndex((h) => q.expect.includes(h.id)) + 1;
      if (rank === 1) {
        firstRight++;
        if (isSure) sureRight++;
      } else {
        if (isSure) {
          sureWrongAnswer++;
          if (set === 'dev')
            devSureWrong.push(`[${q.workspace}] "${q.query}" -> ${top} (expected ${q.expect.join('|')})`);
        }
        if (set === 'dev')
          devMisses.push(`[${q.workspace}] rank=${rank} "${q.query}" -> ${top} (expected ${q.expect.join('|')})`);
      }
      if (rank >= 1 && rank <= 5) inFive++;
    } else {
      noneTotal++;
      if (isSure) {
        sureWrongNone++;
        if (set === 'dev') devSureWrong.push(`[${q.workspace} NONE] "${q.query}" -> ${top}`);
      }
    }
  }

  return {
    set,
    scoped,
    answerTotal,
    firstRight,
    firstRightPct: Math.round((firstRight / answerTotal) * 1000) / 10,
    inFive,
    inFivePct: Math.round((inFive / answerTotal) * 1000) / 10,
    sureRight,
    sureWrongAnswer,
    noneTotal,
    sureWrongNone,
    totalSureWrong: sureWrongAnswer + sureWrongNone,
    devMisses,
    devSureWrong,
  };
}

describe('beginner question sets (dev and held-out)', () => {
  it('contains 10 questions per workspace per set (5 answerable, 5 unanswerable) with valid targets', () => {
    for (const set of ['dev', 'held-out'] as const) {
      for (const ws of WORKSPACE_IDS) {
        const sub = questions.filter((q) => q.set === set && q.workspace === ws);
        expect(sub, `${set}/${ws}`).toHaveLength(10);
        expect(
          sub.filter((q) => q.kind === 'answer'),
          `${set}/${ws} answer`,
        ).toHaveLength(5);
        expect(
          sub.filter((q) => q.kind === 'none'),
          `${set}/${ws} none`,
        ).toHaveLength(5);
        for (const q of sub) {
          for (const id of q.expect) {
            expect(catalog.entries.has(id), `${set}/${ws} missing ${id}`).toBe(true);
          }
        }
      }
    }
  });

  it('measures baseline/post metrics on dev and held-out sets', () => {
    for (const set of ['dev', 'held-out'] as const) {
      if (set === 'held-out' && process.env.BEGINNER_HELDOUT !== '1') continue;
      for (const scoped of [true, false]) {
        const stats = evaluate(set, scoped);
        if (process.env.BEGINNER_REPORT === '1') {
          const { devMisses, devSureWrong, ...summary } = stats;
          console.log('SUMMARY', JSON.stringify(summary));
          if (set === 'dev' && process.env.BEGINNER_DETAIL === '1') {
            if (devMisses.length)
              console.log('DEV_MISSES', scoped ? 'scoped' : 'unscoped', '\n  ' + devMisses.join('\n  '));
            if (devSureWrong.length)
              console.log('DEV_SURE_WRONG', scoped ? 'scoped' : 'unscoped', '\n  ' + devSureWrong.join('\n  '));
          }
        }
        expect(stats.answerTotal).toBe(65);
        expect(stats.noneTotal).toBe(65);
      }
    }
    expect(true).toBe(true);
  });

  it('repairs ranking misses and prevents sure-but-wrong answers on known gap probes', () => {
    const ask = (query: string, workspace?: WorkspaceId) =>
      searchKnowledge(
        catalog,
        { query, ...(workspace ? { workspace } : {}) },
        { workspaces: workspace ? [workspace] : [] },
        NOW,
      );

    // Ranking repairs: v2, f11, vague-mobile-awkward (both scoped and unscoped)
    for (const ws of ['vr', undefined] as const) {
      expect(ask('people get dizzy turning with the stick and the head locked HUD jitters', ws).hits[0]?.id).toBe(
        'vr/comfort-locomotion/turning-teleport-and-vignette',
      );
    }
    for (const ws of ['data', undefined] as const) {
      expect(
        ask('the same reading was sent twice with different values, which one goes on the time series chart', ws)
          .hits[0]?.id,
      ).toBe('data/charts/honest-and-labelled');
    }
    for (const ws of ['mobile', undefined] as const) {
      expect(
        ask('Our phone app is hard to use one-handed and buttons feel too tiny to tap accurately', ws).hits[0]?.id,
      ).toBe('mobile/touch-workflows/gesture-plus-button');
    }

    // Confidence repairs: questions with no matching guide in scope must return a gap warning (never sure-but-wrong).
    // (The six older probes for collaborative text, time-zone planning, system dark mode in web, desktop spell check,
    // SwiftUI/Compose foldables, and React Native edge-to-edge insets now have dedicated 1.9 guides.)
    const mustWarn: [string, WorkspaceId | undefined][] = [
      ['why does my smart watch show the wrong time after the clocks changed', undefined],
      ['why does my smart watch show the wrong time after the clocks changed', 'data'],
      ['me and my coworker both edited the same file and git shows a merge conflict, how do i fix it', undefined],
      ['me and my coworker both edited the same file and git shows a merge conflict, how do i fix it', 'ai'],
      ['follow the system dark mode while the app runs', 'desktop'],
    ];
    for (const [query, ws] of mustWarn) {
      const r = ask(query, ws);
      expect(r.gap, `${ws ?? 'none'}: ${query} -> ${r.hits[0]?.id}`).not.toBeNull();
    }
  });
});
