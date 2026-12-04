import { describe, expect, it } from 'vitest';
import { checkTrio, planTrio, trioOrder, workAccount, type TrioAccount, type TrioChat } from '../../electron/chat/trio';

const accounts: TrioAccount[] = [
  { id: 'personal', name: 'Personal', isDefault: true },
  { id: 'work', name: 'Work', isDefault: false },
];
const names: Record<number, string> = { 3: 'ZestSSH', 2: 'zest-marketing', 4: 'DemoApp' };
const name = (id: number) => names[id]!;
const chat = (projectId: number, provider: TrioChat['provider'], claudeAccount: string | null = null): TrioChat => ({
  projectId,
  provider,
  claudeAccount,
});

describe('Add Trio', () => {
  it('fills an empty-handed folder: Gemini, Codex, and Claude on each account, named by account', () => {
    expect(planTrio([chat(3, 'ollama')], name, accounts)).toEqual({
      projectId: 3,
      add: [
        { provider: 'gemini', claudeAccount: null, title: 'ZestSSH' },
        { provider: 'codex', claudeAccount: null, title: 'ZestSSH' },
        { provider: 'claude', claudeAccount: null, title: 'ZestSSH 1' },
        { provider: 'claude', claudeAccount: 'work', title: 'ZestSSH 2' },
      ],
    });
  });

  it('adds only what is missing, on the repo most of the folder works in (my ZestSSH folder)', () => {
    const zest = [
      chat(2, 'claude'), // Marketing, in zest-marketing
      chat(3, 'claude'), // ZestSSH 1, personal
      chat(3, 'claude', 'work'), // ZestSSH Support
      chat(3, 'codex'),
      chat(3, 'ollama'),
      chat(3, 'claude', 'work'), // ZestSSH 2
    ];
    expect(planTrio(zest, name, accounts)).toEqual({
      projectId: 3,
      add: [{ provider: 'gemini', claudeAccount: null, title: 'ZestSSH' }],
    });
  });

  it('adds the Claude account that is not in use (my DemoApp folder has work, Codex and Gemini)', () => {
    const tale = [chat(4, 'claude', 'work'), chat(4, 'codex'), chat(4, 'gemini')];
    expect(planTrio(tale, name, accounts)!.add).toEqual([
      { provider: 'claude', claudeAccount: null, title: 'DemoApp 1' },
    ]);
    // "personal" stored by id counts as the default account too.
    expect(planTrio([...tale, chat(4, 'claude', 'personal')], name, accounts)!.add).toEqual([]);
  });

  it('needs a chat in the folder to know the repo; with one account there is no "2"', () => {
    expect(planTrio([], name, accounts)).toBeNull();
    expect(planTrio([chat(4, 'gemini')], name, [accounts[0]!])!.add.map((a) => a.title)).toEqual([
      'DemoApp',
      'DemoApp 1',
    ]);
  });

  it('finds the work account by id or name, else the first extra one', () => {
    expect(workAccount(accounts)?.id).toBe('work');
    expect(workAccount([accounts[0]!, { id: 'acme', name: 'Acme', isDefault: false }])?.id).toBe('acme');
    expect(
      workAccount([
        accounts[0]!,
        { id: 'a', name: 'Side', isDefault: false },
        { id: 'b', name: 'Day job (work)', isDefault: false },
      ])?.id,
    ).toBe('b');
    expect(workAccount([accounts[0]!])).toBeNull();
  });
});

describe('whether Add Trio applies (the menu greys it, main refuses it)', () => {
  it('a folder with all four on its repo has nothing to add', () => {
    const full = [chat(3, 'gemini'), chat(3, 'codex'), chat(3, 'claude'), chat(3, 'claude', 'work'), chat(2, 'claude')];
    expect(checkTrio(full, name, accounts)).toEqual({
      ok: false,
      why: 'full',
      hint: 'All four are here',
      message: 'This folder already has Gemini, Codex and Claude on each account for ZestSSH.',
    });
    // With one Claude account, three make the set.
    expect(checkTrio([chat(3, 'gemini'), chat(3, 'codex'), chat(3, 'claude')], name, [accounts[0]!])).toMatchObject({
      ok: false,
      hint: 'All three are here',
    });
  });

  it('chats each in their own repo (my small projects folder): no repo wins, so no plan', () => {
    const small = [chat(2, 'claude'), chat(3, 'claude'), chat(4, 'gemini')];
    expect(planTrio(small, name, accounts)).toBeNull();
    expect(checkTrio(small, name, accounts)).toMatchObject({
      ok: false,
      why: 'mixed',
      hint: 'Chats here work in different repos',
    });
    // A tie for most is no winner either.
    expect(
      planTrio([chat(2, 'claude'), chat(2, 'codex'), chat(3, 'claude'), chat(3, 'codex')], name, accounts),
    ).toBeNull();
  });

  it('a clear majority plans as before; an empty folder says to put a chat in first', () => {
    const most = [chat(3, 'claude'), chat(3, 'codex'), chat(2, 'claude'), chat(4, 'gemini')];
    const check = checkTrio(most, name, accounts);
    expect(check.ok && check.plan).toEqual(planTrio(most, name, accounts));
    expect(check.ok && check.plan.projectId).toBe(3);
    expect(check.ok && check.plan.add.map((a) => a.title)).toEqual(['ZestSSH', 'ZestSSH 2']);
    expect(checkTrio([chat(4, 'ollama')], name, accounts).ok).toBe(true);
    expect(checkTrio([], name, accounts)).toMatchObject({ ok: false, why: 'empty' });
  });
});

describe('the order after Add Trio', () => {
  it('Claude 1 (personal), Claude 2 (work), Gemini, Codex, then the rest as they were', () => {
    const c = (id: number, provider: TrioChat['provider'], claudeAccount: string | null = null, projectId = 3) => ({
      id,
      projectId,
      provider,
      claudeAccount,
    });
    const folder = [
      c(1, 'codex'),
      c(2, 'ollama'),
      c(3, 'gemini'),
      c(4, 'claude', 'work'),
      c(5, 'claude', null, 2),
      c(6, 'claude'),
    ];
    expect(trioOrder(folder, 3, accounts)).toEqual([6, 4, 3, 1, 2, 5]);
    // Missing ones are simply left out of the head.
    expect(trioOrder([c(1, 'codex'), c(2, 'claude')], 3, [accounts[0]!])).toEqual([2, 1]);
  });
});
