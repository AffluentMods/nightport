// Said once, whatever page the app opens on, after the public build took the private build's data
// over (electron/edition-folders.ts): where the backup made first is. Gone for good once dismissed.
import { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { Icon } from './Icon';
import { useRedactor } from '../recording';

export function MovedFromPrivateBanner() {
  const [backup, setBackup] = useState<string | null>(null);
  const rec = useRedactor();

  useEffect(() => {
    let alive = true;
    void unwrap(api.app.info())
      .then((info) => {
        if (alive) setBackup(info.movedFromPrivate?.backup ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!backup) return null;
  const dismiss = () => {
    setBackup(null);
    void unwrap(api.app.moveNoticeSeen()).catch(() => undefined);
  };
  return (
    <div className="banner banner-info" role="status" data-testid="moved-from-private">
      <Icon name="check" />
      <span className="spacer banner-text">
        Your data from the private build was brought over. A backup is in {rec.path(backup)}.
      </span>
      <button type="button" className="ghost small" onClick={dismiss} data-testid="moved-from-private-dismiss">
        Dismiss
      </button>
    </div>
  );
}
