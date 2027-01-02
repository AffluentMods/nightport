// The browser's tools, as the built-in MCP server "browser" offers them to every model. Reading
// tools are labelled read-only (no card); acting tools aren't, and Nightport's card rules decide
// (manager.ts, with the site check in ./service.ts). What a page says comes back fenced as untrusted.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  ACT_TOOLS,
  UPLOAD_MIB,
  UPLOAD_FILES,
  BROWSER_SERVER,
  FREE_TOOLS,
  fenceNote,
  fencePage,
  openableUrl,
  type BrowserResult,
  type BrowserTool,
} from './protocol';

const ref = { type: 'number', description: 'The [n] number of the element, from the last read or find of that tab.' };
/**
 * Every step names its tab. Several chats can use the browser at once, and these tools don't know which
 * chat is asking: a "last tab used" would be another chat's page as often as its own.
 */
const tab = { type: 'number', description: 'The tab id from open or tabs.' };
const ACTS = 'Acts as the user: they approve it on a card unless they allowed the site.';
/** Steps that can make a page ask "Are you sure?". */
const boxes = {
  dialog: {
    type: 'string',
    enum: ['accept'],
    description:
      'Only after the page asked something and got No: accept answers Yes this time. Be sure the user wants what it asks.',
  },
  answer: { type: 'string', maxLength: 500, description: 'With accept: what to write when the page asks for text.' },
};
const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const NAMED_KEYS = [
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
];
const MODIFIERS = ['Ctrl', 'Shift', 'Alt', 'Meta'];

