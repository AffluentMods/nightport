// Compact scope lock pill for the Brain prompt bar: shows which project or shared playbooks
// are in scope, lets you toggle shared playbooks alongside a project, or clear the scope lock.
import { Icon } from '../components/Icon';
import './cards.css';

export interface ScopePillProps {
  /** Active scope slug ('playbooks', a project slug, or null for all projects). */
  scope: string | null;
  /** Human-readable name for the active scope (e.g. project name or "Playbooks"). */
  scopeName: string;
  /** Whether shared playbooks are included alongside a project scope. */
  includePlaybooks?: boolean;
  onTogglePlaybooks?(next: boolean): void;
  onClear?(): void;
  /** Optional click handler to open a scope picker or switch to Cards. */
  onPick?(): void;
}

export function ScopePill({
  scope,
  scopeName,
  includePlaybooks = true,
  onTogglePlaybooks,
  onClear,
  onPick,
}: ScopePillProps) {
  const isProjectScope = Boolean(scope && scope !== 'playbooks');
  const label = !scope ? 'All projects' : scopeName;

  return (
    <div className="bc-scope-pill" role="group" aria-label="Brain scope lock" data-testid="brain-scope-pill">
      {onPick ? (
        <button
          type="button"
          className="bc-scope-pill-btn"
          onClick={onPick}
          title={scope ? `Scoped to ${label}` : 'Searching across all projects and playbooks'}
          data-testid="brain-scope-pick"
        >
          <Icon name={scope === 'playbooks' ? 'book' : 'folder'} size={13} />
          <span>{label}</span>
        </button>
      ) : (
        <span className="bc-scope-pill-label" title={scope ? `Scoped to ${label}` : 'All projects'}>
          <Icon name={scope === 'playbooks' ? 'book' : 'folder'} size={13} />
          <span>{label}</span>
        </span>
      )}

      {isProjectScope && onTogglePlaybooks && (
        <button
          type="button"
          className={`bc-scope-pill-toggle ${includePlaybooks ? 'on' : ''}`}
          aria-pressed={includePlaybooks}
          onClick={() => onTogglePlaybooks(!includePlaybooks)}
          title={
            includePlaybooks
              ? 'Shared playbooks are included. Click to limit to this project only.'
              : 'This project only. Click to also include shared playbooks.'
          }
          data-testid="brain-scope-playbooks"
        >
          + Playbooks
        </button>
      )}

      {scope && onClear && (
        <button
          type="button"
          className="bc-scope-pill-clear"
          aria-label="Clear scope lock"
          title="Clear scope lock"
          onClick={onClear}
          data-testid="brain-scope-clear"
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}
