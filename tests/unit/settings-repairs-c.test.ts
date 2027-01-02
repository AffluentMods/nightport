import { describe, expect, it } from 'vitest';
import { nameIn, pidOn } from '../../electron/link/port-holder';
import { notOnWindows } from '../../electron/mcp/connect';
import { GUIDE_TOPICS, searchGuide } from '../../electron/shared/guide';
import { WORDS, wordAsked } from '../../electron/shared/words';
import { realProjects, setupTarget } from '../../src/help/WhichProject';
import { readPasted } from '../../src/settings/pasted-tool';
import { toolTrouble } from '../../src/settings/tool-trouble';

// Help, the phone's port and tools that do not start, as the Settings review of 2.0 found them.

describe('the search of Help', () => {
  const first = (q: string) => searchGuide(q, 40)[0]?.id ?? null;

  it.each([
    ['turn off notifications', 'notices'],
    ['stop the sounds', 'notices'],
    ['how do I get notified', 'notices'],
  ])('"%s" leads to %s', (q, id) => expect(first(q)).toBe(id));

  it.each([
    'turn off notifications',
    'what is the brain',
    'what is a token',
    'what is a skill',
    'what does plan mean',
    'how do I connect my phone',
    'how do I add a key',
    'how do I change the colors',
    'where are my files',
    'how do I make a backup',
    'how do I undo something',
    'how much did I use',
  ])('"%s" does not lead to Roblox', (q) => {
    const top = searchGuide(q, 40)[0];
    expect(`${top?.id} ${top?.title}`).not.toMatch(/roblox/i);
  });

  it('still finds Roblox for somebody who asks for it', () => {
    expect(`${searchGuide('roblox', 40).map((t) => t.title)}`).toMatch(/roblox/i);
  });

  it.each([
    ['what is a token', 'Token'],
    ['what is a skill', 'Skill'],
    ['what does plan mean', 'Plan'],
    ['what is the brain', 'Brain'],
    ["what's a pull request?", 'Pull request'],
    ['branch', 'Branch'],
    ['helpers', 'Helper'],
    ['what are tools', 'Tool'],
    ['explain router', 'Router'],
  ])('"%s" is asked for its meaning', (q, word) => expect(wordAsked(q)?.word).toBe(word));

  it.each(['how do I add a tool', 'turn off notifications', 'make a plan for my trip', ''])('"%s" is not', (q) =>
    expect(wordAsked(q)).toBeNull(),
  );

  it('has one line for each word, and no topic says workspace in its title', () => {
    for (const w of WORDS) expect(w.means).not.toMatch(/\.$|[\u2013\u2014]/);
    expect(new Set(WORDS.map((w) => w.word)).size).toBe(WORDS.length);
    expect(GUIDE_TOPICS.filter((t) => /workspace/i.test(t.title)).map((t) => t.title)).toEqual([]);
  });
});

type P = { id: number; general?: boolean };
describe('the project a setup is for', () => {
  const chats: P = { id: 1, general: true };
  const boat: P = { id: 2 };
  const shop: P = { id: 3 };
  it('is the one in use, or the only one, and never the chats without a project', () => {
    expect(setupTarget([null, shop], [chats, boat, shop])).toBe(shop);
    expect(setupTarget([null, null], [chats, boat])).toBe(boat);
    expect(setupTarget([chats, null], [chats, boat, shop])).toBeNull();
    expect(setupTarget([chats, null], [chats])).toBeNull();
    expect(realProjects([chats, boat, shop])).toEqual([boat, shop]);
  });
});

describe('who has the port', () => {
  const NETSTAT = [
    '  Proto  Lokale Adresse         Remoteadresse          Status           PID',
    '  TCP    192.168.7.20:50111     192.168.7.9:47821      HERGESTELLT     11',
    '  TCP    127.0.0.1:47821        127.0.0.1:50222        HERGESTELLT     12',
    '  TCP    0.0.0.0:147821         0.0.0.0:0              ABH\u00d6REN         13',
    '  TCP    0.0.0.0:47821          0.0.0.0:0              ABH\u00d6REN         4321',
  ].join('\r\n');
  it('is the program that listens, in any language of Windows', () => {
    expect(pidOn(NETSTAT, 47821)).toBe(4321);
    expect(pidOn(NETSTAT, 47822)).toBeNull();
    expect(nameIn('"Harbor Sync.exe","4321","Console","1","52,000 K"\r\n')).toBe('Harbor Sync');
    expect(nameIn('INFO: No tasks are running which match the specified criteria.')).toBeNull();
  });
});

describe('a tool that does not start', () => {
  it('says what to do, without the words of the computer', () => {
    const all = (['missing', 'stopped', 'nobody', 'late', 'refused', 'other'] as const).flatMap((why) => [
      toolTrouble({ why }),
      toolTrouble({ why }, 'https://tools.example.com/mcp'),
    ]);
    for (const line of all) expect(line).not.toMatch(/ENOENT|ECONN|MCP|stdio|PATH|HTTP|[\u2013\u2014]/);
    expect(toolTrouble({ why: 'missing' })).toContain('not on this computer');
    expect(toolTrouble({ why: 'stopped' })).toContain('stopped right away');
    expect(toolTrouble({ why: 'nobody' }, 'http://localhost:3000/mcp')).toContain('Start the program');
    expect(toolTrouble({ why: 'nobody' }, 'https://tools.example.com/mcp')).toContain('typing mistake');
    expect(toolTrouble({ why: 'other', needsAuth: true }, 'https://tools.example.com/mcp')).toContain('sign-in');
  });

  it('knows a program that Windows does not have', () => {
    const look = { platform: 'win32' as const, envPath: 'C:\\bin', exists: (f: string) => f === 'C:\\bin\\node.exe' };
    expect(notOnWindows('no-such-program', look)).toBe(true);
    expect(notOnWindows('node', look)).toBe(false);
    expect(notOnWindows('no-such-program', { ...look, platform: 'linux' })).toBe(false);
  });

  it('takes a sentence for a sentence, and a command for a command', () => {
    for (const text of ['hello there', 'hello there you', 'how are you'])
      expect(readPasted(text), text).toMatchObject({ is: 'other' });
    for (const text of ['npx -y harbor-tool', 'harbor-tool serve', 'harbor mcp'])
      expect(readPasted(text), text).toMatchObject({ is: 'tools', from: 'command' });
  });
});
