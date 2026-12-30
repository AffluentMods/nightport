// What waits for the person in every permission mode, whichever provider asks: memory, and what the provider itself
// says a person has to answer. Every step here is an event made up for the test: nothing is run, no file is touched.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setAlwaysAllowedFiles } from '../../electron/chat/always-allow';
import { ChatManager } from '../../electron/chat/manager';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import type { ChatEvent, ProviderSession } from '../../electron/providers/types';
import { denyRules } from '../../electron/settings';
import { riskOf } from '../../electron/shared/risk';
import type { ChatPermissionMode, PermissionRequest } from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { AntigravityProvider } from '../../electron/subscriptions/antigravity';
import { ClaudeSession } from '../../electron/subscriptions/claude';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const vault = path.resolve('/np-made-up/Nightport');
const chats = path.join(vault, 'chats');
const rules = path.join(vault, 'memory', 'rules.md');
const plan = path.join(chats, '2026-12-02 Plan (4)');
const outside = path.resolve('/np-made-up/elsewhere/settings.ini');
const slashed = (p: string) => p.split('\\').join('/');
const MODES: ChatPermissionMode[] = ['default', 'acceptEdits', 'auto', 'fullAuto'];
const AUTO: ChatPermissionMode[] = ['auto', 'fullAuto'];

const cwd = path.resolve('/np-made-up/code/project');
const options = [
  { optionId: 'y', kind: 'allow_once' },
  { optionId: 'n', kind: 'reject_once' },
];
/** Its requests, given to a session that never starts the program; `answer` stands for whoever answers a card. */
const gemini = (mode: ChatPermissionMode, answer: (r: PermissionRequest) => boolean, extra: object = {}) => {
  const cards: PermissionRequest[] = [];
  const s: ProviderSession = new AntigravityProvider({ agy: () => null }).start({
    cwd,
    model: null,
    effort: null,
    permissionMode: mode,
    denyRules: [],
    preamble: '',
    scope: { projectId: 1, chatId: 1 },
    readOnly: false,
    memoryFiles: [rules],
    chatsDir: chats,
    chatFolder: plan,
    onEvent: (e: ChatEvent) => {
      if (e.kind !== 'permission') return;
      cards.push(e.request);
      s.answerPermission(e.request.requestId, { allow: answer(e.request) });
    },
    ...extra,
  } as never);
  const ask = async (toolCall: Record<string, unknown>) => {
    const r = await (
      s as unknown as { permission(p: unknown): Promise<{ outcome: { optionId?: string } }> }
    ).permission({ toolCall, options });
    return r.outcome.optionId;
  };
  return { cards, ask, close: () => s.close() };
};
/** The two shapes agy sends a call's input in; an empty one beside the other counts for nothing. */
const SHAPES: [string, (input: object) => object][] = [
  ['rawInput', (input) => ({ rawInput: input })],
  ['args', (input) => ({ args: input })],
  ['args beside an empty rawInput', (input) => ({ rawInput: {}, args: input })],
];

