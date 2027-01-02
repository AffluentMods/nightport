import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OFFICIAL_BUILD } from '../../electron/edition';
import { mcpClientMetadataUrl, NIGHTPORT_CLIENT_URL, signInMcpOAuth } from '../../electron/mcp/oauth';
import {
  compareReleaseVersions,
  formatManifestNotes,
  MANIFEST_NOTES_MAX,
  RELEASE_NOTES,
  releaseNoteFor,
  whatsNewAfterUpdate,
} from '../../electron/shared/release-notes';
import {
  officialSupportUrl,
  officialUpdateManifestUrl,
  parseManifest,
  UPDATE_MANIFEST_URL,
} from '../../electron/update/manifest';
import { COMMUNITY_BUILD_UPDATE_REASON, Updater, type UpdaterDeps } from '../../electron/update/updater';
// @ts-expect-error plain ESM site module
import { loadChangelog } from '../../site/src/lib/server/changelog.js';

const ROOT = path.resolve(__dirname, '..', '..');
const NOTES_FILE = path.join(ROOT, 'release', 'notes.json');
const SIGN_SCRIPT = path.join(ROOT, 'scripts', 'release', 'sign-manifest.mjs');

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('release/notes.json single source of truth', () => {
  it('contains valid newest-first plain entries for 1.2.53 through 1.2.56 with no dashes or vendor internals', () => {
    const raw = JSON.parse(readFileSync(NOTES_FILE, 'utf8')) as {
      version: string;
      date: string;
      items: string[];
    }[];
    expect(Array.isArray(raw)).toBe(true);
    const versions = raw.map((r) => r.version);
    expect(versions).toEqual(expect.arrayContaining(['1.2.56', '1.2.55', '1.2.54', '1.2.53']));
    // Strictly newest first.
    for (let i = 1; i < raw.length; i++) {
      expect(compareReleaseVersions(raw[i - 1]!.version, raw[i]!.version)).toBe(1);
    }
    for (const entry of raw) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.items.length).toBeGreaterThan(0);
      for (const item of entry.items) {
        expect(item).not.toMatch(/[\u2013\u2014]/);
        expect(item).not.toMatch(/claude-agent-sdk|codex-sdk|anthropic|openai|gemini|agy|the user/i);
      }
    }
    expect(RELEASE_NOTES).toEqual(raw);
    expect(releaseNoteFor('1.2.56')?.items).toEqual(raw.find((r) => r.version === '1.2.56')?.items);
  });

  it('the version is the same in package.json and both places of the lockfile, and it is the newest one with notes', () => {
    const json = (f: string) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
    const { version } = json('package.json') as { version: string };
    const lock = json('package-lock.json') as { version: string; packages: Record<string, { version: string }> };
    expect([lock.version, lock.packages['']!.version]).toEqual([version, version]);
    expect(RELEASE_NOTES[0]!.version).toBe(version);
  });

  it('site build-time changelog loader reads release/notes.json and prerenders at build time', () => {
    const fromSite = loadChangelog(NOTES_FILE);
    expect(fromSite).toEqual(RELEASE_NOTES);
    const pageServer = readFileSync(path.join(ROOT, 'site', 'src', 'routes', 'changelog', '+page.server.js'), 'utf8');
    expect(pageServer).toContain('export const prerender = true');
  });

  it('shows What is new only when lastSeenVersion is strictly older than currentVersion', () => {
    expect(whatsNewAfterUpdate(null, '1.2.56')).toBeNull();
    expect(whatsNewAfterUpdate('1.2.56', '1.2.56')).toBeNull();
    expect(whatsNewAfterUpdate('1.2.57', '1.2.56')).toBeNull();
    const shown = whatsNewAfterUpdate('1.2.55', '1.2.56');
    expect(shown?.version).toBe('1.2.56');
    expect(shown?.items.length).toBeGreaterThan(0);
    // Version not present in notes returns null rather than an empty card.
    expect(whatsNewAfterUpdate('1.0.0', '9.9.9')).toBeNull();
  });

  it('formatManifestNotes keeps output within the 2000-character manifest limit', () => {
    const many = Array.from({ length: 60 }, (_, i) => `Change number ${i + 1}: ${'x'.repeat(80)}`);
    const formatted = formatManifestNotes(many);
    expect(formatted.length).toBeLessThanOrEqual(MANIFEST_NOTES_MAX);
    expect(formatted.startsWith('- Change number 1:')).toBe(true);

    const singleHuge = formatManifestNotes(['y'.repeat(2500)]);
    expect(singleHuge.length).toBeLessThanOrEqual(MANIFEST_NOTES_MAX);
  });

  it('sign-manifest.mjs pulls manifest notes from release/notes.json and respects the 2000-char cap', () => {
    const made = JSON.parse(execFileSync(process.execPath, [SIGN_SCRIPT, '--gen-test-key'], { encoding: 'utf8' })) as {
      keyFile: string;
      publicKey: string;
    };
    const work = mkdtempSync(path.join(tmpdir(), 'nightport-notes-sign-'));
    try {
      const exe = path.join(work, 'Nightport-1.2.56-Setup.exe');
      writeFileSync(exe, Buffer.from('installer payload'));
      const out = path.join(work, 'latest.json');
      const env = { ...process.env, NIGHTPORT_UPDATE_KEY: made.keyFile };
      execFileSync(
        process.execPath,
        [SIGN_SCRIPT, '--version', '1.2.56', '--build', '56', '--windows', exe, '--out', out],
        {
          encoding: 'utf8',
          env,
        },
      );
      const parsed = parseManifest(readFileSync(out, 'utf8'), made.publicKey);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.manifest.notes.length).toBeGreaterThan(0);
      expect(parsed.manifest.notes.length).toBeLessThanOrEqual(MANIFEST_NOTES_MAX);
      expect(parsed.manifest.notes).toContain(releaseNoteFor('1.2.56')!.items[0]!);

      // Oversized notes file is truncated cleanly to <= 2000 chars and still parses.
      const bigNotes = path.join(work, 'big-notes.json');
      writeFileSync(
        bigNotes,
        JSON.stringify([
          {
            version: '1.2.56',
            date: '2026-12-10',
            items: Array.from({ length: 50 }, (_, i) => `Entry ${i + 1}: ${'a'.repeat(90)}`),
          },
        ]),
      );
      const outBig = path.join(work, 'latest-big.json');
      execFileSync(
        process.execPath,
        [
          SIGN_SCRIPT,
          '--version',
          '1.2.56',
          '--build',
          '56',
          '--notes-file',
          bigNotes,
          '--windows',
          exe,
          '--out',
          outBig,
        ],
        { encoding: 'utf8', env },
      );
      const parsedBig = parseManifest(readFileSync(outBig, 'utf8'), made.publicKey);
      expect(parsedBig.ok).toBe(true);
      if (parsedBig.ok) {
        expect(parsedBig.manifest.notes.length).toBeLessThanOrEqual(MANIFEST_NOTES_MAX);
        expect(parsedBig.manifest.notes.length).toBeGreaterThan(1800);
      }

      // Missing version without --notes fails clearly.
      expect(() =>
        execFileSync(
          process.execPath,
          [SIGN_SCRIPT, '--version', '9.9.9', '--build', '99', '--windows', exe, '--out', out],
          { encoding: 'utf8', env, stdio: 'pipe' },
        ),
      ).toThrow();
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(path.dirname(made.keyFile), { recursive: true, force: true });
    }
  });
});

