// Settings, Look and text: the colors (a card for each, drawn in its own), the text size and the space between things.
// Every theme passes the same contrast floors as the default (scripts/check-contrast.mjs).
import { useEffect, useState } from 'react';
import {
  TEXT_SIZES,
  THEMES,
  savedDensity,
  savedTextSize,
  savedTheme,
  setDensity,
  setTextSize,
  setTheme,
  type Density,
  type TextSize,
  type ThemeId,
} from '../../theme';
import { Card, Icon, Segments, Tag } from '../../ui';
import { Setting } from '../parts';
import { Head } from './Head';

export const TEXT_SIZE_WORDS: Record<TextSize, string> = {
  small: 'Small',
  normal: 'Normal',
  large: 'Large',
  larger: 'Larger',
};

const lessMovement = () => window.matchMedia('(prefers-reduced-motion: reduce)');

export function LookPage() {
  const [theme, pickTheme] = useState<ThemeId>(savedTheme);
  const [density, pickDensity] = useState<Density>(savedDensity);
  const [size, pickSize] = useState<TextSize>(savedTextSize);
  const [still, setStill] = useState(() => lessMovement().matches);
  useEffect(() => {
    const media = lessMovement();
    const follow = () => setStill(media.matches);
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, []);

  return (
    <div className="sp-parts" data-testid="appearance-section">
      <Head title="Look and text" />
      <div className="sp-themes" role="radiogroup" aria-label="Colors" id="settings-appearance">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={theme === t.id}
            className="sp-theme"
            // Drawn in the theme's own colors, whatever theme is on.
            style={{ background: t.page, color: t.id === 'light' ? '#1c1e25' : '#f4f5f8' }}
            onClick={() => {
              pickTheme(t.id);
              setTheme(t.id);
            }}
            data-testid={`theme-${t.id}`}
          >
            <span className="sp-theme-sample" aria-hidden="true">
              <i style={{ background: t.symbol }} />
              <i style={{ background: t.raised }} />
              <i style={{ background: t.brand }} />
            </span>
            <span className="sp-theme-name">
              {t.name}
              {theme === t.id && <Icon name="check" size={15} />}
            </span>
          </button>
        ))}
      </div>
      <Card>
        <Setting
          id="set-text"
          title="Text size"
          trailing={
            <Segments
              label="Text size"
              value={size}
              options={TEXT_SIZES.map((s) => ({ value: s, label: TEXT_SIZE_WORDS[s], testId: `text-size-${s}` }))}
              onChange={(s) => {
                pickSize(s);
                setTextSize(s);
              }}
            />
          }
        />
        <Setting
          id="set-space"
          title="Space between things"
          trailing={
            <Segments
              label="Space between things"
              value={density}
              options={[
                { value: 'comfortable', label: 'Roomy', testId: 'density-comfortable' },
                { value: 'compact', label: 'Compact', testId: 'density-compact' },
              ]}
              onChange={(d) => {
                pickDensity(d);
                setDensity(d);
              }}
            />
          }
        />
        <Setting
          id="set-motion"
          title="Less movement"
          subtitle="Follows your computer: turn animations off there, and Nightport keeps still too"
          trailing={<Tag tone={still ? 'ok' : 'neutral'}>{still ? 'On' : 'Off'}</Tag>}
        />
      </Card>
    </div>
  );
}
