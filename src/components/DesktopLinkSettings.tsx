import { useEffect, useRef, useState } from 'react';
import type { LinkPairing, LinkStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { confirmDialog } from './ConfirmDialog';
import { LoadFailed } from './LoadFailed';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { useLoadingPhase } from './loadingPhase';
import { Select } from './Select';

/** What stands in for one of this PC's addresses while recording mode is on (a documentation address). */
const STAND_IN_HOST = '192.0.2.10';

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const formatCountdown = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

interface ActivePairing {
  data: LinkPairing;
  knownIds: Set<string>;
}

/**
 * Desktop link (docs/contracts.md, section 3): lets the Nightport phone app use chats on this PC
 * over the user's own network with pinned TLS and one-time 10-minute pairing codes. Off by default.
 */
export function DesktopLinkSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const statusPhase = useLoadingPhase(status === null && !failed);
  const [pairing, setPairing] = useState<ActivePairing | null>(null);
  const [busyPair, setBusyPair] = useState(false);
  const [pairedNotice, setPairedNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copiedField, setCopiedField] = useState<'link' | 'code' | 'fingerprint' | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const r = useRedactor();
  // Shown only: the select's values and what is copied stay the real ones.
  const host = (h: string) => (r.on ? STAND_IN_HOST : h);
  const hostList = (hs: string[]) => (r.on ? (hs.length ? STAND_IN_HOST : '') : hs.join(', '));

  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const [hasAccount, setHasAccount] = useState(false);
  useEffect(() => {
    if (isRemote) return;
    let live = true;
    void unwrap(api.account.status())
      .then((a) => live && setHasAccount(a.available))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isRemote) return;
    let live = true;
    const load = () =>
      void unwrap(api.link.status())
        .then((s) => {
          if (!live) return;
          setStatus(s);
          setFailed(false);
        })
        .catch(() => live && setFailed(true));
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [again]);

  // Tick the pairing countdown every second while a code is shown.
  useEffect(() => {
    if (!pairing) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  // Close the one-time pairing card as soon as the new phone appears in status.devices.
  useEffect(() => {
    if (!pairing || !status) return;
    const added = status.devices.find((d) => !pairing.knownIds.has(d.id));
    if (added) {
      setPairing(null);
      setPairedNotice(`${added.name} paired.`);
    }
  }, [pairing, status]);

  if (isRemote) {
    return (
      <div className="link-block" data-testid="desktop-link">
        <SettingsGroup
          title="Desktop link"
          id="desktop-link"
          description="You're using Nightport from your phone. Pairing and removing phones is done on the PC."
        />
      </div>
    );
  }

  const copyValue = (field: 'link' | 'code' | 'fingerprint', value: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedField(field);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedField(null), 1800);
      })
      .catch(() => report('Could not copy to clipboard.'));
  };

  const setEnabled = (enabled: boolean) => {
    setStatus((s) => (s ? { ...s, enabled } : s));
    if (!enabled) setPairing(null);
    setPairedNotice(null);
    void unwrap(api.link.setEnabled({ enabled }))
      .then(setStatus)
      .catch((e: unknown) => {
        report(e);
        void unwrap(api.link.status())
          .then(setStatus)
          .catch(() => undefined);
      });
  };

  const setListen = (listen: string | null) => {
    setPairing(null);
    void unwrap(api.link.setListen({ listen })).then(setStatus).catch(report);
  };

  const startPairing = () => {
    setBusyPair(true);
    setPairedNotice(null);
    const knownIds = new Set((status?.devices ?? []).map((d) => d.id));
    void unwrap(api.link.pair())
      .then((data) => {
        setPairing({ data, knownIds });
        setNow(Date.now());
      })
      .catch(report)
      .finally(() => setBusyPair(false));
  };

  const revoke = async (id: string, name: string) => {
    const ok = await confirmDialog({
      title: `Remove "${r.name(name)}"?`,
      body: 'It is cut off at once and its keys stop working. To use it again, pair it again with a new code.',
      confirm: 'Remove phone',
      danger: true,
    });
    if (!ok) return;
    setPairedNotice(null);
    void unwrap(api.link.revoke({ id })).then(setStatus).catch(report);
  };

  const remainingSec = pairing ? Math.max(0, Math.ceil((pairing.data.expiresAt - now) / 1000)) : 0;
  const expired = pairing !== null && remainingSec <= 0;

  return (
    <div className="link-block" data-testid="desktop-link">
      <SettingsGroup
        title="The Nightport phone app"
        id="desktop-link"
        description="The app on your phone uses your chats on this PC, over your own network (Desktop link). Turn it on, then pair the phone with the code shown here. Off by default."
      >
        {status && statusPhase === 'ready' ? (
          <>
            <SettingRow
              label="Let the Nightport phone app connect"
              hint="Each phone you pair keeps its own keys. Pair one below once this is on."
              htmlFor="link-enabled"
            >
              <input
                id="link-enabled"
                type="checkbox"
                role="switch"
                className="switch"
                checked={status.enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                data-testid="link-enabled"
              />
            </SettingRow>

            {status.enabled && (
              <SettingRow
                label="Listen on"
                htmlFor="link-listen"
                hint={
                  status.listen === 'all' ? (
                    <span data-testid="link-all-note">
                      Every network this PC is on, now and later (a VPN or hotspot you join too). Paired phones still
                      need their key, but pick one address if you can.
                    </span>
                  ) : undefined
                }
              >
                <Select
                  id="link-listen"
                  value={status.listen ?? ''}
                  onChange={(e) => setListen(e.target.value || null)}
                  data-testid="link-listen"
                >
                  <option value="">First LAN address (default)</option>
                  {status.listen &&
                    status.listen !== 'all' &&
                    !status.addresses.some((a) => a.address === status.listen) && (
                      <option value={status.listen}>{host(status.listen)} (gone)</option>
                    )}
                  {status.addresses.map((a) => (
                    <option key={a.address} value={a.address}>
                      {host(a.address)} ({a.name}
                      {a.tailscale ? ', Tailscale' : ''})
                    </option>
                  ))}
                  <option value="all">All networks</option>
                </Select>
              </SettingRow>
            )}

            {status.enabled && status.listening && (
              <p className="set-note" data-testid="link-status">
                <span className="status-dot ok" aria-label="Listening" />
                {status.host === '0.0.0.0' ? (
                  <>
                    Listening on all networks, port <span className="mono">{status.port}</span>
                    {status.hosts.length > 0 && (
                      <>
                        {' '}
                        (<span className="mono">{hostList(status.hosts)}</span>)
                      </>
                    )}
                  </>
                ) : (
                  <>
                    Listening on{' '}
                    <span className="mono">{`${host(status.hosts[0] ?? status.host ?? '')}:${status.port}`}</span>
                  </>
                )}
              </p>
            )}

            {status.enabled && !status.listening && !status.problem && (
              <p className="set-note muted" data-testid="link-status">
                <span className="status-dot off" aria-label="Starting" />
                Starting...
              </p>
            )}

            {status.problem && (
              <p className="set-note link-problem" role="alert" data-testid="link-problem">
                <span className="status-dot bad" aria-label="Problem" />
                {r.text(status.problem)}
              </p>
            )}

            {pairedNotice && (
              <p className="set-note link-notice" role="status" data-testid="link-paired-notice">
                <span className="status-dot ok" aria-hidden="true" />
                {r.on ? 'Phone paired.' : pairedNotice}
              </p>
            )}

            {status.devices.length > 0 && (
              <div data-testid="link-devices">
                {status.devices.map((d) => (
                  <div key={d.id} data-testid={`link-device-${d.id}`}>
                    <SettingRow
                      label={r.name(d.name)}
                      hint={d.lastSeen ? `Last used ${when(d.lastSeen)}` : `Paired ${when(d.created)}`}
                    >
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => void revoke(d.id, d.name)}
                        data-testid={`link-revoke-${d.id}`}
                      >
                        Remove
                      </button>
                    </SettingRow>
                    <SettingRow
                      label="May approve from outside my network"
                      hint="When this phone is away from home, whether it may say yes to a chat's request on this PC. It can always say no."
                      htmlFor={`link-approve-${d.id}`}
                    >
                      <input
                        id={`link-approve-${d.id}`}
                        type="checkbox"
                        role="switch"
                        className="switch"
                        checked={d.approveRemote}
                        onChange={(e) =>
                          void unwrap(api.link.setApproveRemote({ id: d.id, on: e.target.checked }))
                            .then(setStatus)
                            .catch(report)
                        }
                        data-testid={`link-approve-${d.id}`}
                      />
                    </SettingRow>
                  </div>
                ))}
              </div>
            )}

            {status.enabled && status.listening && !pairing && (
              <SettingRow label="Pair a phone" hint="Shows a code to scan with the Nightport phone app.">
                <button type="button" disabled={busyPair} onClick={startPairing} data-testid="link-pair">
                  {busyPair ? 'Creating code...' : 'Show pairing code'}
                </button>
              </SettingRow>
            )}

            {pairing && (
              <div className="link-qr set-qr" data-testid="link-qr">
                <div className="link-qr-top">
                  <img
                    src={pairing.data.qr}
                    alt="Desktop link pairing QR code"
                    width={184}
                    height={184}
                    className={expired ? 'recording-cover link-qr-expired' : 'recording-cover'}
                  />
                  <div className="link-qr-body">
                    {expired ? (
                      <p className="link-expired" data-testid="link-countdown">
                        Code expired. Generate a new code to pair.
                      </p>
                    ) : (
                      <>
                        <p>Scan this with the Nightport phone app. It works once.</p>
                        <p className="small-label link-countdown" data-testid="link-countdown">
                          Expires in {formatCountdown(remainingSec)}
                        </p>
                      </>
                    )}
                    <p className="muted small-label">
                      Can't scan it? Copy the link and paste it in the phone app, or type what is below there.
                    </p>
                    <div className="row-actions">
                      {!expired && (
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => copyValue('link', pairing.data.url)}
                          data-testid="link-copy-url"
                        >
                          {copiedField === 'link' ? 'Copied' : 'Copy link'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary small"
                        disabled={busyPair}
                        onClick={startPairing}
                        data-testid="link-pair-refresh"
                      >
                        New code
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => setPairing(null)}
                        data-testid="link-pair-close"
                      >
                        Hide code
                      </button>
                    </div>
                  </div>
                </div>

                <dl className="link-manual">
                  <dt>Address</dt>
                  <dd>
                    <code className="link-mono-value" data-testid="link-address">
                      {r.on
                        ? `${STAND_IN_HOST}:${pairing.data.port}`
                        : pairing.data.hosts.map((h) => `${h}:${pairing.data.port}`).join(', ')}
                    </code>
                  </dd>
                  <dt>Code</dt>
                  <dd className="link-manual-row">
                    <code className="link-mono-value recording-cover" data-testid="link-code">
                      {pairing.data.code}
                    </code>
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => copyValue('code', pairing.data.code)}
                      data-testid="link-copy-code"
                    >
                      {copiedField === 'code' ? 'Copied' : 'Copy'}
                    </button>
                  </dd>
                  <dt>Fingerprint</dt>
                  <dd className="link-manual-row">
                    <code className="link-mono-value recording-cover" data-testid="link-fingerprint">
                      {pairing.data.fingerprint}
                    </code>
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => copyValue('fingerprint', pairing.data.fingerprint)}
                      data-testid="link-copy-fingerprint"
                    >
                      {copiedField === 'fingerprint' ? 'Copied' : 'Copy'}
                    </button>
                  </dd>
                </dl>
              </div>
            )}
          </>
        ) : failed ? (
          <LoadFailed what="the phone link" onRetry={() => setAgain((n) => n + 1)} />
        ) : statusPhase === 'loader' ? (
          <SettingNote>Loading…</SettingNote>
        ) : null}
      </SettingsGroup>

      {/* A build with an account shows the real account and relay cards instead (AccountSettings). */}
      {!hasAccount && (
        <SettingsGroup
          title="Cloud remote sync"
          id="cloud-remote-sync"
          description="Reach this PC from the Nightport phone app away from home over an end-to-end encrypted relay. Optional: local Desktop link above stays free and works offline."
        >
          <div data-testid="cloud-sync-gate">
            <SettingRow
              label="Own-network Desktop link"
              hint="Wi-Fi and Tailscale pairing stay free with no account required."
            >
              <span className="pub-badge">Always free</span>
            </SettingRow>
            <SettingRow
              label="Away-from-home relay, end-to-end encrypted"
              hint="Zero chat content is stored on the relay. If the relay is unreachable, local Nightport and your own-network link keep working."
            >
              <button type="button" className="secondary small" disabled data-testid="cloud-sync-signin">
                Sign in (coming soon)
              </button>
            </SettingRow>
          </div>
        </SettingsGroup>
      )}
    </div>
  );
}
