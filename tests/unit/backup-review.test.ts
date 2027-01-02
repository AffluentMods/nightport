import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build as viteBuild } from 'vite';
import { pack, unpack } from '../../electron/backup/container';
import { inWords, lookInto, makeBackup, prepare } from '../../electron/backup/engine';
import { findNotes, isNoteRel, looksLikeKey, staysInside } from '../../electron/backup/notes';
import { plainArgs, withoutKeys } from '../../electron/backup/rules';
import { Stuck, type SwapPlace, atStart, confirm, lastResult, makeReady, undo } from '../../electron/backup/swap';
import { bundledMigrations, migrate, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const migrations = bundledMigrations();
const APP = '2.0.0';
const WORKER_SCRIPT = path.resolve('tests/unit/backup-review-worker.mjs');

let dir: string;
let swapBundleDir: string;
let swapBundleUrl: string;
let seq = 0;

beforeAll(async () => {
  swapBundleDir = mkdtempSync(path.join(tmpdir(), 'np-swap-bundle-'));
  await viteBuild({
    configFile: false,
    logLevel: 'silent',
    build: {
      outDir: swapBundleDir,
      emptyOutDir: true,
      ssr: path.resolve('electron/backup/swap.ts'),
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: 'swap.cjs' },
      },
    },
  });
  swapBundleUrl = pathToFileURL(path.join(swapBundleDir, 'swap.cjs')).href;
}, 30_000);

