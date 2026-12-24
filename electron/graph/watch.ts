// © 2026 Affluent Labs LLC. All rights reserved.
// What chats read and change right now, so the Brain can light those spots in the model's color.
import { editedPaths, relInside } from './build';

export interface WatchEvent {
  chatId: number;
  provider: string;
  projectId: number;
  /** What was read or changed, as the tool named it. */
  target: string;
  /** Read (notes, files, graph nodes) or changed (an edit or a write). */
  kind: 'read' | 'write';
  /** The Brain's node ids this may be, best first; the Brain lights the first one it shows. */
  nodes: string[];
  timestamp: number;
}

const READS = new Set([
  'read_note',
  'search_vault',
  'graph_node',
  'project_brief',
  'script_read',
  'Read',
  'read_file',
  'view_file',
  'brain_read_cards',
]);

const fwd = (p: string) => p.replaceAll('\\', '/');

export class WatchActivity {
  private entries: WatchEvent[] = [];
  constructor(
    private now = Date.now,
    private limit = 256,
  ) {}

  /** A tool a chat started. `root` is its project's folder, to place files it reads or changes. */
  record(chatId: number, provider: string, projectId: number, tool: string, input: unknown, root?: string) {
    const name = tool.split('__').pop() ?? '';
    const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const fallback = [`c:${chatId}`, `p:${projectId}`];
    const fileNodes = (file: string) => {
      const rel = root ? relInside(root, file) : null;
      return rel ? [`d:${projectId}:${rel}`, `f:${projectId}:${rel}`] : [];
    };

    const written = editedPaths(name, typeof input === 'string' ? input : JSON.stringify(args));
    if (written.length > 0) {
      for (const file of written.slice(0, 8))
        this.push({
          chatId,
          provider,
          projectId,
          target: fwd(file),
          kind: 'write',
          nodes: [...fileNodes(file), ...fallback],
        });
      return;
    }
    if (!READS.has(name)) return;
    let target =
      args.nodeId ?? args.node_id ?? args.id ?? args.project ?? args.path ?? args.file_path ?? args.scriptPath;
    if (name === 'project_brief' && !target) target = 'p:' + (args.projectId ?? projectId);
    // A vault search has no single result node. Highlight its requesting chat.
    if (!target) target = 'c:' + chatId;
    if (typeof target !== 'string' || target.length > 1200) return;
    const t = fwd(target);
    const nodes = /^(p|c|n|d|f|fo|t|m):/.test(t)
      ? [t]
      : name === 'read_note' || name === 'search_vault'
        ? [`n:${t}`]
        : fileNodes(target);
    this.push({ chatId, provider, projectId, target: t, kind: 'read', nodes: [...nodes, ...fallback] });
  }

  private push(e: Omit<WatchEvent, 'timestamp'>) {
    this.entries.push({ ...e, timestamp: this.now() });
    if (this.entries.length > this.limit) this.entries.shift();
  }

  recent() {
    this.entries = this.entries.filter((e) => e.timestamp > this.now() - 60_000);
    return [...this.entries];
  }
}
export const watchActivity = new WatchActivity();
