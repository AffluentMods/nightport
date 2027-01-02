import { useLayoutEffect, useRef } from 'react';
import { RELEASE_NOTES, type ReleaseNoteEntry } from '../../electron/shared/release-notes';
import { Icon } from './Icon';
import './whats-new.css';

/** Small dismissible card shown on Home after Nightport updates to a newer version. */
export function WhatsNewCard({
  entry,
  onShowAll,
  onDismiss,
}: {
  entry: ReleaseNoteEntry;
  onShowAll(): void;
  onDismiss(): void;
}) {
  return (
    <section className="wn-card" aria-label={`What's new in Nightport ${entry.version}`} data-testid="whats-new-card">
      <div className="wn-card-head">
        <span className="wn-card-title">
          <Icon name="sparkle" size={15} />
          What&apos;s new in {entry.version}
        </span>
        <div className="wn-card-actions">
          <button type="button" className="ghost small" onClick={onShowAll} data-testid="whats-new-all">
            All changes
          </button>
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Dismiss What's new"
            title="Dismiss"
            onClick={onDismiss}
            data-testid="whats-new-dismiss"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <ul className="wn-list">
        {entry.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** Modal dialog showing all bundled release notes newest first (no network required). */
export function WhatsNewDialog({
  open,
  currentVersion,
  entries = RELEASE_NOTES,
  onClose,
}: {
  open: boolean;
  currentVersion?: string | null;
  entries?: readonly ReleaseNoteEntry[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    const from = document.activeElement;
    if (!dlg.open) dlg.showModal();
    return () => {
      dlg.close();
      // It may have left the page by now, and then the browser gives the focus back to nobody.
      const at = document.activeElement;
      if ((!at || at === document.body) && from instanceof HTMLElement && from.isConnected)
        from.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className="wn-dialog"
      aria-labelledby="wn-dialog-title"
      data-testid="whats-new-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wn-dialog-shell">
        <header className="wn-dialog-head">
          <h2 id="wn-dialog-title">What&apos;s new in Nightport</h2>
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Close release notes"
            onClick={onClose}
            data-testid="whats-new-close"
          >
            <Icon name="x" size={15} />
          </button>
        </header>
        <div className="wn-dialog-body">
          {entries.length === 0 ? (
            <p className="muted">No release notes are bundled in this build.</p>
          ) : (
            entries.map((entry) => (
              <section
                key={entry.version}
                className="wn-version-block"
                data-testid={`whats-new-version-${entry.version}`}
              >
                <div className="wn-version-head">
                  <span className="wn-version-label">
                    Version {entry.version}
                    {currentVersion === entry.version && <span className="pub-badge pub-badge-ok">This version</span>}
                  </span>
                  <time className="wn-version-date" dateTime={entry.date}>
                    {entry.date}
                  </time>
                </div>
                <ul className="wn-list">
                  {entry.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </dialog>
  );
}
