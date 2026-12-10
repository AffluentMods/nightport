import { useEffect, useRef, useState } from 'react';
import type { LinkPairing, LinkStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { isRemote } from '../remote/bridge';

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
  const [pairing, setPairing] = useState<ActivePairing | null>(null);
  const [busyPair, setBusyPair] = useState(false);
  const [pairedNotice, setPairedNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copiedField, setCopiedField] = useState<'code' | 'fingerprint' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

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
        .then((s) => live && setStatus(s))
        .catch(() => undefined);
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);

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

  const copyValue = (field: 'code' | 'fingerprint', value: string) => {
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

  const revoke = (id: string) => {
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
        {status ? (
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
                <select
                  id="link-listen"
                  value={status.listen ?? ''}
                  onChange={(e) => setListen(e.target.value || null)}
                  data-testid="link-listen"
                >
                  <option value="">First LAN address (default)</option>
                  {status.listen &&
                    status.listen !== 'all' &&
                    !status.addresses.some((a) => a.address === status.listen) && (
                      <option value={status.listen}>{status.listen} (gone)</option>
                    )}
                  {status.addresses.map((a) => (
                    <option key={a.address} value={a.address}>
                      {a.address} ({a.name}
                      {a.tailscale ? ', Tailscale' : ''})
                    </option>
                  ))}
                  <option value="all">All networks</option>
                </select>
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
                        (<span className="mono">{status.hosts.join(', ')}</span>)
                      </>
                    )}
                  </>
                ) : (
                  <>
                    Listening on{' '}
                    <span className="mono">{`${status.hosts[0] ?? status.host ?? ''}:${status.port}`}</span>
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
                {status.problem}
              </p>
            )}

            {pairedNotice && (
              <p className="set-note link-notice" role="status" data-testid="link-paired-notice">
                <span className="status-dot ok" aria-hidden="true" />
                {pairedNotice}
              </p>
            )}

            {status.devices.length > 0 && (
              <div data-testid="link-devices">
                {status.devices.map((d) => (
                  <div key={d.id} data-testid={`link-device-${d.id}`}>
                    <SettingRow
                      label={d.name}
                      hint={d.lastSeen ? `Last used ${when(d.lastSeen)}` : `Paired ${when(d.created)}`}
                    >
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => revoke(d.id)}
                        data-testid={`link-revoke-${d.id}`}
                      >
                        Remove
                      </button>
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
                    className={expired ? 'link-qr-expired' : undefined}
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
                    <p className="muted small-label">Or enter these details by hand on your phone:</p>
                    <div className="row-actions">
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
                      {pairing.data.hosts.map((h) => `${h}:${pairing.data.port}`).join(', ')}
                    </code>
                  </dd>
                  <dt>Code</dt>
                  <dd className="link-manual-row">
                    <code className="link-mono-value" data-testid="link-code">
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
                    <code className="link-mono-value" data-testid="link-fingerprint">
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
        ) : (
          <SettingNote>Loading...</SettingNote>
        )}
      </SettingsGroup>
    </div>
  );
}
