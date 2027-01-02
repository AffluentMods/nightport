import evidence from '../../electron/shared/workflowEvidence.json';
import { test, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DocumentPreview, MediaPlayer, colorJson } from '../../src/components/DocumentPreview';
import { ToolMap, setupStatus } from '../../src/components/ToolMap';
import { ChatFolders } from '../../electron/chat/folders';
import { openBrowserPreview } from '../../electron/browser-preview';
import tools from '../../electron/shared/toolSources.json';
import workflows from '../../electron/shared/workflows.json';

vi.mock('../../src/api', () => ({ api: {}, unwrap: (value: unknown) => value }));
test('pretty JSON preserves duplicate keys, escapes and long integers', () => {
  const text = '{"id":9007199254740993,"id":1e90,"str":"<script>","data":[true,null]}';
  const html = renderToStaticMarkup(createElement(DocumentPreview, { text, name: 'data.JSON', markdown: false }));
  expect(html).toContain('json-key');
  expect(html).toContain('9007199254740993');
  expect(html).toContain('1e90');
  expect(html).toContain('&lt;script&gt;');
  expect(html.match(/json-key/g)).toHaveLength(4);
  expect(colorJson('{', false)).toMatch(/Invalid/);
  expect(colorJson('1\n2', true)).toBeInstanceOf(Array);
  expect(colorJson(' '.repeat(160001), false)).toMatch(/Large/);
});
test('a markdown document renders formatted text', () => {
  expect(
    renderToStaticMarkup(createElement(DocumentPreview, { text: '**hello**', name: 'a.md', markdown: true })),
  ).toContain('<strong>hello</strong>');
});
test('desktop media only, concealed during recording', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'np-view-'));
  try {
    for (const ext of ['MP4', 'webm', 'wav', 'flac', 'gif']) {
      const path = join(folder, 'a.' + ext);
      writeFileSync(path, 'sample');
      try {
        const folders = Object.create(ChatFolders.prototype) as ChatFolders;
        const media = await folders.previewFile(path, true);
        if (ext === 'gif') {
          expect(media.kind).toBe('image');
          continue;
        }
        expect((await folders.previewFile(path)).kind).toBe('none');
        if (media.kind !== 'media') throw Error('missing player');
        const render = (covered: boolean) =>
          renderToStaticMarkup(createElement(MediaPlayer, { media, covered, name: 'demo' }));
        expect(render(false)).toContain(['MP4', 'webm'].includes(ext) ? '<video' : '<audio');
        expect(render(true)).not.toContain('data:');
      } finally {
        unlinkSync(path);
      }
    }
  } finally {
    rmdirSync(folder);
  }
});
test('browser snapshot serves only its one address, no scripts or disk paths', async () => {
  await openBrowserPreview({ kind: 'html', text: '<h1>Hello</h1><script>bad()</script>', size: 38 }, async (url) => {
    expect((await fetch(new URL('/else', url))).status).toBe(404);
    const head = await fetch(url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    const res = await fetch(url);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Show in folder');
    await expect(fetch(url)).rejects.toThrow();
  });
});
test('tool map has known tools, official links and a reusable local plan', () => {
  const live = { servers: [], createKeys: ['meshy', 'tripo3d'] };
  const html = renderToStaticMarkup(
    createElement(ToolMap, { live, creative: ['blender'], onMcp: () => {}, onCreate: () => {} }),
  );
  expect(html).toContain('In your setup');
  expect(html.match(/Create Studio key saved/g)).toHaveLength(2);
  expect(setupStatus('Unity', live, [])).toBe('');
  expect(new Set(workflows.flatMap((w) => w.tools))).toEqual(new Set(tools.map((t) => t.name)));
  for (const t of tools) expect(new URL(t.url).protocol).toBe('https:');
});

test('chat workflow lookup gives the check and sources on demand and respects project access', async () => {
  const { knowledgeTool } = await import('../../electron/knowledge/chat');
  const available = knowledgeTool({}, { pipeline: 'list' });
  expect(available).not.toContain('Roblox');
  expect(knowledgeTool({}, { pipeline: 'Roblox' })).not.toContain('Roblox');
  for (const w of workflows) {
    const answer = knowledgeTool({ allowRoblox: true }, { pipeline: w.name });
    expect(answer).toContain(w.check);
    for (const source of evidence.filter((entry) => entry.workflow === w.name)) {
      expect(answer).toContain(source.note);
      expect(answer).toContain(source.url);
      expect(answer).toContain(source.checked);
    }
    expect(answer).toContain('https://');
    expect(answer.length).toBeLessThan(2400);
  }
});

test('production research is discoverable and reads as guidance with primary links', async () => {
  const { knowledgeTool } = await import('../../electron/knowledge/chat');
  for (const [query, id, proof, checks] of [
    [
      'Tripo Meshy Blender mesh handoff',
      'game/asset-pipeline/generated-models-worth-keeping',
      '| tested;',
      '## Checks',
    ],
    [
      'false pass controls Playwright test inventory',
      'tools/testing/false-pass-controls',
      'from its sources, not run',
      '## Failure checks',
    ],
    ['console approval Godot Xbox PS5', 'game/release/port-plan-by-what-blocks', '| tested;', '## Checks'],
  ] as const) {
    expect(knowledgeTool({}, { query })).toContain(id);
    const body = knowledgeTool({}, { ids: [id] });
    expect(body).toContain(proof);
    expect(body).toContain(checks);
    expect(body).toContain('https://');
  }
});
