import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatTrouble, ProviderId } from '../../electron/shared/types';
import { dayAndTime } from '../../electron/shared/schedule-words';
import type { Answerer } from '../answerers';
import { api, unwrap } from '../api';
import { ModelIcon } from './Icon';
import './trouble.css';

/** "today at 5:48 PM", "on Tue, Dec 29 at 9:00 AM": the time inside a sentence. */
const when = (t: number): string => {
  const said = dayAndTime(t);
  return /^(Today|Tomorrow|Yesterday) /.test(said) ? said[0]!.toLowerCase() + said.slice(1) : `on ${said}`;
};

// Under a turn that ended badly: what is wrong in one line, and the ways on. A plan that is used up says when it
// is back; the chat can wait for that by itself, or go on now with another AI. Anything else can be tried again.
export function TroubleCard({
  chatId,
  lastId,
  providerName,
  others,
  onRetry,
  onGoOnWith,
  onError,
}: {
  chatId: number;
  /** The error this is about: a new one is looked at again. */
  lastId: number;
  providerName: string;
  others: Answerer[];
  onRetry(): void;
  /** Another AI takes over and gets my last message; false when I said no. */
  onGoOnWith(to: Answerer): void;
  onError(e: unknown): void;
}) {
  const [trouble, setTrouble] = useState<ChatTrouble | null>(null);
  /** The AIs that can answer on this PC: one that isn't installed is no way on. */
  const [ready, setReady] = useState<Set<ProviderId> | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const load = useCallback(() => {
    // Reading a plan takes seconds: only the newest answer counts.
    const n = ++asked.current;
    unwrap(api.chats.trouble({ chatId }))
      .then((t) => n === asked.current && setTrouble(t))
      .catch(() => undefined);
  }, [chatId]);
  useEffect(() => {
    load();
    unwrap(api.providers.status())
      .then((all) => setReady(new Set(all.filter((s) => s.ok && !s.unused).map((s) => s.id))))
      .catch(() => setReady(new Set()));
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'schedules') load();
    });
  }, [load, lastId]);

  if (!trouble) return null;
  const plan = trouble.kind === 'plan';
  const offers = others.filter((o) => ready?.has(o.provider)).slice(0, 2);
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    void p
      .then(load)
      .catch(onError)
      .finally(() => setBusy(false));
  };
  return (
    <section className="trouble" aria-label="How to go on" data-testid="chat-trouble">
      <div className="trouble-words">
        <strong>{plan ? `${providerName}'s plan is used up` : `${providerName} stopped before it finished`}</strong>
        <p>
          {!plan
            ? 'Nothing is lost. Try again sends your last message once more.'
            : trouble.goesOn
              ? `This chat goes on by itself ${when(trouble.goesOn.at)}. Nightport has to be open then.`
              : trouble.backAt !== null
                ? `It is back ${when(trouble.backAt)}. Nothing is lost.`
                : `Nothing is lost. ${providerName} didn't say when it is back.`}
        </p>
      </div>
      <div className="trouble-ways">
        {!plan && (
          <button type="button" className="small" onClick={onRetry} data-testid="trouble-retry">
            Try again
          </button>
        )}
        {plan && trouble.goesOn && (
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() => act(unwrap(api.schedules.stopReminder({ id: trouble.goesOn!.id })))}
            data-testid="trouble-dont-wait"
          >
            Don't go on by itself
          </button>
        )}
        {plan && !trouble.goesOn && trouble.backAt !== null && (
          <button
            type="button"
            className="small"
            disabled={busy}
            onClick={() => act(unwrap(api.chats.waitForPlan({ chatId })))}
            data-testid="trouble-wait"
          >
            Go on when it is back
          </button>
        )}
        {offers.map((o) => (
          <button
            key={o.key}
            type="button"
            className="secondary small"
            onClick={() => onGoOnWith(o)}
            data-testid={`trouble-to-${o.key}`}
          >
            <ModelIcon provider={o.provider} size={14} account={o.claudeAccount} />
            Go on with {o.name}
          </button>
        ))}
      </div>
    </section>
  );
}
