import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Redactor } from '../../electron/shared/recording';
import type { PermissionRequest } from '../../electron/shared/types';

// Recording mode on the cards I approve and the setup prompt, and what split view keeps when a chat goes.
// Every name, path and site here is made up.

const rec = vi.hoisted(() => ({ now: null as unknown }));
vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p }));
vi.mock('../../src/recording', () => ({
  useRedactor: () => rec.now,
  useRecording: () => ({ redactor: rec.now, version: 0 }),
}));

import { PermissionCard } from '../../src/components/PermissionCard';
import { AttachmentChip } from '../../src/components/FilesPane';
import { MarkupLightbox } from '../../src/components/MarkupLightbox';
import * as tabs from '../../src/tabs';

const BS = String.fromCharCode(92);
const win = (...parts: string[]) => ['C:', 'Users', ...parts].join(BS);
const PROJECT = 'harbor-secret-game';

const redactor = (on: boolean) => {
  const r = new Redactor({ on, level: 'strict', salt: 'salt-for-tests' });
  r.register([PROJECT, 'Unannounced launch']);
  return r;
};
const request = (over: Partial<PermissionRequest>): PermissionRequest => ({
  requestId: 'req-1',
  toolUseId: 'tool-1',
  tool: 'Bash',
  input: { command: 'ls' },
  canRemember: false,
  ...over,
});
const card = (over: Partial<PermissionRequest>) =>
  renderToStaticMarkup(
    createElement(PermissionCard, {
      request: request(over),
      providerName: 'Model',
      cwd: win('samdoe', PROJECT),
      onAnswer: () => undefined,
    }),
  );

describe('a card that asks, while recording', () => {
  beforeEach(() => {
    rec.now = redactor(true);
  });

  it('hides the names and paths in a command and its description, and still says what it does', () => {
    const html = card({
      input: { command: `rm -rf ${win('samdoe', PROJECT, 'build')} && npm test` },
      description: `Clear the build of ${PROJECT}`,
      risk: { label: 'Deletes files', once: true },
    });
    expect(html).not.toContain(PROJECT);
    expect(html).not.toContain('samdoe');
    expect(html).toContain('rm -rf ');
    expect(html).toContain('npm test');
    expect(html).toContain('wants to delete files');
    expect(html).toContain('Deletes files');
    expect(html).toContain('Delete files');
    expect(html).toContain('Your answer is for the real ones.');
  });

  it("hides a file's path in the title, however it is shortened there", () => {
    const file = win('samdoe', 'a-rather-long-folder-name', 'another-long-folder-name', PROJECT, 'launch-plan.ts');
    const html = card({ tool: 'Edit', input: { file_path: file, old_string: 'one', new_string: 'two' } });
    for (const real of ['samdoe', PROJECT, 'launch-plan', 'a-rather-long']) expect(html).not.toContain(real);
    expect(html).toContain('wants to edit');
    expect(html).toContain('- one');
    expect(html).toContain('+ two');
  });

  it('hides folders, file names and command parts in rememberScope while recording', () => {
    const secretFolder = win('samdoe', PROJECT, 'private-docs');
    const html = card({
      canRemember: true,
      input: { command: `npm test --prefix ${secretFolder}` },
      rememberSummary: `Claude may also work in ${secretFolder} in this chat. Lasts until this session restarts. Other chats still ask.`,
    });
    for (const real of ['samdoe', PROJECT, 'private-docs']) expect(html).not.toContain(real);
    expect(html).toContain('data-testid="permission-remember-scope"');
    expect(html).toContain('Claude may also work in');
    expect(html).toContain('until this session restarts');
  });

  it('offers the site without naming it', () => {
    const html = card({
      tool: 'mcp__browser__open',
      input: { url: 'https://client-portal.example' },
      browserSite: 'client-portal.example',
    });
    expect(html).not.toContain('client-portal');
    expect(html).toContain('Always allow this site');
  });
});

it('a card that asks is as it was with recording off', () => {
  rec.now = redactor(false);
  const command = `rm -rf ${win('samdoe', PROJECT, 'build')}`;
  const html = card({ input: { command }, description: `Clear ${PROJECT}`, browserSite: 'client-portal.example' });
  expect(html).toContain(command);
  expect(html).toContain(`Clear ${PROJECT}`);
  expect(html).toContain('Always allow client-portal.example');
  expect(html).not.toContain('Recording mode');
});

describe('paths with spaces and doubled backslashes on a card', () => {
  const spaced = win('Sam Lee', 'Private Project', 'secret.md');
  const doubled = win('samdoe', 'Personal', 'secret.md').replaceAll(BS, BS + BS);
  const posix = '/srv/Sam Lee/Private Project/secret.md';
  const real = ['Sam', 'Lee', 'samdoe', 'Private', 'Project', 'Personal', 'secret'];
  const cases: [string, string][] = [
    ['quoted, with spaces', `type "${spaced}"`],
    ['quoted, with doubled backslashes', `type "${doubled}"`],
    ['quoted POSIX', `type "${posix}"`],
    ['single quotes', `type '${posix}'`],
    ['not quoted', `type ${spaced}`],
    ['not quoted, doubled', `type ${doubled}`],
    ['POSIX, not quoted', `type ${posix}`],
    ['a share', `type ${BS}${BS}nas01${BS}Private Project${BS}secret.md`],
    ['an ampersand in a folder', `type ${win('Sam & Lee', 'secret.md')}`],
    ['POSIX with escaped spaces', `type ${posix.replaceAll(' ', `${BS} `)}`],
  ];
  /** The card's words as they are read, without the marks HTML needs. */
  const read = (over: Partial<PermissionRequest>) =>
    card(over).replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');

  it.each(cases)('%s: gone from the command, the summary, the details and the description', (_name, command) => {
    const shapes: Partial<PermissionRequest>[] = [
      { input: { command }, description: `This will ${command}` },
      // Its first text is the summary in the title; the details are the whole input as JSON.
      { tool: 'mcp__notes__save', input: { note: command, more: { again: command } }, description: command },
    ];
    for (const over of shapes) {
      rec.now = redactor(true);
      const html = read(over);
      expect(real.filter((w) => new RegExp(`${BS}b${w}${BS}b`).test(html))).toEqual([]);
      expect(html).toContain('type ');
      expect(html).toContain('.md');
      // Off again, the real one is back, and the request itself never changed.
      rec.now = redactor(false);
      expect(read(over)).toContain(over.description);
      expect(JSON.stringify(over.input)).toContain(JSON.stringify(command).slice(1, -1));
    }
  });
});

