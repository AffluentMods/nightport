// © 2026 Affluent Labs LLC. All rights reserved.
export interface WatchEvent {
  chatId: number;
  provider: string;
  projectId: number;
  target: string;
  timestamp: number;
}
export class WatchActivity {
  private entries: WatchEvent[] = [];
  constructor(
    private now = Date.now,
    private limit = 256,
  ) {}
  record(chatId: number, provider: string, projectId: number, tool: string, input: unknown) {
    const name = tool.split('__').pop();
    if (!['read_note', 'search_vault', 'graph_node', 'project_brief', 'script_read', 'Read'].includes(name ?? ''))
      return;
    const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    let target =
      args.nodeId ?? args.node_id ?? args.id ?? args.project ?? args.path ?? args.file_path ?? args.scriptPath;
    if (name === 'project_brief' && !target) target = 'p:' + (args.projectId ?? projectId);
    // A vault search has no single result node. Highlight its requesting chat.
    if (!target) target = 'c:' + chatId;
    if (typeof target !== 'string' || target.length > 1200) return;
    this.entries.push({ chatId, provider, projectId, target: target.replaceAll('\\', '/'), timestamp: this.now() });
    if (this.entries.length > this.limit) this.entries.shift();
  }
  recent() {
    this.entries = this.entries.filter((e) => e.timestamp > this.now() - 60_000);
    return [...this.entries];
  }
}
export const watchActivity = new WatchActivity();
