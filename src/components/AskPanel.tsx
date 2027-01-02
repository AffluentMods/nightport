import { useEffect, useState } from 'react';
import type { ProviderId } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { withReadiness } from '../aiReady';
import { Icon, MODEL_NAMES } from './Icon';
import { useDraft } from './useDraft';
import { Select } from './Select';

const NAMES: Record<ProviderId, string> = MODEL_NAMES;

interface Props {
  chatId: number;
  chatProvider: ProviderId;
  onError(message: string): void;
  onClose(): void;
}

/** Ask another model to review this chat's diff, or answer a question about it, once. */
export function AskPanel({ chatId, chatProvider, onError, onClose }: Props) {
  // Only the AIs that can answer now: ones that aren't set up would only give an error.
  const [ready, setReady] = useState<ProviderId[] | null>(null);
  useEffect(() => {
    let live = true;
    void unwrap(api.providers.status())
      .then((all) => live && setReady(all.filter((s) => s.ok && !s.unused).map((s) => s.id)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const possible = (Object.keys(NAMES) as ProviderId[]).filter((p) => p !== chatProvider && p !== 'api');
  const set = possible.filter((p) => ready?.includes(p));
  const others = set.length ? set : possible;
  const [picked, setProvider] = useState<ProviderId | null>(null);
  const provider = picked && others.includes(picked) ? picked : others[0]!;
  const [mode, setMode] = useState<'review' | 'ask'>('review');
  const [question, setQuestion] = useDraft(`nightport:draft:ask:${chatId}`);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    try {
      await unwrap(api.providers.ask({ chatId, provider, mode, question: mode === 'ask' ? question : undefined }));
      setQuestion('');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="ask-panel" data-testid="ask-panel">
      <Icon name="opinion" />
      <Select
        value={mode}
        onChange={(e) => setMode(e.target.value as 'review' | 'ask')}
        data-testid="ask-mode"
        aria-label="What to ask"
      >
        <option value="review">Review the changes</option>
        <option value="ask">Ask a question</option>
      </Select>
      <span className="muted">with</span>
      <Select
        value={provider}
        onChange={(e) => setProvider(e.target.value as ProviderId)}
        data-testid="ask-provider"
        aria-label="Which model"
      >
        {others.map((p) => (
          <option key={p} value={p}>
            {withReadiness(NAMES[p], ready ? ready.includes(p) : undefined)}
          </option>
        ))}
      </Select>
      {mode === 'ask' && (
        <input
          className="text-input ask-question"
          value={question}
          maxLength={4000}
          placeholder="Your question"
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void run();
          }}
          data-testid="ask-question"
        />
      )}
      <button
        type="button"
        onClick={() => void run()}
        disabled={running || (mode === 'ask' && !question.trim())}
        data-testid="ask-run"
      >
        {running ? 'Waiting...' : 'Ask'}
      </button>
      <span className="spacer" />
      <button type="button" className="ghost small" onClick={onClose}>
        <Icon name="x" size={14} />
        Close
      </button>
      <span className="small-label">
        It reads this chat and its diff, answers once, and its answer stays here until you send it on.
      </span>
    </div>
  );
}
