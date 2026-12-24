// Settings, Appearance: the theme (a card for each, drawn in its own colors) and the density.
// Every theme passes the same contrast floors as the default (scripts/check-contrast.mjs).
import { useState } from 'react';
import { THEMES, savedDensity, savedTheme, setDensity, setTheme, type Density, type ThemeId } from '../theme';
import { Icon } from './Icon';
import { SettingRow, SettingsGroup } from './SettingsKit';

export function AppearanceSection() {
  const [theme, pickTheme] = useState<ThemeId>(savedTheme);
  const [density, pickDensity] = useState<Density>(savedDensity);
  return (
    <div className="pub-stack" data-testid="appearance-section">
      <SettingsGroup
        title="Theme"
        id="settings-appearance"
        description="Colors for every window on this computer. Each one keeps text as easy to read as the default."
        bare
      >
        <div className="theme-grid" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => {
            const on = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`theme-card${on ? ' on' : ''}`}
                onClick={() => {
                  pickTheme(t.id);
                  setTheme(t.id);
                }}
                data-testid={`theme-${t.id}`}
              >
                <span className="theme-swatch" style={{ background: t.page }} aria-hidden="true">
                  <span className="theme-swatch-side" style={{ background: t.chrome }}>
                    <span style={{ background: t.brand }} />
                    <span style={{ background: t.symbol }} />
                    <span style={{ background: t.symbol }} />
                  </span>
                  <span className="theme-swatch-main">
                    <span className="theme-swatch-card" style={{ background: t.raised }} />
                    <span className="theme-swatch-pill" style={{ background: t.brand }} />
                  </span>
                </span>
                <span className="theme-name">
                  {t.name}
                  {on && <Icon name="check" size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>
      <SettingsGroup title="Layout" description="How much fits on the screen.">
        <SettingRow
          label="Density"
          hint="Compact makes text and rows a little smaller, so more fits. Buttons stay just as easy to hit."
        >
          <div className="segmented" role="group" aria-label="Density">
            {(['comfortable', 'compact'] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={density === d}
                className={density === d ? 'on' : ''}
                onClick={() => {
                  pickDensity(d);
                  setDensity(d);
                }}
                data-testid={`density-${d}`}
              >
                {d === 'comfortable' ? 'Comfortable' : 'Compact'}
              </button>
            ))}
          </div>
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}
