// Two things to try under Websites: a page that gets narrower, and gray words on white.
import { useState } from 'react';
import { Button, Card } from '../../ui';
import './WebDemos.css';

export function WebDemos({
  has,
  onTopic,
  onRead,
}: {
  /** Whether Websites has this topic for the project. */
  has(topic: string): boolean;
  onTopic(topic: string): void;
  onRead(id: string): void;
}) {
  const [compact, setCompact] = useState(false);
  const topics = (
    [
      ['ui', 'UI'],
      ['accessibility', 'Accessibility'],
      ['testing', 'Testing'],
    ] as const
  ).filter(([t]) => has(t));
  return (
    <div className="gd-demos">
      <Card className="gd-demo">
        <div className="gd-stage" aria-hidden="true">
          <div className={compact ? 'gd-device is-compact' : 'gd-device'}>
            <div />
            <div />
            <div />
          </div>
        </div>
        <div className="gd-words">
          <h3>Design for smaller screens</h3>
          <p>
            {compact
              ? 'Stack the panels in reading order. Keep the main button within reach.'
              : 'Try a narrower window to see how two columns can fit a phone.'}
          </p>
          <div className="gd-acts">
            <Button size="sm" aria-pressed={compact} onClick={() => setCompact(!compact)} testId="knowledge-resize">
              Narrow preview
            </Button>
            {topics.map(([t, title]) => (
              <Button key={t} kind="quiet" size="sm" onClick={() => onTopic(t)}>
                {title}
              </Button>
            ))}
          </div>
        </div>
      </Card>
      <Contrast onRead={onRead} />
    </div>
  );
}

/** WCAG relative luminance for an opaque sRGB gray on white. */
function Contrast({ onRead }: { onRead(id: string): void }) {
  const [gray, setGray] = useState(118);
  const channel = gray / 255;
  const luminance = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  const ratio = 1.05 / (luminance + 0.05);
  const hex = '#' + gray.toString(16).padStart(2, '0').repeat(3);
  return (
    <Card className="gd-demo" testId="knowledge-contrast">
      <div className="gd-stage" aria-hidden="true">
        <div className="gd-swatch" style={{ color: hex }}>
          <strong>Aa</strong>
          <span>Read the fine print</span>
        </div>
      </div>
      <div className="gd-words">
        <h3>Try text contrast</h3>
        <label className="gd-tone">
          Gray on white
          <input
            type="range"
            min="0"
            max="255"
            value={gray}
            aria-valuetext={hex}
            onChange={(e) => setGray(e.currentTarget.valueAsNumber)}
          />
          <code>{hex}</code>
        </label>
        <p>
          <output>
            {ratio.toFixed(3)}:1 &middot; {ratio >= 4.5 ? 'Meets' : 'Below'} WCAG AA for normal text
          </output>
        </p>
        <div className="gd-acts">
          <Button
            kind="quiet"
            size="sm"
            data-guide="web/color/steps-by-contrast"
            onClick={() => onRead('web/color/steps-by-contrast')}
          >
            Build a color scale
          </Button>
          <Button
            kind="quiet"
            size="sm"
            data-guide="web/contrast/text-on-pictures-and-glass"
            onClick={() => onRead('web/contrast/text-on-pictures-and-glass')}
          >
            Text over images
          </Button>
        </div>
      </div>
    </Card>
  );
}
