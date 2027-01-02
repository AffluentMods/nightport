import type { ModelProfile } from '../../../electron/shared/profiles';
import type { Chat } from '../../../electron/shared/types';
import { ModelIcon } from '../../components/Icon';
import { ProfileGlyph } from '../../components/ProfileGlyph';
import { useProfilesStore } from '../../public-ui/profilesStore';

/** An AI's face in a row or a card: its maker's mark, or the shape and color I gave my own model. */
export function Face({
  who,
  profile,
  dim = false,
}: {
  who?: Pick<Chat, 'provider'> & { claudeAccount?: string | null; profileId?: string | null };
  profile?: ModelProfile | null;
  dim?: boolean;
}) {
  const { profileById } = useProfilesStore();
  const own = profile ?? (who?.profileId ? profileById.get(who.profileId) : undefined);
  return (
    <span className={`tu-face${dim ? ' dim' : ''}`} aria-hidden="true">
      {own ? (
        <ProfileGlyph icon={own.icon} color={own.color} size={19} />
      ) : (
        <ModelIcon provider={who?.provider ?? 'api'} account={who?.claudeAccount ?? null} size={19} />
      )}
    </span>
  );
}

/** Working right now, where I am looking at it. Still when I asked for less movement. */
export function Busy() {
  return <span className="tu-busy" aria-hidden="true" />;
}
