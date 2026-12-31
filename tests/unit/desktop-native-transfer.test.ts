// Portable unit test for the three desktop native-transfer guides in desktop-native-transfer.json.
// Zero QA/staging dependencies: reads ../../electron/knowledge/packs/desktop-native-transfer.json when
// placed in tests/unit/desktop-native-transfer.test.ts, or NATIVE_TRANSFER_PACK during staging.
// Pure fixtures and mock adapters only: no live display, real OS clipboard, focus, or GUI.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const PACK_PATH =
  process.env.NATIVE_TRANSFER_PACK ??
  path.join(import.meta.dirname, '../../electron/knowledge/packs/desktop-native-transfer.json');

interface PackEntry {
  id: string;
  body: string;
}

const entries = JSON.parse(readFileSync(PACK_PATH, 'utf8')) as PackEntry[];
const used = new Set<string>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;

async function loadGuideCode(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`missing guide ${id} in ${PACK_PATH}`);
  used.add(entry.id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  if (!js.trim()) throw new Error(`guide ${id} has no js code block`);
  return (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
  )) as Record<string, Code>;
}

const tempRoot = mkdtempSync(path.join(tmpdir(), 'desktop-native-transfer-'));
afterAll(() => rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 }));
const freshDir = () => mkdtempSync(path.join(tempRoot, 'case-'));

/** Creates a deferred promise with explicit resolve/reject controls for async race tests. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Valid minimal PNG container header (IHDR width/height). */
function makePngFixture(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 6;
  return buf;
}

/** Valid minimal JPEG container header with APP0 + SOF0 real dimensions. */
function makeJpegFixture(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xe0; // APP0
  buf.writeUInt16BE(4, 4); // APP0 length (includes 2 length bytes + 2 dummy bytes)
  buf[8] = 0xff;
  buf[9] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 10); // SOF0 length
  buf[12] = 8; // precision
  buf.writeUInt16BE(height, 13);
  buf.writeUInt16BE(width, 15);
  buf[17] = 3; // components
  buf[21] = 0xff;
  buf[22] = 0xd9; // EOI
  return buf;
}

