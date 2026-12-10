// Right-hand quick-edit drawer for a single Markdown card in the Brain.
// Edits the six front-matter properties plus the Markdown body (plain textarea with Markdown preview),
// writes back to disk on Save, opens in the user's external editor, and navigates links/backlinks.
import { useCallback, useEffect, useId, useState } from 'react';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import {
  CARD_STATUSES,
  CARD_STATUS_LABEL,
  CARD_TYPES,
  CARD_TYPE_LABEL,
  CARD_TYPE_TOOLTIP,
  cardsApi,
  formatVerifiedText,
  parseReviewCycleDays,
  todayIsoDate,
  unwrapCards,
  validateIsoDate,
  type BrainCard,
  type CardDetail,
  type CardStatus,
  type CardType,
  type CardsApi,
} from './cardsApi';
import './cards.css';

export interface CardDrawerProps {
  cardId: string;
  domains?: readonly string[];
  api?: CardsApi;
  onSelectCard(id: string): void;
  onSaved(card: BrainCard): void;
  onDistill?(detail: CardDetail): void;
  onClose(): void;
}

export function CardDrawer({
  cardId,
  domains = [],
  api = cardsApi,
  onSelectCard,
  onSaved,
  onDistill,
  onClose,
}: CardDrawerProps) {
  const fieldPrefix = useId();
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Editable draft fields
  const [type, setType] = useState<CardType>('note');
  const [domain, setDomain] = useState('');
  const [status, setStatus] = useState<CardStatus>('');
  const [lastVerified, setLastVerified] = useState('');
  const [reviewCycle, setReviewCycle] = useState('');
  const [body, setBody] = useState('');
  const [editorTab, setEditorTab] = useState<'edit' | 'preview'>('edit');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);

  const hydrate = useCallback((d: CardDetail) => {
    setDetail(d);
    setType(d.card.type);
    setDomain(d.card.domain);
    setStatus(d.card.status);
    setLastVerified(d.card.lastVerified ?? '');
    setReviewCycle(d.card.reviewCycleDays !== null ? String(d.card.reviewCycleDays) : '');
    setBody(d.body);
    setSaveError(null);
    setSavedBanner(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await unwrapCards(api.get({ id: cardId }));
      hydrate(res);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api, cardId, hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const dirty = Boolean(
    detail &&
      (type !== detail.card.type ||
        domain.trim() !== detail.card.domain ||
        status !== detail.card.status ||
        (lastVerified.trim() || null) !== detail.card.lastVerified ||
        (reviewCycle.trim() || null) !== (detail.card.reviewCycleDays !== null ? String(detail.card.reviewCycleDays) : null) ||
        body !== detail.body),
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || saving) return;
    setSaveError(null);
    setSavedBanner(false);

    const dateErr = validateIsoDate(lastVerified);
    if (dateErr) {
      setSaveError(dateErr);
      return;
    }
    const cycle = parseReviewCycleDays(reviewCycle);
    if (cycle.error) {
      setSaveError(cycle.error);
      return;
    }

    setSaving(true);
    try {
      const updated = await unwrapCards(
        api.save({
          id: detail.card.id,
          props: {
            type,
            domain: domain.trim(),
            status,
            lastVerified: lastVerified.trim() || null,
            reviewCycleDays: cycle.value,
          },
          body,
        }),
      );
      hydrate({ ...detail, card: updated, body });
      setSavedBanner(true);
      onSaved(updated);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenExternal = async () => {
    if (!detail) return;
    setSaveError(null);
    try {
      await unwrapCards(api.openExternal({ id: detail.card.id }));
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <aside className="bc-drawer" aria-label="Card details" data-testid="card-drawer">
      <header className="bc-drawer-head">
        <div className="bc-drawer-title-wrap">
          <h2 className="bc-drawer-title">{detail?.card.title ?? 'Loading card'}</h2>
          {detail && (
            <p className="bc-drawer-sub" title={detail.absPath}>
              <span>{detail.card.scopeName}</span>
              <span aria-hidden="true"> / </span>
              <span className="mono">{detail.card.path}</span>
            </p>
          )}
        </div>
        <div className="bc-drawer-head-actions">
          {detail && (
            <button
              type="button"
              className="secondary small"
              onClick={() => void handleOpenExternal()}
              data-testid="card-drawer-open-external"
            >
              <Icon name="external" size={13} />
              Open in my editor
            </button>
          )}
          {detail && onDistill && (
            <button
              type="button"
              className="secondary small"
              onClick={() => onDistill(detail)}
              data-testid="card-drawer-distill"
            >
              <Icon name="sparkle" size={13} />
              Distill card
            </button>
          )}
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Close card drawer"
            title="Close (Esc)"
            onClick={onClose}
            data-testid="card-drawer-close"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      </header>

      {loading && (
        <div className="bc-state-box" data-testid="card-drawer-loading">
          <p className="muted">Loading card from disk...</p>
        </div>
      )}

      {!loading && loadError && (
        <div className="bc-state-box" role="alert" data-testid="card-drawer-error">
          <p className="bc-error-text">{loadError}</p>
          <button type="button" className="secondary small" onClick={() => void load()}>
            Retry loading
          </button>
        </div>
      )}

      {!loading && detail && (
        <form className="bc-drawer-body" onSubmit={(e) => void handleSave(e)}>
          <div className="bc-props-grid" aria-label="Card properties">
            <div className="bc-field bc-field-full">
              <label htmlFor={`${fieldPrefix}-id`}>Card id</label>
              <input
                id={`${fieldPrefix}-id`}
                className="text-input mono"
                type="text"
                value={detail.card.id}
                readOnly
                data-testid="card-prop-id"
              />
            </div>

            <div className="bc-field">
              <label htmlFor={`${fieldPrefix}-type`}>Type</label>
              <select
                id={`${fieldPrefix}-type`}
                className="text-input"
                value={type}
                onChange={(e) => setType(e.target.value as CardType)}
                title={CARD_TYPE_TOOLTIP[type]}
                data-testid="card-prop-type"
              >
                {CARD_TYPES.map((t) => (
                  <option key={t} value={t} title={CARD_TYPE_TOOLTIP[t]}>
                    {CARD_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </div>

            <div className="bc-field">
              <label htmlFor={`${fieldPrefix}-status`}>Status</label>
              <select
                id={`${fieldPrefix}-status`}
                className="text-input"
                value={status}
                onChange={(e) => setStatus(e.target.value as CardStatus)}
                data-testid="card-prop-status"
              >
                {CARD_STATUSES.map((s) => (
                  <option key={s || 'none'} value={s}>
                    {CARD_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>

            <div className="bc-field">
              <label htmlFor={`${fieldPrefix}-domain`}>Domain</label>
              <input
                id={`${fieldPrefix}-domain`}
                className="text-input"
                type="text"
                list={`${fieldPrefix}-domains`}
                value={domain}
                maxLength={60}
                placeholder="general"
                onChange={(e) => setDomain(e.target.value)}
                data-testid="card-prop-domain"
              />
              <datalist id={`${fieldPrefix}-domains`}>
                {domains.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>

            <div className="bc-field">
              <label htmlFor={`${fieldPrefix}-cycle`}>Review cycle (days)</label>
              <input
                id={`${fieldPrefix}-cycle`}
                className="text-input"
                type="number"
                min={1}
                max={3650}
                step={1}
                placeholder="None"
                value={reviewCycle}
                onChange={(e) => setReviewCycle(e.target.value)}
                data-testid="card-prop-cycle"
              />
            </div>

            <div className="bc-field bc-field-full">
              <div className="bc-field-label-row">
                <label htmlFor={`${fieldPrefix}-verified`}>
                  Last checked ({formatVerifiedText(detail.card)})
                </label>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setLastVerified(todayIsoDate())}
                  data-testid="card-mark-checked-today"
                >
                  Mark checked today
                </button>
              </div>
              <input
                id={`${fieldPrefix}-verified`}
                className="text-input mono"
                type="date"
                value={lastVerified}
                onChange={(e) => setLastVerified(e.target.value)}
                data-testid="card-prop-verified"
              />
            </div>
          </div>

          <div className="bc-editor-section">
            <div className="bc-editor-head">
              <label htmlFor={`${fieldPrefix}-body`} className="bc-section-label">
                Markdown content
              </label>
              <div className="segmented" role="tablist" aria-label="Editor view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === 'edit'}
                  className={editorTab === 'edit' ? 'on' : ''}
                  onClick={() => setEditorTab('edit')}
                  data-testid="card-editor-tab-edit"
                >
                  Edit
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === 'preview'}
                  className={editorTab === 'preview' ? 'on' : ''}
                  onClick={() => setEditorTab('preview')}
                  data-testid="card-editor-tab-preview"
                >
                  Preview
                </button>
              </div>
            </div>

            {editorTab === 'edit' ? (
              <textarea
                id={`${fieldPrefix}-body`}
                className="text-input bc-markdown-textarea"
                rows={12}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write Markdown notes here..."
                data-testid="card-body-textarea"
              />
            ) : (
              <div className="bc-markdown-preview" data-testid="card-body-preview">
                {body.trim() ? <Markdown text={body} /> : <p className="muted">Nothing written yet.</p>}
              </div>
            )}
          </div>

          {saveError && (
            <p className="bc-error-text" role="alert" data-testid="card-drawer-save-error">
              {saveError}
            </p>
          )}
          {savedBanner && !dirty && (
            <p className="bc-ok-text" role="status" data-testid="card-drawer-saved">
              Saved to disk.
            </p>
          )}

          <div className="bc-drawer-actions">
            <button
              type="submit"
              className="primary"
              disabled={saving || !dirty}
              data-testid="card-drawer-save"
            >
              {saving ? 'Saving...' : 'Save card'}
            </button>
            {dirty && (
              <button
                type="button"
                className="secondary"
                disabled={saving}
                onClick={() => hydrate(detail)}
                data-testid="card-drawer-reset"
              >
                Discard changes
              </button>
            )}
          </div>

          <div className="bc-links-grid">
            <section className="bc-links-block" aria-label="Links from this card">
              <h3 className="bc-section-label">Links ({detail.links.length})</h3>
              {detail.links.length === 0 ? (
                <p className="muted bc-links-empty">No outgoing links.</p>
              ) : (
                <ul className="bc-link-list" data-testid="card-drawer-links">
                  {detail.links.map((l) => (
                    <li key={l.id}>
                      <button type="button" className="bc-link-btn" onClick={() => onSelectCard(l.id)}>
                        <Icon name="notes" size={13} />
                        <span>{l.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bc-links-block" aria-label="Backlinks to this card">
              <h3 className="bc-section-label">Backlinks ({detail.backlinks.length})</h3>
              {detail.backlinks.length === 0 ? (
                <p className="muted bc-links-empty">No cards link here yet.</p>
              ) : (
                <ul className="bc-link-list" data-testid="card-drawer-backlinks">
                  {detail.backlinks.map((b) => (
                    <li key={b.id}>
                      <button type="button" className="bc-link-btn" onClick={() => onSelectCard(b.id)}>
                        <Icon name="notes" size={13} />
                        <span>{b.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </form>
      )}
    </aside>
  );
}
