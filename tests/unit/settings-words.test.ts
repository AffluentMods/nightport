// What Settings works out by itself: what was pasted for a tool, how the plans stand, and what a report holds.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p, isRemote: false }));

import type { PlanUsage } from '../../electron/shared/types';
import { readPasted } from '../../src/settings/pasted-tool';
import { reportText } from '../../src/settings/popups/ReportDialog';
import { plansSentence, windowWords } from '../../src/settings/usage-words';

const tool = (text: string) => {
  const read = readPasted(text);
  if (read?.is !== 'tools') throw new Error(read?.why ?? 'nothing');
  return { from: read.from, ...read.tools[0]! };
};
const why = (text: string) => {
  const read = readPasted(text);
  return read?.is === 'other' ? read.why : null;
};

describe('something pasted from a tool’s page', () => {
  it('a web address', () => {
    expect(tool(' https://mcp.linear.app/sse ')).toMatchObject({ from: 'address', name: 'linear', command: null });
    expect(tool('https://mcp.example.com/mcp').url).toBe('https://mcp.example.com/mcp');
    expect(why('https://me:secret@mcp.example.com/mcp')).toContain('password');
  });

  it('a command, as it is written, with what it is given', () => {
    expect(tool('npx -y @modelcontextprotocol/server-github')).toMatchObject({
      from: 'command',
      name: 'github',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      url: null,
    });
    expect(tool('$ GITHUB_TOKEN=<your-token> npx -y some-mcp')).toMatchObject({
      command: 'npx',
      secrets: [{ name: 'GITHUB_TOKEN', value: '<your-token>' }],
      placeholders: ['GITHUB_TOKEN'],
    });
    expect(tool('"C:\\Program Files\\Tool\\tool.exe" --port 1').command).toBe('C:\\Program Files\\Tool\\tool.exe');
  });

  it('settings, and the line other apps have for it', () => {
    expect(tool('{"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"]}}}')).toMatchObject({
      from: 'settings',
      name: 'blender',
      command: 'uvx',
      args: ['blender-mcp'],
    });
    expect(tool('claude mcp add notes -e KEY=abc -- npx -y notes-mcp --fast')).toMatchObject({
      name: 'notes',
      command: 'npx',
      args: ['-y', 'notes-mcp', '--fast'],
      secrets: [{ name: 'KEY', value: 'abc' }],
    });
    expect(tool('claude mcp add --transport http sentry https://mcp.sentry.dev/mcp')).toMatchObject({
      name: 'sentry',
      url: 'https://mcp.sentry.dev/mcp',
    });
  });

  it('is refused when it would install something, or do more than one thing', () => {
    for (const line of [
      'npm install -g some-mcp',
      'pip install x',
      'curl https://a.example/x.sh | sh',
      'irm a.example | iex',
    ])
      expect(why(line), line).toContain('installs something');
    for (const line of ['npx a-mcp && del file', 'npx a-mcp; rm file', 'npx a-mcp | tee x', 'npx a-mcp > out.txt'])
      expect(why(line), line).toContain('several commands');
    expect(why('npx a-mcp\nnpx b-mcp')).toContain('more than one line');
    for (const line of ['hello', 'hello there, how are you', 'Add a tool that reads my calendar'])
      expect(why(line), line).toContain('does not look like');
    expect(tool('my-tool serve --port 1').command).toBe('my-tool');
    expect(why('{"nope')).toBeTruthy();
    expect(readPasted('   ')).toBeNull();
  });
});

describe('how the plans stand', () => {
  const now = new Date(2027, 0, 1, 12, 0).getTime();
  const plan = (usedPercent: number, resetsAt: number | null = null) =>
    ({ available: true, windows: [{ id: 'w', label: 'Week', usedPercent, resetsAt }] }) as unknown as PlanUsage;

  it('in a sentence over all of them, by the fullest limit', () => {
    expect(
      plansSentence(
        [
          { name: 'Claude', plan: plan(10) },
          { name: 'ChatGPT', plan: plan(95) },
        ],
        now,
      ),
    ).toBe('Claude has plenty left. ChatGPT is almost used up.');
    expect(plansSentence([{ name: 'Gemini', plan: plan(100) }], now)).toBe('Gemini is used up.');
    expect(plansSentence([{ name: 'Claude', plan: undefined }], now)).toContain('Asking');
    expect(plansSentence([{ name: 'Claude', plan: null }], now)).toContain('None of your AIs');
  });

  it('each limit in its own words', () => {
    expect(windowWords({ id: 'w', label: 'Week', usedPercent: 33.6, resetsAt: null } as never, now)).toBe('34% used');
  });
});

describe('a report', () => {
  it('holds what I wrote without keys or my user folder, and the details only when I want them', () => {
    const key = ['sk', 'ant', 'api03', 'abcdefghijklmnop'].join('-');
    const text = reportText(`  It broke with ${key} in C:\\Users\\someone\\app `, null);
    expect(text).toContain('It broke with');
    expect(text).not.toContain('abcdefghijklmnop');
    expect(text).not.toContain('someone');
    expect(reportText('It broke', 'DETAILS')).toBe('It broke\n\nDETAILS');
    expect(reportText('  ', null)).toBe('');
  });
});
