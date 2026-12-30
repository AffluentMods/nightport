// Who refused a step: called a deny rule only when Claude Code said it was one. Made-up turns, in the
// shapes and words Claude Code 2.1.353 gave for made-up files, go through the mapper and the real manager.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ChatManager } from '../../electron/chat/manager';
import type { Logger } from '../../electron/log';
import { renderItems } from '../../electron/memory/export';
import { FakeProvider } from '../../electron/providers/fake';
import type { ChatEvent } from '../../electron/providers/types';
import { denyRules } from '../../electron/settings';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { ClaudeMapper } from '../../electron/subscriptions/claude-map';

const RULE_TEXT = 'File is in a directory that is denied by your permission settings.';
const RULE_RESULT = `<tool_use_error>${RULE_TEXT}</tool_use_error>`;
const RULE_REASON = 'Blocked by a deny rule in the permission settings.';
const NEUTRAL_REASON = "Refused before it ran. Claude Code didn't say what refused it.";

const start = (id: string, tool = 'Read') => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { model: 'demo', content: [{ type: 'tool_use', id, name: tool, input: { file_path: 'demo.txt' } }] },
});
const end = (id: string, content: unknown, isError = true) => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
});
const refusedEvent = (id: string, type: string, message: string, tool = 'Bash') => ({
  type: 'system',
  subtype: 'permission_denied',
  tool_name: tool,
  tool_use_id: id,
  decision_reason_type: type,
  message,
});
const denial = (id: string, tool = 'Read', more: object = {}) => ({
  tool_name: tool,
  tool_use_id: id,
  tool_input: {},
  ...more,
});
const result = (...denials: unknown[]) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  terminal_reason: 'completed',
  permission_denials: denials,
});

type Denied = Extract<ChatEvent, { kind: 'denied' }>;
const refusals = (mapper: ClaudeMapper, ...messages: unknown[]) =>
  messages.flatMap((m) => mapper.map(m)).filter((e): e is Denied => e.kind === 'denied');

describe('a refusal only the result records', () => {
  it.each(['Read', 'Edit', 'Write'])('%s stopped by a path rule is still called a rule', (tool) => {
    expect(refusals(new ClaudeMapper(), start('t1', tool), end('t1', RULE_RESULT), result(denial('t1', tool)))).toEqual(
      [{ kind: 'denied', toolUseId: 't1', tool, reason: RULE_REASON, byRule: true, onlyIfUndecided: true }],
    );
  });

  it('reads the rule text without its tag and in text blocks too', () => {
    for (const content of [RULE_TEXT, [{ type: 'text', text: RULE_RESULT }]])
      expect(refusals(new ClaudeMapper(), start('t1'), end('t1', content), result(denial('t1')))).toMatchObject([
        { byRule: true },
      ]);
  });

  it.each([
    ['nothing at all', []],
    ['a hook', [end('t1', 'PreToolUse:Read hook error: made-up hook reason')]],
    ['the Auto check', [end('t1', 'Permission for this action was denied by the Claude Code auto mode classifier.')]],
    ['bare words', [end('t1', 'Permission denied')]],
    ['rule words further in', [end('t1', `Something else said: ${RULE_TEXT}`)]],
    ['rule words in a step that worked', [end('t1', RULE_TEXT, false)]],
  ])('with %s to go by, no rule is named', (_, told) => {
    expect(refusals(new ClaudeMapper(), start('t1'), ...told, result(denial('t1')))).toEqual([
      {
        kind: 'denied',
        toolUseId: 't1',
        tool: 'Read',
        reason: NEUTRAL_REASON,
        byRule: false,
        onlyIfUndecided: true,
      },
    ]);
  });

  it.each(['no_verdict', 'no_check_in_session', 'nobody_to_ask'])('unchecked (%s) is no rule', (why) => {
    const d = denial('t1', 'Bash', { auto_mode_unchecked: why });
    expect(refusals(new ClaudeMapper(), start('t1', 'Bash'), result(d))).toMatchObject([
      { byRule: false, reason: NEUTRAL_REASON },
    ]);
  });

  it("one step's rule says nothing about the next step, or the next turn", () => {
    const mapper = new ClaudeMapper();
    expect(refusals(mapper, end('t1', RULE_RESULT), end('t2', 'no'), result(denial('t1'), denial('t2')))).toMatchObject(
      [
        { toolUseId: 't1', byRule: true },
        { toolUseId: 't2', byRule: false },
      ],
    );
    expect(refusals(mapper, result(denial('t1')))).toMatchObject([{ byRule: false }]);
  });
});

