// Files that are only online: OneDrive, Dropbox and iCloud show them in a folder, and reading one downloads it.
// Node doesn't tell Windows' mark for them, but it does tell how much of a file is on the disk: nothing. Only the
// smallest files always look like that (Windows keeps them in its own table), so for those, and only in a folder of
// a cloud drive, Windows itself is asked. Measured with real placeholders (tests/fixtures/undo). No Electron imports.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** From this size on, a file that is on the disk takes up room there. */
const TELLS = 512;
const ASK_MS = 15_000;

/** What size and blocks say. 'maybe': a small file that could be either. 'partly' matters only in a cloud folder. */
export function onDisk(size: number, blocks: number, platform = process.platform): 'yes' | 'no' | 'maybe' | 'partly' {
  // Linux has no such files of its own, and some of its file systems say 0 for a file that is there.
  if (size === 0 || (platform !== 'win32' && platform !== 'darwin')) return 'yes';
  if (blocks === 0) return platform === 'darwin' || size >= TELLS ? 'no' : 'maybe';
  return blocks * 512 < size ? 'partly' : 'yes';
}

const SCRIPT = {
  roots: `Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager' -ErrorAction SilentlyContinue |
    ForEach-Object { $k = Get-Item -LiteralPath ($_.PSPath + '\\UserSyncRoots') -ErrorAction SilentlyContinue; if ($k) { foreach ($n in $k.Property) { Get-ItemPropertyValue -LiteralPath $k.PSPath -Name $n } } }`,
  // FILE_ATTRIBUTE_OFFLINE. Asking doesn't open the file.
  files: `foreach ($f in Get-Content -LiteralPath $env:NIGHTPORT_ASK -Encoding UTF8) { $i = Get-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue; if ($i -and -not ([int]$i.Attributes -band 0x1000)) { $f } }`,
};

export class Online {
  private roots: string[] | null = null;

  /** `dir`: where the question and the answer may lie for a moment. */
  constructor(private readonly dir: string) {}

  /** Windows' own shell, by its full path. The answer goes through a file: a pipe could end up with another program. */
  private ask(script: string, files: string[] = []): string[] | null {
    const question = path.join(this.dir, 'ask.txt');
    const answer = path.join(this.dir, 'answer.txt');
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(question, files.join('\r\n'));
      const fd = openSync(answer, 'w');
      try {
        const r = spawnSync(
          path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`],
          {
            stdio: ['ignore', fd, 'ignore'],
            windowsHide: true,
            timeout: ASK_MS,
            env: { ...process.env, NIGHTPORT_ASK: question },
          },
        );
        if (r.status !== 0) return null;
      } finally {
        closeSync(fd);
      }
      return readFileSync(answer, 'utf8')
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter(Boolean);
    } catch {
      return null;
    } finally {
      for (const f of [question, answer])
        try {
          rmSync(f, { force: true });
        } catch {
          // Written over the next time.
        }
    }
  }

  /** Whether a folder belongs to a cloud drive, by what Windows knows of them. */
  inCloud(dir: string): boolean {
    if (process.platform !== 'win32') return false;
    this.roots ??= [
      process.env.OneDrive,
      process.env.OneDriveConsumer,
      process.env.OneDriveCommercial,
      ...(this.ask(SCRIPT.roots) ?? []),
    ]
      .filter((d): d is string => Boolean(d))
      .map((d) => `${path.resolve(d).toLowerCase()}\\`);
    const at = `${dir.toLowerCase()}\\`;
    return this.roots.some((r) => at.startsWith(r));
  }

  /** Which of these small files are on the disk. When Windows gives no answer none is, and none gets opened. */
  here(files: string[]): Set<string> {
    return new Set(files.length ? (this.ask(SCRIPT.files, files) ?? []) : []);
  }
}
