import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changesSizes,
  lookAtFiles,
  parseSizes,
  pictureSize,
  readSizes,
  unrealSizesScript,
} from '../../electron/games/sizes';

let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), 'np-sizes-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const png = (width: number, height: number) => {
  const b = Buffer.alloc(40);
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').copy(b);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
};
/** A JPEG whose first part is a note, as a camera writes one, and then its frame. */
const jpg = (width: number, height: number) => {
  const note = Buffer.concat([Buffer.from([0xff, 0xe1, 0x01, 0x00]), Buffer.alloc(254)]);
  const frame = Buffer.from([0xff, 0xc2, 0, 17, 8, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), note, frame]);
};
const glb = (triangles: number) => {
  const json = Buffer.from(
    JSON.stringify({ accessors: [{ count: triangles * 3 }], meshes: [{ primitives: [{ indices: 0 }] }] }),
  );
  const b = Buffer.alloc(20);
  b.write('glTF', 0, 'latin1');
  b.writeUInt32LE(json.length, 12);
  b.write('JSON', 16, 'latin1');
  // The model's own data comes after, and is never needed.
  return Buffer.concat([b, json, Buffer.alloc(5000)]);
};
const put = (file: string, bytes: Buffer) => {
  const f = path.join(dir, file);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, bytes);
};

describe('how heavy the models and textures are', () => {
  it('reads it from the first bytes of a file', () => {
    expect(pictureSize(png(4096, 512))).toEqual({ width: 4096, height: 512 });
    expect(pictureSize(jpg(3000, 2000))).toEqual({ width: 3000, height: 2000 });
    expect(pictureSize(Buffer.from('not a picture at all, only words'))).toBeNull();
    expect(pictureSize(Buffer.alloc(0))).toBeNull();
  });

  it("looks at the game's own files, not at what an engine made or an addon brought", async () => {
    put('Assets/statue.glb', glb(80_000));
    put('Assets/wall.png', png(4096, 4096));
    put('Assets/sky.jpg', jpg(1024, 512));
    put('Assets/tree.fbx', Buffer.from('x'));
    put('Assets/broken.png', Buffer.from('x'));
    put('Library/cache.png', png(9000, 9000));
    put('addons/kit/big.png', png(9000, 9000));
    const sizes = await lookAtFiles(dir);
    expect(sizes.items.map((i) => i.file).sort()).toEqual(['Assets/sky.jpg', 'Assets/statue.glb', 'Assets/wall.png']);
    const headset = readSizes(sizes, { android: true, vr: true });
    expect(headset.state).toBe('passed');
    expect(headset.summary).toBe('3 assets looked at, 2 heavy. 1 model file can only be measured in the engine');
    expect(headset.problems.map((p) => [p.kind, p.file])).toEqual([
      ['warning', 'Assets/wall.png'],
      ['warning', 'Assets/statue.glb'],
    ]);
    expect(headset.problems[1]!.text).toBe('80,000 triangles. Over 50,000 is a lot for a standalone headset.');
    // A computer carries all of it.
    expect(readSizes(sizes, { android: false, vr: true }).problems).toEqual([]);
  });

  it('counts what Unreal says of its assets: Nanite on a computer is fine, no simpler version on Android is not', () => {
    const report = JSON.stringify({
      items: [
        { file: '/Game/SM_Cliff', triangles: 900_000, lods: 1, nanite: true },
        { file: '/Game/SM_Chair', triangles: 20_000, lods: 1, nanite: false },
        { file: '/Game/SM_Table', triangles: 20_000, lods: 3, nanite: false },
      ],
      unread: 0,
    });
    const files = (android: boolean) =>
      readSizes(parseSizes(report), { android, vr: true }).problems.map((p) => p.file);
    expect(files(false)).toEqual([]);
    expect(files(true)).toEqual(['/Game/SM_Cliff', '/Game/SM_Chair']);
  });

  it('is no pass when the engine wrote nothing', () => {
    expect(readSizes(parseSizes(null), { android: false, vr: false }).state).toBe('failed');
    expect(readSizes({ items: [], unread: 0 }, { android: false, vr: false }).summary).toBe(
      'No models or textures to look at yet',
    );
  });

  it('stay as they were when only code changed', () => {
    expect(changesSizes(['Source/Player.cpp', 'Content/SM_Crate.uasset', 'Assets/wall.PNG'])).toEqual([
      'Content/SM_Crate.uasset',
      'Assets/wall.PNG',
    ]);
  });

  it('puts paths into its script as text, whatever is in them', () => {
    const script = unrealSizesScript('C:\\Games\\my "best"\\sizes.json', ['/Game', '/Tools']);
    expect(script).toContain('open("C:\\\\Games\\\\my \\"best\\"\\\\sizes.json"');
    expect(script).toContain('for mount in ["/Game","/Tools"]:');
  });
});