describe('the one place that answers cards', () => {
  let dir: string;
  let db: ReturnType<typeof openDatabase>;
  let store: Store;
  let manager: ChatManager;
  let chatId: number;
  let answered: { id: string; allow: boolean }[];
  let emit: (id: string, r: Partial<PermissionRequest>) => void;
  let android: { kind: 'read' } | { kind: 'card'; phone: string; description: string } | null;
  let browser: ReturnType<NonNullable<ConstructorParameters<typeof ChatManager>[0]['browserAct']>>;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'np-boundaries-'));
    db = openDatabase(path.join(dir, 'app.db'));
    store = new Store(db);
    android = null;
    browser = null;
    manager = new ChatManager({
      store,
      history: new History(db),
      providers: { claude: new FakeProvider('claude') },
      reviewDiff: async () => '',
      preamble: () => '',
      denyRules: () => denyRules(store),
      log,
      emit: () => undefined,
      notify: () => undefined,
      trustedMcpServers: () => [],
      memoryFiles: () => [rules],
      chatsDir: () => chats,
      androidAct: () => (android ? Promise.resolve(android) : null),
      browserAct: () => browser,
    });
    chatId = store.createChat(store.addProject(dir, 'Skylark').id, 'Test chat', 'claude').id;
    manager.send(chatId, 'hello there');
    await expect.poll(() => manager.snapshot(chatId).busy).toBe(false);
    const { session } = (
      manager as unknown as {
        live: Map<number, { session: { emit(e: unknown): void; answerPermission(id: string, a: unknown): boolean } }>;
      }
    ).live.get(chatId)!;
    answered = [];
    session.answerPermission = (id, a) => {
      const { allow } = a as { allow: boolean };
      answered.push({ id, allow });
      session.emit({ kind: 'permission-resolved', requestId: id, toolUseId: id, allowed: allow });
      return true;
    };
    emit = (id, r) =>
      session.emit({
        kind: 'permission',
        request: { tool: 'Bash', input: {}, canRemember: true, ...r, requestId: id, toolUseId: id },
      });
  });
  afterEach(() => {
    manager.closeAll();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const flush = () => new Promise<void>((r) => setTimeout(r, 15));
  /** The card that is up for a step, or 'yes' when it went without one. */
  const outcome = async (mode: ChatPermissionMode, r: Partial<PermissionRequest>) => {
    await manager.setOptions(chatId, { permissionMode: mode });
    const id = `${mode}-${Math.random()}`;
    emit(id, r);
    await flush();
    const card = manager.snapshot(chatId).pending.find((p) => p.requestId === id);
    if (!card) {
      expect(answered).toContainEqual({ id, allow: true });
      return 'yes';
    }
    expect(answered.some((a) => a.id === id)).toBe(false);
    return card;
  };

  const protectedSteps: [string, Partial<PermissionRequest>][] = [
    ['a command on rules.md', { input: { command: `echo x >> ${slashed(rules)}` } }],
    ['a Gemini command on rules.md', { tool: 'run_command', input: { command: `echo x >> ${slashed(rules)}` } }],
    ['a step only a person may answer', { input: { command: 'npm test' }, mustAsk: 'provider' }],
  ];
  for (const [name, step] of protectedSteps)
    it(`${name} waits on a card in every mode, never for the whole chat`, async () => {
      for (const mode of MODES) expect(await outcome(mode, step), mode).toMatchObject({ canRemember: false });
    });

  it("Gemini's memory card, as its own session makes it, is held here in every mode", async () => {
    for (const [shape, given] of SHAPES) {
      const g = gemini('auto', () => false);
      const command = `echo x >> ${slashed(rules)}`;
      await g.ask({ name: 'run_command', kind: 'execute', ...given({ CommandLine: command }) });
      const [card] = g.cards;
      g.close();
      for (const mode of MODES) {
        expect(await outcome(mode, card!), `${shape} ${mode}`).toMatchObject({
          input: { command },
          canRemember: false,
        });
        // The step says it by itself too: a card without the mark waits all the same.
        expect(await outcome(mode, { tool: card!.tool, input: card!.input }), mode).not.toBe('yes');
      }
    }
  });

  it('normal steps still go without a card on Auto and Full auto, and ask on Ask first', async () => {
    const normal: Partial<PermissionRequest>[] = [
      { input: { command: 'npm test' } },
      { input: { command: 'git commit -m "x"' } },
      { tool: 'Edit', input: { file_path: 'src/a.ts' } },
      { tool: 'Write', input: { file_path: path.join(plan, 'artifacts', 'a.html') } },
      // On Auto these go on as decided on 4 and 11 December: a write outside, and a chat folder's records.
      { tool: 'write_to_file', input: { path: outside } },
      { tool: 'Edit', input: { file_path: path.join(plan, 'files', 'a.md') } },
      { input: { command: `cp "${slashed(plan)}/files/a.json" app/` } },
    ];
    for (const step of normal) {
      for (const mode of AUTO) expect(await outcome(mode, step), JSON.stringify(step)).toBe('yes');
      expect(await outcome('default', step)).not.toBe('yes');
    }
  });

  it('a step that cannot be taken back, which the provider asks about, is never answered by Auto', async () => {
    for (const command of ['rm -rf out', 'ssh -i key.pem me@host "rm -rf out"'])
      for (const mode of AUTO)
        expect(await outcome(mode, { input: { command } })).toMatchObject({ canRemember: false, risk: { once: true } });
    // Publishing was never a yes for one time only: Auto goes on, Full auto asks, as before.
    expect(await outcome('auto', { input: { command: 'git push' } })).toBe('yes');
    expect(await outcome('fullAuto', { input: { command: 'git push' } })).not.toBe('yes');
  });

  it('a file I always allow never covers memory or what a person has to answer', async () => {
    setAlwaysAllowedFiles(store, [outside, rules]);
    const write = { tool: 'write_to_file', input: { path: outside } };
    expect(await outcome('default', write)).toBe('yes');
    for (const mustAsk of ['memory', 'provider'] as const) {
      const card = await outcome('auto', { ...write, mustAsk });
      expect(card).toMatchObject({ canRemember: false });
      expect(card).not.toHaveProperty('file');
    }
    expect(await outcome('auto', { tool: 'Edit', input: { file_path: rules } })).not.toHaveProperty('file');
  });

  it('a yes to a tool server, a browser step or a phone does not answer a protected card beside it', async () => {
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    const waiting = () => manager.snapshot(chatId).pending.map((p) => p.requestId);
    const tool = 'mcp__stranger__look';
    emit('s1', { tool });
    emit('s2', { tool, mustAsk: 'provider' });
    expect(manager.snapshot(chatId).pending[1]).not.toHaveProperty('mcpServer');
    manager.answerPermission(chatId, 's1', { allow: true, server: 'always' });
    expect(waiting()).toEqual(['s2']);
    emit('s3', { tool, mustAsk: 'provider' });
    expect(waiting()).toEqual(['s2', 's3']);
    for (const id of waiting()) manager.answerPermission(chatId, id, { allow: false });

    browser = { description: 'Clicks a button.', site: 'example.com', allowed: false } as typeof browser;
    emit('b1', { tool: 'mcp__browser__click' });
    emit('b2', { tool: 'mcp__browser__click', mustAsk: 'provider' });
    expect(manager.snapshot(chatId).pending[1]).not.toHaveProperty('browserSite');
    manager.answerPermission(chatId, 'b1', { allow: true, browserSite: true });
    expect(waiting()).toEqual(['b2']);
    manager.answerPermission(chatId, 'b2', { allow: false });
    browser = null;

    android = { kind: 'card', phone: 'phone-1', description: 'Taps.' };
    emit('p1', { tool: 'mcp__android__tap' });
    emit('p2', { tool: 'mcp__android__tap', mustAsk: 'provider' });
    await flush();
    manager.answerPermission(chatId, 'p1', { allow: true });
    expect(waiting()).toEqual(['p2']);
    android = { kind: 'read' };
    emit('p3', { tool: 'mcp__android__look', mustAsk: 'provider' });
    emit('p4', { tool: 'mcp__android__look' });
    await flush();
    expect(waiting()).toEqual(['p2', 'p3']);
  });
});

