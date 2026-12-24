import { describe, expect, it } from 'vitest';
import { isTexture } from '../../src/assetsFilter';

const img = (name: string, relPath = `assets/${name}`) => ({ kind: 'image', name, relPath });

describe('which images count as textures', () => {
  it('hides texture folders, map names and generated skins', () => {
    expect(isTexture(img('wood.png', 'assets/textures/wood.png'))).toBe(true);
    expect(isTexture(img('rock.png', ['assets', 'Materials', 'rock.png'].join(String.fromCharCode(92))))).toBe(true);
    expect(isTexture(img('body_egg_skin3.jpg'))).toBe(true);
    expect(isTexture(img('knight_albedo.png'))).toBe(true);
    expect(isTexture(img('crate_nrm.png'))).toBe(true);
  });
  it('keeps art, icons and other kinds', () => {
    expect(isTexture(img('title_screen.png'))).toBe(false);
    expect(isTexture(img('app_icon.png'))).toBe(false);
    expect(isTexture(img('abnormality.png'))).toBe(false);
    expect(isTexture({ kind: '3d', name: 'hero_knight.glb', relPath: 'assets/hero_knight.glb' })).toBe(false);
  });
});
