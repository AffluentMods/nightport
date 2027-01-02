// How an AI is called on the Team up pages: by the plan I pay for (ChatGPT), or by my own name for a model.
import type { ModelProfile } from '../../../electron/shared/profiles';
import type { Chat, ProviderId } from '../../../electron/shared/types';
import { PROVIDER_NAMES } from '../../../electron/shared/types';

export const aiNameOf = (provider: ProviderId): string => PROVIDER_NAMES[provider];

export const aiName = (
  chat: Pick<Chat, 'provider'> & { profileId?: string | null },
  profileById: ReadonlyMap<string, ModelProfile>,
): string => (chat.profileId ? profileById.get(chat.profileId)?.name : undefined) ?? aiNameOf(chat.provider);

const MAKERS: ReadonlySet<string> = new Set((Object.keys(PROVIDER_NAMES) as ProviderId[]).map(aiNameOf));

/** The name in recording mode: a maker's own name is nobody's secret, one I gave a model or an account is. */
export const shownAi = (rec: { name(text: string): string }, name: string): string =>
  MAKERS.has(name) ? name : rec.name(name);