describe("Gemini's requests", () => {
  const command = `echo x >> ${slashed(rules)}`;

  for (const [shape, given] of SHAPES)
    for (const mode of AUTO) {
      it(`${shape}, ${mode}: memory is decided and put up from the same input, a fresh card each time`, async () => {
        const g = gemini(mode, () => true);
        for (const input of [{ CommandLine: command }, { CommandLine: command }, { command }])
          expect(await g.ask({ name: 'run_command', kind: 'execute', ...given(input) })).toBe('y');
        expect(g.cards).toHaveLength(3);
        for (const card of g.cards)
          expect(card).toMatchObject({ tool: 'Shell', input: { command }, mustAsk: 'memory', canRemember: false });
        await g.ask({ name: 'write_to_file', kind: 'edit', ...given({ TargetFile: rules }) });
        expect(g.cards[3]).toMatchObject({ input: { path: rules }, mustAsk: 'memory' });
        g.close();

        const no = gemini(mode, () => false);
        expect(await no.ask({ name: 'run_command', kind: 'execute', ...given({ CommandLine: command }) })).toBe('n');
        no.close();
      });

      it(`${shape}, ${mode}: normal reads, commands and writes go on without a card`, async () => {
        const g = gemini(mode, () => false);
        const calls: [string, string, object][] = [
          ['view_file', 'read', { AbsolutePath: path.join(cwd, 'src', 'a.ts') }],
          ['run_command', 'execute', { CommandLine: 'cat src/a.ts' }],
          ['run_command', 'execute', { CommandLine: 'npm test' }],
          ['write_to_file', 'edit', { TargetFile: path.join(cwd, 'src', 'a.ts') }],
        ];
        for (const [name, kind, input] of calls) expect(await g.ask({ name, kind, ...given(input) }), name).toBe('y');
        expect(g.cards).toEqual([]);
        g.close();
      });
    }

  it('a write outside its folders is put up, but not marked: what Auto does with it is the setting as it was', async () => {
    const g = gemini('auto', () => true);
    expect(await g.ask({ name: 'write_to_file', kind: 'edit', args: { TargetFile: outside } })).toBe('y');
    expect(g.cards).toMatchObject([{ input: { path: outside } }]);
    expect(g.cards[0]).not.toHaveProperty('mustAsk');
    g.close();
  });

  it('a file my rules close is refused before any card, in both shapes', async () => {
    const g = gemini('fullAuto', () => true, { denyRules: ['Edit(**/closed.md)', 'Read(**/secret.txt)'] });
    for (const [, given] of SHAPES)
      for (const file of ['closed.md', 'secret.txt'])
        expect(
          await g.ask({ name: 'write_to_file', kind: 'edit', ...given({ TargetFile: path.join(cwd, file) }) }),
        ).toBe('n');
    expect(g.cards).toEqual([]);
    g.close();
  });
});

