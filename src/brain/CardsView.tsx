// Brain Cards view: Table and Cards (thumbnail grid) browser over indexed plain Markdown files.
// Includes three built-in presets ("Needs re-checking", "Decisions", "Assets"), project + playbooks
// scope picker, filters & sort, right-hand quick-edit CardDrawer, and DistillDialog.
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { CardDrawer } from './CardDrawer';
import { DistillDialog } from './DistillDialog';
import { ScopePill } from './ScopePill';
import {
  CARD_SORT_LABEL,
  CARD_STATUSES,
  CARD_STATUS_LABEL,
  CARD_TYPES,
  CARD_TYPE_LABEL,
  CARD_TYPE_TOOLTIP,
  cardsApi,
  formatVerifiedText,
  isSafeCoverUrl,
  unwrapCards,
  type BrainCard,
  type CardDetail,
  type CardPreset,
  type CardScopeOption,
  type CardSort,
  type CardStatus,
  type CardType,
  type CardsApi,
} from './cardsApi';
import './cards.css';

export { ScopePill };

type PresetTab = 'all' | CardPreset;
type ViewMode = 'table' | 'grid';

const PRESET_TABS: readonly { id: PresetTab; label: string; title?: string }[] = [
  { id: 'all', label: 'All cards' },
  { id: 'stale', label: 'Needs re-checking', title: 'Cards past their review cycle or missing a verification date' },
  { id: 'adrs', label: 'Decisions', title: 'Architecture decision records (ADRs) across projects' },
  { id: 'assets', label: 'Assets', title: 'Cards with cover thumbnails' },
];

export interface CardsViewProps {
  api?: CardsApi;
  /** Controlled or initial scope slug ('playbooks', project slug, or '' for all). */
  initialScope?: string;
  initialIncludePlaybooks?: boolean;
  onScopeChange?(scope: string | null, scopeName: string, includePlaybooks: boolean): void;
}

