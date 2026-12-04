import { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { initial, profileChanged, useProfile } from '../profile';

/** My name and picture, as Nightport shows them. Display only: the models still know me the same way. */
export function ProfileSettings({ onError }: { onError(message: string): void }) {
  const profile = useProfile();
  const [name, setName] = useState('');
  useEffect(() => {
    if (profile) setName(profile.name);
  }, [profile?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!profile) return null;
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const apply = (p: Promise<Parameters<typeof profileChanged>[0]>) => void p.then(profileChanged).catch(report);
  const typed = name.trim();
  const saveName = () => {
    if (typed && typed !== profile.name) apply(unwrap(api.profile.setName({ name: typed })));
  };
  return (
    <>
      <h2>Profile</h2>
      <p className="muted">
        How Nightport shows you. It's only on this PC, and doesn't change what the models call you.
      </p>
      <div className="profile-settings">
        <span className="avatar avatar-large" aria-hidden="true">
          {profile.picture ? <img src={profile.picture} alt="" /> : initial(profile.name)}
        </span>
        <div className="profile-fields">
          <label className="profile-label" htmlFor="profile-name-input">
            Name
          </label>
          <div className="profile-name-row">
            <input
              id="profile-name-input"
              className="text-input"
              value={name}
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName();
              }}
              data-testid="profile-name-input"
            />
            <button
              type="button"
              disabled={!typed || typed === profile.name}
              onClick={saveName}
              data-testid="profile-name-save"
            >
              Save name
            </button>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => apply(unwrap(api.profile.choosePicture()))}
              data-testid="profile-picture-choose"
            >
              {profile.picture ? 'Change picture' : 'Choose picture'}
            </button>
            {profile.picture && (
              <button
                type="button"
                className="secondary"
                onClick={() => apply(unwrap(api.profile.removePicture()))}
                data-testid="profile-picture-remove"
              >
                Remove picture
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
