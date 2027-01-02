// Help leads to a project's setup, and none is in use: which one it is for.
import type { Project } from '../../electron/shared/types';
import { useRedactor } from '../recording';
import { Over } from '../settings/parts';
import { Button, Card, Dialog, Row } from '../ui';

export function WhichProject({
  projects,
  onPick,
  onAdd,
  onClose,
}: {
  projects: readonly Project[];
  onPick(id: number): void;
  /** A folder that isn't a project yet. */
  onAdd(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  return (
    <Over>
      <Dialog
        title="Which project?"
        subtitle="What you set up is for one project. Nothing changes before you say so."
        onClose={onClose}
        testId="which-project"
        footer={
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
        }
      >
        <Card>
          {projects.map((p) => (
            <Row
              key={p.id}
              icon="folder"
              title={r.name(p.name)}
              chevron
              onClick={() => onPick(p.id)}
              testId={`which-project-${p.id}`}
            />
          ))}
          <Row icon="plus" title="Add another folder" chevron onClick={onAdd} testId="which-project-add" />
        </Card>
      </Dialog>
    </Over>
  );
}

/** The projects with a folder of their own: everything but the one that holds chats without a project. */
export const realProjects = <P extends { general?: boolean }>(projects: readonly P[]): P[] =>
  projects.filter((p) => !p.general);

/** The project a setup is for without asking: the one in use, or the only one there is. */
export function setupTarget<P extends { general?: boolean }>(
  inUse: readonly (P | null | undefined)[],
  projects: readonly P[],
): P | null {
  const real = realProjects(projects);
  return inUse.find((p) => p && !p.general) ?? (real.length === 1 ? real[0]! : null);
}