it('an opened picture is covered and says so while recording, and the answers stay the same', () => {
  const html = (on: boolean) => {
    rec.now = redactor(on);
    return renderToStaticMarkup(
      createElement(MarkupLightbox, {
        src: 'data:image/png;base64,',
        title: 'Playtest',
        pending: true,
        close: () => undefined,
        approve: async () => undefined,
        changes: async () => undefined,
      }),
    );
  };
  expect(html(true)).toMatch(/<canvas class="[^"]*recording-cover/);
  expect(html(true)).toContain('the picture is covered');
  expect(html(false)).not.toContain('the picture is covered');
  for (const on of [true, false]) {
    expect(html(on)).toContain('Approve (Alt+A)');
    expect(html(on)).toContain('Ask for changes (Alt+C)');
  }
});

it('a description that is only a path, in small letters, is masked; what a command does is not', () => {
  const file = '/opt/customer confidential/meeting.txt';
  const over = { input: { command: '/opt/tool rm build/x' }, description: file };
  for (const level of ['strict', 'layout'] as const) {
    rec.now = new Redactor({ on: true, level, salt: 'salt-for-tests' });
    const html = card(over);
    for (const real of ['customer', 'confidential', 'meeting']) expect(html).not.toContain(real);
    expect(html).toMatch(/\/opt\/\S+ rm \S+\/\S+/);
  }
  rec.now = redactor(false);
  expect(card(over)).toContain(file);
  expect(card(over)).toContain('/opt/tool rm build/x');
});

it('an attached file is named by a stand-in while recording, at both levels, and by its name when off', () => {
  const chip = () =>
    renderToStaticMarkup(
      createElement(AttachmentChip, {
        chatId: 1,
        attachment: { id: 1, chatId: 1, name: 'mooring fees.csv', path: 'files/mooring fees.csv', size: 7 } as never,
        onOpen: () => undefined,
      }),
    );
  for (const level of ['strict', 'layout'] as const) {
    rec.now = new Redactor({ on: true, level, salt: 'salt-for-tests' });
    expect(chip()).not.toContain('mooring');
    expect(chip()).toContain('.csv');
  }
  rec.now = redactor(false);
  expect(chip().match(/mooring fees\.csv/g)).toHaveLength(2);
});

describe('the setup prompt for another app', () => {
  const plain = win('samdoe', 'tools', 'server.mjs');
  const spaced = win('Sam Doe', 'My Tools', 'server.mjs');
  const prompt = [
    'Run this command:',
    `app mcp add nightport -- node "${spaced}" ${plain}`,
    JSON.stringify({ command: spaced, args: [plain] }, null, 2),
    'Then verify the connection.',
  ].join('\n');

  it('shows no folder of mine: plain, in quotes with spaces, or in JSON', () => {
    const shown = redactor(true).text(prompt);
    for (const real of ['samdoe', 'Sam Doe', 'Doe', 'My Tools', 'server.mjs']) expect(shown).not.toContain(real);
    expect(shown).toContain('app mcp add nightport -- node "C:');
    expect(shown).toContain('Then verify the connection.');
  });

  it('is the real one with recording off', () => {
    expect(redactor(false).text(prompt)).toBe(prompt);
  });
});

describe('split view, when a chat goes', () => {
  const live = new Set([1, 2, 3]);

  it('two chats that are both there change places', () => {
    expect(tabs.pairAfterOpening({ main: 1, beside: 2 }, 2, live)).toEqual({ main: 2, beside: 1 });
    expect(tabs.pairAfterOpening({ main: 1, beside: 2 }, 3, live)).toEqual({ main: 3, beside: 2 });
  });

  it('closed from Home, the first one does not come back beside the second', () => {
    const left = tabs.pairAfterLeaving({ main: 1, beside: 2 }, new Set([1]));
    expect(tabs.pairAfterOpening(left, 2, live)).toEqual({ main: 2, beside: null });
  });

  it('one that is gone without this window closing it is not put beside either', () => {
    expect(tabs.pairAfterOpening({ main: 9, beside: 2 }, 2, live)).toEqual({ main: 2, beside: null });
  });

  it('the one beside goes: the first stands alone; another chat going changes nothing', () => {
    const pair = { main: 1, beside: 2 };
    expect(tabs.pairAfterLeaving(pair, new Set([2]))).toEqual({ main: 1, beside: null });
    expect(tabs.pairAfterLeaving(pair, new Set([3]))).toBe(pair);
  });
});