export function CardsView({
  api = cardsApi,
  initialScope = '',
  initialIncludePlaybooks = true,
  onScopeChange,
}: CardsViewProps) {
  const idPrefix = useId();
  const [preset, setPreset] = useState<PresetTab>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [scope, setScope] = useState<string>(initialScope);
  const [includePlaybooks, setIncludePlaybooks] = useState<boolean>(initialIncludePlaybooks);
  const [typeFilter, setTypeFilter] = useState<CardType | ''>('');
  const [statusFilter, setStatusFilter] = useState<CardStatus | 'all'>('all');
  const [domainFilter, setDomainFilter] = useState<string>('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<CardSort>('updated');

  const [cards, setCards] = useState<BrainCard[]>([]);
  const [total, setTotal] = useState(0);
  const [scopes, setScopes] = useState<CardScopeOption[]>([]);
  const [domains, setDomains] = useState<string[]>([]);
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogState, setDialogState] = useState<
    null | { mode: 'distill' | 'create'; initialText?: string }
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await unwrapCards(
        api.list({
          scope: scope || undefined,
          includePlaybooks: scope && scope !== 'playbooks' ? includePlaybooks : undefined,
          preset: preset === 'all' ? undefined : preset,
          type: typeFilter || undefined,
          status: statusFilter === 'all' ? undefined : statusFilter,
          domain: domainFilter || undefined,
          query: query.trim() || undefined,
          sort,
          limit: 200,
        }),
      );
      setCards(res.cards);
      setTotal(res.total);
      setScopes(res.scopes);
      setDomains(res.domains);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api, scope, includePlaybooks, preset, typeFilter, statusFilter, domainFilter, query, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  // Notify parent (e.g. BrainView's ScopePill) whenever scope changes.
  useEffect(() => {
    if (!onScopeChange) return;
    const matched = scopes.find((s) => s.scope === scope);
    onScopeChange(scope || null, matched?.name ?? (scope === 'playbooks' ? 'Playbooks' : scope || 'All projects'), includePlaybooks);
  }, [scope, includePlaybooks, scopes, onScopeChange]);

  // Lazy-load cover thumbnails in Cards grid mode.
  useEffect(() => {
    if (viewMode !== 'grid') return;
    let active = true;
    for (const c of cards) {
      if (!c.hasCover || c.id in covers) continue;
      void unwrapCards(api.cover({ id: c.id }))
        .then((url) => {
          if (!active) return;
          setCovers((prev) => (c.id in prev ? prev : { ...prev, [c.id]: isSafeCoverUrl(url) ? url : null }));
        })
        .catch(() => {
          if (!active) return;
          setCovers((prev) => (c.id in prev ? prev : { ...prev, [c.id]: null }));
        });
    }
    return () => {
      active = false;
    };
  }, [api, cards, covers, viewMode]);

  const hasActiveFilters = Boolean(
    preset !== 'all' || typeFilter || statusFilter !== 'all' || domainFilter || query.trim() || scope,
  );

  const clearFilters = () => {
    setPreset('all');
    setScope('');
    setTypeFilter('');
    setStatusFilter('all');
    setDomainFilter('');
    setQuery('');
  };

  const handleCardSaved = (updated: BrainCard) => {
    setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    void load();
  };

  const handleCardCreated = (created: BrainCard) => {
    setSelectedId(created.id);
    void load();
  };

  const handleDistillFromDrawer = (detail: CardDetail) => {
    setDialogState({ mode: 'distill', initialText: `${detail.card.title}\n\n${detail.body}` });
  };

  const scopeProjects = useMemo(() => scopes.filter((s) => s.scope !== 'playbooks'), [scopes]);
  const playbooksScope = useMemo(() => scopes.find((s) => s.scope === 'playbooks') ?? null, [scopes]);

  return (
    <section className="bc-root" aria-label="Brain cards" data-testid="brain-cards-view">
      <header className="bc-topbar">
        <div className="segmented" role="tablist" aria-label="Card presets">
          {PRESET_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={preset === tab.id}
              className={preset === tab.id ? 'on' : ''}
              title={tab.title}
              onClick={() => setPreset(tab.id)}
              data-testid={`cards-preset-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="bc-topbar-right">
          <div className="segmented" role="group" aria-label="Layout mode">
            <button
              type="button"
              aria-pressed={viewMode === 'table'}
              className={viewMode === 'table' ? 'on' : ''}
              onClick={() => setViewMode('table')}
              data-testid="cards-mode-table"
            >
              <Icon name="list" size={14} />
              Table
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'grid'}
              className={viewMode === 'grid' ? 'on' : ''}
              onClick={() => setViewMode('grid')}
              data-testid="cards-mode-grid"
            >
              <Icon name="image" size={14} />
              Cards
            </button>
          </div>

          <button
            type="button"
            className="secondary small"
            onClick={() => setDialogState({ mode: 'distill' })}
            data-testid="cards-distill-btn"
          >
            <Icon name="sparkle" size={14} />
            Distill text
          </button>

          <button
            type="button"
            className="primary small"
            onClick={() => setDialogState({ mode: 'create' })}
            data-testid="cards-create-btn"
          >
            <Icon name="plus" size={14} />
            Create card
          </button>
        </div>
      </header>

      <div className="bc-filters" role="search" aria-label="Filter cards">
        <div className="bc-filter-group">
          <label htmlFor={`${idPrefix}-scope`} className="visually-hidden">
            Scope
          </label>
          <select
            id={`${idPrefix}-scope`}
            className="text-input"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            data-testid="cards-scope-select"
          >
            <option value="">All projects and playbooks</option>
            <option value="playbooks">
              Playbooks{playbooksScope ? ` (${playbooksScope.count})` : ''}
            </option>
            {scopeProjects.map((s) => (
              <option key={s.scope} value={s.scope}>
                {s.name} ({s.count})
              </option>
            ))}
          </select>

          {scope && scope !== 'playbooks' && (
            <label className="bc-checkbox-label">
              <input
                type="checkbox"
                checked={includePlaybooks}
                onChange={(e) => setIncludePlaybooks(e.target.checked)}
                data-testid="cards-include-playbooks"
              />
              <span>Include playbooks</span>
            </label>
          )}
        </div>

        <label htmlFor={`${idPrefix}-search`} className="visually-hidden">
          Search cards
        </label>
        <input
          id={`${idPrefix}-search`}
          type="search"
          className="text-input bc-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search titles, summaries, or paths..."
          data-testid="cards-search"
        />

        <label htmlFor={`${idPrefix}-type`} className="visually-hidden">
          Filter by type
        </label>
        <select
          id={`${idPrefix}-type`}
          className="text-input"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as CardType | '')}
          data-testid="cards-filter-type"
        >
          <option value="">All types</option>
          {CARD_TYPES.map((t) => (
            <option key={t} value={t} title={CARD_TYPE_TOOLTIP[t]}>
              {CARD_TYPE_LABEL[t]}
            </option>
          ))}
        </select>

        <label htmlFor={`${idPrefix}-status`} className="visually-hidden">
          Filter by status
        </label>
        <select
          id={`${idPrefix}-status`}
          className="text-input"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CardStatus | 'all')}
          data-testid="cards-filter-status"
        >
          <option value="all">All statuses</option>
          {CARD_STATUSES.map((s) => (
            <option key={s || 'none'} value={s}>
              {CARD_STATUS_LABEL[s]}
            </option>
          ))}
        </select>

        <label htmlFor={`${idPrefix}-domain`} className="visually-hidden">
          Filter by domain
        </label>
        <select
          id={`${idPrefix}-domain`}
          className="text-input"
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
          data-testid="cards-filter-domain"
        >
          <option value="">All domains</option>
          {domains.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <label htmlFor={`${idPrefix}-sort`} className="visually-hidden">
          Sort cards
        </label>
        <select
          id={`${idPrefix}-sort`}
          className="text-input"
          value={sort}
          onChange={(e) => setSort(e.target.value as CardSort)}
          data-testid="cards-sort"
        >
          {(Object.keys(CARD_SORT_LABEL) as CardSort[]).map((s) => (
            <option key={s} value={s}>
              Sort: {CARD_SORT_LABEL[s]}
            </option>
          ))}
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            className="ghost small"
            onClick={clearFilters}
            data-testid="cards-clear-filters"
          >
            Clear filters
          </button>
        )}
      </div>

      <div className={`bc-workspace ${selectedId ? 'has-drawer' : ''}`}>
        <div className="bc-content">
          {loading && (
            <div className="bc-state-box" data-testid="cards-loading">
              <p className="muted">Loading indexed cards...</p>
            </div>
          )}

          {!loading && error && (
            <div className="bc-state-box" role="alert" data-testid="cards-error">
              <p className="bc-error-text">{error}</p>
              <button type="button" className="secondary small" onClick={() => void load()}>
                Retry loading
              </button>
            </div>
          )}

          {!loading && !error && cards.length === 0 && (
            <div className="bc-empty-box" data-testid="cards-empty">
              <strong>{hasActiveFilters ? 'No cards match these filters' : 'No cards indexed yet'}</strong>
              <p className="muted">
                {hasActiveFilters
                  ? 'Clear a filter or broaden the scope to see more Markdown cards.'
                  : 'Create a new card or distill a chat into a reusable Rule card or Decision.'}
              </p>
              <div className="bc-empty-actions">
                {hasActiveFilters ? (
                  <button type="button" className="secondary" onClick={clearFilters}>
                    Clear filters
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setDialogState({ mode: 'distill' })}
                    >
                      Distill text
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => setDialogState({ mode: 'create' })}
                    >
                      Create card
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {!loading && !error && cards.length > 0 && (
            <>
              <div className="bc-count-bar muted" data-testid="cards-count">
                Showing {cards.length} of {total} {total === 1 ? 'card' : 'cards'}
              </div>

              {viewMode === 'table' ? (
                <div className="bc-table-wrap">
                  <table className="bc-table" data-testid="cards-table">
                    <thead>
                      <tr>
                        <th scope="col">Card</th>
                        <th scope="col">Type</th>
                        <th scope="col">Domain</th>
                        <th scope="col">Status</th>
                        <th scope="col">Last checked</th>
                        <th scope="col">Scope</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cards.map((c) => {
                        const selected = selectedId === c.id;
                        return (
                          <tr
                            key={c.id}
                            className={`bc-row ${selected ? 'selected' : ''}`}
                            tabIndex={0}
                            aria-selected={selected}
                            onClick={() => setSelectedId(c.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedId(c.id);
                              }
                            }}
                            data-testid={`card-row-${c.id}`}
                          >
                            <td className="bc-cell-title">
                              <strong className="bc-card-title">{c.title}</strong>
                              {c.summary && <span className="bc-card-summary muted">{c.summary}</span>}
                            </td>
                            <td>
                              <span className="badge" title={CARD_TYPE_TOOLTIP[c.type]}>
                                {CARD_TYPE_LABEL[c.type]}
                              </span>
                            </td>
                            <td className="muted">{c.domain || 'General'}</td>
                            <td>
                              <span className={`badge ${c.stale || c.status === 'needs-review' ? 'bc-badge-warn' : ''}`}>
                                {CARD_STATUS_LABEL[c.status]}
                              </span>
                            </td>
                            <td>
                              <span className={c.stale ? 'bc-stale-text' : 'muted'}>
                                {formatVerifiedText(c)}
                              </span>
                            </td>
                            <td className="muted">{c.scopeName}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="bc-grid" data-testid="cards-grid">
                  {cards.map((c) => {
                    const selected = selectedId === c.id;
                    const coverUrl = covers[c.id];
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`bc-tile ${selected ? 'selected' : ''}`}
                        onClick={() => setSelectedId(c.id)}
                        data-testid={`card-tile-${c.id}`}
                      >
                        {c.hasCover && (
                          <div className="bc-tile-cover">
                            {coverUrl ? (
                              <img src={coverUrl} alt="" />
                            ) : (
                              <span className="muted">Cover preview</span>
                            )}
                          </div>
                        )}
                        <div className="bc-tile-body">
                          <div className="bc-tile-badges">
                            <span className="badge" title={CARD_TYPE_TOOLTIP[c.type]}>
                              {CARD_TYPE_LABEL[c.type]}
                            </span>
                            {c.status && (
                              <span className={`badge ${c.stale || c.status === 'needs-review' ? 'bc-badge-warn' : ''}`}>
                                {CARD_STATUS_LABEL[c.status]}
                              </span>
                            )}
                          </div>
                          <strong className="bc-tile-title">{c.title}</strong>
                          {c.summary && <p className="bc-tile-summary muted">{c.summary}</p>}
                          <div className="bc-tile-foot muted">
                            <span>{c.scopeName}</span>
                            <span className={c.stale ? 'bc-stale-text' : ''}>{formatVerifiedText(c)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {selectedId && (
          <CardDrawer
            cardId={selectedId}
            domains={domains}
            api={api}
            onSelectCard={setSelectedId}
            onSaved={handleCardSaved}
            onDistill={handleDistillFromDrawer}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>

      {dialogState && (
        <DistillDialog
          mode={dialogState.mode}
          initialText={dialogState.initialText}
          scopes={scopes}
          domains={domains}
          initialScope={scope || undefined}
          api={api}
          onCreated={handleCardCreated}
          onClose={() => setDialogState(null)}
        />
      )}
    </section>
  );
}