afterAll(() => {
  rmSync(swapBundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-backup-rev-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Here {
  userData: string;
  dbFile: string;
  vaultRoot: string;
}

const hereIn = (userData: string): Here => ({
  userData,
  dbFile: path.join(userData, 'switchboard.db'),
  vaultRoot: path.join(userData, 'Nightport'),
});

const work = () => {
  const w = path.join(dir, `work-${++seq}`);
  mkdirSync(w, { recursive: true });
  return w;
};

const FAKE_ANTHROPIC_KEY = `sk-ant-api03-${'Xy9'.repeat(30)}`;
const FAKE_JWT = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig9a8b7c6d5e4f3a2b1c';
const FAKE_REFRESH = 'rt_live_9a8b7c6d5e4f3a2b1c0d9e8f7a6b';

function sample(name: string): Here {
  const h = hereIn(path.join(dir, name));
  mkdirSync(h.vaultRoot, { recursive: true });
  mkdirSync(path.join(dir, 'proj'), { recursive: true });
  const db = openDatabase(h.dbFile);
  const store = new Store(db);
  const p = store.addProject(path.join(dir, 'proj'), 'Proj');
  const c1 = store.createChat(p.id, 'First chat', 'claude');
  db.prepare("INSERT INTO messages (chat_id, author, kind, text, ord) VALUES (?, 'affluent', 'text', 'Hello', 1)").run(
    c1.id,
  );
  store.setSetting('profile.name', 'Alex');
  store.setSetting('chats.newChatMode', 'default');
  db.close();
  mkdirSync(path.join(h.vaultRoot, 'memory'), { recursive: true });
  writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Likes testing.');
  return h;
}

const make = (h: Here, over: { app?: string; target?: string; free?: () => Promise<number | null> } = {}) =>
  makeBackup({
    dbFile: h.dbFile,
    vaultRoot: h.vaultRoot,
    work: work(),
    target: over.target ?? path.join(dir, `b${++seq}.nightport-backup`),
    app: over.app ?? APP,
    ...(over.free ? { free: over.free } : {}),
  });

const look = (file: string, w = work(), over: { free?: () => Promise<number | null> } = {}) =>
  lookInto({ file, work: w, app: APP, migrations, ...over });

async function ready(h: Here, file: string) {
  const w = work();
  const found = await look(file, w);
  const done = await prepare({
    work: w,
    dbFile: h.dbFile,
    vaultRoot: h.vaultRoot,
    generalDir: path.join(h.vaultRoot, '.workspace'),
    migrations,
  });
  const to = path.join(h.userData, 'put-back', 'ready');
  rmSync(to, { recursive: true, force: true });
  cpSync(w, to, { recursive: true });
  rmSync(path.join(to, 'body.db'));
  makeReady(h.userData, { name: found.name, made: found.made, ...done });
  return { found, ...done };
}

function rawBackupText(file: string): string {
  const buf = readFileSync(file);
  const headLen = buf.readUInt32BE(17);
  return gunzipSync(buf.subarray(21 + headLen, -32)).toString('latin1');
}

function craftRawBackup(headerObj: Record<string, unknown>, gzBody: Buffer): string {
  const file = path.join(dir, `crafted-${++seq}.nightport-backup`);
  const magic = Buffer.from('NIGHTPORT BACKUP\n', 'latin1');
  const head = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length, 0);
  const payload = Buffer.concat([magic, len, head, gzBody]);
  const sum = createHash('sha256').update(payload).digest();
  writeFileSync(file, Buffer.concat([payload, sum]));
  return file;
}

const errCode = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'none',
    (e: unknown) => (inWords(e) as { code?: string }).code ?? (e instanceof Error ? e.message : String(e)),
  );

describe('1. Secrets, keys, tokens, sign-ins and junctions', () => {
  it('never leaks secrets inside mcpServers env, headers, or command fields', async () => {
    const h = sample('mcp-secrets');
    const db = openDatabase(h.dbFile);
    const store = new Store(db);
    store.setSetting('mcpServers', [
      {
        name: 'custom-mcp',
        transport: 'stdio',
        command: `env API_KEY=${FAKE_ANTHROPIC_KEY} node`,
        args: ['server.js', '-H', `Authorization: Bearer shorttok99`, '--token', '-leadingDashSecret12345'],
        env: {
          ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
          CUSTOM_TOKEN: 'raw_opaque_mcp_secret_98765',
        },
        headers: {
          Authorization: `Bearer ${FAKE_JWT}`,
          'X-Api-Key': 'raw_header_secret_445566',
        },
        enabled: true,
      },
    ]);
    db.close();

    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain(FAKE_ANTHROPIC_KEY);
    expect(raw).not.toContain(FAKE_JWT);
    expect(raw).not.toContain('raw_opaque_mcp_secret_98765');
    expect(raw).not.toContain('raw_header_secret_445566');
    expect(raw).not.toContain('shorttok99');
    expect(raw).not.toContain('-leadingDashSecret12345');
  });

  it('redacts JSON secret fields (access_token, refresh_token, api_key, password) in settings, tool_events and vault JSON notes', async () => {
    const h = sample('json-secrets');
    const db = openDatabase(h.dbFile);
    try {
      db.prepare(
        "INSERT INTO tool_events (chat_id, provider, tool, input, decision, result, ok) VALUES (1, 'claude', 'http', ?, 'allowed', ?, 1)",
      ).run(
        JSON.stringify({ headers: { api_key: 'live_9a8b7c6d5e4f3a2b1c' } }),
        JSON.stringify({ access_token: FAKE_JWT, refresh_token: FAKE_REFRESH, password: 'SuperPassword987654321' }),
      );
    } finally {
      db.close();
    }

    mkdirSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    // Codex uses auth.json; OAuth configs use JSON key-value pairs with quoted keys.
    writeFileSync(
      path.join(h.vaultRoot, 'library', 'auth.json'),
      JSON.stringify({
        tokens: {
          access_token: FAKE_JWT,
          refresh_token: FAKE_REFRESH,
        },
        api_key: 'live_9a8b7c6d5e4f3a2b1c',
      }),
    );

    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain(FAKE_JWT);
    expect(raw).not.toContain(FAKE_REFRESH);
    expect(raw).not.toContain('live_9a8b7c6d5e4f3a2b1c');
    expect(raw).not.toContain('SuperPassword987654321');
    // auth.json in library must be excluded or flagged as containing keys
    expect(looksLikeKey('library/auth.json', readFileSync(path.join(h.vaultRoot, 'library', 'auth.json')))).toBe(true);
    expect(withoutKeys(JSON.stringify({ api_key: 'live_9a8b7c6d5e4f3a2b1c' }))).not.toContain(
      'live_9a8b7c6d5e4f3a2b1c',
    );
  });

  it('excludes vault JSON notes containing Basic/Bearer Authorization headers or cookies with spaces, while keeping placeholder examples', async () => {
    const h = sample('json-basic-auth');
    mkdirSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    writeFileSync(
      path.join(h.vaultRoot, 'library', 'headers.json'),
      JSON.stringify({ Authorization: 'Basic dXNlcjpwYXNzMTIzNA==' }),
    );
    writeFileSync(
      path.join(h.vaultRoot, 'library', 'cookies.json'),
      JSON.stringify({ Cookie: 'sid=secret987654321; theme=dark' }),
    );
    writeFileSync(
      path.join(h.vaultRoot, 'library', 'example-headers.json'),
      JSON.stringify({ Authorization: 'Bearer <your token>' }),
    );
    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain('dXNlcjpwYXNzMTIzNA==');
    expect(raw).not.toContain('secret987654321');
    expect(raw).toContain('Bearer <your token>');
    expect(made.leftOut.notesWithKeys).toEqual(
      expect.arrayContaining(['library/headers.json', 'library/cookies.json']),
    );
  });

  it('never follows an NTFS junction planted inside a vault folder during makeBackup', async () => {
    const h = sample('junction-make');
    const outsideSecrets = path.join(dir, 'outside-keys');
    mkdirSync(outsideSecrets, { recursive: true });
    writeFileSync(path.join(outsideSecrets, 'my-notes.md'), 'SECRET_OUTSIDE_JUNCTION_CONTENT_999');
    mkdirSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    symlinkSync(outsideSecrets, path.join(h.vaultRoot, 'library', 'linked-dir'), 'junction');

    const found = findNotes(h.vaultRoot);
    expect(found.notes.map((n) => n.rel)).not.toContain('library/linked-dir/my-notes.md');

    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain('SECRET_OUTSIDE_JUNCTION_CONTENT_999');
  });

  it('blocks secret-named folders (keys, claude-accounts, codex-accounts) inside the vault', async () => {
    const h = sample('secret-dirs');
    for (const rel of [
      'library/keys/my-token.txt',
      'projects/claude-accounts/work.json',
      'memory/codex-accounts/session.json',
    ]) {
      const full = path.join(h.vaultRoot, rel);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, 'OPAQUE_ACCOUNT_BLOB_12345');
    }
    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain('OPAQUE_ACCOUNT_BLOB_12345');
    expect(made.leftOut.keyFolders).toEqual(
      expect.arrayContaining(['library/keys', 'projects/claude-accounts', 'memory/codex-accounts']),
    );
  });

  it('rejects hidden dot-folders inside vault subpaths in isNoteRel (e.g. library/.hidden/a.md)', () => {
    expect(isNoteRel('library/.hidden/a.md')).toBe(false);
    expect(isNoteRel('projects/.git/notes.txt')).toBe(false);
  });

  it('plainArgs redacts -H / --header values and leading-dash values after secret flags', () => {
    const out = plainArgs(['-H', 'Authorization: Bearer shorttok99', '--token', '-leadingDashSecret123']);
    expect(out.join(' ')).not.toContain('shorttok99');
    expect(out.join(' ')).not.toContain('-leadingDashSecret123');
  });

  it('never follows a top-level vault folder junction (vaultRoot/memory -> outside) and redacts log-like text notes and extra settings', async () => {
    const h = sample('top-junction-and-logs');
    const outside = path.join(dir, 'outside-top');
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(outside, 'leak.md'), 'TOP_LEVEL_JUNCTION_LEAK_777');
    rmSync(path.join(h.vaultRoot, 'memory'), { recursive: true, force: true });
    symlinkSync(outside, path.join(h.vaultRoot, 'memory'), 'junction');

    // Plant a debug log inside library/ containing Nightport crew key & browser pairing token
    mkdirSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    writeFileSync(
      path.join(h.vaultRoot, 'library', 'debug.txt'),
      'NIGHTPORT_CREW_KEY=0123456789abcdef0123456789abcdef\nnightport-browser:49222:SecretPairingToken123456789',
    );
    // Also plant secrets in connections.base_url, compare:runs, and messages.text
    const db = openDatabase(h.dbFile);
    try {
      const store = new Store(db);
      db.exec(
        "INSERT INTO connections (id, kind, label, base_url, created_at) VALUES ('c-url', 'custom', 'My', 'https://user:TopSecretPass99@api.example/v1?api_key=QuerySecret88', 1)",
      );
      store.setSetting('compare:runs', [{ prompt: `Use ${FAKE_ANTHROPIC_KEY}` }]);
      db.prepare("INSERT INTO messages (chat_id, author, kind, text, ord) VALUES (1, 'affluent', 'text', ?, 99)").run(
        `Browser token nightport-browser:49222:SecretPairingToken123456789`,
      );
    } finally {
      db.close();
    }

    const made = await make(h);
    const raw = rawBackupText(made.file);
    expect(raw).not.toContain('TOP_LEVEL_JUNCTION_LEAK_777');
    expect(raw).not.toContain('0123456789abcdef0123456789abcdef');
    expect(raw).not.toContain('SecretPairingToken123456789');
    expect(raw).not.toContain('TopSecretPass99');
    expect(raw).not.toContain('QuerySecret88');
    expect(raw).not.toContain(FAKE_ANTHROPIC_KEY);
    expect(made.leftOut.notesWithKeys).toContain('library/debug.txt');
  });
});

