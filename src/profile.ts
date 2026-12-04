// How I appear in Nightport (name and picture), shared by every part of the page that shows it.
import { useEffect, useState } from 'react';
import type { Profile } from '../electron/shared/types';
import { api, unwrap } from './api';

const listeners = new Set<(p: Profile) => void>();

/** Tells everything showing the profile that it changed. */
export function profileChanged(p: Profile): void {
  for (const l of listeners) l(p);
}

export function useProfile(): Profile | null {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    listeners.add(setProfile);
    void unwrap(api.profile.get())
      .then(setProfile)
      .catch(() => {});
    return () => {
      listeners.delete(setProfile);
    };
  }, []);
  return profile;
}

/** The letter shown when there's no picture. */
export const initial = (name: string) => [...name.trim()][0]?.toLowerCase() ?? 'a';
