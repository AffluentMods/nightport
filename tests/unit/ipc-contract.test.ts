import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { contract, parseInput } from '../../electron/ipc/contract';
import { MAX_MESSAGE_FILES } from '../../electron/shared/types';

describe('IPC contract', () => {
  it('accepts well-formed input and applies trimming', () => {
    const r = parseInput('chats:create', { projectId: 3, title: '  Fix the build  ', provider: 'gemini' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toEqual({ projectId: 3, title: 'Fix the build', provider: 'gemini' });
  });

  it.each([
    ['projects:add', { path: 123 }],
    ['projects:add', { path: '' }],
    ['projects:add', { path: 'C:\\x', extra: true }],
    ['projects:add', undefined],
    ['projects:remove', { id: -1 }],
    ['projects:remove', { id: 1.5 }],
    ['projects:remove', { id: '1' }],
    ['chats:create', { projectId: 1, provider: 'gpt' }],
    ['chats:rename', { id: 1, title: '   ' }],
    ['chats:rename', { id: 1, title: 'x'.repeat(201) }],
    ['app:info', { anything: true }],
  ] as const)('rejects %s with %j', (channel, input) => {
    expect(parseInput(channel, input).success).toBe(false);
  });

  it('a huddle takes a long plan as its topic, up to 20,000 characters, like its messages', () => {
    const start = (topic: string) => parseInput('huddle:start', { folderId: 1, topic, memberIds: [1, 2] }).success;
    expect(start('x'.repeat(4001))).toBe(true);
    expect(start('x'.repeat(20_000))).toBe(true);
    expect(start('x'.repeat(20_001))).toBe(false);
    expect(parseInput('huddle:say', { id: 1, text: 'x'.repeat(20_000) }).success).toBe(true);
  });

  it('accepts no input for the no-argument channels', () => {
    for (const ch of ['app:info', 'app:openDataFolder', 'projects:list', 'projects:pickFolder'] as const) {
      expect(parseInput(ch, undefined).success).toBe(true);
    }
  });

  it('has exactly the channels the preload exposes', () => {
    const preload = readFileSync(path.join(__dirname, '..', '..', 'electron', 'preload.ts'), 'utf8');
    const exposed = [...preload.matchAll(/call\('([A-Za-z0-9]+:[A-Za-z0-9]+)'/g)].map((m) => m[1]);
    expect(new Set(exposed).size).toBe(exposed.length);
    expect(Object.keys(contract).sort()).toEqual(exposed.sort());
  });
});

describe('chats:send text (review fix, 19 Nov)', () => {
  it('keeps a leading space for the router and refuses blank text', () => {
    const r = parseInput('chats:send', { chatId: 1, text: ' /src/app.ts is broken' });
    expect(r.success && (r.data as { text: string }).text).toBe(' /src/app.ts is broken');
    expect(parseInput('chats:send', { chatId: 1, text: '   \n ' }).success).toBe(false);
  });
});

describe('files on a message (10 Dec: 14 pictures and a PDF were refused as "Invalid input.")', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  it('a message, a queued one and a huddle message take up to 30 files', () => {
    expect(MAX_MESSAGE_FILES).toBe(30);
    for (const channel of ['chats:send', 'chats:sendNow'] as const) {
      expect(parseInput(channel, { chatId: 1, text: 'look', attachmentIds: ids(15) }).success).toBe(true);
      expect(parseInput(channel, { chatId: 1, text: 'look', attachmentIds: ids(30) }).success).toBe(true);
      expect(parseInput(channel, { chatId: 1, text: 'look', attachmentIds: ids(31) }).success).toBe(false);
    }
    const paths = (n: number) => ids(n).map((i) => `C:\demo\picture-${i}.png`);
    expect(parseInput('attachments:addPaths', { chatId: 1, paths: paths(30) }).success).toBe(true);
    expect(parseInput('attachments:addPaths', { chatId: 1, paths: paths(31) }).success).toBe(false);
    expect(parseInput('attachments:unsent', { chatId: 1, ids: ids(30) }).success).toBe(true);
    expect(parseInput('huddle:say', { id: 1, text: 'look', attachments: { '4': ids(30) } }).success).toBe(true);
  });
});