describe('a refusal with its own event', () => {
  it('keeps its kind and its words, and the result adds no second one', () => {
    const mapper = new ClaudeMapper();
    expect(
      refusals(
        mapper,
        refusedEvent('t1', 'rule', 'made-up rule'),
        refusedEvent('t2', 'classifier', 'made-up verdict'),
        result(denial('t1', 'Bash'), denial('t2', 'Bash')),
      ),
    ).toEqual([
      { kind: 'denied', toolUseId: 't1', tool: 'Bash', reason: 'made-up rule', byRule: true },
      { kind: 'denied', toolUseId: 't2', tool: 'Bash', reason: 'made-up verdict', byRule: false },
    ]);
  });

  it('is reported once when the result lists a call twice', () => {
    expect(refusals(new ClaudeMapper(), result(denial('t1'), denial('t1')))).toHaveLength(1);
  });
});

describe('what I see and what is kept', () => {
  let db: DatabaseSync;
  let manager: ChatManager;
  let fake: FakeProvider;
  let chatId: number;
  let told: { event: string; reason?: string }[];
  const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

  beforeEach(async () => {
    db = openDatabase(':memory:');
    const store = new Store(db);
    fake = new FakeProvider('claude');
    told = [];
    manager = new ChatManager({
      store,
      history: new History(db),
      providers: { claude: fake, gemini: new FakeProvider('gemini'), ollama: new FakeProvider('ollama') },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => denyRules(store),
      emit: () => undefined,
      notify: () => undefined,
      toolEvent: (e) => void told.push(e as (typeof told)[number]),
    });
    chatId = store.createChat(store.addProject('C:\\code\\demo', 'demo').id, 'Demo', 'claude').id;
    manager.send(chatId, 'hello');
    await vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false), { timeout: 5000 });
    told = [];
  });
  afterEach(() => {
    manager.closeAll();
    db.close();
  });

  const emit = (e: unknown) => (fake.sessions.at(-1) as unknown as { emit(e: unknown): void }).emit(e);
  const play = (mapper: ClaudeMapper, ...messages: unknown[]) => messages.flatMap((m) => mapper.map(m)).forEach(emit);
  const steps = () => manager.snapshot(chatId).items.filter((i) => i.type === 'tool');
  const exported = () =>
    renderItems(steps(), { when: () => '', attachments: () => [] } as unknown as Parameters<typeof renderItems>[1])
      .join('\n')
      .match(/\((.+?)\)/)?.[1];

  it('a path rule: blocked by rule, in the step, the record and the export', () => {
    play(new ClaudeMapper(), start('t1'), end('t1', RULE_RESULT), result(denial('t1')));
    expect(steps()).toMatchObject([{ decision: 'rule_denied', ok: false }]);
    expect(told.filter((t) => t.reason)).toMatchObject([{ event: 'tool_rule_denied', reason: RULE_REASON }]);
    expect(exported()).toBe('blocked by rule');
  });

  it('an unknown one: denied, with no rule named, and the same result again changes nothing', () => {
    const mapper = new ClaudeMapper();
    play(mapper, start('t1'), end('t1', 'Permission denied'), result(denial('t1')));
    const once = steps();
    expect(once).toMatchObject([{ decision: 'denied', ok: false }]);
    expect(told.filter((t) => t.reason)).toMatchObject([{ event: 'tool_denied', reason: NEUTRAL_REASON }]);
    expect(exported()).toBe('denied');
    play(mapper, result(denial('t1')));
    expect(steps()).toEqual(once);
    expect(told.filter((t) => t.reason)).toHaveLength(1);
  });

  it('my own no stays mine: the result adds no reason and no second record', () => {
    const mapper = new ClaudeMapper();
    play(mapper, start('t1', 'Bash'));
    const request = { requestId: 'r1', toolUseId: 't1', tool: 'Bash', input: {}, canRemember: false };
    emit({ kind: 'permission', request });
    emit({ kind: 'permission-resolved', requestId: 'r1', toolUseId: 't1', allowed: false });
    play(mapper, end('t1', 'The user declined this.'), result(denial('t1', 'Bash')));
    expect(steps()).toMatchObject([{ decision: 'denied' }]);
    expect(told.filter((t) => t.reason)).toEqual([]);
  });
});
