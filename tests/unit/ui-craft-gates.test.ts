import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSanitizedDebugBundle, sanitizeDebugText } from '../../src/components/debugBundle';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC_DIR = path.join(ROOT, 'src');

/** Inline-set dynamic CSS custom properties assigned at runtime on DOM elements. */
const DYNAMIC_INLINE_VARS = new Set(['--i', '--sat-color', '--skyline-model']);

function listCssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listCssFiles(full));
    else if (full.endsWith('.css')) out.push(full);
  }
  return out;
}

describe('Phase B UI craft and anti-slop gates', () => {
  const cssFiles = listCssFiles(SRC_DIR);

  it('has zero transition: all declarations across src CSS', () => {
    const hits: string[] = [];
    for (const file of cssFiles) {
      const rel = path.relative(ROOT, file);
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/\btransition\s*:\s*all\b/i.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it('has zero decorative 3px+ left-border accent stripes across src CSS', () => {
    const hits: string[] = [];
    for (const file of cssFiles) {
      const rel = path.relative(ROOT, file);
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/border-left\s*:\s*(?:[3-9]|\d{2,})px\b/i.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it('references only defined CSS custom properties (or provides a fallback)', () => {
    const defined = new Set<string>();
    for (const file of cssFiles) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
        if (match[1]) defined.add(match[1]);
      }
    }
    const missing: string[] = [];
    for (const file of cssFiles) {
      const rel = path.relative(ROOT, file);
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const match of line.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*([,)])/g)) {
          const name = match[1];
          const hasFallback = match[2] === ',';
          if (name && !defined.has(name) && !hasFallback && !DYNAMIC_INLINE_VARS.has(name)) {
            missing.push(`${rel}:${idx + 1}: ${name}`);
          }
        }
      });
    }
    expect(missing).toEqual([]);
  });

  it('defines a global prefers-reduced-motion: reduce rule in src/styles.css', () => {
    const css = readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*animation-duration:\s*0\.01ms\s*!important/,
    );
  });

  it('passes WCAG AA and APCA Lc OKLCH contrast checks via scripts/check-contrast.mjs', () => {
    const script = path.join(ROOT, 'scripts', 'check-contrast.mjs');
    const output = execFileSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8' });
    expect(output).toContain('WCAG 2 ratio');
    expect(output).toContain('APCA Lc');
    expect(output).not.toContain('FAIL');
    expect(output).not.toContain('OUT OF GAMUT');
  });

  it('matches published APCA-W3 0.0.98G-4g reference Lc values', async () => {
    const scriptUrl = pathToFileURL(path.join(ROOT, 'scripts', 'check-contrast.mjs')).href;
    const mod = (await import(scriptUrl)) as {
      apcaRgb(text: [number, number, number], bg: [number, number, number]): number;
    };
    expect(mod.apcaRgb([0x88, 0x88, 0x88], [0xff, 0xff, 0xff])).toBeCloseTo(63.06, 1);
    expect(mod.apcaRgb([0xff, 0xff, 0xff], [0x88, 0x88, 0x88])).toBeCloseTo(-68.54, 1);
    expect(mod.apcaRgb([0xff, 0xff, 0xff], [0x00, 0x00, 0x00])).toBeCloseTo(-107.88, 1);
    expect(mod.apcaRgb([0x00, 0x00, 0x00], [0xff, 0xff, 0xff])).toBeCloseTo(106.04, 1);
    expect(mod.apcaRgb([0x22, 0x22, 0x22], [0x22, 0x22, 0x22])).toBe(0);
  });
});

describe('sanitized debug bundle', () => {
  it('redacts provider API keys, auth headers, secret assignments, and OS home paths', () => {
    const winHome = ['C:', 'Users', 'sampleuser', 'AppData', 'Roaming', 'Nightport'].join('\\');
    const macHome = ['', 'Users', 'sampleuser', 'Library', 'Application Support', 'Nightport'].join('/');
    const linuxHome = ['', 'home', 'sampleuser', '.config', 'Nightport'].join('/');
    const fakeKeys = {
      anthropic: ['sk', 'ant', 'api03', 'abcdefghijklmnop'].join('-'),
      openai: ['sk', 'proj', '1234567890abcdef'].join('-'),
      openrouter: ['sk', 'or', 'v1', '1234567890abcdef'].join('-'),
      gemini: ['AIza', 'SyDummyKeyValue1234567890'].join(''),
      github: ['ghp', '1234567890abcdefghij123456'].join('_'),
      bearer: ['Bearer ', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', '.test'].join(''),
    };
    const raw = [
      `Anthropic: ${fakeKeys.anthropic}`,
      `OpenAI: ${fakeKeys.openai}`,
      `OpenRouter: ${fakeKeys.openrouter}`,
      `Gemini: ${fakeKeys.gemini}`,
      `GitHub: ${fakeKeys.github}`,
      `Header: ${fakeKeys.bearer}`,
      'Query: api_key=supersecretvalue123&ok=1',
      `WinPath: ${winHome}`,
      `MacPath: ${macHome}`,
      `LinuxPath: ${linuxHome}`,
    ].join('\n');

    const cleaned = sanitizeDebugText(raw);
    expect(cleaned).not.toContain('api03');
    expect(cleaned).not.toContain('1234567890abcdef');
    expect(cleaned).not.toContain('SyDummyKeyValue');
    expect(cleaned).not.toContain('abcdefghij123456');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(cleaned).not.toContain('supersecretvalue123');
    expect(cleaned).not.toContain('sampleuser');
    expect(cleaned).toContain('~\\AppData\\Roaming\\Nightport');
    expect(cleaned).toContain('~/Library/Application Support/Nightport');
    expect(cleaned).toContain('~/.config/Nightport');
  });

  it('builds a product-neutral sanitized bundle with runtime facts and no leaked user names', () => {
    const devBase = ['C:', 'Users', 'demo-dev', 'AppData', 'Roaming', 'Nightport-dev'].join('\\');
    const bundle = buildSanitizedDebugBundle({
      appName: 'Nightport',
      edition: 'public',
      info: {
        version: '1.2.54',
        packaged: false,
        officialBuild: false,
        newChatMode: 'default',
        lastSeenVersion: '1.2.54',
        userData: devBase,
        database: `${devBase}\\switchboard.db`,
        folder: ['C:', 'Users', 'demo-dev', 'Nightport'].join('\\'),
        electron: '34.0.0',
        node: '22.0.0',
        sqlite: '3.48.0',
        fakeProviders: false,
      },
      platform: 'Win32',
      viewport: '1280x820',
      reducedMotion: true,
      connectionsCount: 2,
      profilesCount: 3,
      crewsCount: 1,
    });

    expect(bundle).toContain('Nightport debug bundle (sanitized)');
    expect(bundle).toContain('Edition: Public (open source)');
    expect(bundle).toContain('Version: 1.2.54');
    expect(bundle).toContain('Runtime: Electron 34.0.0, Node 22.0.0, SQLite 3.48.0');
    expect(bundle).toContain('Data folder: ~\\AppData\\Roaming\\Nightport-dev');
    expect(bundle).toContain('Reduced motion: reduce');
    expect(bundle).toContain('Configured: 2 connections, 3 profiles, 1 crews');
    expect(bundle).not.toContain('demo-dev');
  });
});
