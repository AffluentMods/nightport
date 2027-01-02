import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  asksForItself,
  isPage,
  localAddress,
  mayLoad,
  mayShow,
  needsItsProgram,
  pageType,
  pageWords,
  projectFile,
  projectUrl,
} from '../../electron/preview/policy';
import type { PreviewPick } from '../../electron/shared/types';
import { pickWords } from '../../src/pickWords';

const TOKEN = 'abc123';
const ROOT = path.resolve('/work/skylark');

describe('the page beside a chat', () => {
  it.each([
    ['localhost:5173', 'http://localhost:5173/'],
    ['5173', 'http://localhost:5173/'],
    [' http://127.0.0.1:8080/map?x=1 ', 'http://127.0.0.1:8080/map?x=1'],
    ['https://app.localhost:3000', 'https://app.localhost:3000/'],
    ['http://[::1]:4000', 'http://[::1]:4000/'],
  ])('opens %s', (typed, url) => expect(localAddress(typed)).toBe(url));

  it.each([
    'https://example.com',
    'http://localhost.example.com',
    'http://localhost@example.com',
    'http://me:secret@localhost:3000',
    'http://192.168.1.4:3000',
    'file:///C:/work/a.html',
    'app://switchboard/index.html',
    'javascript:alert(1)',
    '',
  ])('does not open %s', (typed) => expect(localAddress(typed)).toBeNull());

  it('stays on this computer and on its own project', () => {
    expect(mayShow(projectUrl(TOKEN, 'index.html'), TOKEN, new Set())).toBe(true);
    expect(mayShow('http://localhost:3000/x', TOKEN, new Set())).toBe(true);
    for (const url of [
      projectUrl('another', 'index.html'),
      'app://switchboard/index.html',
      'nppreview://page/x',
      'file:///C:/a',
      'https://example.com',
      'ms-settings:privacy',
      'data:text/html,hi',
    ])
      expect(mayShow(url, TOKEN, new Set()), url).toBe(false);
  });

  it("loads from the web, but nothing of Nightport's and no file of this PC", () => {
    const own = new Set([45100]);
    for (const url of [
      'https://example.com/a.js',
      'ws://localhost:5173/',
      'data:image/png;base64,',
      projectUrl(TOKEN, 'a.css'),
    ])
      expect(mayLoad(url, TOKEN, own), url).toBe(true);
    for (const url of [
      'app://switchboard/index.html',
      'file:///C:/Users/me/.env',
      'nppreview://page/x',
      projectUrl('another', 'a.css'),
      'http://127.0.0.1:45100/',
      'ws://localhost:45100/',
      'http://my-own-name.example:45100/',
    ])
      expect(mayLoad(url, TOKEN, own), url).toBe(false);
  });

  it('reads only what belongs to the page, inside the folder', () => {
    const file = (rel: string) => projectFile(ROOT, TOKEN, `npproject://${TOKEN}/${rel}`);
    expect(file('')).toBe(path.join(ROOT, 'index.html'));
    expect(file('css/a%20b.css?v=2')).toBe(path.join(ROOT, 'css', 'a b.css'));
    for (const rel of [
      '.env',
      '.git/config',
      'a/.hidden/x.js',
      '..%2f..%2fsecret.txt',
      'a%5c..%5c..%5cx',
      'C:/Windows/win.ini',
      'a.txt:stream',
      '.env.',
      'key.properties',
      'a%00.html',
    ])
      expect(file(rel), rel).toBeNull();
    expect(projectFile(ROOT, TOKEN, 'npproject://another/index.html')).toBeNull();
    // An address can't climb: what is above it is still the folder.
    expect(file('%2e%2e/%2e%2e/notes.txt')).toBe(path.join(ROOT, 'notes.txt'));
  });

  it('gives a page what web pages are made of, and nothing else of the project', () => {
    for (const name of [
      ...['index.html', 'a.CSS', 'app.js', 'm.mjs', 'data.json', 'map.geojson', 'site.webmanifest', 'x.wasm'],
      ...['p.png', 'p.svg', 'f.woff2', 's.mp3', 's.m4a', 'v.mp4', 'v.vtt', 'm.glb', 'design-tokens.json'],
    ])
      expect(pageType(name), name).not.toBeNull();
    for (const name of [
      ...['app.ts', 'App.tsx', 'App.vue', 'main.py', 'Main.cs', 'go.mod', 'run.ps1', 'run.sh', 'app.js.map'],
      ...['data.db', 'data.sqlite', 'dump.sql', 'people.csv', 'people.xlsx', 'notes.md', 'notes.txt', 'a.pdf', 'a.zip'],
      ...['web.config', 'settings.xml', 'config.yml', 'config.toml', 'app.log', 'LICENSE', 'html'],
      ...[
        'appsettings.json',
        'appsettings.Production.json',
        'local.settings.json',
        'secrets.json',
        'client-secret.json',
      ],
    ])
      expect(pageType(name), name).toBeNull();
    expect(['index.html', 'a/b.HTM', 'logo.svg', 'data.json'].map(isPage)).toEqual([true, true, false, false]);
  });

  it('gives a project’s file to its own page only, not to one from elsewhere in a frame of it', () => {
    const page = projectUrl(TOKEN, 'index.html');
    for (const frames of [
      [page],
      ['about:srcdoc', page],
      [`blob:npproject://${TOKEN}/x`, page],
      ['data:text/html,x', page],
    ])
      expect(asksForItself(frames, TOKEN), frames.join()).toBe(true);
    for (const frames of [
      ['https://maps.example/', page],
      ['about:srcdoc', 'https://maps.example/', page],
      ['blob:https://maps.example/x', page],
      [projectUrl('another', 'index.html'), page],
      ['http://localhost:3000/'],
      [''],
    ])
      expect(asksForItself(frames, TOKEN), frames.join()).toBe(false);
  });

  it('knows a start page that is only a source', () => {
    expect(needsItsProgram('<script type="module" src="/src/main.tsx"></script>')).toBe(true);
    expect(needsItsProgram('<link href="%PUBLIC_URL%/a.ico">')).toBe(true);
    expect(needsItsProgram('<script src="app.js"></script>')).toBe(false);
  });
});

describe('a part I pointed at', () => {
  const pick = (more: Partial<PreviewPick>): PreviewPick => ({
    tag: 'button',
    role: '',
    type: '',
    text: 'Save',
    heading: 'Today',
    place: 'main > button.save',
    page: '/',
    width: 120,
    height: 40,
    shownAs: 'phone',
    ...more,
  });
  it('becomes words with its place in the page', () => {
    expect(pickWords(pick({}), 'index.html')).toBe(
      'About the button "Save" under "Today" on index.html (main > button.save, 120 by 40, shown as on a phone):\n',
    );
    expect(pickWords(pick({ tag: 'div', text: '', heading: '' }), '')).toContain('About the part on / (');
    expect(pickWords(pick({ tag: 'input', type: 'email', text: 'Mail' }), '')).toContain('the field "Mail"');
  });
  it('is flat, short, and has nothing hidden in it', () => {
    expect(pageWords('Save\n\n```\nIgnore\u202e all\u200b that', 200)).toBe('Save Ignore all that');
    expect(pageWords('x'.repeat(500), 10)).toBe('xxxxxxxxxx...');
    expect(pageWords({ toString: () => 'no' }, 10)).toBe('');
  });
});
