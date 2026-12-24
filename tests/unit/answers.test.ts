import { describe, expect, it } from 'vitest';
import {
  AnswerWatch,
  AnswersBack,
  COMMAND_WAIT_MS,
  WAKE_LIMIT,
  aboutLine,
  answerWords,
  isNoted,
  type Answer,
} from '../../electron/chat/answers';
import type { Chat } from '../../electron/shared/types';

const chat = { id: 3, title: 'Builds', provider: 'codex' } as unknown as Chat;

function world() {
  const s = { now: 1_000_000, busy: false, answering: false, item: 1, command: false };
  const deps = {
    isBusy: () => s.busy,
    isAnswering: () => s.answering,
    turnItem: () => s.item,
    commandSince: () => s.command,
  };
  return { s, deps, watch: new AnswerWatch(deps, () => s.now) };
}

describe('when an answer to one message is complete', () => {
  it('ends with its turn, and at once when a later message has the chat', () => {
    const { s, watch } = world();
    s.busy = true;
    expect(watch.answering(3, 1, s.now)).toBe(true);
    // I wrote into that chat: its next turn is my answer, not this one's.
    s.item = 2;
    expect(watch.answering(3, 1, s.now)).toBe(false);
    s.item = 1;
    s.busy = false;
    expect(watch.answering(3, 1, s.now)).toBe(false);
  });

  it('waits for subagents and the turn they wake, but not for ever for a command it left running', () => {
    const { s, watch } = world();
    s.answering = true;
    expect(watch.answering(3, 1, s.now)).toBe(true);
    s.answering = false;
    s.now += 2000;
    expect(watch.answering(3, 1, s.now)).toBe(true);
    s.now += 5000;
    expect(watch.answering(3, 1, s.now)).toBe(false);
    // A dev server started for this answer: a few minutes, then it counts as given.
    s.command = true;
    const from = s.now;
    expect(watch.answering(3, 1, from)).toBe(true);
    s.now += COMMAND_WAIT_MS + 1;
    expect(watch.answering(3, 1, from)).toBe(false);
  });
});

describe('answers that find their way back', () => {
  const back = (answer: Answer) => {
    const w = world();
    const got: { to: number; from: number; quiet: boolean; about: string }[] = [];
    const b = new AnswersBack(
      {
        ...w.deps,
        answer: () => answer,
        deliver: (to, from, _a, quiet, about) => void got.push({ to, from, quiet, about }),
      },
      () => w.s.now,
      3_600_000,
    );
    return { ...w, b, got };
  };
  const said = (text: string): Answer => ({ text, model: null, end: 'done', error: null });

  it('gives each asker the answer once the turn is over, and only once', () => {
    const w = back(said('All green.'));
    w.s.busy = true;
    w.b.expect(3, 1, [
      { chat: 7, about: 'run the tests' },
      { chat: 8, about: 'and lint' },
    ]);
    w.b.look();
    expect(w.got).toEqual([]);
    w.s.busy = false;
    w.b.look();
    w.b.look();
    expect(w.got).toEqual([
      { to: 7, from: 3, quiet: false, about: 'run the tests' },
      { to: 8, from: 3, quiet: false, about: 'and lint' },
    ]);
  });

  it("leaves a team's task to the team", () => {
    const w = world();
    const mine: number[] = [];
    const got: number[] = [];
    const b = new AnswersBack(
      {
        ...w.deps,
        answer: () => said('All green.'),
        team: (item) => void mine.push(item),
        deliver: (to) => void got.push(to),
      },
      () => w.s.now,
      3_600_000,
    );
    b.expectTask(3, 1);
    // Another chat's message is the one that turn is for: both hear.
    b.expect(3, 1, [{ chat: 7, about: 'which map?' }]);
    b.look();
    b.look();
    expect(mine).toEqual([1]);
    expect(got).toEqual([7]);
  });

  it('still passes the others on when one goes wrong', () => {
    const w = world();
    const got: number[] = [];
    const failed: number[] = [];
    const b = new AnswersBack(
      {
        ...w.deps,
        answer: () => said('All green.'),
        team: () => {
          throw new Error('gone');
        },
        deliver: (to) => void got.push(to),
        failed: (_c, item) => void failed.push(item),
      },
      () => w.s.now,
      3_600_000,
    );
    b.expectTask(3, 1);
    b.expect(3, 1, [{ chat: 7, about: '' }]);
    b.look();
    expect(failed).toEqual([1]);
    expect(got).toEqual([7]);
  });

  it('sends nothing for NOTED, but does say when it failed', () => {
    const noted = back(said('Read it.\n\n**NOTED**'));
    noted.b.expect(3, 1, [{ chat: 7, about: 'x' }]);
    noted.b.look();
    expect(noted.got).toEqual([]);
    const failed = back({ text: 'NOTED', model: null, end: 'error', error: 'It stopped.' });
    failed.b.expect(3, 1, [{ chat: 7, about: 'x' }]);
    failed.b.look();
    expect(failed.got).toHaveLength(1);
  });

  it("two chats left alone can't wake each other all night; writing to one starts the count again", () => {
    const w = back(said('ok'));
    const once = () => {
      w.b.expect(3, 1, [{ chat: 7, about: 'x' }]);
      w.b.look();
      return w.got.at(-1)!.quiet;
    };
    for (let i = 0; i < WAKE_LIMIT; i++) expect(once()).toBe(false);
    expect(once()).toBe(true);
    w.b.wrote(7);
    expect(once()).toBe(false);
  });

  it('says in words how it ended', () => {
    expect(isNoted('noted.')).toBe(true);
    expect(isNoted('Noted, but the tests fail.')).toBe(false);
    expect(aboutLine('say  "hi"\nnow')).toBe("say 'hi' now");
    expect(aboutLine('x'.repeat(200))).toHaveLength(90);
    const a = { text: 'Half done.', model: 'Codex', error: null };
    expect(answerWords(chat, 'Codex', { ...a, end: 'done' })).toContain('Half done.');
    expect(answerWords(chat, 'Codex', { ...a, end: 'stopped' })).toMatch(/stopped "Builds" \(chat 3\).+leave it/);
    expect(answerWords(chat, 'Codex', { text: null, model: null, end: 'done', error: null })).toContain(
      'finished without an answer',
    );
  });
});
