import type { FileHit, GraphNode } from '../shared/types';

/** Shown at most. */
const MAX = 60;

/**
 * Files chats changed or saved, whose path has every word asked for: the file's own name first, then
 * the newest. Docs count only once a chat changed them, as on the Brain's map.
 */
export function findFiles(g: { nodes: readonly GraphNode[] }, query: string, projectId?: number): FileHit[] {
  const words = query.toLowerCase().replaceAll('\\', '/').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const title = new Map(g.nodes.filter((n) => n.type === 'chat' || n.type === 'project').map((n) => [n.id, n.label]));
  const inName = (n: GraphNode) => words.every((w) => n.label.toLowerCase().includes(w));
  return g.nodes
    .filter(
      (n) =>
        n.path &&
        n.project !== undefined &&
        (projectId === undefined || n.project === projectId) &&
        (n.type === 'file' || (n.type === 'doc' && n.lastChatId !== undefined)) &&
        words.every((w) => n.path!.toLowerCase().includes(w)),
    )
    .sort((a, b) => Number(inName(b)) - Number(inName(a)) || b.time - a.time)
    .slice(0, MAX)
    .map((n) => {
      const chatTitle = n.lastChatId === undefined ? undefined : title.get(`c:${n.lastChatId}`);
      return {
        id: n.id,
        name: n.path!.split('/').pop()!,
        path: n.path!,
        projectId: n.project!,
        projectName: title.get(`p:${n.project}`) ?? '',
        changedAt: n.time,
        chatId: chatTitle === undefined ? null : n.lastChatId!,
        chatTitle: chatTitle ?? null,
      };
    });
}
