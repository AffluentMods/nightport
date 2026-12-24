import { describe, expect, it } from 'vitest';
import { touchesChatRecords } from '../../electron/chat/chat-folder-guard';

const chats = process.platform === 'win32' ? 'C:\\Users\\me\\Nightport\\chats' : '/home/me/Nightport/chats';
const cmd = (command: string) => touchesChatRecords('Bash', { command }, chats, '/repo');

describe("a chat folder's records ask", () => {
  it('finds an attachment, a log or a transcript in a command, however the path is written', () => {
    expect(cmd("cp '/c/Users/me/Nightport/chats/2026-12-02 Plan (4)/files/config (1).json' app/")).toBe(true);
    expect(cmd('copy "C:\\Users\\me\\Nightport\\chats\\Skylark\\2026-12-02 Plan (4)\\files\\a.json" .')).toBe(true);
    expect(cmd('cat ~/Nightport/chats/2026-12-02 Plan (4)/logs/run.log')).toBe(true);
    expect(cmd('rm ~/Nightport/chats/2026-12-02 Plan (4)/2026-12-02 Plan (4).md')).toBe(true);
  });

  it("leaves artifacts, other folders and commands that don't name the chats folder alone", () => {
    expect(cmd('cp a.html ~/Nightport/chats/2026-12-02 Plan (4)/artifacts/a.html')).toBe(false);
    expect(cmd('cp files/a.json app/')).toBe(false);
    expect(cmd('npm test')).toBe(false);
    expect(touchesChatRecords('Bash', { command: 'cp x y' }, '', '/repo')).toBe(false);
  });

  it('a file tool writing an attachment asks; a write into artifacts does not', () => {
    const sep = process.platform === 'win32' ? '\\' : '/';
    const chat = [chats, '2026-12-02 Plan (4)'].join(sep);
    expect(touchesChatRecords('Edit', { file_path: [chat, 'files', 'a.md'].join(sep) }, chats, '/repo')).toBe(true);
    expect(touchesChatRecords('Write', { file_path: [chat, 'artifacts', 'a.md'].join(sep) }, chats, '/repo')).toBe(
      false,
    );
  });
});
