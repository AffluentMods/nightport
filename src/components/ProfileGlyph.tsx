import type { CSSProperties } from 'react';
import { useRedactor } from '../recording';
import type { ModelProfile, ProfileIcon } from '../../electron/shared/profiles';
import { borderTint, PROFILE_ICON_VISUALS, softTint } from '../public-ui/catalog';

/**
 * Plain geometric mark for a model profile (never a vendor logo).
 * Supports all 12 PROFILE_ICONS and any #rrggbb color from electron/shared/profiles.ts.
 */
export function ProfileGlyph({
  icon,
  color,
  size = 16,
  framed = false,
  className,
}: {
  icon: ProfileIcon;
  color: string;
  size?: number;
  framed?: boolean;
  className?: string;
}) {
  const shape = PROFILE_ICON_VISUALS[icon] ?? PROFILE_ICON_VISUALS.circle;
  const style: CSSProperties = framed
    ? {
        color,
        backgroundColor: softTint(color),
        borderColor: borderTint(color),
      }
    : { color };

  return (
    <span
      className={`profile-glyph${framed ? ' framed' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={shape.kind === 'fill' ? 'currentColor' : 'none'}
        stroke={shape.kind === 'stroke' ? 'currentColor' : 'none'}
        strokeWidth={shape.kind === 'stroke' ? 2.3 : 0}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        <path d={shape.path} />
      </svg>
    </span>
  );
}

/**
 * Compact profile pill used in crew lineups, chat empty states, and live editor previews.
 * Shows geometric shape + color + profile name so five Gemini profiles read apart at a glance.
 */
export function ProfileChip({
  profile,
  order,
  compact = false,
}: {
  profile: Pick<ModelProfile, 'name' | 'model' | 'icon' | 'color'>;
  order?: number;
  compact?: boolean;
}) {
  const r = useRedactor();
  return (
    <span
      className={`profile-chip${compact ? ' compact' : ''}`}
      style={{
        backgroundColor: softTint(profile.color),
        borderColor: borderTint(profile.color),
      }}
    >
      {typeof order === 'number' && <span className="profile-chip-order">{order}</span>}
      <ProfileGlyph icon={profile.icon} color={profile.color} size={compact ? 12 : 13} />
      <span className="profile-chip-name">{r.name(profile.name)}</span>
      {!compact && <span className="profile-chip-model mono">{profile.model}</span>}
    </span>
  );
}

/**
 * Inline model-profile tag for chat reply footers and headers.
 * Always displays the profile's own name, shape, and color rather than the stored author family.
 */
export function ProfileTag({
  profile,
  model,
}: {
  profile: Pick<ModelProfile, 'name' | 'model' | 'icon' | 'color'>;
  model?: string | null;
}) {
  const r = useRedactor();
  const shownModel = model || profile.model;
  return (
    <span className="model-tag profile-tag" data-testid="profile-tag">
      <ProfileGlyph icon={profile.icon} color={profile.color} size={13} />
      <span className="profile-tag-name" style={{ color: profile.color }}>
        {r.name(profile.name)}
      </span>
      {shownModel && <span className="model-name">{shownModel}</span>}
    </span>
  );
}
