import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatTrouble } from '../../electron/shared/types';
import { dayAndTime } from '../../electron/shared/schedule-words';
import { PROGRAMS, blockedBy, checkReadiness, isReady, openInstallPage, useReadiness, type Who } from '../aiReady';
import type { Answerer } from '../answerers';
import { api, unwrap } from '../api';
import { ModelIcon } from './Icon';
import { PlanUsedUpDialog } from './chat20/ChatPopups';
import { aiDisplayName, answererDisplayName } from './chat20/aiPermissions';
import './trouble.css';

/** "today at 5:48 PM", "on Tue, Dec 29 at 9:00 AM": the time inside a sentence. */
const when = (t: number): string => {
  const said = dayAndTime(t);
  return /^(Today|Tomorrow|Yesterday) /.test(said) ? said[0]!.toLowerCase() + said.slice(1) : `on ${said}`;
};

// Under a turn that ended badly: what is wrong in one line, and the ways on. A plan that is used up says when it
// is back; the chat can wait for that by itself, or go on now with another AI. An AI that isn't installed or signed
// in can't be tried again until it is: the card says what to do instead. Anything else can be tried again.
export function TroubleCard({
  chatId,
  lastId,
  failure,
  planUsedUp,
  who,
  providerName,
  others,
  onRetry,
  onConnect,
  onGoOnWith,
  onError,
}: {
  chatId: number;
  /** The error this is about: a new one is looked at again. */
  lastId: number;
  /** What the error said. */
  failure: string;
  /** It says that the plan is used up: the card is the only place that says so, and is there at once. */
  planUsedUp: boolean;
  /** The AI and account that answers this chat. */
  who: Who;
  providerName: string;
  others: Answerer[];
  onRetry(): void;
  /** Opens setup; not there on the phone. */
  onConnect?(): void;
  /** Another AI takes over and gets my last message; false when I said no. */
  onGoOnWith(to: Answerer): void;
  onError(e: unknown): void;
}) {
  const [found, setFound] = useState<ChatTrouble | null>(null);
  /** When the plan is back was looked up, whatever came of it. */
  const [looked, setLooked] = useState(false);
  const [limitDialogOpen, setLimitDialogOpen] = useState(false);
  const readiness = useReadiness();
  const blocked = blockedBy(readiness, who, failure);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const load = useCallback(() => {
    // Reading a plan takes seconds: only the newest answer counts.
    const n = ++asked.current;
    unwrap(api.chats.trouble({ chatId }))
      .then((t) => n === asked.current && setFound(t))
      .catch(() => undefined)
      .finally(() => n === asked.current && setLooked(true));
  }, [chatId]);
  useEffect(() => {
    load();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'schedules') load();
    });
  }, [load, lastId]);
  // It failed just now, so what was known before may not hold; and I come back from installing or signing in.
  useEffect(() => checkReadiness(true), [lastId]);
  const stuck = blocked !== null;
  useEffect(() => {
    if (!stuck) return;
    const again = () => checkReadiness(true);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [stuck]);

  const trouble: ChatTrouble | null = found ?? (planUsedUp ? { kind: 'plan', backAt: null, goesOn: null } : null);
  if (!trouble) return null;
  const plan = trouble.kind === 'plan';
  // Every other AI that is installed and signed in is a valid way on.
  const readyOthers = others.filter((o) => isReady(readiness, o));
  const offers = readyOthers.slice(0, 2);
  const fix = plan ? null : blocked;
  const shownProvider = who.provider === 'api' ? providerName : aiDisplayName(who.provider);
  const program = PROGRAMS[who.provider]?.name ?? shownProvider;
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    void p
      .then(load)
      .catch(onError)
      .finally(() => setBusy(false));
  };
  return (
    <section
      className="trouble"
      aria-label="How to go on"
      data-testid="chat-trouble"
      data-mid={planUsedUp ? lastId : undefined}
    >
      <div className="trouble-words" role={plan ? 'alert' : undefined}>
        <strong>
          {plan
            ? `${shownProvider}'s plan is used up`
            : fix
              ? `${program} isn't ${fix.why === 'missing' ? 'installed' : 'signed in'}`
              : `${shownProvider} stopped before it finished`}
        </strong>
        <p>
          {fix
            ? `Nothing is lost. ${
                fix.why === 'missing'
                  ? `${shownProvider} answers through ${program} on this computer.`
                  : fix.sure
                    ? `${shownProvider} can answer once you sign in, in Settings, Your AIs.`
                    : 'The message above says how to sign in. Then try again.'
              } ${onConnect ? 'You can also connect another AI.' : 'Set it up in Nightport on your computer.'}`
            : !plan
              ? 'Nothing is lost. Try again sends your last message once more.'
              : trouble.goesOn
                ? `This chat goes on by itself ${when(trouble.goesOn.at)}. Nightport has to be open then.`
                : trouble.backAt !== null
                  ? `It is back ${when(trouble.backAt)}. Nothing is lost.`
                  : looked
                    ? `Nothing is lost. Nightport can't tell when it is back. ${shownProvider} said:`
                    : 'Nothing is lost. Looking up when it is back.'}
        </p>
        {plan && looked && !trouble.goesOn && trouble.backAt === null && (
          <p className="trouble-said" data-testid="trouble-said">
            {failure}
          </p>
        )}
      </div>
      <div className="trouble-ways">
        {fix && onConnect && (
          <button type="button" className="small" onClick={onConnect} data-testid="trouble-connect">
            Connect an AI
          </button>
        )}
        {fix?.why === 'missing' && onConnect && (
          <button
            type="button"
            className="secondary small"
            onClick={() => openInstallPage(who.provider)}
            data-testid="trouble-install"
          >
            Install {program}
          </button>
        )}
        {!plan && !(fix && fix.sure) && (
          <button
            type="button"
            className={fix ? 'secondary small' : 'small'}
            onClick={onRetry}
            data-testid="trouble-retry"
          >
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
        {plan && !trouble.goesOn && (trouble.backAt !== null || offers.length > 0) && (
          <button
            type="button"
            className="small"
            disabled={busy}
            onClick={() => setLimitDialogOpen(true)}
            data-testid="trouble-plan-choose"
          >
            Choose
          </button>
        )}
        {plan && !trouble.goesOn && trouble.backAt !== null && (
          <button
            type="button"
            className="secondary small"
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
            Go on with {answererDisplayName(o)}
          </button>
        ))}
      </div>
      {plan && limitDialogOpen && (
        <PlanUsedUpDialog
          providerName={aiDisplayName(who.provider)}
          backAt={trouble.backAt}
          fallbacks={readyOthers}
          onSwitchTo={(to) => onGoOnWith(to)}
          onWaitForPlan={() => act(unwrap(api.chats.waitForPlan({ chatId })))}
          onAlwaysPreference={(choice) => {
            void unwrap(api.settings.setWhenPlanEmpty({ value: choice === 'wait' ? 'wait' : 'ask' })).catch(
              () => undefined,
            );
          }}
          onClose={() => setLimitDialogOpen(false)}
        />
      )}
    </section>
  );
}
