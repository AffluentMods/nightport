// The three views of the Brain, as one set of tabs at the start of each view's top bar, so Core,
// Map and Cards all start the same way.
export type BrainMode = 'core' | 'graph' | 'cards';

const TABS: { mode: BrainMode; label: string; word: string }[] = [
  { mode: 'core', label: 'Core', word: 'core' },
  { mode: 'graph', label: 'Map', word: 'map' },
  { mode: 'cards', label: 'Cards', word: 'cards' },
];

export function BrainTabs({
  current,
  onPick,
  testIdPrefix,
}: {
  current: BrainMode;
  /** Opens another view; a view this host doesn't offer is left out. */
  onPick: Partial<Record<BrainMode, () => void>>;
  /** Keeps each view's own test ids: "core-show-map", "cards-show-core", "graph-cards" and so on. */
  testIdPrefix: 'core' | 'cards' | 'graph';
}) {
  const testId = (t: (typeof TABS)[number]) =>
    testIdPrefix === 'graph' ? `graph-${t.mode === 'core' ? 'core' : t.word}` : `${testIdPrefix}-show-${t.word}`;
  return (
    <div className="core-tabs" role="tablist" aria-label="View">
      {TABS.filter((t) => t.mode === current || onPick[t.mode]).map((t) =>
        t.mode === current ? (
          <button key={t.mode} type="button" role="tab" aria-selected="true" className="on">
            {t.label}
          </button>
        ) : (
          <button
            key={t.mode}
            type="button"
            role="tab"
            aria-selected="false"
            onClick={onPick[t.mode]}
            data-testid={testId(t)}
          >
            {t.label}
          </button>
        ),
      )}
    </div>
  );
}