describe('2. Swap safety: fresh vaultRoot, stuck-in-ready bug, EXDEV, and undo failures', () => {
  it('handles restore onto a fresh install where vaultRoot does not exist yet', async () => {
    const src = sample('fresh-src');
    const made = await make(src);

    // Fresh userData where vaultRoot has not been created yet!
    const dest = hereIn(path.join(dir, 'fresh-dest'));
    mkdirSync(dest.userData, { recursive: true });
    openDatabase(dest.dbFile).close();
    expect(existsSync(dest.vaultRoot)).toBe(false);

    await ready(dest, made.file);
    expect(atStart(dest)).toBe(true);
    expect(readFileSync(path.join(dest.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Likes testing.');
  });

  it('records a failed result and clears ready state if a note path check fails in atStart BEFORE swapping', async () => {
    const h = sample('pre-swap-fail');
    const made = await make(h);
    // Add a new note in backup so it is written during swap
    writeFileSync(path.join(h.vaultRoot, 'memory', 'extra.md'), 'hello');
    const made2 = await make(h);
    rmSync(path.join(h.vaultRoot, 'memory', 'extra.md'));

    await ready(h, made2.file);
    // Plant a junction at memory/extra.md BETWEEN prepare() and atStart()!
    const outside = path.join(dir, 'evil-out');
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, path.join(h.vaultRoot, 'memory', 'extra.md'), 'junction');

    expect(atStart(h)).toBe(false);
    // Bug check: state.json must NOT remain stuck in phase='ready' with lastResult() === null!
    const res = lastResult(h.userData);
    expect(res).not.toBeNull();
    expect(res?.ok).toBe(false);
    expect(existsSync(path.join(h.userData, 'put-back', 'ready'))).toBe(false);
    void made;
  });

  it('cleans up .np-part if copyFileSync fails mid-EXDEV (disk full on vault drive)', async () => {
    const h = sample('exdev-enospc');
    writeFileSync(path.join(h.vaultRoot, 'memory', 'new-note.md'), 'brand new content');
    const made = await make(h);
    rmSync(path.join(h.vaultRoot, 'memory', 'new-note.md'));
    await ready(h, made.file);

    let failNext = false;
    const place: SwapPlace = {
      ...h,
      rename: (from, to) => {
        if (to.includes('new-note.md')) {
          failNext = true;
          throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
        }
        // normal rename for db
        cpSync(from, to);
        rmSync(from);
      },
      step: (name) => {
        if (failNext && name.startsWith('copied-')) {
          throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        }
      },
    };
    expect(atStart(place)).toBe(false);
    // Ensure no .np-part file is left in vault
    const memFiles = readdirSync(path.join(h.vaultRoot, 'memory'));
    expect(memFiles.filter((f) => f.endsWith('.np-part'))).toEqual([]);
  });

  it('handles EXDEV when vaultRoot is on another disk and undo() itself hits ENOSPC, without leaving .np-part behind', async () => {
    const h = sample('exdev-undo-enospc');
    const made = await make(h);
    writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Modified before swap');
    await ready(h, made.file);

    // Succeed swap across simulated EXDEV for notes
    const exdevPlace: SwapPlace = {
      ...h,
      rename: (from, to) => {
        if (from.includes('Nightport') || to.includes('Nightport')) {
          throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
        }
        cpSync(from, to, { recursive: true });
        rmSync(from, { recursive: true, force: true });
      },
    };
    expect(atStart(exdevPlace)).toBe(true);
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Likes testing.');

    // Now simulate undo hitting ENOSPC right after creating .np-part on vault drive
    let threw = false;
    try {
      undo(
        {
          ...exdevPlace,
          step: (name) => {
            if (name === 'copied-about-me.md') {
              throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
            }
          },
        },
        'trial failed',
      );
    } catch (e) {
      threw = true;
      expect(e).toBeInstanceOf(Stuck);
      expect((e as Stuck).why).toBe('The disk is full.');
    }
    expect(threw).toBe(true);
    // Next start recovers cleanly and leaves no .np-part
    expect(atStart(exdevPlace)).toBe(false);
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Modified before swap');
    expect(readdirSync(path.join(h.vaultRoot, 'memory')).filter((f) => f.endsWith('.np-part'))).toEqual([]);
  });

  it('handles missing kept switchboard.db honestly: keeps verified new DB with reason, and throws Stuck if DB is missing in both places', async () => {
    // Case A: kept/switchboard.db is gone, verified new DB is still in place -> keeps new DB with ok:true, kept:null, reason
    const h = sample('missing-kept-new-ok');
    const made = await make(h);
    const db = openDatabase(h.dbFile);
    db.exec("UPDATE chats SET title = 'Original Before Swap'");
    db.close();
    await ready(h, made.file);

    expect(atStart(h)).toBe(true);
    const state = JSON.parse(readFileSync(path.join(h.userData, 'put-back', 'state.json'), 'utf8')) as {
      kept: string;
    };
    rmSync(path.join(h.userData, 'backups', state.kept, 'switchboard.db'));

    undo(h, 'Its database could not be opened.');
    const res = lastResult(h.userData);
    expect(res).toMatchObject({ ok: true, kept: null });
    expect(res?.reason).toContain('gone');

    // Case B: BOTH kept/switchboard.db AND switchboard.db are gone -> MUST throw Stuck
    const h2 = sample('missing-both-dbs');
    const made2 = await make(h2);
    await ready(h2, made2.file);
    expect(atStart(h2)).toBe(true);
    const state2 = JSON.parse(readFileSync(path.join(h2.userData, 'put-back', 'state.json'), 'utf8')) as {
      kept: string;
    };
    rmSync(path.join(h2.userData, 'backups', state2.kept, 'switchboard.db'));
    rmSync(h2.dbFile);
    expect(() => undo(h2, 'Its database could not be opened.')).toThrow(Stuck);
  });

  it('handles trial recreating userData/undo/ before crash and undoes cleanly on next start', async () => {
    const h = sample('trial-undo-dir');
    mkdirSync(path.join(h.userData, 'undo'), { recursive: true });
    writeFileSync(path.join(h.userData, 'undo', 'copies.db'), 'OLD_UNDO_COPIES');
    const made = await make(h);
    await ready(h, made.file);

    expect(atStart(h)).toBe(true);
    // Trial startup runs openUndoCopies() which recreates userData/undo/copies.db before did-finish-load!
    mkdirSync(path.join(h.userData, 'undo'), { recursive: true });
    writeFileSync(path.join(h.userData, 'undo', 'copies.db'), 'NEW_TRIAL_UNDO_COPIES');

    // Crash before confirm(); next start calls atStart()
    expect(atStart(h)).toBe(false);
    expect(readFileSync(path.join(h.userData, 'undo', 'copies.db'), 'utf8')).toBe('OLD_UNDO_COPIES');
  });

  it('recovers cleanly across EXDEV if killed right at named-<note> (after renameSync, before rmSync)', async () => {
    const h = sample('exdev-named-crash');
    const made = await make(h);
    writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Original EXDEV note');
    await ready(h, made.file);

    const exdevPlace: SwapPlace = {
      ...h,
      rename: (from, to) => {
        if (from.includes('Nightport') || to.includes('Nightport')) {
          throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
        }
        cpSync(from, to, { recursive: true });
        rmSync(from, { recursive: true, force: true });
      },
    };
    // Simulate crash right after renameSync(part, to) on keep-note-1 (before rmSync(from))
    let crashed = false;
    try {
      atStart({
        ...exdevPlace,
        step: (name) => {
          if (name === 'named-about-me.md' || crashed) {
            crashed = true;
            throw new Error('power-loss');
          }
        },
      });
    } catch (e) {
      expect(e).toBeInstanceOf(Stuck);
    }
    expect(atStart(exdevPlace)).toBe(false);
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Original EXDEV note');
  });
});

describe('3. Real two-process tests: concurrent DB hammering, concurrent swap, SIGKILL mid-swap, locked DB', () => {
  it('makeBackup succeeds cleanly with zero torn transactions while a real second OS process hammers writes', async () => {
    const h = sample('hammer');
    const stopFile = path.join(dir, 'stop-hammer');
    const readyFile = path.join(dir, 'ready-hammer');

    const child = spawn(process.execPath, [WORKER_SCRIPT, 'hammer-db', h.dbFile, stopFile, readyFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += String(d)));

    // Wait for writer process to start hammering
    for (let t = 0; t < 100 && !existsSync(readyFile); t++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(existsSync(readyFile)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));

    const files: string[] = [];
    for (let k = 0; k < 4; k++) {
      const made = await make(h);
      files.push(made.file);
      await new Promise((r) => setTimeout(r, 25));
    }

    writeFileSync(stopFile, 'stop');
    await new Promise<void>((resolve) => child.on('exit', () => resolve()));

    const stats = JSON.parse(out) as { commits: number; errors: number };
    expect(stats.commits).toBeGreaterThan(20);

    let maxPairs = 0;
    for (const f of files) {
      const w = work();
      await look(f, w);
      const db = new DatabaseSync(path.join(w, 'body.db'));
      const row = db
        .prepare("SELECT sum(text LIKE 'pair-left %') AS l, sum(text LIKE 'pair-right %') AS r FROM messages")
        .get() as { l: number; r: number };
      db.close();
      expect(row.l).toBe(row.r);
      maxPairs = Math.max(maxPairs, row.l ?? 0);
    }
    expect(maxPairs).toBeGreaterThan(0);
  }, 30_000);

  it('main.ts acquires requestSingleInstanceLock after configureUserData and before atStart/confirmPutBack', () => {
    const mainSrc = readFileSync(path.resolve('electron/main.ts'), 'utf8');
    const cfgIdx = mainSrc.indexOf('configureUserData()');
    const lockIdx = mainSrc.indexOf('app.requestSingleInstanceLock()');
    const readyIdx = mainSrc.indexOf('app.whenReady()');
    const swapIdx = mainSrc.indexOf('atStart(place)');
    const confirmIdx = mainSrc.indexOf('confirmPutBack(place)');
    expect(cfgIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeGreaterThan(cfgIdx);
    expect(readyIdx).toBeGreaterThan(lockIdx);
    expect(swapIdx).toBeGreaterThan(readyIdx);
    expect(confirmIdx).toBeGreaterThan(swapIdx);
    expect(mainSrc.slice(lockIdx, lockIdx + 120)).toMatch(/app\.quit\(\);\s*return;/);
  });

  it('recovers cleanly after a real OS SIGKILL mid-swap', async () => {
    const h = sample('sigkill-swap');
    const made = await make(h);
    const db = openDatabase(h.dbFile);
    db.exec("UPDATE chats SET title = 'Old Title'");
    db.close();
    writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Old note');
    await ready(h, made.file);

    const goFile = path.join(dir, 'go-kill');
    const readyF = path.join(dir, 'ready-kill');
    writeFileSync(goFile, 'go');

    const res = spawnSync(
      process.execPath,
      [
        WORKER_SCRIPT,
        'swap-race',
        h.userData,
        h.dbFile,
        h.vaultRoot,
        goFile,
        readyF,
        swapBundleUrl,
        '',
        '0',
        'place-note-1',
      ],
      { encoding: 'utf8' },
    );
    expect(res.status).not.toBe(0);

    // Next start recovers everything automatically
    expect(atStart(h)).toBe(false);
    const checkDb = openDatabase(h.dbFile);
    expect((checkDb.prepare('SELECT title FROM chats WHERE id = 1').get() as { title: string }).title).toBe(
      'Old Title',
    );
    checkDb.close();
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Old note');
  }, 20_000);

  it('bringOver waits politely (busy_timeout) if a second process briefly holds a DB write lock at startup', async () => {
    const h = sample('bringover-lock');
    const made = await make(h);
    await ready(h, made.file);

    const stopFile = path.join(dir, 'stop-lock');
    const readyFile = path.join(dir, 'ready-lock');
    // Child releases the lock itself after 600ms (since atStart runs synchronously on this thread).
    const locker = spawn(process.execPath, [WORKER_SCRIPT, 'lock-db', h.dbFile, stopFile, readyFile, '600'], {
      stdio: 'ignore',
    });
    for (let t = 0; t < 100 && !existsSync(readyFile); t++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(existsSync(readyFile)).toBe(true);

    const ok = atStart(h);
    await new Promise<void>((r) => locker.on('exit', () => r()));

    expect(ok).toBe(true);
    confirm(h);
  }, 15_000);

  it('when undo() fails because another real OS process holds switchboard.db open, Stuck names the kept folder and next start recovers once closed', async () => {
    const h = sample('real-lock-undo');
    const made = await make(h);
    const db = openDatabase(h.dbFile);
    db.exec("UPDATE chats SET title = 'Original Kept'");
    db.close();
    await ready(h, made.file);

    expect(atStart(h)).toBe(true);

    // Real second process locks the trial switchboard.db on Windows
    const stopFile = path.join(dir, 'stop-undo-lock');
    const readyFile = path.join(dir, 'ready-undo-lock');
    const locker = spawn(process.execPath, [WORKER_SCRIPT, 'lock-db', h.dbFile, stopFile, readyFile], {
      stdio: 'ignore',
    });
    for (let t = 0; t < 100 && !existsSync(readyFile); t++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(existsSync(readyFile)).toBe(true);

    let stuckErr: Stuck | null = null;
    try {
      atStart(h);
    } catch (e) {
      if (e instanceof Stuck) stuckErr = e;
      else throw e;
    } finally {
      writeFileSync(stopFile, 'stop');
      await new Promise<void>((r) => locker.on('exit', () => r()));
    }

    expect(stuckErr).not.toBeNull();
    expect(stuckErr!.message).toContain('Nothing is lost');
    expect(stuckErr!.message).toContain(path.join(h.userData, 'backups', 'put-back-'));
    expect(stuckErr!.why).toBe('Another program has one of the files open.');

    // Once the other process exits, the next start finishes undoing by itself
    expect(atStart(h)).toBe(false);
    const afterDb = openDatabase(h.dbFile);
    expect((afterDb.prepare('SELECT title FROM chats WHERE id = 1').get() as { title: string }).title).toBe(
      'Original Kept',
    );
    afterDb.close();
  }, 15_000);
});

describe('4. Lying headers, zip bombs, device names, case-only differences, 1.8 folder & newer versions', () => {
  it('stops a gzip bomb that claims a small unpacked size without exhausting memory or disk', async () => {
    // 5 MB of zeros compresses to ~5 KB, header lies claiming unpacked = 1024
    const gz = gzipSync(Buffer.alloc(5 * 1024 * 1024, 0));
    const bomb = craftRawBackup({ format: 1, app: APP, made: new Date().toISOString(), schema: 1, unpacked: 1024 }, gz);
    expect(await errCode(look(bomb))).toBe('backup_damaged');
  });

  it('rejects a 200-byte forged file claiming 15 GB unpacked as backup_damaged, not backup_no_room', async () => {
    const gz = gzipSync(Buffer.from('tiny'));
    const forged = craftRawBackup(
      { format: 1, app: APP, made: new Date().toISOString(), schema: 1, unpacked: 15 * 1024 ** 3 },
      gz,
    );
    // Simulate a machine with 5 GB free (realistic laptop)
    const free5gb = async () => 5 * 1024 ** 3;
    expect(await errCode(look(forged, work(), { free: free5gb }))).toBe('backup_damaged');
  });

  it('rejects a forged backup whose header.schema is newer than this Nightport', async () => {
    const h = sample('schema-lie');
    const w = work();
    await look((await make(h)).file, w);
    const body = path.join(w, 'body.db');
    const forged = path.join(dir, 'schema-lie.nightport-backup');
    await pack(body, forged, { format: 1, app: APP, made: new Date().toISOString(), schema: 9999 });
    expect(await errCode(look(forged))).toMatch(/^backup_(newer|damaged)$/);
  });

  it('unpack refuses a non-backup file directly even if its last 32 bytes are its own sha256', async () => {
    const file = path.join(dir, 'not-backup.bin');
    const body = Buffer.from('NOT A BACKUP FILE AT ALL 1234567890');
    const sum = createHash('sha256').update(body).digest();
    writeFileSync(file, Buffer.concat([body, sum]));
    expect(await errCode(unpack(file, path.join(work(), 'out.db')))).toBe('backup_damaged');
  });

  it('rejects Windows device names and invalid trailing dots/spaces', () => {
    for (const bad of [
      'memory/con.md',
      'memory/NUL.txt',
      'memory/COM1.md',
      'memory/LPT9.json',
      'memory/CONIN$.md',
      'memory/aux.tar.gz',
      'memory/a.md.',
      'memory/a.md ',
    ]) {
      expect(isNoteRel(bad), bad).toBe(false);
    }
  });

  it('handles case-only note differences on Windows cleanly across swap and undo', async () => {
    const h = sample('case-only');
    // Backup has memory/about-me.md ('Likes testing.')
    const made = await make(h);
    // Current vault has memory/About-Me.md ('Upper case now')
    rmSync(path.join(h.vaultRoot, 'memory', 'about-me.md'));
    writeFileSync(path.join(h.vaultRoot, 'memory', 'About-Me.md'), 'Upper case now');

    await ready(h, made.file);
    expect(atStart(h)).toBe(true);
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Likes testing.');

    // Undo brings back original content cleanly
    undo(h, 'test undo');
    expect(readFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'utf8')).toBe('Upper case now');
  });

  it('restoring a 1.8 database onto a fresh 2.0 install sets ui.simpleView=false and chats.newChatMode=auto', async () => {
    // Make a 1.8-shaped DB (no chats.newChatMode, no ui.simpleView)
    const oldDb = path.join(dir, 'v18.db');
    const d18 = new DatabaseSync(oldDb);
    migrate(
      d18,
      migrations.filter((m) => m.version <= 35),
    );
    d18.prepare("INSERT INTO projects (id, path, name) VALUES (1, ?, 'OldProj')").run(path.join(dir, 'proj'));
    d18.exec(
      "INSERT INTO chats (id, project_id, title, provider, archived_at) VALUES (1, 1, 'Archived 1.8', 'claude', datetime('now'))",
    );
    d18.close();

    // Fresh 2.0 install settles simpleView=true and newChatMode=default
    const fresh = hereIn(path.join(dir, 'fresh20'));
    mkdirSync(fresh.vaultRoot, { recursive: true });
    const fdb = openDatabase(fresh.dbFile);
    const fstore = new Store(fdb);
    fstore.settleNewChatMode();
    expect(fstore.simpleView()).toBe(true);
    expect(fstore.newChatMode()).toBe('default');
    fdb.close();

    await ready(fresh, oldDb);
    expect(atStart(fresh)).toBe(true);
    const afterDb = openDatabase(fresh.dbFile);
    const afterStore = new Store(afterDb);
    afterStore.settleNewChatMode();
    expect(afterStore.simpleView()).toBe(false);
    expect(afterStore.newChatMode()).toBe('auto');
    afterDb.close();
  });

  it('skips a note larger than MAX_NOTE (32 MB) and lists it in leftOut.largeNotes', async () => {
    const h = sample('large-note');
    mkdirSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    writeFileSync(path.join(h.vaultRoot, 'library', 'huge.txt'), Buffer.alloc(33 * 1024 * 1024, 0x61));
    const made = await make(h);
    expect(made.leftOut.largeNotes).toContain('library/huge.txt');
    expect(made.bytes).toBeLessThan(1024 * 1024);
  }, 15_000);

  it('handles a forged backup whose backup_notes table has case-only duplicate paths without COLLATE NOCASE', async () => {
    const h = sample('dup-case-notes');
    const w = work();
    await look((await make(h)).file, w);
    const body = path.join(w, 'body.db');
    const db = new DatabaseSync(body, { enableForeignKeyConstraints: false });
    db.exec('DROP TABLE backup_notes');
    db.exec('CREATE TABLE backup_notes (rel TEXT PRIMARY KEY, sha256 TEXT NOT NULL, data BLOB NOT NULL)');
    const b1 = Buffer.from('first');
    const b2 = Buffer.from('second');
    const ins = db.prepare('INSERT INTO backup_notes (rel, sha256, data) VALUES (?, ?, ?)');
    ins.run('memory/Dup.md', createHash('sha256').update(b1).digest('hex'), b1);
    ins.run('memory/dup.md', createHash('sha256').update(b2).digest('hex'), b2);
    db.close();
    const forged = path.join(dir, 'dup-case.nightport-backup');
    await pack(body, forged, {
      format: 1,
      app: APP,
      made: new Date().toISOString(),
      schema: migrations.at(-1)!.version,
    });

    const { off, notes } = await ready(h, forged);
    expect(notes.filter((n) => n.rel.toLowerCase() === 'memory/dup.md').length).toBe(1);
    expect(off.notesSkipped).toBe(1);
  });

  it('refuses future format (format=2), future app (2.1.0), and malformed app version', async () => {
    const h = sample('newer-versions');
    const w = work();
    await look((await make(h)).file, w);
    const body = path.join(w, 'body.db');

    const futureFmt = path.join(dir, 'fmt2.nightport-backup');
    await pack(body, futureFmt, { format: 2, app: APP, made: new Date().toISOString(), schema: 1 });
    expect(await errCode(look(futureFmt))).toBe('backup_newer');

    const futureApp = path.join(dir, 'app21.nightport-backup');
    await pack(body, futureApp, { format: 1, app: '2.1.0', made: new Date().toISOString(), schema: 1 });
    expect(await errCode(look(futureApp))).toBe('backup_newer');

    const badApp = path.join(dir, 'badapp.nightport-backup');
    await pack(body, badApp, { format: 1, app: 'not-a-version', made: new Date().toISOString(), schema: 1 });
    expect(await errCode(look(badApp))).toBe('backup_damaged');
  });

  it('staysInside returns false cleanly instead of throwing when vaultRoot does not exist', () => {
    const missingRoot = path.join(dir, 'does-not-exist');
    expect(() => staysInside(missingRoot, 'memory/a.md')).not.toThrow();
  });
});
