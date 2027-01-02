import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ArchivedText } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { useRedactor } from '../recording';
import { Icon, ModelTag, isModelId } from './Icon';
import { Markdown } from './Markdown';
import './search.css';

/** An archived chat to read, as it was: to know it again before I bring it back or delete it. */
export function ReadArchivedDialog({
  chat,
  focusMessageId,
  onRestored,
  onClose,
  onError,
}: {
  chat: { id: number; title: string; projectId: number };
  /** Opens at this message (a search found it); without one, at the end. */
  focusMessageId?: number;
  onRestored(projectId: number, chatId: number): void;
  onClose(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<ArchivedText | null>(null);

  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  useEffect(() => {
    let here = true;
    unwrap(api.chats.archivedText({ id: chat.id }))
      .then((t) => here && setText(t))
      .catch((e: unknown) => {
        if (!here) return;
        onError(e instanceof Error ? e.message : String(e));
        onClose();
      });
    return () => {
      here = false;
    };
  }, [chat.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!text || !body.current) return;
    const found = focusMessageId && body.current.querySelector(`[data-message="${focusMessageId}"]`);
    if (found) found.scrollIntoView({ block: 'center' });
    else body.current.scrollTop = body.current.scrollHeight;
  }, [text, focusMessageId]);

  const restore = () =>
    void unwrap(api.chats.restore({ id: chat.id }))
      .then(() => {
        onClose();
        onRestored(chat.projectId, chat.id);
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  return (
    <dialog
      ref={ref}
      className="modal-dialog read-archived"
      aria-label={`${r.name(chat.title)}, archived`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      data-testid="read-archived"
    >
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2>{r.name(chat.title)}</h2>
            <p className="muted">Archived. To write in it, bring it back.</p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="read-archived-body" ref={body} tabIndex={0} role="region" aria-label="Messages">
          {text && text.earlier > 0 && (
            <p className="muted">
              {text.earlier} earlier {text.earlier === 1 ? 'message is' : 'messages are'} not shown here.
            </p>
          )}
          {text?.messages.length === 0 && <p className="muted">No messages.</p>}
          {text?.messages.map((m) => (
            <article
              key={m.id}
              data-message={m.id}
              className={`read-archived-message ${m.id === focusMessageId ? 'is-found' : ''}`}
            >
              <header>
                {isModelId(m.author) ? (
                  <ModelTag provider={m.author} model={m.model} />
                ) : (
                  <strong>{m.author === 'affluent' ? 'You' : 'Nightport'}</strong>
                )}
                <span className="muted">{formatWhen(m.createdAt)}</span>
              </header>
              <Markdown text={r.text(m.text)} />
            </article>
          ))}
        </div>
        <div className="modal-foot">
          <button type="button" className="ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="primary" onClick={restore} data-testid="read-archived-restore">
            Bring it back
          </button>
        </div>
      </div>
    </dialog>
  );
}
