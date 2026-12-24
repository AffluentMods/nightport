import { describe, expect, it } from 'vitest';
import {
  CATALOG_FIND,
  CATALOG_OVER,
  CATALOG_USE,
  catalogDefs,
  catalogOn,
  catalogSummary,
  findTools,
  foundText,
  hubToolName,
  type HubTool,
} from '../../electron/mcp/hub';

// Catalog mode: with many tool servers on, a chat is given a catalog to search and one tool to run
// what it finds, instead of every tool's full schema in every turn.

const schema = (n: number) => ({
  type: 'object',
  properties: Object.fromEntries(
    Array.from({ length: 6 }, (_, i) => [
      `field_${n}_${i}`,
      { type: 'string', description: `What field ${i} is for, at some length.` },
    ]),
  ),
  required: [`field_${n}_0`],
});

const tool = (server: string, name: string, description: string, n = 0, readOnly = false): HubTool => ({
  name: hubToolName(server, name),
  server,
  tool: name,
  description,
  inputSchema: schema(n),
  readOnly,
});

const many = (): HubTool[] => [
  tool('tracker', 'create_issue', 'Opens a new issue in a repository.'),
  tool('tracker', 'search_issues', 'Searches issues by words and labels.', 1, true),
  tool('tracker', 'close_issue', 'Closes an issue.'),
  tool('pages', 'search_pages', 'Searches the workspace for pages.', 2, true),
  tool('pages', 'create_page', 'Makes a new page under a parent.'),
  ...Array.from({ length: 30 }, (_, i) => tool('engine', `scene_op_${i}`, `Scene operation number ${i}.`, i)),
  ...Array.from({ length: 25 }, (_, i) => tool('shots', `capture_${i}`, `Takes screenshot kind ${i}.`, i, true)),
];

describe('catalog mode', () => {
  it('is off up to the limit and on past it', () => {
    expect(catalogOn(many().slice(0, CATALOG_OVER))).toBe(false);
    expect(catalogOn(many().slice(0, CATALOG_OVER + 1))).toBe(true);
  });

  it('gives two tools, far smaller than every schema, with each server named', () => {
    const tools = many();
    const defs = catalogDefs(tools);
    expect(defs.map((d) => d.name)).toEqual([CATALOG_FIND, CATALOG_USE]);
    const flat = JSON.stringify(
      tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    );
    const catalog = JSON.stringify(defs);
    expect(catalog.length).toBeLessThan(flat.length / 5);
    for (const s of ['tracker', 'pages', 'engine', 'shots']) expect(defs[0]!.description).toContain(`${s} (`);
    expect(defs[0]!.description).toContain('60 tools');
    // No tool's schema is in the catalog itself.
    expect(catalog).not.toContain('field_0_0');
  });

  it('summarises a server with many tools by its first few names and a count', () => {
    const line = catalogSummary(many())
      .split('\n')
      .find((l) => l.startsWith('engine'))!;
    expect(line).toContain('engine (30 tools): scene_op_0,');
    expect(line).toContain('and 18 more');
    expect(line).not.toContain('scene_op_29');
  });

  it('finds tools by words, the best first, and by exact name', () => {
    const tools = many();
    expect(findTools(tools, 'create issue')[0]!.name).toBe('tracker__create_issue');
    expect(findTools(tools, 'search').map((t) => t.name)).toEqual(
      expect.arrayContaining(['tracker__search_issues', 'pages__search_pages']),
    );
    expect(findTools(tools, 'pages__create_page')[0]!.name).toBe('pages__create_page');
    expect(findTools(tools, 'search', 'pages').map((t) => t.name)).toEqual(['pages__search_pages']);
    expect(findTools(tools, 'nothing like this at all')).toEqual([]);
  });

  it("lists all of one server's tools when only the server is given, and nothing for an empty search", () => {
    const tools = many();
    expect(findTools(tools, '', 'tracker')).toHaveLength(3);
    expect(findTools(tools, '', 'TRACKER')).toHaveLength(3);
    expect(findTools(tools, '')).toEqual([]);
    expect(findTools(tools, '', 'no-such-server')).toEqual([]);
  });

  it('answers a search with full schemas for the best few and names for the rest', () => {
    const found = findTools(many(), '', 'engine');
    const r = JSON.parse(foundText(found)) as {
      tools: { name: string; inputSchema: unknown; asksFirst: boolean }[];
      moreByName: string[];
      notShown?: number;
    };
    expect(r.tools).toHaveLength(8);
    expect(r.tools[0]!.inputSchema).toEqual(schema(0));
    expect(r.tools[0]!.asksFirst).toBe(true);
    expect(r.moreByName).toHaveLength(22);
    expect(r.notShown).toBeUndefined();
    expect(foundText([])).toContain('No tool fits');
  });

  it('says which found tools run without asking', () => {
    const r = JSON.parse(foundText(findTools(many(), 'search issues'))) as {
      tools: { name: string; asksFirst: boolean }[];
    };
    expect(r.tools.find((t) => t.name === 'tracker__search_issues')!.asksFirst).toBe(false);
  });
});