describe("Claude Code's own word that a person has to answer", () => {
  const request = async (extra: Record<string, unknown>) => {
    let got: PermissionRequest | undefined;
    const s = new ClaudeSession(
      {
        cwd: os.tmpdir(),
        permissionMode: 'auto',
        denyRules: [],
        readOnly: false,
        scope: { projectId: 1, chatId: 1 },
        preamble: '',
        onEvent: (e: ChatEvent) => {
          if (e.kind === 'permission') got = e.request;
        },
      } as never,
      { log, appVersion: 'test', loadSdk: () => new Promise(() => undefined) } as never,
      () => undefined,
    );
    void (s as unknown as { canUseTool(t: string, i: unknown, o: unknown): Promise<unknown> }).canUseTool(
      'Bash',
      { command: 'npm test' },
      {
        signal: new AbortController().signal,
        requestId: 'r',
        toolUseID: 't',
        suggestions: [{ type: 'addRules' }],
        ...extra,
      },
    );
    return got!;
  };

  it('is carried on the request; an ordinary one is not marked', async () => {
    for (const extra of [
      { matchedAskRule: { source: 'userSettings', toolName: 'Bash' } },
      { autoModeUnchecked: true },
      { defaultToNo: true },
    ])
      expect(await request(extra)).toMatchObject({ mustAsk: 'provider' });
    const plain = await request({ decisionReason: 'Not sure about this one.' });
    expect(plain).not.toHaveProperty('mustAsk');
    expect(plain.canRemember).toBe(true);
    expect((await request({ suppressAlwaysAllowRule: true })).canRemember).toBe(false);
  });
});

describe('commands handed on to another shell', () => {
  it('are found behind flags that take a value', () => {
    for (const command of [
      'ssh -i key.pem me@host "rm -rf out"',
      'ssh -tp 22 me@host -o BatchMode=yes rm -rf out',
      'ssh -- me@host rm -rf out',
      'docker exec -u root web rm -rf /data',
      'docker compose exec -T -w /srv web rm -rf data',
      'kubectl exec web -c app -- rm -rf /data',
      'wsl -d Ubuntu rm -rf out',
      'wsl -d Ubuntu -u me -- rm -rf out',
      'powershell -NoProfile -ExecutionPolicy Bypass Remove-Item out',
    ])
      expect(riskOf({ command }), command).toEqual({ label: 'Deletes files', once: true });
    expect(riskOf({ command: 'docker exec -u root db psql -c "drop table users"' })?.label).toBe('Deletes data');
  });

  it('an encoded PowerShell command needs a fresh yes, since nobody can read it', () => {
    for (const flag of ['-EncodedCommand', '-enc', '-ec', '-e'])
      expect(riskOf({ command: `powershell -NoProfile ${flag} AAAA` })).toMatchObject({ once: true });
  });

  it('harmless ones stay without a warning', () => {
    for (const command of [
      'ssh -i key.pem me@host uptime',
      'ssh me@host',
      'docker exec -it -u root web ls /data',
      'kubectl exec web -- ls',
      'wsl -d Ubuntu ls',
      'wsl -l -v',
      'pwsh -ExecutionPolicy Bypass -File build.ps1 -e prod',
      'powershell -NoProfile -Command "Get-ChildItem -e x"',
    ])
      expect(riskOf({ command }), command).toBeNull();
  });
});
