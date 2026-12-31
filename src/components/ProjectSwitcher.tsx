// The project switcher at the left of the top bar: All projects, or one project, which puts the
// sidebar in project mode. Brain, Settings and search (Ctrl+K) are there either way.
import type { Project } from '../../electron/shared/types';
import { useProjectNames } from '../sidebar-view';
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { Menu, type MenuItem } from './Menu';
import './studio.css';

export function ProjectSwitcher({
  projects,
  scope,
  profileTitle,
  onScope,
}: {
  projects: readonly Project[];
  /** The project in focus, or null for all of them. */
  scope: Project | null;
  /** Each project's workspace profile name, when it has one. */
  profileTitle(projectId: number): string | null;
  onScope(projectId: number | null): void;
}) {
  const r = useRedactor();
  const names = useProjectNames();
  const items: MenuItem[] = [
    {
      id: 'all',
      label: 'All projects',
      hint: `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`,
      icon: scope === null ? 'check' : undefined,
      testId: 'scope-all',
      run: () => onScope(null),
    },
    ...projects.map((p, i) => ({
      id: `p${p.id}`,
      label: r.name(names.get(p.id) ?? p.name),
      hint: profileTitle(p.id) ?? undefined,
      icon: scope?.id === p.id ? ('check' as const) : undefined,
      separatorBefore: i === 0,
      testId: `scope-project-${p.id}`,
      run: () => onScope(p.id),
    })),
  ];
  const shown = scope ? r.name(names.get(scope.id) ?? scope.name) : 'All projects';
  const title = scope ? profileTitle(scope.id) : null;
  return (
    <Menu
      label={scope ? `Project: ${shown}. Switch project` : 'Showing all projects. Focus on one project'}
      items={items}
      className="ghost small project-switcher"
      testId="project-switcher"
      align="start"
    >
      <span className="project-switcher-name">{shown}</span>
      {title && <span className="project-switcher-profile">{title}</span>}
      <Icon name="chevronDown" size={13} />
    </Menu>
  );
}
