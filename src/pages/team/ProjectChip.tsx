import type { Project } from '../../../electron/shared/types';
import { useRedactor } from '../../recording';
import { Icon, Menu, type MenuItem } from '../../ui';

/** The project something happens in, as a small button that changes it. */
export function ProjectChip({
  projects,
  value,
  onChange,
  none,
  onAddFolder,
  testId,
}: {
  projects: readonly Project[];
  value: number | null;
  onChange(id: number | null): void;
  /** The words for no project, where that is allowed. */
  none?: string;
  onAddFolder?(): void;
  testId?: string;
}) {
  const rec = useRedactor();
  const now = projects.find((p) => p.id === value);
  const items: MenuItem[] = [
    ...projects
      .filter((p) => !p.general)
      .map((p) => ({
        id: `p${p.id}`,
        label: rec.name(p.name),
        icon: p.id === value ? ('check' as const) : undefined,
        testId: `team-project-${p.id}`,
        run: () => onChange(p.id),
      })),
    ...(none
      ? [
          {
            id: 'none',
            label: none,
            icon: now ? undefined : ('check' as const),
            separatorBefore: projects.length > 0,
            run: () => onChange(null),
          },
        ]
      : []),
    ...(onAddFolder
      ? [
          {
            id: 'add',
            label: 'Add a folder from this computer',
            icon: 'plus' as const,
            separatorBefore: true,
            testId: 'team-project-add',
            run: onAddFolder,
          },
        ]
      : []),
  ];
  const label = now && !now.general ? rec.name(now.name) : (none ?? (now ? 'No project' : 'Pick a project'));
  return (
    <Menu label={`Project: ${label}. Change it`} items={items} className="tu-project" align="start" testId={testId}>
      <Icon name="folder" size={15} />
      <span>{label}</span>
      <Icon name="chevronDown" size={13} />
    </Menu>
  );
}
