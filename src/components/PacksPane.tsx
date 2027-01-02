// Packs: my own installed packs, the library and the official catalog, one at a time. Opened from Files and media.
import { lazy, Suspense, useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { ArtworkVaultPane } from './ArtworkVaultPane';
import { OfficialCloudPane } from './OfficialCloudPane';
import './studio.css';

const StudioLibrary = lazy(() => import('./library/StudioLibrary'));
type VaultView = 'cloud' | 'local' | 'library';

/** My own installed packs and the Official Cloud catalog, one at a time. */
export function PacksPane({
  projectId,
  scopedId,
  projectName,
  onError,
}: {
  projectId: number | null;
  scopedId: number | null;
  projectName: string;
  onError(message: string): void;
}) {
  // While the catalog is closed, my own packs open first; once it is live, the catalog does.
  const [view, setView] = useState<VaultView | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    let on = true;
    void unwrap(api.catalog.status())
      .then((s) => on && setLive(s.live))
      .catch(() => on && setLive(false));
    return () => {
      on = false;
    };
  }, []);
  const shown: VaultView = view ?? (live ? 'cloud' : 'local');
  return (
    <div className="vault-store" data-testid="vault-store">
      <div className="vault-store-switch">
        <div className="segmented" role="group" aria-label="Which packs">
          <button
            type="button"
            aria-pressed={shown === 'cloud'}
            onClick={() => setView('cloud')}
            data-testid="vault-view-cloud"
          >
            Official Cloud
          </button>
          <button
            type="button"
            aria-pressed={shown === 'local'}
            onClick={() => setView('local')}
            data-testid="vault-view-local"
          >
            On this computer
          </button>
          <button
            type="button"
            aria-pressed={shown === 'library'}
            onClick={() => setView('library')}
            data-testid="vault-view-library"
          >
            Library
          </button>
        </div>
      </div>
      {shown === 'library' ? (
        <Suspense fallback={<p>Loading library...</p>}>
          <StudioLibrary />
        </Suspense>
      ) : shown === 'cloud' ? (
        <OfficialCloudPane
          projectId={projectId}
          scopedId={scopedId}
          projectName={projectName}
          onOpenLocal={() => setView('local')}
          onError={onError}
        />
      ) : (
        <ArtworkVaultPane projectId={projectId} scopedId={scopedId} onError={onError} />
      )}
    </div>
  );
}
