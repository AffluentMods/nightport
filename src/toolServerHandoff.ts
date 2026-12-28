// A tool server the assistant filled in, on its way to Settings, Tools and MCP: the Add dialog opens with it
// for me to check, add my key and save. Held here only until that page takes it.

export interface ToolServerOffer {
  /** The setup text, keys left as placeholders. */
  setup: string;
  /** The projects whose chats get it; none for every chat. */
  projectIds: number[];
}

export const TOOL_SERVER_OFFERED = 'nightport:tool-server';

let waiting: ToolServerOffer | null = null;

export function offerToolServer(offer: ToolServerOffer): void {
  waiting = offer;
  window.dispatchEvent(new Event(TOOL_SERVER_OFFERED));
}

/** The offer, once: the page that takes it opens the dialog. */
export function takeToolServer(): ToolServerOffer | null {
  const offer = waiting;
  waiting = null;
  return offer;
}
