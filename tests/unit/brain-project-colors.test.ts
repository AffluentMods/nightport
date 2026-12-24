import { describe, expect, it } from 'vitest';
import { FOLDER_COLORS, type GraphNode } from '../../electron/shared/types';
import { lobeColorOf } from '../../src/graph/draw';

const makeProject = (id: number, color?: string): GraphNode => ({
  id: `p:${id}`,
  type: 'project',
  label: `Project ${id}`,
  project: id,
  size: 1,
  time: 0,
  ...(color ? { color } : {}),
});

describe('Brain project lobe colors', () => {
  it('assigns distinct colors to consecutive projects without collisions', () => {
    const colors = Array.from({ length: FOLDER_COLORS.length }, (_, i) => lobeColorOf(makeProject(i + 1)));
    expect(new Set(colors).size).toBe(FOLDER_COLORS.length);
  });

  it('matches child file nodes to their parent project lobe color', () => {
    const proj = makeProject(2);
    const fileNode: GraphNode = {
      id: 'f:2:readme',
      type: 'file',
      label: 'README.md',
      project: 2,
      size: 1,
      time: 0,
    };
    expect(lobeColorOf(fileNode)).toBe(lobeColorOf(proj));
  });

  it('respects explicit node colors over default project slots', () => {
    expect(lobeColorOf(makeProject(1, '#123456'))).toBe('#123456');
  });
});
