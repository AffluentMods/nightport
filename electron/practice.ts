// Real-folder practice sandbox for 2.0 first start (d-practice).
// Creates a disposable folder inside os.tmpdir(), writes a real index.html weather page, applies one
// real change with a backup copy, and puts the exact original file back on Undo.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PracticeState } from './shared/types';

const PREFIX = 'nightport-practice-';

export const PRACTICE_BEFORE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Lisbon weather</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #ffffff; color: #161822; }
    .card { padding: 36px 24px; text-align: center; }
    .city { font-size: 16px; color: #4a5064; }
    .temp { font-size: 48px; font-weight: 300; margin: 6px 0; }
    .desc { font-size: 15px; color: #4a5064; }
  </style>
</head>
<body>
  <main class="card">
    <div class="city">Lisbon</div>
    <div class="temp">21&deg;</div>
    <div class="desc">Sunny, light breeze</div>
  </main>
</body>
</html>
`;

export const PRACTICE_AFTER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Lisbon weather</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: linear-gradient(180deg, #3b82d6 0%, #8bc4f7 100%); color: #ffffff; }
    .card { padding: 36px 24px; text-align: center; }
    .city { font-size: 16px; color: rgba(255, 255, 255, 0.9); }
    .temp { font-size: 54px; font-weight: 600; margin: 6px 0; }
    .desc { font-size: 15px; color: rgba(255, 255, 255, 0.92); }
  </style>
</head>
<body>
  <main class="card">
    <div class="city">Lisbon</div>
    <div class="temp">21&deg;</div>
    <div class="desc">Sunny, light breeze</div>
  </main>
</body>
</html>
`;

const PRACTICE_DIFF = [
  '- body { background: #ffffff; color: #161822; }',
  '+ body { background: linear-gradient(180deg, #3b82d6 0%, #8bc4f7 100%); color: #ffffff; }',
  '- .temp { font-size: 48px; font-weight: 300; }',
  '+ .temp { font-size: 54px; font-weight: 600; }',
].join('\n');

export class PracticeSandbox {
  private dir: string | null = null;

  private ensureDir(): string {
    if (this.dir && existsSync(this.dir)) return this.dir;
    const root = mkdtempSync(path.join(tmpdir(), PREFIX));
    writeFileSync(path.join(root, 'index.html'), PRACTICE_BEFORE_HTML, 'utf8');
    writeFileSync(path.join(root, '.nightport-before.html'), PRACTICE_BEFORE_HTML, 'utf8');
    this.dir = root;
    return root;
  }

  private stateFrom(dir: string): PracticeState {
    const filePath = path.join(dir, 'index.html');
    const current = existsSync(filePath) ? readFileSync(filePath, 'utf8') : PRACTICE_BEFORE_HTML;
    return {
      dir,
      filePath,
      applied: current === PRACTICE_AFTER_HTML,
      diff: PRACTICE_DIFF,
    };
  }

  prepare(): PracticeState {
    const dir = this.ensureDir();
    return this.stateFrom(dir);
  }

  apply(): PracticeState {
    const dir = this.ensureDir();
    const filePath = path.join(dir, 'index.html');
    const backup = path.join(dir, '.nightport-before.html');
    if (!existsSync(backup)) writeFileSync(backup, PRACTICE_BEFORE_HTML, 'utf8');
    writeFileSync(filePath, PRACTICE_AFTER_HTML, 'utf8');
    return this.stateFrom(dir);
  }

  undo(): PracticeState {
    const dir = this.ensureDir();
    const filePath = path.join(dir, 'index.html');
    const backup = path.join(dir, '.nightport-before.html');
    const original = existsSync(backup) ? readFileSync(backup, 'utf8') : PRACTICE_BEFORE_HTML;
    writeFileSync(filePath, original, 'utf8');
    return this.stateFrom(dir);
  }

  cleanup(): void {
    const dir = this.dir;
    this.dir = null;
    if (!dir) return;
    const base = path.resolve(tmpdir());
    const resolved = path.resolve(dir);
    if (!resolved.startsWith(base) || !path.basename(resolved).startsWith(PREFIX)) return;
    try {
      rmSync(resolved, { recursive: true, force: true });
    } catch {
      // Temp directory cleanup is best-effort.
    }
  }
}