export const TOOL_DEFS: { name: BrowserTool; description: string; inputSchema: Record<string, unknown> }[] = [
  {
    name: 'tabs',
    description: "List the tabs in Nightport's tab group in the user's browser (the only tabs these tools can use).",
    inputSchema: obj({}, []),
  },
  {
    name: 'open',
    description:
      "Open a web page in the user's browser, in Nightport's tab group, and wait for it to load. Returns the tab id: give it to go on in the same tab, or leave it out for a new one, and close_tab the ones you're done with. the user approves it on a card unless the site is one they allowed.",
    inputSchema: obj(
      {
        url: { type: 'string', description: 'An http or https address.' },
        tab: { type: 'number', description: 'Open it in this tab of yours instead of a new one.' },
      },
      ['url'],
    ),
  },
  {
    name: 'read',
    description:
      "Read a tab: its title, address, the visible text and what can be used on it (links, buttons, boxes to tick, lists, fields, file fields), each with an [n] number for the other tools, its state and its value. Pages embedded in it come along. Read again after the page changes; numbers aren't kept between reads.",
    inputSchema: obj(
      {
        tab,
        full: { type: 'boolean', description: 'Include offscreen text. Follow each continuation until finished.' },
        offset: {
          type: 'integer',
          minimum: 0,
          maximum: 1000000,
          description:
            'Use only the continuation offset returned by read with full=true for the unchanged main page. Restart after navigation or edits.',
        },
      },
      ['tab'],
    ),
  },
  {
    name: 'find',
    description:
      "Number something read didn't list, or find one thing on a long page: by the words on it (text), or by its place in the last screenshot of that tab (x and y, in that picture's pixels). What it returns works with click and the rest, and earlier numbers stay good.",
    inputSchema: obj(
      {
        tab,
        text: { type: 'string', maxLength: 200, description: 'Words it shows or is named by.' },
        x: { type: 'number', minimum: 0 },
        y: { type: 'number', minimum: 0 },
      },
      ['tab'],
    ),
  },
  {
    name: 'scroll',
    description:
      'Scroll a tab down or up by screens (1 by default, 10 at most), or to the top or bottom. With ref, the list or pane that element is in.',
    inputSchema: obj(
      {
        tab,
        direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] },
        screens: { type: 'number', minimum: 0.25, maximum: 10 },
        ref,
      },
      ['tab', 'direction'],
    ),
  },
  {
    name: 'screenshot',
    description:
      'A picture of what a tab shows right now, or with ref a close-up of one element. Only works when the user has already selected this tab. Use read for background tabs.',
    inputSchema: obj({ tab, ref }, ['tab']),
  },
  {
    name: 'hover',
    description: 'Point the mouse at an element without clicking, for menus and hints that open that way.',
    inputSchema: obj({ tab, ref }, ['tab', 'ref']),
  },
  {
    name: 'wait',
    description:
      'Wait until the page shows some words, or with gone until it no longer does (a "Saving..." or a spinner\'s text). Without text, just waits.',
    inputSchema: obj(
      {
        tab,
        text: { type: 'string', maxLength: 200 },
        gone: { type: 'boolean' },
        seconds: { type: 'number', minimum: 1, maximum: 30, description: 'At most this long (10 by default).' },
      },
      ['tab'],
    ),
  },
  { name: 'back', description: 'Go back one page in a tab.', inputSchema: obj({ tab }, ['tab']) },
  { name: 'forward', description: 'Go forward one page in a tab, after back.', inputSchema: obj({ tab }, ['tab']) },
  { name: 'reload', description: 'Load the page in a tab again.', inputSchema: obj({ tab }, ['tab']) },
  { name: 'close_tab', description: "Close one of Nightport's tabs.", inputSchema: obj({ tab }, ['tab']) },
  {
    name: 'click',
    description: `Click an element on the page, by its [n]. For a checkbox, switch or round button use tick. A link that opens a new tab opens it in Nightport's group. ${ACTS}`,
    inputSchema: obj(
      {
        tab,
        ref,
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        double: { type: 'boolean', description: 'Double-click.' },
        ...boxes,
      },
      ['tab', 'ref'],
    ),
  },
  {
    name: 'tick',
    description: `Tick a checkbox, turn on a switch or pick a round button (radio), by its [n]; on false unticks it. It checks that the page took it, and does nothing when it's already so. ${ACTS}`,
    inputSchema: obj({ tab, ref, on: { type: 'boolean', description: 'true by default.' }, ...boxes }, ['tab', 'ref']),
  },
  {
    name: 'type',
    description: `Type text into a field, or pick an option in a list by its words, by its [n] (it replaces what is there; append adds to it). submit presses Enter after. Dates go in as 2026-12-31, times as 14:30, a slider's value as its number. ${ACTS}`,
    inputSchema: obj(
      {
        tab,
        ref,
        text: { type: 'string', maxLength: 20000 },
        append: { type: 'boolean' },
        submit: { type: 'boolean' },
        ...boxes,
      },
      ['tab', 'ref', 'text'],
    ),
  },
  {
    name: 'select',
    description: `Choose an option in any dropdown or list by its [n], matching by its words: a site's own kind of dropdown is opened first. Returns what is selected now. ${ACTS}`,
    inputSchema: obj(
      {
        tab,
        ref,
        option: { type: 'string', maxLength: 500, description: 'Visible text or value of the option to choose.' },
      },
      ['tab', 'ref', 'option'],
    ),
  },
  {
    name: 'press_key',
    description: `Press a key in a tab: ${NAMED_KEYS.join(', ')}, or one character. With modifiers for a shortcut the page itself has (Ctrl+A selects a field's text). Arrow keys on a list change its option. ${ACTS}`,
    inputSchema: obj(
      {
        tab,
        key: { type: 'string', maxLength: 12, description: 'A key by name, or one character.' },
        modifiers: { type: 'array', items: { type: 'string', enum: MODIFIERS }, maxItems: 4 },
        ref: { type: 'number', description: 'Press it in this element; else in the one that has the focus.' },
        ...boxes,
      },
      ['tab', 'key'],
    ),
  },
  {
    name: 'drag',
    description: `Drag an element onto another (to), or by a distance in pixels (dx, dy): sliders, cards on a board, sorting a list. ${ACTS}`,
    inputSchema: obj(
      {
        tab,
        ref,
        to: { type: 'number', description: 'The [n] number of the element to drop it on.' },
        dx: { type: 'number' },
        dy: { type: 'number' },
        ...boxes,
      },
      ['tab', 'ref'],
    ),
  },
  {
    name: 'upload',
    description: `Give files on this computer to a file field, an upload button or a place to drop files, by its [n]. At most ${UPLOAD_FILES} files and ${UPLOAD_MIB} MiB total; never keys, sign-in or .env files. The user approves it on a card, on their allowed sites too.`,
    inputSchema: obj(
      {
        tab,
        ref,
        files: {
          type: 'array',
          items: { type: 'string', maxLength: 1000 },
          minItems: 1,
          maxItems: UPLOAD_FILES,
          description: "Each file's whole path.",
        },
        ...boxes,
      },
      ['tab', 'ref', 'files'],
    ),
  },
];