/** Valid minimal WebP VP8X container header with real 24-bit width/height. */
function makeWebpVp8xFixture(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

/** Valid minimal WebP VP8L lossless header with 14-bit width/height. */
function makeWebpVp8lFixture(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(17, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

/** Strict mock of Electron 45+ ClipboardItem. */
class StrictClipboardItem {
  private readonly map: Map<string, Blob>;
  readonly types: string[];
  constructor(items: Record<string, string | Blob>) {
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      throw new TypeError('ClipboardItem requires an object record');
    }
    this.map = new Map();
    for (const [k, v] of Object.entries(items)) {
      this.map.set(k, v instanceof Blob ? v : new Blob([String(v)], { type: k }));
    }
    this.types = [...this.map.keys()];
  }
  async getType(type: string): Promise<Blob> {
    const b = this.map.get(type);
    if (!b) throw new Error(`missing clipboard type ${type}`);
    return b;
  }
}

describe('desktop/drag-out/files-for-other-programs', () => {
  it('sanitizes filenames across Windows reserved names, illegal chars, and >200-byte UTF-8 names', async () => {
    const { fileName } = await loadGuideCode('desktop/drag-out/files-for-other-programs');
    expect(fileName('CON.txt')).toBe('_CON.txt');
    expect(fileName('lpt1.pdf')).toBe('_lpt1.pdf');
    expect(fileName('  ../bad:name*?.pdf  ')).toBe('bad name.pdf');
    expect(fileName('')).toBe('file');
    expect(fileName('   ...   ', 'unnamed')).toBe('unnamed');
    const safe = fileName(`${'ü'.repeat(120)}.pdf`);
    expect(Buffer.byteLength(safe, 'utf8')).toBeLessThanOrEqual(200);
    expect(safe.endsWith('.pdf')).toBe(true);
  });

  it('invalidates stale paths across forget during make, forget during sourceOf, denied lookup, newer version race, and same id/version after forget', async () => {
    const { dragFiles } = await loadGuideCode('desktop/drag-out/files-for-other-programs');

    // 1. forget('a') while make() is paused -> stale path must NOT land in take(['a'])
    {
      const outDir = freshDir();
      const started = deferred();
      const resume = deferred();
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () => ({
          name: 'a.txt',
          version: 1,
          make: async (to: string) => {
            writeFileSync(to, 'stale-v1');
            started.resolve();
            await resume.promise;
          },
        }),
      });
      const p = mgr.prepare(['a']);
      await started.promise;
      mgr.forget('a');
      resume.resolve();
      await p;
      expect(mgr.take(['a'])).toBeNull();
      expect(readdirSync(outDir)).toEqual([]); // discarded staging dir cleaned up
    }

    // 2. forget('a') while async sourceOf() is pending -> make() never runs, take(['a']) stays null
    {
      const outDir = freshDir();
      const srcGate = deferred<{ name: string; version: number; make: (to: string) => Promise<void> }>();
      const makeSpy = vi.fn(async (to: string) => writeFileSync(to, 'should-not-run'));
      const mgr = dragFiles({ folder: outDir, sourceOf: () => srcGate.promise });
      const p = mgr.prepare(['a']);
      mgr.forget('a');
      srcGate.resolve({ name: 'a.txt', version: 1, make: makeSpy });
      await p;
      expect(makeSpy).not.toHaveBeenCalled();
      expect(mgr.take(['a'])).toBeNull();
    }

    // 3. Previously cached id is later denied by sourceOf -> throws and clears cached ready entry
    {
      const outDir = freshDir();
      let allowed = true;
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () =>
          allowed ? { name: 'doc.txt', version: 1, make: async (to: string) => writeFileSync(to, 'ok') } : null,
      });
      await mgr.prepare(['a']);
      expect(mgr.take(['a'])).toHaveLength(1);
      allowed = false;
      await expect(mgr.prepare(['a'])).rejects.toThrow('not yours to drag');
      expect(mgr.take(['a'])).toBeNull();
    }

    // 4. Newer version race: slow v1 finishes after fast v2 -> v2 wins, v1 discarded
    {
      const outDir = freshDir();
      const v1Started = deferred();
      const v1Resume = deferred();
      let ver = 1;
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () =>
          ver === 1
            ? {
                name: 'report.txt',
                version: 1,
                make: async (to: string) => {
                  writeFileSync(to, 'old-v1');
                  v1Started.resolve();
                  await v1Resume.promise;
                },
              }
            : {
                name: 'report.txt',
                version: 2,
                make: async (to: string) => writeFileSync(to, 'fresh-v2'),
              },
      });
      const p1 = mgr.prepare(['a']);
      await v1Started.promise;
      ver = 2;
      await mgr.prepare(['a']);
      const [v2Path] = mgr.take(['a']);
      expect(readFileSync(v2Path, 'utf8')).toBe('fresh-v2');
      v1Resume.resolve();
      await p1;
      const [afterPath] = mgr.take(['a']);
      expect(afterPath).toBe(v2Path);
      expect(readFileSync(afterPath, 'utf8')).toBe('fresh-v2');
    }

    // 5. Same id + same version re-prepared after forget('a') while old make is still in flight
    {
      const outDir = freshDir();
      const firstStarted = deferred();
      const firstResume = deferred();
      let call = 0;
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () => {
          const n = ++call;
          return {
            name: 'same.txt',
            version: 1,
            make: async (to: string) => {
              if (n === 1) {
                writeFileSync(to, 'first-invalidated');
                firstStarted.resolve();
                await firstResume.promise;
              } else {
                writeFileSync(to, 'second-fresh');
              }
            },
          };
        },
      });
      const p1 = mgr.prepare(['a']);
      await firstStarted.promise;
      mgr.forget('a');
      await mgr.prepare(['a']); // same id 'a' and same version 1!
      const [freshPath] = mgr.take(['a']);
      expect(readFileSync(freshPath, 'utf8')).toBe('second-fresh');
      firstResume.resolve();
      await p1;
      expect(mgr.take(['a'])).toEqual([freshPath]);
      expect(readFileSync(freshPath, 'utf8')).toBe('second-fresh');
    }

    // 6. Request-order race BEFORE sourceOf returns: call 1 paused before returning v1, call 2 returns v2
    //    immediately and finishes, then call 1 resolves with v1 -> take(['a']) must stay '2', never '1'
    {
      const outDir = freshDir();
      const call1Gate = deferred<{ name: string; version: number; make: (to: string) => Promise<void> }>();
      let call = 0;
      const v1MakeSpy = vi.fn(async (to: string) => writeFileSync(to, '1'));
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () => {
          const n = ++call;
          if (n === 1) return await call1Gate.promise;
          return { name: 'doc.txt', version: 2, make: async (to: string) => writeFileSync(to, '2') };
        },
      });
      const p1 = mgr.prepare(['a']);
      await mgr.prepare(['a']);
      const [v2Path] = mgr.take(['a']);
      expect(readFileSync(v2Path, 'utf8')).toBe('2');

      call1Gate.resolve({ name: 'doc.txt', version: 1, make: v1MakeSpy });
      await p1;
      expect(v1MakeSpy).not.toHaveBeenCalled();
      const [afterPath] = mgr.take(['a']);
      expect(afterPath).toBe(v2Path);
      expect(readFileSync(afterPath, 'utf8')).toBe('2');
    }

    // 7. Late older denial BEFORE sourceOf returns: call 1 paused before returning null, call 2 succeeds with v2,
    //    then call 1 resolves null -> must NOT invalidate or overwrite call 2's v2 data
    {
      const outDir = freshDir();
      const call1Gate = deferred<null>();
      let call = 0;
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () => {
          const n = ++call;
          if (n === 1) return await call1Gate.promise;
          return { name: 'doc.txt', version: 2, make: async (to: string) => writeFileSync(to, '2') };
        },
      });
      const p1 = mgr.prepare(['a']);
      await mgr.prepare(['a']);
      const [v2Path] = mgr.take(['a']);
      expect(readFileSync(v2Path, 'utf8')).toBe('2');

      call1Gate.resolve(null);
      await p1;
      expect(mgr.take(['a'])).toEqual([v2Path]);
      expect(readFileSync(v2Path, 'utf8')).toBe('2');
    }

    // 8. Newer denial supersedes slow older lookup: call 1 paused before v1, call 2 returns null and throws,
    //    then call 1 resolves v1 -> take(['a']) must remain null
    {
      const outDir = freshDir();
      const call1Gate = deferred<{ name: string; version: number; make: (to: string) => Promise<void> }>();
      let call = 0;
      const mgr = dragFiles({
        folder: outDir,
        sourceOf: async () => {
          const n = ++call;
          if (n === 1) return await call1Gate.promise;
          return null;
        },
      });
      const p1 = mgr.prepare(['a']);
      await expect(mgr.prepare(['a'])).rejects.toThrow('not yours to drag');
      call1Gate.resolve({ name: 'doc.txt', version: 1, make: async (to: string) => writeFileSync(to, '1') });
      await p1;
      expect(mgr.take(['a'])).toBeNull();
    }

    // 9. Concurrent primed race: prime v0, then Promise.allSettled([prepare([1]) -> v1, prepare([1]) -> null])
    //    where older v1 resolves FIRST and bumps makeGen -> newer denial must STILL reject and leave take([1]) null
    {
      const outDir = freshDir();
      const src = (version: string) => ({
        name: 'test.txt',
        version,
        make: async (to: string) => writeFileSync(to, version),
      });
      const queue: Code[] = [src('v0'), src('v1'), null];
      const mgr = dragFiles({ folder: outDir, sourceOf: async () => queue.shift() });
      await mgr.prepare([1]);
      expect(readFileSync(mgr.take([1])[0], 'utf8')).toBe('v0');

      const [r1, r2] = await Promise.allSettled([mgr.prepare([1]), mgr.prepare([1])]);
      expect(r1.status).toBe('fulfilled');
      expect(r2.status).toBe('rejected');
      expect(r2.status === 'rejected' ? String(r2.reason) : '').toContain('not yours to drag');
      expect(mgr.take([1])).toBeNull();
    }

    // 10. Concurrent primed race: prime v0, then Promise.allSettled([prepare([1]) -> v1, prepare([1]) -> v2])
    //     where older v1 resolves FIRST and bumps makeGen -> newer v2 must NOT be dropped and must win
    {
      const outDir = freshDir();
      const src = (version: string) => ({
        name: 'test.txt',
        version,
        make: async (to: string) => writeFileSync(to, version),
      });
      const queue: Code[] = [src('v0'), src('v1'), src('v2')];
      const mgr = dragFiles({ folder: outDir, sourceOf: async () => queue.shift() });
      await mgr.prepare([1]);
      expect(readFileSync(mgr.take([1])[0], 'utf8')).toBe('v0');

      const [r1, r2] = await Promise.allSettled([mgr.prepare([1]), mgr.prepare([1])]);
      expect(r1.status).toBe('fulfilled');
      expect(r2.status).toBe('fulfilled');
      const paths = mgr.take([1]);
      expect(paths).toHaveLength(1);
      expect(readFileSync(paths[0], 'utf8')).toBe('v2');
    }

    // 11. Older denial resolving BEFORE newer success: prime v0, then [null, v2] -> older denial rejects
    //     without invalidating newer lookup, newer v2 fulfills and wins
    {
      const outDir = freshDir();
      const src = (version: string) => ({
        name: 'test.txt',
        version,
        make: async (to: string) => writeFileSync(to, version),
      });
      const queue: Code[] = [src('v0'), null, src('v2')];
      const mgr = dragFiles({ folder: outDir, sourceOf: async () => queue.shift() });
      await mgr.prepare([1]);
      expect(readFileSync(mgr.take([1])[0], 'utf8')).toBe('v0');

      const [r1, r2] = await Promise.allSettled([mgr.prepare([1]), mgr.prepare([1])]);
      expect(r1.status).toBe('rejected');
      expect(r2.status).toBe('fulfilled');
      const paths = mgr.take([1]);
      expect(paths).toHaveLength(1);
      expect(readFileSync(paths[0], 'utf8')).toBe('v2');
    }
  });

  it('sweep removes only aged owned staging dirs and leaves drag-notes.txt, unmarked dirs, links, and fresh dirs untouched', async () => {
    const { dragFiles } = await loadGuideCode('desktop/drag-out/files-for-other-programs');
    const outDir = freshDir();
    const mgr = dragFiles({
      folder: outDir,
      sourceOf: async (id: string) => ({
        name: `${id}.txt`,
        version: 1,
        make: async (to: string) => writeFileSync(to, id),
      }),
    });

    await mgr.prepare(['old', 'young']);
    const [oldPath] = mgr.take(['old']);
    const [youngPath] = mgr.take(['young']);
    const oldStageDir = path.dirname(oldPath);
    const youngStageDir = path.dirname(youngPath);

    // Unrelated file, unmarked near-match directory, and symlink (if OS permits symlinks)
    const notesFile = path.join(outDir, 'drag-notes.txt');
    const unrelatedDir = path.join(outDir, 'drag-backup');
    const unrelatedInner = path.join(unrelatedDir, 'keep.txt');
    writeFileSync(notesFile, 'user notes');
    mkdirSync(unrelatedDir);
    writeFileSync(unrelatedInner, 'user backup');
    const linkPath = path.join(outDir, 'drag-link');
    let madeLink = false;
    try {
      symlinkSync(unrelatedDir, linkPath, 'junction');
      madeLink = true;
    } catch {
      // Some Windows environments disallow symlinks without dev mode; junction usually succeeds
    }

    // Age oldStageDir, notesFile, and unrelatedDir by 3 days; keep youngStageDir fresh
    const now = Date.now();
    const threeDaysAgo = new Date(now - 3 * 86_400_000);
    utimesSync(oldStageDir, threeDaysAgo, threeDaysAgo);
    utimesSync(notesFile, threeDaysAgo, threeDaysAgo);
    utimesSync(unrelatedDir, threeDaysAgo, threeDaysAgo);

    await mgr.sweep(now);

    expect(existsSync(oldStageDir)).toBe(false);
    expect(existsSync(youngStageDir)).toBe(true);
    expect(readFileSync(notesFile, 'utf8')).toBe('user notes');
    expect(readFileSync(unrelatedInner, 'utf8')).toBe('user backup');
    if (madeLink) expect(existsSync(linkPath)).toBe(true);
  });

  it('isolates duplicate filenames, deduplicates concurrent prepares, validates beginDrag, and wires dragRow', async () => {
    const { dragFiles, beginDrag, dragRow } = await loadGuideCode('desktop/drag-out/files-for-other-programs');
    const srcDir = freshDir();
    const outDir = freshDir();
    const a = path.join(srcDir, 'a.pdf');
    const b = path.join(srcDir, 'b.pdf');
    writeFileSync(a, 'PDF-A');
    writeFileSync(b, 'PDF-B');

    let genCount = 0;
    const sources: Record<string, Code> = {
      r1: { file: a, name: 'Report.pdf', version: 1 },
      r2: { file: b, name: 'Report.pdf', version: 1 },
      r3: { name: 'Gen.txt', version: 1, make: async (to: string) => writeFileSync(to, `g-${++genCount}`) },
    };
    const mgr = dragFiles({ folder: outDir, sourceOf: async (id: string) => sources[id] ?? null });
    await mgr.prepare(['r1', 'r2']);
    const pair = mgr.take(['r1', 'r2']);
    expect(pair).toHaveLength(2);
    expect(pair[0]).not.toBe(pair[1]);
    expect(readFileSync(pair[0], 'utf8')).toBe('PDF-A');
    expect(readFileSync(pair[1], 'utf8')).toBe('PDF-B');
    expect(mgr.take(['r1', 'r3'])).toBeNull();
    await Promise.all([mgr.prepare(['r3']), mgr.prepare(['r3'])]);
    expect(genCount).toBe(1);

    const startDrag = vi.fn();
    const fakeEvent = { sender: { startDrag } };
    const goodIcon = { isEmpty: () => false };
    const emptyIcon = { isEmpty: () => true };
    expect(beginDrag(fakeEvent, ['r1'], { files: mgr, icon: goodIcon, trusted: () => false })).toBe('refused');
    expect(() => beginDrag(fakeEvent, ['r1'], { files: mgr, icon: emptyIcon, trusted: () => true })).toThrow(
      'drag picture',
    );
    expect(beginDrag(fakeEvent, ['r1', 'r1'], { files: mgr, icon: goodIcon, trusted: () => true })).toBe('started');
    expect(startDrag).toHaveBeenCalledWith({ file: pair[0], files: [pair[0]], icon: goodIcon });

    const listeners = new Map<string, (e: Code) => void>();
    const mockRow = {
      draggable: false,
      addEventListener: (ev: string, fn: (e: Code) => void) => listeners.set(ev, fn),
    };
    const bridge = { prepare: vi.fn().mockResolvedValue(undefined), start: vi.fn() };
    dragRow(mockRow, () => ['r1'], bridge);
    listeners.get('pointerdown')!({ button: 0 });
    expect(bridge.prepare).toHaveBeenCalledWith(['r1']);
    const preventDefault = vi.fn();
    listeners.get('dragstart')!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(bridge.start).toHaveBeenCalledWith(['r1']);
  });
});

