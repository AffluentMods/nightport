// One table says what a file is, what opens safely in its own app, and what a card can show or play.
import { describe, expect, it } from 'vitest';
import {
  MEDIA_MIME,
  extOf,
  fileKindOf,
  opensInApp,
  opensSafely,
  previewsInCard,
} from '../../electron/shared/file-kinds';
import { agoWords } from '../../src/brain/ago';

describe('file kinds', () => {
  it('reads an extension from either kind of path', () => {
    expect(extOf(String.raw`C:\Games\demo\assets\Ship.GLB`)).toBe('.glb');
    expect(extOf('src/.env')).toBe('');
    expect(extOf('Makefile')).toBe('');
    expect(fileKindOf('assets/theme.opus')).toBe('asset_audio');
  });

  it('opens in its own app exactly what the old list did, and never anything that can run script', () => {
    // The list 1.2.72 shipped with, kept as it was.
    const old =
      /\.(png|jpe?g|webp|gif|bmp|tga|psd|ico|glb|gltf|fbx|obj|stl|dae|3ds|wav|mp3|ogg|flac|m4a|aac|opus|md|markdown|txt|csv)$/i;
    // Pictures, models, sounds, docs, then scripts and programs.
    const probe = (
      'png jpg jpeg webp gif bmp tga psd ico svg ' +
      'glb gltf fbx obj stl dae 3ds blend rbxm rbxmx ' +
      'wav mp3 ogg flac m4a aac opus ' +
      'md markdown txt csv pdf html rst ' +
      'js ts bat cmd ps1 exe sh vbs lnk json'
    )
      .split(' ')
      .map((e) => String.raw`C:\p\assets\x.` + e);
    for (const f of probe) expect(opensSafely(f), f).toBe(old.test(f));
    for (const f of ['x.svg', 'x.pdf', 'x.blend', 'x.html', 'x.bat', 'x.js']) expect(opensSafely(f), f).toBe(false);
  });

  it("a chat's Open hands over documents, pictures, sounds, videos and models, never anything that runs", () => {
    for (const f of ['a.pdf', 'a.docx', 'a.json', 'a.png', 'a.WAV', 'a.mp4', 'a.webm', 'a.glb', 'a.csv'])
      expect(opensInApp(f), f).toBe(true);
    for (const f of 'exe bat cmd ps1 js vbs lnk url html svg hta msi reg scr rbxl rbxm blend jar py sh'.split(' '))
      expect(opensInApp(`a.${f}`), f).toBe(false);
    expect(opensInApp('no-extension')).toBe(false);
  });

  it('a card shows or plays only media from the assets folder', () => {
    expect(previewsInCard('assets/sfx/click.wav')).toBe(true);
    expect(previewsInCard('assets/music/theme.flac')).toBe(true);
    expect(previewsInCard('assets/models/ship.glb')).toBe(true);
    expect(previewsInCard('assets/icons/sun.svg')).toBe(true);
    expect(previewsInCard('src/audio/click.wav')).toBe(false);
    expect(previewsInCard('assets/models/ship.fbx')).toBe(false);
    for (const ext of Object.keys(MEDIA_MIME)) expect(fileKindOf(`x${ext}`)).toMatch(/^asset_/);
  });
});

describe('how long ago', () => {
  const now = Date.UTC(2026, 11, 13, 12);
  it("says it in words on a card, and short in the Brain's lists", () => {
    expect(agoWords(now - 30_000, now)).toBe('just now');
    expect(agoWords(now - 12 * 60_000, now)).toBe('12m ago');
    expect(agoWords(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(agoWords(now - 2 * 864e5, now)).toBe('2d ago');
    expect(agoWords(now - 12 * 60_000, now, true)).toBe('now');
    expect(agoWords(now - 3 * 3_600_000, now, true)).toBe('3h');
    expect(agoWords(now - 2 * 864e5, now, true)).toBe('2d');
    expect(agoWords(0, now)).toBe('');
  });
});
