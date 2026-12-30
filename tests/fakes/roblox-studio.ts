// Roblox Studio's tool server, made up and in memory: windows that open, close, lose their marker or stop answering,
// and the two tools that tell them apart. The names, arguments and answers follow what Studio's own server says about
// its tools (December 2026). It has never been compared with a running Studio. Every other tool is listed, noted when
// it is called and refused, so a test can say that none was.
import type { McpToolInfo } from '../../electron/mcp/connect';
import type { StudioLink } from '../../electron/roblox/studio';

export interface FakeMarker {
  name?: string;
  attributes?: Record<string, unknown>;
  uniqueId?: string;
}

export interface FakeWindow {
  id: string;
  name: string;
  mode: 'Edit' | 'Play';
  /** undefined: Studio doesn't say. */
  persistedToCloud?: boolean;
  placeId?: number;
  universeId?: number;
  file?: string;
  markers: FakeMarker[];
  /** It is open and never answers. */
  hangs?: boolean;
}

export interface FakeCall {
  tool: string;
  args: Record<string, unknown>;
}

const STUDIO_ID = { studio_id: { type: 'string' } };
const schema = (props: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties: props,
  required,
});
const tool = (name: string, inputSchema: Record<string, unknown>, readOnly = false): McpToolInfo => ({
  name,
  description: '',
  inputSchema,
  readOnly,
});

const aimed = (name: string) => tool(name, schema(STUDIO_ID, ['studio_id']));
export const STUDIO_TOOLS: readonly McpToolInfo[] = [
  tool('list_roblox_studios', schema({}, []), true),
  tool(
    'inspect_instance',
    schema(
      {
        ...STUDIO_ID,
        path: { type: 'string' },
        datamodel_type: { type: 'string', enum: ['Edit', 'Client', 'Server'] },
      },
      ['path', 'datamodel_type', 'studio_id'],
    ),
    true,
  ),
  ...[
    'get_studio_state',
    'get_console_output',
    'script_read',
    'execute_luau',
    'multi_edit',
    'start_stop_play',
    'open_place',
    'close_place',
    'save_place',
    'open_cloud_invoke',
    'upload_image',
    'subagent',
  ].map(aimed),
];

export class FakeStudio {
  windows: FakeWindow[] = [];
  tools: McpToolInfo[] = [...STUDIO_TOOLS];
  readonly calls: FakeCall[] = [];
  connects = 0;
  /** What connecting runs into. */
  refuses: string | null = null;
  /** Says this instead of its real answer. */
  says: Partial<Record<string, { ok: boolean; text: string }>> = {};
  /** Runs when a tool is called, before it answers. */
  during: ((c: FakeCall) => void | Promise<void>) | null = null;
  private readonly links = new Set<{ end(tell: boolean): void }>();
  private next = 1;

  /** Opens a place in a new window. Local unless it is said to be on Roblox. */
  open(w: Partial<FakeWindow> & { markers: FakeMarker[] }): FakeWindow {
    const id = w.id ?? `studio-${this.next++}`;
    const local = !('persistedToCloud' in w) && w.placeId === undefined;
    const made: FakeWindow = {
      name: 'Toy Harbor.rbxl',
      mode: 'Edit',
      ...(local ? { persistedToCloud: false, file: `C:\\Places\\${id}.rbxl` } : {}),
      ...w,
      id,
    };
    this.windows.push(made);
    return made;
  }

  close(id: string): void {
    this.windows = this.windows.filter((w) => w.id !== id);
  }

  /** The server stops. `tell` false: the connection doesn't notice until it is used. */
  disconnect(tell = true): void {
    for (const l of [...this.links]) l.end(tell);
  }

  readonly connect = async (): Promise<StudioLink> => {
    this.connects++;
    if (this.refuses !== null) throw new Error(this.refuses);
    let open = true;
    let told: (() => void) | undefined;
    const pending = new Set<(e: Error) => void>();
    const link = {
      end: (tell: boolean) => {
        open = false;
        this.links.delete(link);
        if (tell) told?.();
        for (const reject of [...pending]) reject(new Error('MCP error -32000: Connection closed'));
      },
    };
    this.links.add(link);
    const over = <T>(work: () => Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        if (!open) return reject(new Error('Not connected'));
        pending.add(reject);
        void work()
          .then(resolve, reject)
          .finally(() => pending.delete(reject));
      });
    return {
      onClose: (cb) => {
        told = cb;
      },
      tools: () => over(async () => structuredClone(this.tools)),
      call: (name, args) => over(() => this.answer(name, args)),
      // As the real client does: closing tells the listener too.
      close: async () => {
        if (open) link.end(true);
      },
    };
  };

  private async answer(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
    const call = { tool: name, args: structuredClone(args) };
    this.calls.push(call);
    await this.during?.(call);
    const no = (text: string) => ({ ok: false, text });
    const listed = this.tools.find((t) => t.name === name);
    if (!listed) return no(`Unknown tool: ${name}`);
    const { properties, required } = listed.inputSchema as { properties: Record<string, unknown>; required: string[] };
    for (const arg of required) if (args[arg] === undefined) return no(`Missing required argument: ${arg}`);
    for (const arg of Object.keys(args)) if (!(arg in properties)) return no(`Unknown argument: ${arg}`);
    const said = this.says[name];
    if (said) return said;
    if (name === 'list_roblox_studios')
      return {
        ok: true,
        text: JSON.stringify(
          this.windows.map(({ id, name: title, mode, persistedToCloud, placeId, universeId, file }) => ({
            id,
            name: title,
            mode,
            state: mode === 'Play' ? 'Running' : 'Stopped',
            persistedToCloud,
            placeId,
            universeId,
            file,
          })),
        ),
      };
    if (name !== 'inspect_instance') return no('This Studio is made up: it only shows its windows.');
    const w = this.windows.find((x) => x.id === args.studio_id);
    if (!w) return no(`No Studio with id ${String(args.studio_id)}`);
    if (w.hangs) return new Promise(() => undefined);
    const shown = w.markers.map((m) => ({
      name: m.name ?? 'NightportMarker',
      className: 'Configuration',
      path: String(args.path),
      uniqueId: m.uniqueId ?? `${w.id}-marker`,
      properties: {},
      attributes: m.attributes ?? {},
      children: [],
    }));
    if (!shown.length) return no(`Instance not found: ${String(args.path)}`);
    return { ok: true, text: JSON.stringify(shown.length === 1 ? shown[0] : { matches: shown, count: shown.length }) };
  }
}