describe('desktop/clipboard/several-formats-in-one-copy', () => {
  it('packCfHtml and unpackCfHtml preserve exact UTF-8 byte offsets with accents, CJK, and emoji', async () => {
    const { packCfHtml, unpackCfHtml } = await loadGuideCode('desktop/clipboard/several-formats-in-one-copy');
    for (const frag of [
      '<p>Plain ASCII</p>',
      '<table border="1"><tr><td>Café naïve über - Straße</td><td>€ 12,50</td></tr></table>',
      '<p>日本語テスト 🚀🔥✅ trailing end</p>',
    ]) {
      const packed = packCfHtml(frag, 'https://example.invalid/doc');
      const head = packed.toString('utf8', 0, 220);
      expect(Number(/EndHTML:(\d+)/.exec(head)![1])).toBe(packed.length);
      expect(unpackCfHtml(packed)).toBe(frag);
    }
    expect(unpackCfHtml(Buffer.from('invalid'))).toBeNull();
  });

  it('encodeFileUriList and decodeFileUriList preserve literal POSIX backslashes as %5C and handle explicit Windows semantics', async () => {
    const { encodeDropFiles, encodeFileUriList, decodeFileUriList } = await loadGuideCode(
      'desktop/clipboard/several-formats-in-one-copy',
    );

    // POSIX path with literal backslash: /tmp/a\b.txt must NOT become /tmp/a/b.txt
    const posixPaths = ['/tmp/a\\b.txt', '/tmp/my report #1.pdf', '/tmp/café.txt'];
    const posixEnc = encodeFileUriList(posixPaths, { platform: 'linux' });
    expect(posixEnc.uriList).toBe(
      'file:///tmp/a%5Cb.txt\r\nfile:///tmp/my%20report%20%231.pdf\r\nfile:///tmp/caf%C3%A9.txt\r\n',
    );
    expect(decodeFileUriList(posixEnc.uriList, { platform: 'linux' })).toEqual(posixPaths);

    // Explicit Windows drive and UNC paths round-trip cleanly
    const winPaths = ['D:\\Exports\\Report 1.pdf', '\\\\fileserver\\share\\café.png'];
    const winEnc = encodeFileUriList(winPaths, { platform: 'win32' });
    expect(winEnc.uriList).toBe('file:///D:/Exports/Report%201.pdf\r\nfile://fileserver/share/caf%C3%A9.png\r\n');
    expect(decodeFileUriList(winEnc.uriList, { platform: 'win32' })).toEqual(winPaths);

    // CF_HDROP DROPFILES encoding
    const { dropFiles, dropEffect } = encodeDropFiles(['D:\\Exports\\Report 1.pdf', 'D:\\Exports\\café.png']);
    expect(dropFiles.readUInt32LE(0)).toBe(20);
    expect(dropFiles.readUInt32LE(16)).toBe(1);
    expect(dropEffect.readUInt32LE(0)).toBe(1);
    expect(dropFiles.subarray(20).toString('utf16le')).toBe('D:\\Exports\\Report 1.pdf\0D:\\Exports\\café.png\0\0');

    expect(() => encodeFileUriList(['relative/a.txt'], { platform: 'linux' })).toThrow();
    expect(() => encodeFileUriList(['D:\\a.txt'], { platform: 'linux' })).toThrow();
    expect(() => encodeFileUriList(['/tmp/a.txt'], { platform: 'win32' })).toThrow();
    expect(() => encodeDropFiles(['D:\\bad\0path.txt'])).toThrow();
  });

  it('copyWithSecretClear requires strict ClipboardItem[], rejects empty secrets, and verifies write identity before clearing', async () => {
    const { buildCopyPayload, copyWithSecretClear } = await loadGuideCode(
      'desktop/clipboard/several-formats-in-one-copy',
    );

    // Empty secret is rejected
    expect(() => buildCopyPayload({ text: '', secret: true, platform: 'win32' })).toThrow(
      'secret text cannot be empty',
    );

    // Strict Electron 45+ mock clipboard that rejects anything not constructed with StrictClipboardItem
    const makeStrictClipboard = ({ withSeq = true, withRead = true } = {}) => {
      let seq = 0;
      let currentItems: StrictClipboardItem[] = [];
      let clearCount = 0;
      const adapter: Code = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.length || !items.every((i) => i instanceof StrictClipboardItem)) {
            throw new TypeError('clipboard.write requires ClipboardItem[]');
          }
          seq++;
          currentItems = items;
        },
        async readText() {
          for (const it of currentItems) {
            if (it.types.includes('text/plain')) return await (await it.getType('text/plain')).text();
          }
          return '';
        },
        clear() {
          seq++;
          currentItems = [];
          clearCount++;
        },
        get clearCount() {
          return clearCount;
        },
        get lastItem() {
          return currentItems[0];
        },
      };
      if (withSeq) adapter.sequenceNumber = () => seq;
      if (withRead) adapter.read = async () => currentItems;
      return adapter;
    };

    // 1. Secret write with matching identity clears when timer fires
    const cb1 = makeStrictClipboard();
    let timer1: (() => void) | null = null;
    const r1 = await copyWithSecretClear(
      cb1,
      { text: 'pw-123', secret: true, platform: 'win32' },
      { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (timer1 = fn) },
    );
    expect(r1.autoClearArmed).toBe(true);
    expect(cb1.lastItem.types).toContain('electron application/osclipboard;format="CanIncludeInClipboardHistory"');
    expect(cb1.lastItem.types).toContain('electron application/osclipboard;format="CanUploadToCloudClipboard"');
    expect(cb1.lastItem.types).toContain(
      'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"',
    );
    timer1!();
    expect(await r1.cleared).toBe(true);
    expect(cb1.clearCount).toBe(1);

    // 2. Newer copy with the EXACT SAME secret text from another program -> must NOT clear!
    const cb2 = makeStrictClipboard({ withSeq: false, withRead: true });
    let timer2: (() => void) | null = null;
    const r2 = await copyWithSecretClear(
      cb2,
      { text: 'pw-123', secret: true, platform: 'darwin' },
      { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (timer2 = fn) },
    );
    expect(cb2.lastItem.types).toContain('electron application/osclipboard;format="org.nspasteboard.ConcealedType"');
    await cb2.write([new StrictClipboardItem({ 'text/plain': 'pw-123' })]); // external newer copy with identical text
    timer2!();
    expect(await r2.cleared).toBe(false);
    expect(cb2.clearCount).toBe(0);
    expect(await cb2.readText()).toBe('pw-123');

    // 3. Newer non-text image copy (where readText() === '') -> must NOT clear!
    const cb3 = makeStrictClipboard();
    let timer3: (() => void) | null = null;
    const r3 = await copyWithSecretClear(
      cb3,
      { text: 'pw-123', secret: true, platform: 'linux' },
      { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (timer3 = fn) },
    );
    expect(cb3.lastItem.types).toContain('electron application/osclipboard;format="x-kde-passwordManagerHint"');
    await cb3.write([new StrictClipboardItem({ 'image/png': new Blob([new Uint8Array(makePngFixture(4, 4))]) })]);
    timer3!();
    expect(await r3.cleared).toBe(false);
    expect(cb3.clearCount).toBe(0);

    // 4. Adapter lacking both sequenceNumber and read -> automatic clearing disabled safely
    const cb4 = makeStrictClipboard({ withSeq: false, withRead: false });
    const schedSpy = vi.fn();
    const r4 = await copyWithSecretClear(
      cb4,
      { text: 'pw-123', secret: true, platform: 'win32' },
      { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: schedSpy },
    );
    expect(r4.autoClearArmed).toBe(false);
    expect(schedSpy).not.toHaveBeenCalled();
    expect(await r4.cleared).toBe(false);

    // 5. Repro: strict mock with ONLY sequenceNumber + readText where sequenceNumber() returns undefined throughout
    //    -> must NOT arm timer and must NOT clear
    {
      let clearCount = 0;
      const sched = vi.fn();
      const undefinedSeqCb = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
        },
        sequenceNumber: () => undefined,
        readText: async () => 'demo',
        clear: () => {
          clearCount++;
        },
      };
      const r = await copyWithSecretClear(
        undefinedSeqCb,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: sched },
      );
      expect(r.autoClearArmed).toBe(false);
      expect(sched).not.toHaveBeenCalled();
      expect(await r.cleared).toBe(false);
      expect(clearCount).toBe(0);
    }

    // 6. Throwing or stuck sequenceNumber() -> must NOT arm timer and must NOT clear
    for (const badSeq of [
      () => {
        throw new Error('counter unavailable');
      },
      () => 1,
    ]) {
      let clearCount = 0;
      const sched = vi.fn();
      const cb = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
        },
        sequenceNumber: badSeq,
        readText: async () => 'demo',
        clear: () => {
          clearCount++;
        },
      };
      const r = await copyWithSecretClear(
        cb,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: sched },
      );
      expect(r.autoClearArmed).toBe(false);
      expect(sched).not.toHaveBeenCalled();
      expect(await r.cleared).toBe(false);
      expect(clearCount).toBe(0);
    }

    // 7. Repro: strict mock with ONLY sequenceNumber + readText where seq becomes 1 after write, then readText()
    //    increments seq to 2 while returning the same 'demo' -> post-await recheck must refuse clear
    {
      let seq = 0;
      let clearCount = 0;
      let fire: (() => void) | null = null;
      const raceCb = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
          seq = 1;
        },
        sequenceNumber: () => seq,
        readText: async () => {
          seq = 2; // concurrent copy occurred while awaiting readText()
          return 'demo';
        },
        clear: () => {
          clearCount++;
        },
      };
      const r = await copyWithSecretClear(
        raceCb,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (fire = fn) },
      );
      expect(r.autoClearArmed).toBe(true);
      fire!();
      expect(await r.cleared).toBe(false);
      expect(clearCount).toBe(0);
    }

    // 8. Concurrent copy during await write() bumps seq by 2 (1 -> 3): must NOT attribute seq 3 to our write
    {
      let seq = 1;
      let clearCount = 0;
      const sched = vi.fn();
      const concurrentWriteCb = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
          seq += 2; // our write + concurrent external copy before write() returned
        },
        sequenceNumber: () => seq,
        readText: async () => 'demo',
        clear: () => {
          clearCount++;
        },
      };
      const r = await copyWithSecretClear(
        concurrentWriteCb,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: sched },
      );
      expect(r.autoClearArmed).toBe(false);
      expect(sched).not.toHaveBeenCalled();
      expect(await r.cleared).toBe(false);
      expect(clearCount).toBe(0);
    }

    // 9. Controls: strict seq-only adapter clears when unchanged, and native clearIfUnchanged is honored
    {
      let seq = 0;
      let clearCount = 0;
      let fire: (() => void) | null = null;
      const seqOnlyOk = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
          seq++;
        },
        sequenceNumber: () => seq,
        readText: async () => 'demo',
        clear: () => {
          clearCount++;
        },
      };
      const r = await copyWithSecretClear(
        seqOnlyOk,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (fire = fn) },
      );
      expect(r.autoClearArmed).toBe(true);
      fire!();
      expect(await r.cleared).toBe(true);
      expect(clearCount).toBe(1);
    }
    {
      let seq = 5;
      let fire: (() => void) | null = null;
      const clearIfUnchanged = vi.fn().mockResolvedValue(false);
      const nativeCb = {
        async write(items: unknown) {
          if (!Array.isArray(items) || !items.every((i) => i instanceof StrictClipboardItem)) throw new TypeError();
          seq++;
          return { sequenceNumber: seq };
        },
        sequenceNumber: () => seq,
        readText: async () => 'demo',
        clearIfUnchanged,
        clear: vi.fn(),
      };
      const r = await copyWithSecretClear(
        nativeCb,
        { text: 'demo', secret: true, platform: 'win32' },
        { ClipboardItemCtor: StrictClipboardItem, clearAfterMs: 30_000, schedule: (fn: () => void) => (fire = fn) },
      );
      expect(r.autoClearArmed).toBe(true);
      fire!();
      expect(await r.cleared).toBe(false);
      expect(clearIfUnchanged).toHaveBeenCalledWith(expect.objectContaining({ sequenceNumber: 6, text: 'demo' }));
      expect(nativeCb.clear).not.toHaveBeenCalled();
    }
  });
});

