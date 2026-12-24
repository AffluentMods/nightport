import { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { initial, profileChanged, useProfile } from '../profile';
import { useRedactor } from '../recording';
import { SettingRow, SettingsGroup } from './SettingsKit';

/** My name and picture, as Nightport shows them. Display only: the models still know me the same way. */
export function ProfileSettings({ onError }: { onError(message: string): void }) {
  const profile = useProfile();
  const r = useRedactor();
  const [name, setName] = useState('');
  useEffect(() => {
    if (profile) setName(profile.name);
  }, [profile?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!profile) return null;
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const apply = (p: Promise<Parameters<typeof profileChanged>[0]>) => void p.then(profileChanged).catch(report);
  const typed = name.trim();
  // While recording mode is on the box shows a stand-in and is locked, so nothing is saved from it.
  const saveName = () => {
    if (r.on) return;
    if (typed && typed !== profile.name) apply(unwrap(api.profile.setName({ name: typed })));
  };
  return (
    <SettingsGroup title="You">
      <SettingRow
        label={
          <span className="set-label-line">
            <span className="avatar avatar-large" aria-hidden="true">
              {profile.picture ? (
                <img className="recording-cover" src={profile.picture} alt="" />
              ) : (
                initial(r.name(profile.name))
              )}
            </span>
            Picture
          </span>
        }
      >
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
      </SettingRow>
      <SettingRow label="Name" htmlFor="profile-name-input">
        <input
          id="profile-name-input"
          className="text-input"
          value={r.on ? r.name(profile.name) : name}
          maxLength={40}
          readOnly={r.on}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            if (!r.on) setName(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveName();
          }}
          data-testid="profile-name-input"
        />
        <button
          type="button"
          disabled={r.on || !typed || typed === profile.name}
          onClick={saveName}
          data-testid="profile-name-save"
        >
          Save name
        </button>
      </SettingRow>
    </SettingsGroup>
  );
}
