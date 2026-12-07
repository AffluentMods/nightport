// A huddle's folder is temporary; what its models make for me goes to my Downloads.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  artifactWriteAllowed,
  artifactsOf,
  chatFolderDirs,
  chatFolderNote,
  huddleOutput,
  setDownloadsFolder,
} from '../../electron/providers/attachments';

describe('huddle output', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const temp = () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'np-huddle-'));
    made.push(d);
    return d;
  };

  it('sends a huddle chat to one Downloads folder per huddle, and leaves a normal chat alone', () => {
    const downloads = temp();
    setDownloadsFolder(downloads);
    const chats = path.join(temp(), 'chats');
    const a = path.join(chats, '.huddles', 'huddle-4-18');
    const b = path.join(chats, '.huddles', 'huddle-4-18-0');
    const out = huddleOutput(a)!;
    expect(out.startsWith(path.join(downloads, 'Nightport huddles'))).toBe(true);
    expect(out).toMatch(/huddle 4$/);
    expect(huddleOutput(b)).toBe(out);
    expect(huddleOutput(path.join(chats, '.huddles', 'huddle-5-18'))).not.toBe(out);

    const normal = path.join(chats, '2026-12-06 Some chat');
    expect(huddleOutput(normal)).toBeNull();
    expect(artifactsOf(normal)).toBe(path.join(normal, 'artifacts'));
    // A folder merely named like one, outside .huddles, is a normal chat.
    expect(huddleOutput(path.join(chats, 'huddle-4-18'))).toBeNull();
  });

  it('tells the model to save there, says the huddle folder is temporary, and lets it write there', () => {
    const downloads = temp();
    setDownloadsFolder(downloads);
    const folder = path.join(temp(), 'chats', '.huddles', 'huddle-7-3');
    const out = huddleOutput(folder)!;
    const note = chatFolderNote(folder, true, true);
    expect(note).toContain(`in ${out}; writing there needs no approval`);
    expect(note).toContain('temporary and deleted when Nightport closes');
    expect(existsSync(out)).toBe(true);
    expect(chatFolderDirs(folder)).toEqual([path.join(folder, 'files'), out]);
    expect(artifactWriteAllowed('Write', { file_path: path.join(out, 'plan.html') }, folder, folder)).toBe(true);
    expect(
      artifactWriteAllowed('Write', { file_path: path.join(folder, 'artifacts', 'plan.html') }, folder, folder),
    ).toBe(false);
    // A read-only member is told nothing about saving, and nothing is made for it.
    expect(chatFolderNote(path.join(temp(), '.huddles', 'huddle-8-1'), false)).not.toContain('Downloads');
  });
});
