// Native <dialog> to distill a chat or text into a Rule card or Decision (ADR), or create a new card.
// Distilling generates a preview draft only; nothing is written to disk until the user clicks Save note.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { useSafeClose } from '../components/useSafeClose';
import { Markdown } from '../components/Markdown';
import { useRedactor } from '../recording';
import {
  CARD_CREATABLE_TYPES,
  CARD_STATUSES,
  CARD_STATUS_LABEL,
  CARD_TYPE_LABEL,
  CARD_TYPE_TOOLTIP,
  cardsApi,
  parseReviewCycleDays,
  pickInitialFolder,
  todayIsoDate,
  unwrapCards,
  validateIsoDate,
  type BrainCard,
  type CardCreatableType,
  type CardScopeOption,
  type CardStatus,
  type CardsApi,
} from './cardsApi';
import './cards.css';
import { Select } from '../components/Select';

export interface DistillDialogProps {
  /** Start in distill mode (generating a draft from chat or text) or blank card creation mode. */
  mode?: 'distill' | 'create';
  /** When opened from a chat, distill that chat's transcript. */
  chatId?: number;
  chatTitle?: string;
  /** Optional starting text to distill (e.g. from a note or selection). */
  initialText?: string;
  /** Available scopes from cards.list (playbooks + projects). */
  scopes: readonly CardScopeOption[];
  /** Known domains for autocomplete suggestions. */
  domains?: readonly string[];
  initialScope?: string;
  api?: CardsApi;
  onCreated(card: BrainCard): void;
  onClose(): void;
}