/** A whole number in range, else the default. */
const within = (v: unknown, least: number, most: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(least, v)) : fallback;
const isRef = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const NEEDS_REF: readonly string[] = ['click', 'tick', 'type', 'select', 'drag', 'upload', 'hover'];
const TAKES_REF: readonly string[] = [...NEEDS_REF, 'scroll', 'screenshot', 'press_key'];

/** Checks a tool's arguments before they go to the browser; the error says what's wrong. */
export function checkArgs(name: BrowserTool, a: Record<string, unknown>): Record<string, unknown> | string {
  const out: Record<string, unknown> = {};
  if (a.tab !== undefined) {
    if (typeof a.tab !== 'number' || !Number.isInteger(a.tab)) return 'tab is a tab id (a whole number).';
    out.tab = a.tab;
  }
  if (name !== 'open' && name !== 'tabs' && out.tab === undefined)
    return 'tab is needed: the tab id from open or tabs.';
  if (TAKES_REF.includes(name) && (a.ref !== undefined || NEEDS_REF.includes(name))) {
    if (!isRef(a.ref)) return 'ref is the [n] number from read or find.';
    out.ref = a.ref;
  }
  if (a.dialog === 'accept' && (ACT_TOOLS as readonly string[]).includes(name)) {
    out.dialog = 'accept';
    if (typeof a.answer === 'string') out.answer = a.answer.slice(0, 500);
  }
  if (name === 'open') {
    const url = typeof a.url === 'string' ? openableUrl(a.url) : null;
    if (!url) return 'Only http and https pages can be opened.';
    out.url = url;
  }
  if (name === 'read') {
    out.full = a.full === true;
    if (a.offset !== undefined) {
      if (
        !out.full ||
        typeof a.offset !== 'number' ||
        !Number.isSafeInteger(a.offset) ||
        a.offset < 0 ||
        a.offset > 1000000
      )
        return 'A continuation needs full=true and the returned offset.';
      out.offset = a.offset;
    }
  }
  if (name === 'find') {
    const text = typeof a.text === 'string' ? a.text.trim().slice(0, 200) : '';
    const spot = [a.x, a.y].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    if (Boolean(text) === spot) return 'Give text, or x and y in the last screenshot of that tab: one or the other.';
    if (text) out.text = text;
    else Object.assign(out, { x: a.x, y: a.y });
  }
  if (name === 'wait') {
    if (typeof a.text === 'string' && a.text.trim()) out.text = a.text.trim().slice(0, 200);
    if (a.gone === true) out.gone = true;
    if (out.gone && !out.text) return 'gone needs text: the words that should go away.';
    out.seconds = within(a.seconds, 1, 30, 10);
  }
  if (name === 'scroll') {
    if (!['down', 'up', 'top', 'bottom'].includes(String(a.direction))) return 'direction is down, up, top or bottom.';
    out.direction = a.direction;
    out.screens = within(a.screens, 0.25, 10, 1);
  }
  if (name === 'click') {
    if (a.button !== undefined) {
      if (!['left', 'right', 'middle'].includes(String(a.button))) return 'button is left, right or middle.';
      if (a.button !== 'left') out.button = a.button;
    }
    if (a.double === true) out.double = true;
  }
  if (name === 'tick') out.on = a.on !== false;
  if (name === 'type') {
    if (typeof a.text !== 'string' || a.text.length > 20000) return 'text is what to type, 20000 characters at most.';
    out.text = a.text;
    out.submit = a.submit === true;
    if (a.append === true) out.append = true;
  }
  if (name === 'select') {
    if (typeof a.option !== 'string' || !a.option.trim() || a.option.length > 500)
      return 'option is the text or value to pick, 1 to 500 characters.';
    out.option = a.option;
  }
  if (name === 'press_key') {
    const key = a.key === ' ' ? 'Space' : String(a.key ?? '');
    if (!NAMED_KEYS.includes(key) && [...key].length !== 1)
      return `key is one character, or one of ${NAMED_KEYS.join(', ')}.`;
    out.key = key;
    if (Array.isArray(a.modifiers) && a.modifiers.length) {
      if (a.modifiers.some((m) => !MODIFIERS.includes(String(m)))) return `modifiers are ${MODIFIERS.join(', ')}.`;
      out.modifiers = [...new Set(a.modifiers.map(String))];
    }
  }
  if (name === 'drag') {
    if (a.to !== undefined) {
      if (!isRef(a.to)) return 'to is the [n] number of the element to drop it on.';
      out.to = a.to;
    } else {
      out.dx = within(a.dx, -5000, 5000, 0);
      out.dy = within(a.dy, -5000, 5000, 0);
      if (!out.dx && !out.dy) return 'Say where to: to (an [n] number), or dx and dy in pixels.';
    }
  }
  if (name === 'upload') {
    const files = Array.isArray(a.files) ? a.files : [];
    if (!files.length || files.length > 10 || files.some((f) => typeof f !== 'string' || !f.trim()))
      return 'files is a list of 1 to 10 whole paths.';
    out.files = files;
  }
  return out;
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** A step's result as the model sees it: page text fenced, a screenshot as an image. */
export function toContent(name: BrowserTool, r: BrowserResult): { content: Content[]; isError?: boolean } {
  if (!r.ok)
    return { content: [{ type: 'text', text: r.error ? fenceNote(r.error) : `${name} failed.` }], isError: true };
  const content: Content[] = [];
  if (r.text) content.push({ type: 'text', text: name === 'read' ? fencePage(r.text) : fenceNote(r.text) });
  const m = r.image ? /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(r.image) : null;
  if (m) content.push({ type: 'image', mimeType: m[1]!, data: m[2]! });
  if (!content.length) content.push({ type: 'text', text: 'Done.' });
  return { content };
}

/** Handles one /mcp request: a fresh stateless server each time, its tools running `call`. */
export function mcpHandler(
  version: string,
  call: (name: BrowserTool, args: Record<string, unknown>) => Promise<{ content: Content[]; isError?: boolean }>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const server = new Server({ name: BROWSER_SERVER, version }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: TOOL_DEFS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as { type: 'object' },
        annotations: {
          // Only listing and closing its tabs: everything else comes to Nightport's card rule.
          readOnlyHint: (FREE_TOOLS as readonly string[]).includes(t.name),
          openWorldHint: true,
        },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      const def = TOOL_DEFS.find((t) => t.name === r.params.name);
      if (!def)
        return { content: [{ type: 'text', text: `There's no browser tool named ${r.params.name}.` }], isError: true };
      const args = checkArgs(def.name, (r.params.arguments ?? {}) as Record<string, unknown>);
      if (typeof args === 'string') return { content: [{ type: 'text', text: args }], isError: true };
      return call(def.name, args);
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void server.close();
    }
  };
}
