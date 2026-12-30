import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProofPoint, ProofView } from '../../electron/shared/proof';
import { arrowTo, isTyping } from '../../src/brain/keys';
import { evidenceWords, proofFacts, proofOfTask, proofsOfChat } from '../../src/components/proofMatch';

const point = (o: Partial<ProofPoint> = {}): ProofPoint => ({
  n: 1,
  what: 'It runs',
  by: 'picture',
  checks: [],
  fps: null,
  state: 'holds',
  says: 'chat',
  who: 'Tester',
  why: '',
  at: 1,
  file: null,
  picture: false,
  device: null,
  unsure: false,
  ...o,
});
const proof = (o: Partial<ProofView> = {}): ProofView => ({
  id: 1,
  projectId: 1,
  title: 'The harbor',
  chatId: 5,
  builder: 'Builder',
  teamId: 9,
  task: 3,
  points: [point()],
  verdict: 'holds',
  seen: true,
  rounds: 0,
  startedAt: 100,
  endedAt: null,
  ...o,
});

describe('the evidence of a task', () => {
  const team = { id: 9, projectId: 1 };

  it('is found by project, team and number', () => {
    expect(proofOfTask([proof()], team, 3)?.id).toBe(1);
    expect(proofOfTask([proof({ projectId: 2 })], team, 3)).toBeNull();
    expect(proofOfTask([proof({ task: 4 })], team, 3)).toBeNull();
  });

  it("is not an earlier team's, however alike the task is", () => {
    const old = proof({ id: 81, teamId: 8, task: 1, title: 'Smoke test', endedAt: 200 });
    expect(proofOfTask([old], team, 1)).toBeNull();
    const own = { ...old, id: 90, teamId: 9, endedAt: null };
    // Each team gets its own, whichever is newer.
    for (const all of [
      [old, own],
      [{ ...old, startedAt: 999 }, own],
    ]) {
      expect(proofOfTask(all, team, 1)?.id).toBe(90);
      expect(proofOfTask(all, { id: 8, projectId: 1 }, 1)?.id).toBe(81);
    }
  });

  it("is nobody's when it does not say which team or task it is for", () => {
    expect(proofOfTask([proof({ teamId: null })], team, 3)).toBeNull();
    expect(proofOfTask([proof({ task: null })], team, 3)).toBeNull();
    const { teamId: _, ...older } = proof();
    expect(proofOfTask([older as ProofView], team, 3)).toBeNull();
  });

  it('is the newest when a task was shown twice', () => {
    const all = [proof({ id: 1, startedAt: 1 }), proof({ id: 2, startedAt: 9 }), proof({ id: 3, startedAt: 4 })];
    expect(proofOfTask(all, team, 3)?.id).toBe(2);
    expect(all.map((v) => v.id)).toEqual([1, 2, 3]);
  });

  it('shows for a chat at work only what is not finished', () => {
    const all = [proof({ id: 1 }), proof({ id: 2, endedAt: 5 }), proof({ id: 3, chatId: 6 })];
    expect(proofsOfChat(all, 5).map((v) => v.id)).toEqual([1]);
  });

  it('has short words for a row', () => {
    const two = [point(), point({ n: 2, state: 'missing', says: null })];
    expect(evidenceWords(proof({ points: two, verdict: 'open' }))).toBe('Evidence: 1 of 2 shown');
    expect(evidenceWords(proof({ points: [point({ state: 'yours' })], verdict: 'yours' }))).toBe(
      'Evidence: 0 of 1 hold',
    );
  });

  it('tells the file, the speed and the checks when they are known, and nothing else', () => {
    expect(proofFacts(point(), (s) => s)).toEqual([]);
    expect(
      proofFacts(point({ file: 'shots/a.png', fps: 72, checks: ['build', 'start'] }), (s) => s.toUpperCase()),
    ).toEqual(['From SHOTS/A.PNG', 'Has to hold 72 frames a second', 'Checks asked for: build, start']);
  });
});

describe('the keys of the Brain', () => {
  it('go round in a row of choices, and leave other keys alone', () => {
    expect(arrowTo('ArrowRight', 2, 3)).toBe(0);
    expect(arrowTo('ArrowLeft', 0, 3)).toBe(2);
    expect(arrowTo('Home', 2, 3)).toBe(0);
    expect(arrowTo('End', 0, 3)).toBe(2);
    expect(arrowTo('b', 0, 3)).toBeNull();
  });

  it('are letters in a text box, and shortcuts on a tick or a slider', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTyping({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTyping({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isTyping({ tagName: 'BUTTON' })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('the pages themselves', () => {
  const read = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');

  it('close a large picture only from beside it', () => {
    const src = read('components/GameProofs.tsx');
    expect(src).toContain('e.target === e.currentTarget && e.currentTarget.close()');
    expect(src).not.toContain('onClick={() => large.current?.close()}>\n        <img');
  });

  it('lay out by their own width, not the window', () => {
    expect(read('components/skills.css')).toMatch(/container: skills \/ inline-size/);
    expect(read('components/library-polish.css')).not.toContain('@media');
  });

  it('give the Brain no panel in a color of its own', () => {
    const css = read('brain/brain.css');
    const own = [...css.matchAll(/background: (?:rgb|oklch)\(([^)]*)\)/g)]
      .map((m) => m[1]!)
      .filter((c) => !/^(255 255 255|0 0 0) \//.test(c));
    expect(own).toEqual([]);
  });
});
