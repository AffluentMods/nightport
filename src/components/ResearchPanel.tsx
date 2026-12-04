import { useEffect, useState } from 'react';
import type { ResearchBrief } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon } from './Icon';

interface Props {
  chatId: number;
  onError(message: string): void;
  onClose(): void;
}

/**
 * Research happens in the Claude desktop app. This opens a new chat there (or claude.ai in the
 * browser) with the question and a short brief typed in; I press send there. The tag at the end
 * lets save_research bring the report back to this chat.
 */
export function ResearchPanel({ chatId, onError, onClose }: Props) {
  const [question, setQuestion] = useState('');
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [opened, setOpened] = useState<ResearchBrief['target'] | null>(null);

  // The preview follows the question, a moment after typing stops.
  useEffect(() => {
    setOpened(null);
    if (!question.trim()) {
      setBrief(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      unwrap(api.research.brief({ chatId, question }))
        .then((b) => live && setBrief(b))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [chatId, question]);

  const open = async () => {
    try {
      const b = await unwrap(api.research.open({ chatId, question }));
      setBrief(b);
      setOpened(b.target);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="ask-panel research-panel" data-testid="research-panel">
      <Icon name="search" />
      <input
        className="text-input ask-question"
        value={question}
        maxLength={2000}
        autoFocus
        placeholder="What should Claude research?"
        aria-label="Research question"
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && question.trim()) void open();
        }}
        data-testid="research-question"
      />
      <button type="button" onClick={() => void open()} disabled={!question.trim()} data-testid="research-open">
        <Icon name="external" size={14} />
        {brief?.target === 'browser' ? 'Open claude.ai' : 'Open in Claude'}
      </button>
      <span className="spacer" />
      <button type="button" className="ghost small" onClick={onClose}>
        <Icon name="x" size={14} />
        Close
      </button>
      {opened ? (
        <span className="small-label" data-testid="research-opened">
          Typed in. Press send in {opened === 'desktop' ? 'the Claude app' : 'claude.ai'}. When the report is done, its
          save_research tool brings it back here, under Research in Files.
        </span>
      ) : (
        <span className="small-label">
          {brief?.target === 'browser'
            ? "The Claude desktop app isn't installed, so this opens claude.ai in your browser. "
            : 'Opens a new chat in the Claude desktop app. '}
          Nothing is sent until you press send there.
        </span>
      )}
      {brief && (
        <details className="research-brief">
          <summary>What Claude gets</summary>
          <pre className="tool-io" data-testid="research-brief">
            {brief.text}
          </pre>
        </details>
      )}
    </div>
  );
}
