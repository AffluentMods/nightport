// Settings, Your phone: the eight letters to type when the camera won't do, and the question before such a phone is
// let in (docs/PAIRING.md). The letters are never shown while recording, never copied, and stop working when this
// page is left. Nothing here decides anything: it shows what electron/link/typed-pairing.ts says.
import { useRef } from 'react';
import type { TypedPairingView } from '../../../electron/shared/types';
import { useRedactor } from '../../recording';
import { Button, Dialog } from '../../ui';
import { Over } from '../parts';

/** One sign at a time, for a screen reader: "K, 7, Q", not a word. */
const spelled = (s: string) => [...s.replace(/\s/g, '')].join(', ');

const TEN = 'You have 10 phones connected. Remove one to add another.';
const WHY_NONE: Record<NonNullable<TypedPairingView['over']>, string> = {
  time: 'This code is too old now.',
  off: 'This code no longer works.',
  tries:
    'Five wrong tries, so the short code is off. If that was not you, somebody on this Wi-Fi is trying. Use the square code.',
  paused: 'Too many wrong tries. Typing a code is off for 10 minutes. The square code still works.',
  full: TEN,
};

/** What became of a phone that was not let in. */
export function endedWords(ended: NonNullable<TypedPairingView['ended']>, name: string): string | null {
  switch (ended.how) {
    case 'connected':
      return null;
    case 'no':
      return 'Not connected. Nothing was shared.';
    case 'phone-no':
      return 'The phone said the number is different. Nothing was connected. Try again at home or with the square code.';
    case 'no-answer':
      return `"${name}" wanted to connect, but nobody answered. It was not let in.`;
    case 'gone':
      return `The phone stopped. "${name}" was not let in.`;
    case 'full':
      return TEN;
  }
}

/** Under the square code: what to type, or why there is nothing to type now. */
export function TypedCode({
  view,
  host,
  busy,
  onNew,
}: {
  view: TypedPairingView;
  /** An address as it may be shown. */
  host(address: string): string;
  busy: boolean;
  onNew(): void;
}) {
  const r = useRedactor();
  if (!view.code)
    return view.over ? (
      <div className="sp-typed" data-testid="typed-over">
        <p className="sp-note" role="status">
          {WHY_NONE[view.over]}
        </p>
        {(view.over === 'tries' || view.over === 'time' || view.over === 'off') && (
          <Button size="sm" disabled={busy} onClick={onNew} testId="typed-new">
            Show a new code
          </Button>
        )}
      </div>
    ) : null;
  const [left, right] = view.code.split(' ');
  return (
    <div className="sp-typed" data-testid="typed-code">
      <span>Can&apos;t scan? Type this on the phone:</span>
      {r.on ? (
        <strong data-testid="typed-letters">Hidden while names are hidden</strong>
      ) : (
        <code className="sp-typed-letters" role="img" aria-label={spelled(view.code)} data-testid="typed-letters">
          <span>{left}</span> <span>{right}</span>
        </code>
      )}
      <p className="sp-note">Only type it into the Nightport app. Nobody will ever ask you for it.</p>
      {view.address && (
        <p className="sp-note" data-testid="typed-address">
          {view.home
            ? `If the phone asks for an address: ${host(view.address)}`
            : `A short code works on your home network only. On the phone, type this address too: ${host(view.address)}`}
        </p>
      )}
    </div>
  );
}

/** In front of everything: whether the phone that typed the code may come in. No has the focus, and Escape is no. */
export function LetItIn({
  ask,
  host,
  onAnswer,
}: {
  ask: NonNullable<TypedPairingView['ask']>;
  host(address: string): string;
  onAnswer(yes: boolean): void;
}) {
  const r = useRedactor();
  const no = useRef<HTMLButtonElement>(null);
  return (
    <Over>
      <Dialog
        title={ask.yes ? 'Now press Yes on your phone' : 'Let this phone in?'}
        subtitle={
          ask.yes ? 'It is asking about the same number.' : 'Say yes only if your phone shows this number right now.'
        }
        danger
        showClose={false}
        onClose={() => onAnswer(false)}
        testId="let-in"
        footer={
          <>
            <Button ref={no} data-cancel onClick={() => onAnswer(false)} testId="let-in-no">
              {ask.yes ? 'Cancel' : 'No'}
            </Button>
            {!ask.yes && (
              <Button
                kind="main"
                onClick={() => {
                  no.current?.focus();
                  onAnswer(true);
                }}
                testId="let-in-yes"
              >
                Yes, let it in
              </Button>
            )}
          </>
        }
      >
        <p className="sp-match" role="img" aria-label={spelled(ask.number)} data-testid="let-in-number">
          {ask.number.slice(0, 3)} {ask.number.slice(3)}
        </p>
        {!ask.yes && (
          <>
            <p className="sp-note" data-testid="let-in-who">
              It calls itself &quot;{r.name(ask.name)}&quot;. {ask.platform === 'ios' ? 'iPhone or iPad' : 'Android'},
              at {host(ask.address)}. It will be able to read your chats and send messages to them.
            </p>
            <p className="sp-note">A different number, or no phone in your hand? Press No.</p>
          </>
        )}
      </Dialog>
    </Over>
  );
}