describe('official build flag and community-build network gating', () => {
  it('defaults OFFICIAL_BUILD to false and sets NIGHTPORT_OFFICIAL=1 only in release build scripts', () => {
    expect(OFFICIAL_BUILD).toBe(false);
    const editionCfg = readFileSync(path.join(ROOT, 'edition.config.ts'), 'utf8');
    expect(editionCfg).toContain("process.env.NIGHTPORT_OFFICIAL === '1'");

    for (const script of ['build-windows.ps1', 'build-mac.sh', 'build-linux.sh']) {
      const content = readFileSync(path.join(ROOT, 'scripts', 'release', script), 'utf8');
      expect(content).toMatch(/NIGHTPORT_OFFICIAL/);
    }
  });

  it('no ungated Affluent Labs endpoints in electron/ or src/ except the manual contact link', () => {
    const allowed = new Set([
      path.normalize('electron/update/manifest.ts'),
      path.normalize('electron/mcp/oauth.ts'),
      // Gated by officialAccountEndpoints (tested below).
      path.normalize('electron/account/endpoints.ts'),
    ]);
    const hits: string[] = [];
    for (const dir of [path.join(ROOT, 'electron'), path.join(ROOT, 'src')]) {
      for (const file of walkFiles(dir)) {
        const rel = path.relative(ROOT, file);
        let text = readFileSync(file, 'utf8');
        // A visitor can ask for help, or get the phone app, from any build. Only these links to press are exempt, never
        // an automatic request.
        const links: Record<string, string> = {
          [path.normalize('src/settings/pages/About.tsx')]:
            "export const SUPPORT = 'https://nightport.affluentlabs.dev/support';",
          [path.normalize('src/settings/pages/Phone.tsx')]:
            "const GET_APP = 'https://nightport.affluentlabs.dev/download';",
        };
        if (links[rel]) text = text.replace(links[rel], '');
        if (/affluentlabs\.dev/i.test(text) && !allowed.has(path.normalize(rel))) {
          hits.push(rel);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('gives the Nightport account only to official builds, and only once the service is live', async () => {
    const { officialAccountEndpoints, ACCOUNT_ENDPOINTS } = await import('../../electron/account/endpoints');
    expect(officialAccountEndpoints(false, true)).toBeNull();
    expect(officialAccountEndpoints(true, false)).toBeNull();
    expect(officialAccountEndpoints(false)).toBeNull();
    expect(officialAccountEndpoints(true, true)).toBe(ACCOUNT_ENDPOINTS);
  });

  it('gates the update manifest URL and stops Updater from making any request on community builds', async () => {
    expect(officialUpdateManifestUrl(false)).toBeNull();
    expect(officialUpdateManifestUrl(true)).toBe(UPDATE_MANIFEST_URL);
    expect(officialSupportUrl(false)).toBeNull();
    expect(officialSupportUrl(true)).toMatch(/^https:.*\/support$/);

    const { publicKey } = generateKeyPairSync('ed25519');
    const pubBase64 = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
    const calls: string[] = [];
    const fetchSpy: UpdaterDeps['fetch'] = async (url) => {
      calls.push(url);
      return new Response('should never be called', { status: 500 });
    };
    const settings = {
      getSetting: <T>(_k: string, fallback: T): T => fallback,
      setSetting: () => undefined,
    };

    const updater = new Updater({
      edition: 'public',
      officialBuild: false,
      packaged: true,
      currentVersion: '1.2.56',
      platform: 'win32',
      arch: 'x64',
      publicKey: pubBase64,
      fetch: fetchSpy,
      settings,
      downloadRoot: tmpdir(),
      launch: async () => undefined,
      log: { info: () => undefined, warn: () => undefined },
    });

    const st = updater.status();
    expect(st.available).toBe(false);
    expect(st.reason).toBe(COMMUNITY_BUILD_UPDATE_REASON);
    expect(st.reason).toBe('This copy was built from source. Update it the way you built it.');

    updater.start();
    const afterDue = await updater.checkIfDue();
    const afterManual = await updater.check(true);
    updater.stop();

    expect(afterDue.available).toBe(false);
    expect(afterManual.available).toBe(false);
    expect(calls).toEqual([]);
    await expect(updater.install()).rejects.toThrow(COMMUNITY_BUILD_UPDATE_REASON);
  });

  it('gates NIGHTPORT_CLIENT_URL and never sends affluentlabs.dev during MCP OAuth on community builds', async () => {
    expect(mcpClientMetadataUrl(false)).toBeUndefined();
    expect(mcpClientMetadataUrl(true)).toBe(NIGHTPORT_CLIENT_URL);

    const requestedUrls: string[] = [];
    const requestBodies: string[] = [];
    // Mock an MCP server whose authorization server omits registration_endpoint (no dynamic client registration).
    const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      if (typeof init?.body === 'string') requestBodies.push(init.body);
      if (url.endsWith('/mcp')) {
        return new Response('Unauthorized', {
          status: 401,
          headers: {
            'www-authenticate':
              'Bearer resource_metadata="https://oauth-no-dcr.example.test/.well-known/oauth-protected-resource"',
          },
        });
      }
      if (url.includes('/.well-known/oauth-protected-resource')) {
        return new Response(
          JSON.stringify({
            resource: 'https://oauth-no-dcr.example.test/mcp',
            authorization_servers: ['https://oauth-no-dcr.example.test'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/.well-known/oauth-authorization-server')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://oauth-no-dcr.example.test',
            authorization_endpoint: 'https://oauth-no-dcr.example.test/authorize',
            token_endpoint: 'https://oauth-no-dcr.example.test/token',
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
            // Deliberately no registration_endpoint, and client_id_metadata_document_supported = true.
            client_id_metadata_document_supported: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const openedUrls: string[] = [];
    const secrets = {
      getMcpOAuth: () => null,
      setMcpOAuth: () => undefined,
    };

    await expect(
      signInMcpOAuth({
        serverName: 'no-dcr-test',
        url: 'https://oauth-no-dcr.example.test/mcp',
        transport: 'http',
        secrets,
        openUrl: async (u) => void openedUrls.push(u),
        version: '1.2.56',
        fetchFn: fakeFetch,
        officialBuild: false,
        timeoutMs: 2000,
      }),
    ).rejects.toThrow(/source builds do not use the hosted Affluent Labs client URL/i);

    for (const u of [...requestedUrls, ...openedUrls, ...requestBodies]) {
      expect(u).not.toContain('affluentlabs.dev');
    }
  });
});
