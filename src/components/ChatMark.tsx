import { useCallback } from 'react';
import type { Chat } from '../../electron/shared/types';
import { useProfilesStore } from '../public-ui/profilesStore';
import { MODEL_NAMES, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';

/** The profile is asked for, never optional: a list that forgets it would call every such chat just "Model". */
type Answers = Pick<Chat, 'provider'> & { profileId: string | null | undefined };

/** Who answers in a chat, in words: its model profile by the name I gave it, or the model. */
export function useModelName(): (chat: Answers) => string {
  const { profileById } = useProfilesStore();
  return useCallback(
    (chat) =>
      (chat.provider === 'api' && chat.profileId ? profileById.get(chat.profileId)?.name : undefined) ??
      MODEL_NAMES[chat.provider],
    [profileById],
  );
}

/** The mark of who answers in a chat, in a list: its model profile's own shape and color, or the model's. */
export function ChatMark({ chat, size = 15 }: { chat: Answers & { claudeAccount?: string | null }; size?: number }) {
  const { profileById } = useProfilesStore();
  const profile = chat.provider === 'api' && chat.profileId ? profileById.get(chat.profileId) : undefined;
  if (profile) return <ProfileGlyph icon={profile.icon} color={profile.color} size={size} />;
  return <ModelIcon provider={chat.provider} account={chat.claudeAccount} size={size} />;
}
