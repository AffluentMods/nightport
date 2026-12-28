import { expect, it } from 'vitest';
import { findFiles } from '../../electron/graph/find-files';
import type { GraphNode } from '../../electron/shared/types';

const node = (id: string, type: GraphNode['type'], label: string, more: Partial<GraphNode> = {}): GraphNode => ({
  id,
  type,
  label,
  time: 0,
  size: 1,
  ...more,
});
const nodes = [
  node('p:1', 'project', 'Skylark'),
  node('p:2', 'project', 'Harbor'),
  node('c:7', 'chat', 'Offline cache', { project: 1 }),
  node('f:1:src/forecast.ts', 'file', 'forecast.ts', { project: 1, path: 'src/forecast.ts', time: 5, lastChatId: 7 }),
  node('f:1:forecast/index.ts', 'file', 'index.ts', { project: 1, path: 'forecast/index.ts', time: 9, lastChatId: 99 }),
  node('f:2:forecast.md', 'file', 'forecast.md', { project: 2, path: 'forecast.md', time: 1 }),
  node('d:1:docs/forecast.md', 'doc', 'Forecast', { project: 1, path: 'docs/forecast.md', time: 20 }),
];

it('finds changed files by name or folder, the name first, and says which chat did it', () => {
  const hits = findFiles({ nodes }, 'Forecast');
  expect(hits.map((h) => h.path)).toEqual(['src/forecast.ts', 'forecast.md', 'forecast/index.ts']);
  expect(hits[0]).toMatchObject({ projectName: 'Skylark', chatId: 7, chatTitle: 'Offline cache' });
  // Its chat is gone or archived: no way there.
  expect(hits[2]).toMatchObject({ chatId: null, chatTitle: null });
  expect(findFiles({ nodes }, 'forecast ts', 1).map((h) => h.path)).toEqual(['src/forecast.ts', 'forecast/index.ts']);
  expect(findFiles({ nodes }, 'src\\forecast')).toHaveLength(1);
  expect(findFiles({ nodes }, '  ')).toEqual([]);
});