export function DistillDialog({
  mode = 'distill',
  chatId,
  chatTitle,
  initialText = '',
  scopes,
  domains = [],
  initialScope,
  api = cardsApi,
  onCreated,
  onClose,
}: DistillDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const idPrefix = useId();
  const rec = useRedactor();

  const [kind, setKind] = useState<'rule-card' | 'adr'>('rule-card');
  const [sourceText, setSourceText] = useState(initialText);
  const [distilling, setDistilling] = useState(false);
  const [hasDraft, setHasDraft] = useState(mode === 'create');

  const defaultScope = initialScope || scopes[0]?.scope || 'playbooks';
  const [scope, setScope] = useState(defaultScope);
  const [folders, setFolders] = useState<string[]>([]);
  const [folder, setFolder] = useState(mode === 'create' ? '' : '10-Rules');
  const [title, setTitle] = useState('');
  const [type, setType] = useState<CardCreatableType>(mode === 'create' ? 'note' : 'rule-card');
  const [domain, setDomain] = useState('');
  const [status, setStatus] = useState<CardStatus>('active');
  const [lastVerified, setLastVerified] = useState(() => todayIsoDate());
  const [reviewCycle, setReviewCycle] = useState('90');
  const [body, setBody] = useState('');
  const [bodyTab, setBodyTab] = useState<'edit' | 'preview'>('edit');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { tryClose, dialogProps } = useSafeClose(dialogRef, {
    losing:
      hasDraft && (title.trim() || body.trim())
        ? 'this note'
        : sourceText.trim() !== initialText.trim()
          ? 'what you wrote'
          : null,
    busy: saving || distilling,
    close: onClose,
  });

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  const loadFolders = useCallback(
    async (targetScope: string, suggested?: string | null) => {
      try {
        const list = await unwrapCards(api.folders({ scope: targetScope }));
        setFolders(list);
        setFolder((cur) => pickInitialFolder(list, suggested ?? (cur || undefined)));
      } catch {
        setFolders([]);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadFolders(scope);
  }, [scope, loadFolders]);

  const runDistill = useCallback(
    async (chosenKind: 'rule-card' | 'adr') => {
      if (chatId === undefined && !sourceText.trim()) {
        setError('Paste or write some notes to distill first.');
        return;
      }
      setDistilling(true);
      setError(null);
      try {
        const input =
          chatId !== undefined ? { chatId, kind: chosenKind } : { text: sourceText.trim(), kind: chosenKind };
        const draft = await unwrapCards(api.distill(input));
        setTitle(draft.title);
        setType(draft.type);
        setDomain(draft.domain);
        setBody(draft.body);
        setStatus('active');
        setLastVerified(todayIsoDate());
        setReviewCycle(chosenKind === 'rule-card' ? '90' : '');
        setHasDraft(true);
        await loadFolders(scope, draft.suggestedFolder);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setDistilling(false);
      }
    },
    [api, chatId, sourceText, scope, loadFolders],
  );

  // Auto-distill when opened directly from a chat or pre-filled text in distill mode.
  const autoRan = useRef(false);
  useEffect(() => {
    if (mode !== 'distill' || autoRan.current) return;
    if (chatId !== undefined || initialText.trim()) {
      autoRan.current = true;
      void runDistill('rule-card');
    }
  }, [mode, chatId, initialText, runDistill]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || distilling) return;
    setError(null);

    if (!title.trim()) {
      setError('Give the note a title before saving.');
      return;
    }
    const dateErr = validateIsoDate(lastVerified);
    if (dateErr) {
      setError(dateErr);
      return;
    }
    const cycle = parseReviewCycleDays(reviewCycle);
    if (cycle.error) {
      setError(cycle.error);
      return;
    }

    setSaving(true);
    try {
      const created = await unwrapCards(
        api.create({
          scope,
          folder: folder.trim(),
          title: title.trim(),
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
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const scopeChoices = scopes.length > 0 ? scopes : [{ scope: 'playbooks', name: 'Playbooks', count: 0 }];

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog bc-distill-dialog"
      aria-labelledby={`${idPrefix}-heading`}
      {...dialogProps}
      data-testid="distill-dialog"
    >
      <form className="modal-card bc-distill-card" onSubmit={(e) => void handleSave(e)}>
        <header className="modal-head">
          <div>
            <h2 id={`${idPrefix}-heading`}>{mode === 'create' ? 'New note' : 'Save what this chat learned'}</h2>
            <p className="muted bc-distill-why">
              {mode === 'create'
                ? 'A short note your chats can read later. It is one Markdown file in your Brain folder.'
                : "Turns this chat into a short note that your other chats read when they start, so you don't have to tell them the same thing again. Check it below; nothing is saved until you press Save note."}
            </p>
          </div>
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Close dialog"
            disabled={saving || distilling}
            onClick={tryClose}
            data-testid="distill-close"
          >
            <Icon name="x" size={16} />
          </button>
        </header>

        {mode === 'distill' && (
          <div className="bc-distill-source">
            <div className="bc-distill-kind-row">
              <div className="segmented" role="radiogroup" aria-label="Card kind">
                <button
                  type="button"
                  role="radio"
                  aria-checked={kind === 'rule-card'}
                  className={kind === 'rule-card' ? 'on' : ''}
                  disabled={distilling}
                  onClick={() => setKind('rule-card')}
                  data-testid="distill-kind-rule"
                >
                  A rule to follow
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={kind === 'adr'}
                  className={kind === 'adr' ? 'on' : ''}
                  disabled={distilling}
                  title="A choice that was made, and why"
                  onClick={() => setKind('adr')}
                  data-testid="distill-kind-adr"
                >
                  A decision we made
                </button>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={distilling || (chatId === undefined && !sourceText.trim())}
                onClick={() => void runDistill(kind)}
                data-testid="distill-generate-btn"
              >
                <Icon name="sparkle" size={14} />
                {distilling ? 'Writing it...' : hasDraft ? 'Write it again' : 'Write it'}
              </button>
            </div>

            {chatId !== undefined ? (
              <p className="muted bc-distill-chat-note">
                From the chat <strong>{rec.name(chatTitle) || `#${chatId}`}</strong>
              </p>
            ) : (
              <div className="bc-field">
                <label htmlFor={`${idPrefix}-source`}>Notes or text to distill</label>
                <textarea
                  id={`${idPrefix}-source`}
                  className="text-input"
                  rows={4}
                  value={sourceText}
                  onChange={(e) => setSourceText(e.target.value)}
                  placeholder="Paste discussion notes, findings, or a decision to distill into a card..."
                  data-testid="distill-source-input"
                />
              </div>
            )}
          </div>
        )}

        {distilling && (
          <div className="bc-state-box" data-testid="distill-loading">
            <p className="muted">Reading the chat and writing the note...</p>
          </div>
        )}

        {hasDraft && !distilling && (
          <div className="bc-distill-form" data-testid="distill-draft-form">
            <div className="bc-field bc-field-full">
              <label htmlFor={`${idPrefix}-title`}>Title</label>
              <input
                id={`${idPrefix}-title`}
                className="text-input"
                type="text"
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="What the note is about, in a few words"
                data-testid="distill-title"
              />
            </div>

            <div className="bc-field">
              <label htmlFor={`${idPrefix}-scope`}>Save to</label>
              <Select
                id={`${idPrefix}-scope`}
                className="text-input"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                data-testid="distill-scope"
              >
                {scopeChoices.map((s) => (
                  <option key={s.scope} value={s.scope}>
                    {s.scope === 'playbooks' ? 'Playbooks (every project)' : rec.name(s.name)}
                  </option>
                ))}
              </Select>
              <p className="muted bc-field-hint" data-testid="distill-scope-hint">
                {scope === 'playbooks'
                  ? 'Every chat in every project can read it.'
                  : `Only chats in ${rec.name(scopeChoices.find((x) => x.scope === scope)?.name ?? 'this project')} read it. Pick Playbooks for something that applies everywhere.`}
              </p>
            </div>

            <details className="bc-more" data-testid="distill-more">
              <summary>More options</summary>
              <div className="bc-props-grid">
                <div className="bc-field">
                  <label htmlFor={`${idPrefix}-folder`}>Folder</label>
                  {folders.length > 0 ? (
                    <Select
                      id={`${idPrefix}-folder`}
                      className="text-input"
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                      data-testid="distill-folder"
                    >
                      {!folders.includes(folder) && folder && <option value={folder}>{folder}</option>}
                      {folders.map((f) => (
                        <option key={f} value={f}>
                          {f || '(root folder)'}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <input
                      id={`${idPrefix}-folder`}
                      className="text-input"
                      type="text"
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                      placeholder="50-Decisions"
                      data-testid="distill-folder"
                    />
                  )}
                </div>

                <div className="bc-field">
                  <label htmlFor={`${idPrefix}-type`}>Type</label>
                  <Select
                    id={`${idPrefix}-type`}
                    className="text-input"
                    value={type}
                    onChange={(e) => setType(e.target.value as CardCreatableType)}
                    title={CARD_TYPE_TOOLTIP[type]}
                    data-testid="distill-type"
                  >
                    {CARD_CREATABLE_TYPES.map((t) => (
                      <option key={t} value={t} title={CARD_TYPE_TOOLTIP[t]}>
                        {CARD_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="bc-field">
                  <label htmlFor={`${idPrefix}-domain`}>Domain</label>
                  <input
                    id={`${idPrefix}-domain`}
                    className="text-input"
                    type="text"
                    list={`${idPrefix}-domains`}
                    value={domain}
                    maxLength={60}
                    placeholder="general"
                    onChange={(e) => setDomain(e.target.value)}
                    data-testid="distill-domain"
                  />
                  <datalist id={`${idPrefix}-domains`}>
                    {domains.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>

                <div className="bc-field">
                  <label htmlFor={`${idPrefix}-status`}>Status</label>
                  <Select
                    id={`${idPrefix}-status`}
                    className="text-input"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CardStatus)}
                    data-testid="distill-status"
                  >
                    {CARD_STATUSES.map((s) => (
                      <option key={s || 'none'} value={s}>
                        {CARD_STATUS_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="bc-field">
                  <label htmlFor={`${idPrefix}-cycle`}>Review cycle (days)</label>
                  <input
                    id={`${idPrefix}-cycle`}
                    className="text-input"
                    type="number"
                    min={1}
                    max={3650}
                    placeholder="None"
                    value={reviewCycle}
                    onChange={(e) => setReviewCycle(e.target.value)}
                    data-testid="distill-cycle"
                  />
                </div>

                <div className="bc-field bc-field-full">
                  <label htmlFor={`${idPrefix}-verified`}>Last checked</label>
                  <input
                    id={`${idPrefix}-verified`}
                    className="text-input mono"
                    type="date"
                    value={lastVerified}
                    onChange={(e) => setLastVerified(e.target.value)}
                    data-testid="distill-verified"
                  />
                </div>
              </div>
            </details>

            <div className="bc-editor-section">
              <div className="bc-editor-head">
                <label htmlFor={`${idPrefix}-body`} className="bc-section-label">
                  The note
                </label>
                <div className="segmented" role="tablist" aria-label="Draft body view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bodyTab === 'edit'}
                    className={bodyTab === 'edit' ? 'on' : ''}
                    onClick={() => setBodyTab('edit')}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bodyTab === 'preview'}
                    className={bodyTab === 'preview' ? 'on' : ''}
                    onClick={() => setBodyTab('preview')}
                  >
                    Preview
                  </button>
                </div>
              </div>

              {bodyTab === 'edit' ? (
                <textarea
                  id={`${idPrefix}-body`}
                  className="text-input bc-markdown-textarea"
                  rows={8}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Markdown content without front matter..."
                  data-testid="distill-body"
                />
              ) : (
                <div className="bc-markdown-preview">
                  {body.trim() ? <Markdown text={body} /> : <p className="muted">Nothing written yet.</p>}
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <p className="bc-error-text" role="alert" data-testid="distill-error">
            {error}
          </p>
        )}

        <footer className="modal-foot">
          <button type="button" className="secondary" disabled={saving || distilling} onClick={tryClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={saving || distilling || !hasDraft || !title.trim()}
            data-testid="distill-save-btn"
          >
            {saving ? 'Saving...' : 'Save note'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
