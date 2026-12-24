// The browser tools' names, which the Claude provider checks in both editions: a step on the
// built-in "browser" MCP server always gets a card, except listing and closing its own tabs.
// The server itself is electron/browser. Pure.

/** The MCP server's name, as models see it: mcp__browser__<tool>. Reserved in Settings. */
export const BROWSER_SERVER = 'browser';

/** Tools that never need a card: listing and closing Nightport's own tabs. */
export const FREE_TOOLS = ['tabs', 'close_tab'] as const;

export const browserToolName = (tool: string) => tool.slice(`mcp__${BROWSER_SERVER}__`.length);
export const isBrowserTool = (tool: string) => tool.startsWith(`mcp__${BROWSER_SERVER}__`);
/** A browser step Nightport decides on (all but listing and closing its tabs): it always asks first. */
export const isBrowserGated = (tool: string) =>
  isBrowserTool(tool) && !(FREE_TOOLS as readonly string[]).includes(browserToolName(tool));
