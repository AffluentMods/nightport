// The Nightport account and the phone app away from home (electron/account/account.ts, the relay in
// electron/link). Shown only in builds that have an account; everything else in Nightport works
// without one.
import { useCallback, useEffect, useState } from 'react';
import type { AccountStatus, RelayView } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';

const RELAY_STATE: Record<RelayView['state'], string> = {
  off: 'Off',
  connecting: 'Connecting',
  online: 'On',
  waiting: 'Waiting to reconnect',
  stopped: 'Stopped',
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

export function AccountSettings({ onError }: { onError(message: string): void }) {
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [relay, setRelay] = useState<RelayView | null>(null);
  const [busy, setBusy] = useState(false);

  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const load = useCallback(async () => {
    const [a, r] = await Promise.all([unwrap(api.account.status()), unwrap(api.link.relay())]);
    setAccount(a);
    setRelay(r);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  // While the relay is on, how it is changes by itself (connecting, a phone joining): read it again.
  useEffect(() => {
    if (!relay?.on) return;
    const t = window.setInterval(
      () =>
        void unwrap(api.link.relay())
          .then(setRelay)
          .catch(() => undefined),
      3000,
    );
    return () => window.clearInterval(t);
  }, [relay?.on]);

  if (!account?.available) return null;

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
      await load().catch(() => undefined);
    }
  };

  const signIn = () => {
    // The sign-in waits for the browser; the card shows it waiting meanwhile.
    setAccount({ ...account, signingIn: true, problem: null });
    void act(() => unwrap(api.account.signIn()));
  };

  return (
    <>
      <SettingsGroup
        title="Nightport account"
        description="Sign in to use the phone app away from home. Everything else in Nightport works without an account."
        testId="account-settings"
      >
        {!account.signedIn ? (
          <SettingRow
            label={account.signingIn ? 'Finish signing in in your browser' : 'Not signed in'}
            hint={
              account.signingIn
                ? 'A page opened in your browser. Sign in there with Google or Apple, then come back.'
                : 'Sign in with Google or Apple, in your browser.'
            }
          >
            {account.signingIn ? (
              <button
                type="button"
                className="ghost"
                onClick={() => void act(() => unwrap(api.account.cancelSignIn()))}
                data-testid="account-cancel"
              >
                Cancel sign-in
              </button>
            ) : (
              <button type="button" className="primary" disabled={busy} onClick={signIn} data-testid="account-sign-in">
                Sign in
              </button>
            )}
          </SettingRow>
        ) : (
          <>
            <SettingRow
              label="Plan"
              hint={
                account.pro
                  ? account.proUntil
                    ? `Pro, until ${day(account.proUntil)}.`
                    : 'Pro, yours for good.'
                  : 'Free. Pro, paid once, adds the phone app away from home.'
              }
              testId="account-plan"
            >
              {account.canUpgrade && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void act(() => unwrap(api.account.upgrade()))}
                  data-testid="account-upgrade"
                >
                  Get Pro
                </button>
              )}
            </SettingRow>
            <SettingRow label="Signed in" hint="Signing out stops the phone app away from home on this PC.">
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => void act(() => unwrap(api.account.signOut()))}
                data-testid="account-sign-out"
              >
                Sign out
              </button>
            </SettingRow>
          </>
        )}
        {account.problem && (
          <SettingNote tone="bad" testId="account-problem">
            {account.problem}
          </SettingNote>
        )}
      </SettingsGroup>

      {relay?.available && account.signedIn && (
        <SettingsGroup
          title="Phone app away from home"
          description="Your phone reaches this PC through Nightport's relay when it isn't on your network. What goes through it is end-to-end encrypted: the relay can't read it."
          testId="relay-settings"
        >
          <SettingRow
            label="Use the relay"
            hint={account.pro ? `Status: ${RELAY_STATE[relay.state]}.` : 'Needs Nightport Pro.'}
            htmlFor="relay-on"
          >
            <input
              id="relay-on"
              type="checkbox"
              role="switch"
              className="switch"
              checked={relay.on}
              disabled={busy || (!account.pro && !relay.on)}
              onChange={(e) => {
                const on = e.target.checked;
                void act(async () => setRelay(await unwrap(api.link.setRelay({ on }))));
              }}
              data-testid="relay-on"
            />
          </SettingRow>
          {relay.on && relay.reason && <SettingNote testId="relay-reason">{relay.reason}</SettingNote>}
        </SettingsGroup>
      )}
    </>
  );
}
