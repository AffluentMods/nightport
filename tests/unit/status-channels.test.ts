import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Channel, contract } from '../../electron/ipc/contract';
import { mayChangeStatus } from '../../electron/ipc/reads';

// _status.json is worked out after a call that may change it, not after the window's own polls.

const channels = Object.keys(contract) as Channel[];
const left = channels.filter((c) => !mayChangeStatus(c));

describe('which calls ask for the status file', () => {
  it("the window's polls and what comes with typing don't", () => {
    for (const c of [
      'app:info',
      'chats:activity',
      'chats:snapshot',
      'chats:setDraft',
      'git:status',
      'locks:list',
      'providers:status',
      'settings:get',
    ] as const)
      expect(mayChangeStatus(c), c).toBe(false);
  });

  it('everything the file tells of does', () => {
    for (const c of [
      'chats:send',
      'chats:setPaused',
      'chats:archive',
      'chats:deleteForever',
      'chats:answerPermission',
      'handoffs:send',
      'handoffs:reject',
      'notes:add',
      'notes:decide',
      'tiers:set',
      'settings:setApiKey',
      'budgets:setTier',
      'orchestrator:setPaused',
      'projects:remove',
      'brain:ask',
      'routes:change',
    ] as const)
      expect(mayChangeStatus(c), c).toBe(true);
  });

  it('only channels named as a question are left out, but for the few that come as I type or drag', () => {
    const action =
      /^(set|add|remove|create|save|send|update|start|stop|answer|approve|deny|decide|reject|delete|edit)(?![a-z])/;
    const acting = left.filter((c) => action.test(c.split(':')[1]!));
    expect(acting).toEqual(['chats:setDraft']);
  });

  it('the wrapper around every call asks this', () => {
    const handlers = readFileSync(path.join(__dirname, '..', '..', 'electron', 'ipc', 'handlers.ts'), 'utf8');
    expect(handlers).toContain('if (mayChangeStatus(channel)) deps.changed?.();');
  });
});