describe('desktop/clipboard/pasting-from-other-programs', () => {
  it('pickPasteKind prefers HTML/text over Excel preview picture and takes image for pure screenshots', async () => {
    const { pickPasteKind } = await loadGuideCode('desktop/clipboard/pasting-from-other-programs');
    expect(pickPasteKind(['image/png', 'text/html', 'text/plain'])).toBe('html');
    expect(pickPasteKind(['image/png', 'text/html', 'text/plain'], { preferPlain: true })).toBe('text');
    expect(pickPasteKind(['image/png', 'text/html', 'text/plain'], { forceImage: true })).toBe('image');
    expect(pickPasteKind(['image/png'])).toBe('image');
    expect(pickPasteKind(['text/plain'])).toBe('text');
    expect(pickPasteKind([])).toBe('empty');
  });

  it('cleanPastedHtml unwraps Google Docs fake bold, cleans Word HTML, neutralizes XSS, and falls back on oversized HTML', async () => {
    const { cleanPastedHtml } = await loadGuideCode('desktop/clipboard/pasting-from-other-programs');

    const gdocs =
      '<b style="font-weight:normal;" id="docs-internal-guid-abcdef12-3456">' +
      '<p style="color:#000">Normal text and <b style="font-weight:700">real bold</b></p></b>';
    expect(cleanPastedHtml(gdocs)).toEqual({ ok: true, reason: null, html: '<p>Normal text and <b>real bold</b></p>' });

    const word = [
      '<html><head><style>.MsoNormal{color:black}</style></head><body>',
      '<!--[if gte mso 9]><xml><w:WordDocument/></xml><![endif]-->',
      '<!--StartFragment--><p class="MsoNormal" style="font-family:Calibri;color:#000000">Quarterly <em>totals</em><o:p></o:p></p><!--EndFragment-->',
      '</body></html>',
    ].join('');
    expect(cleanPastedHtml(word)).toEqual({ ok: true, reason: null, html: '<p>Quarterly <em>totals</em></p>' });

    const hostile =
      '<p onclick="alert(1)">Read <a href="javascript:alert(1)">bad</a> and ' +
      '<a href="https://example.invalid/docs" style="color:red">good</a>' +
      '<script>steal()</script><img src="https://tracker.invalid/px.gif" onerror="boom()">' +
      '<iframe src="data:text/html,<script>x</script>"></iframe></p>';
    const cleanHostile = cleanPastedHtml(hostile);
    expect(cleanHostile).toEqual({
      ok: true,
      reason: null,
      html: '<p>Read <a>bad</a> and <a href="https://example.invalid/docs">good</a></p>',
    });

    expect(cleanPastedHtml(`<p>${'x'.repeat(500)}</p>`, { maxBytes: 100, fallbackPlain: 'a\r\nb' })).toEqual({
      ok: false,
      reason: 'html-too-large',
      html: '',
      text: 'a\nb',
    });
  });

  it('sniffImageHeader rejects 3-byte JPEGs, bare WEBP headers, and dimension bombs; verifyPastedImage requires real decode', async () => {
    const { sniffImageHeader, verifyPastedImage, pasteShortcut } = await loadGuideCode(
      'desktop/clipboard/pasting-from-other-programs',
    );

    // Truncated 3-byte JPEG and bare 12-byte WEBP MUST be rejected
    expect(sniffImageHeader(Buffer.from([0xff, 0xd8, 0xff]))).toEqual({ ok: false, reason: 'unsupported-format' });
    expect(sniffImageHeader(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ ok: false, reason: 'truncated-jpeg' });
    expect(sniffImageHeader(Buffer.from('RIFF\x10\x00\x00\x00WEBP'))).toEqual({
      ok: false,
      reason: 'unsupported-format',
    });
    expect(sniffImageHeader(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8X'))).toEqual({
      ok: false,
      reason: 'truncated-webp',
    });

    // Real container headers with valid dimensions pass pre-decode sniff with verifiedDecode: false
    expect(sniffImageHeader(makePngFixture(1920, 1080))).toEqual({
      ok: true,
      verifiedDecode: false,
      mime: 'image/png',
      width: 1920,
      height: 1080,
      bytes: 33,
    });
    expect(sniffImageHeader(makeJpegFixture(800, 600))).toEqual({
      ok: true,
      verifiedDecode: false,
      mime: 'image/jpeg',
      width: 800,
      height: 600,
      bytes: 24,
    });
    expect(sniffImageHeader(makeWebpVp8xFixture(1280, 720))).toEqual({
      ok: true,
      verifiedDecode: false,
      mime: 'image/webp',
      width: 1280,
      height: 720,
      bytes: 30,
    });
    expect(sniffImageHeader(makeWebpVp8lFixture(640, 480))).toEqual({
      ok: true,
      verifiedDecode: false,
      mime: 'image/webp',
      width: 640,
      height: 480,
      bytes: 25,
    });

    // Oversize dimensions and pixel bombs rejected across formats
    expect(sniffImageHeader(makePngFixture(20_000, 20_000))).toEqual({ ok: false, reason: 'bad-dimensions' });
    expect(sniffImageHeader(makePngFixture(10_000, 10_000))).toEqual({ ok: false, reason: 'bad-dimensions' }); // 100 MP > 64 MP
    expect(sniffImageHeader(makeJpegFixture(20_000, 100))).toEqual({ ok: false, reason: 'bad-dimensions' });
    expect(sniffImageHeader(makeWebpVp8xFixture(20_000, 100))).toEqual({ ok: false, reason: 'bad-dimensions' });
    expect(sniffImageHeader(Buffer.from('<html>not image</html>'))).toEqual({
      ok: false,
      reason: 'unsupported-format',
    });

    // Full verifyPastedImage requires decoder and strictly validates positive safe integer dimensions & pixel caps
    const png = makePngFixture(640, 480);
    expect(await verifyPastedImage(png)).toEqual({ ok: false, reason: 'decoder-required' });
    expect(await verifyPastedImage(png, { decode: async () => ({ width: 640, height: 480 }) })).toEqual({
      ok: true,
      verifiedDecode: true,
      mime: 'image/png',
      width: 640,
      height: 480,
      bytes: 33,
    });
    expect(await verifyPastedImage(png, { decode: async () => ({ width: 0, height: 0 }) })).toEqual({
      ok: false,
      reason: 'decode-empty',
    });
    for (const badDecoded of [
      { width: -1, height: 1 },
      { width: 1, height: -5 },
      { width: 'unknown', height: 1 },
      { width: '640', height: 480 },
      { width: 1.5, height: 1 },
      { width: Number.NaN, height: 1 },
      { width: Number.POSITIVE_INFINITY, height: 1 },
      { width: 20_000, height: 1 },
      { width: 10_000, height: 10_000 },
    ]) {
      expect(
        await verifyPastedImage(png, { decode: async () => badDecoded }),
        `bad decoder output ${JSON.stringify(badDecoded)} must be rejected`,
      ).toEqual({ ok: false, reason: 'bad-dimensions' });
    }
    expect(
      await verifyPastedImage(png, {
        decode: async () => {
          throw new Error('corrupt stream');
        },
      }),
    ).toEqual({ ok: false, reason: 'decode-failed' });

    expect(pasteShortcut('darwin')).toEqual({ accelerator: 'Cmd+Option+Shift+V', menuRole: 'pasteAndMatchStyle' });
    expect(pasteShortcut('win32')).toEqual({ accelerator: 'Ctrl+Shift+V', menuRole: 'pasteAndMatchStyle' });
    expect(pasteShortcut('linux')).toEqual({ accelerator: 'Ctrl+Shift+V', menuRole: 'pasteAndMatchStyle' });
  });
});

it('ran the code of every guide in desktop-native-transfer.json', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});
