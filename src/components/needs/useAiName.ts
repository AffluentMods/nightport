import { useCallback } from 'react';
import type { ProviderId } from '../../../electron/shared/types';
import { useProfilesStore } from '../../public-ui/profilesStore';
import { aiDisplayName } from '../chat20/aiPermissions';

/** Who answers in a chat, by the names of 2.0: my own version by its name, else the AI ("ChatGPT"). */
export function useAiName(): (chat: { provider: ProviderId; profileId: string | null | undefined }) => string {
  const { profileById } = useProfilesStore();
  return useCallback(
    (chat) => (chat.profileId ? profileById.get(chat.profileId)?.name : undefined) ?? aiDisplayName(chat.provider),
    [profileById],
  );
}
