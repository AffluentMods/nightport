import { useEffect, useState } from 'react';
import type { RemotePairing, RemoteStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { confirmDialog } from './ConfirmDialog';
import { LoadFailed } from './LoadFailed';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { useLoadingPhase } from './loadingPhase';
import { Select } from './Select';

/** Stand-ins for this PC's addresses while recording mode is on (documentation addresses, one each). */
const standInHost = (i: number) => `192.0.2.${10 + i}`;
const STAND_IN_PROXY = 'https://nightport.example.com';
const FIRST_PHONE_NAME = 'My phone';

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Phone access (electron/remote): a phone runs this same Nightport over a VPN, on the PC address I
 * pick (a LAN one when the VPN routes into the network, or the PC's Tailscale one). Off by default.
 * Pairing shows a QR code holding the phone's own key; each phone can be removed here, which cuts
 * it off at once. A phone can't change any of this itself.
 */
export function PhoneSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const statusPhase = useLoadingPhase(status === null && !failed);
  const [pairing, setPairing] = useState<RemotePairing | null>(null);
  const [name, setName] = useState(FIRST_PHONE_NAME);
  /** The https address being typed (null: not edited, show the saved one). */
  const [proxyText, setProxyText] = useState<string | null>(null);
  const r = useRedactor();
  // Shown only: the values picked, typed and saved stay the real ones.
  const host = (address: string) =>
    r.on ? standInHost(status?.addresses.findIndex((a) => a.address === address) ?? 0) : address;
  /** A sentence with the PC's own addresses in it ("http://10.0.0.5:8790"). */
  const hostText = (text: string) => (r.on ? text.replace(/\d{1,3}(?:\.\d{1,3}){3}/g, host) : text);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (isRemote) return;
    let live = true;
    const load = () =>
      void unwrap(api.remote.status())
        .then((s) => {
          if (!live) return;
          setStatus(s);
          setFailed(false);
        })
        .catch(() => live && setFailed(true));
    load();
    // Kept current while Settings is open: a phone connecting or leaving shows here.
    const timer = setInterval(load, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [again]);

  // The code is for one phone; once it has connected, it is closed.
  useEffect(() => {
    if (pairing && status?.devices.some((d) => d.id === pairing.device.id && d.lastSeen !== null)) setPairing(null);
  }, [pairing, status]);

  if (isRemote)
    return (
      <SettingsGroup
        title="Phone access"
        description="You're using Nightport from your phone. Pairing and removing phones is done on the PC."
      />
    );

  const setEnabled = (enabled: boolean) => {
    setStatus((s) => (s ? { ...s, enabled } : s));
    if (!enabled) setPairing(null);
    void unwrap(api.remote.setEnabled({ enabled })).then(setStatus).catch(report);
  };

  const remove = async (d: RemoteStatus['devices'][number]) => {
    const ok = await confirmDialog({
      title: `Remove "${r.name(d.name)}"?`,
      body: 'It is cut off at once. To use it again, pair it again with a new code.',
      confirm: 'Remove phone',
      danger: true,
    });
    if (!ok) return;
    void unwrap(api.remote.revoke({ id: d.id }))
      .then(setStatus)
      .catch(report);
  };

  return (
    <SettingsGroup
      title="A phone's browser"
      id="settings-phone-access"
      description="For a phone without the app: open Nightport in its browser, with everything the PC can do. Only a paired phone gets in, and Nightport has to be open on the PC."
    >
      {status && statusPhase === 'ready' ? (
        <>
          <SettingRow
            label="Open Nightport in a phone's browser"
            htmlFor="remote-enabled"
            hint="It listens on one address of this PC: its Tailscale address, or its LAN address if your VPN routes into your network."
          >
            <input
              id="remote-enabled"
              type="checkbox"
              role="switch"
              className="switch"
              checked={status.enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              data-testid="remote-enabled"
            />
          </SettingRow>
          {status.enabled && (
            <SettingRow
              label="Listen on"
              htmlFor="remote-listen"
              hint={
                <span data-testid="remote-address">
                  {status.address ? (
                    <>
                      Listening on <span className="mono">{hostText(status.address)}</span>
                      {status.proxy && (
                        <>
                          , phone opens <span className="mono">{r.on ? STAND_IN_PROXY : status.proxy}</span>
                        </>
                      )}
                    </>
                  ) : status.problem === null ? (
                    'Starting...'
                  ) : (
                    hostText(status.problem)
                  )}
                </span>
              }
            >
              <Select
                id="remote-listen"
                value={status.listen ?? ''}
                onChange={(e) =>
                  void unwrap(api.remote.setListen({ listen: e.target.value || null }))
                    .then(setStatus)
                    .catch(report)
                }
                data-testid="remote-listen"
              >
                <option value="">This PC's Tailscale address</option>
                {status.listen && !status.addresses.some((a) => a.address === status.listen) && (
                  <option value={status.listen}>{host(status.listen)} (gone)</option>
                )}
                {status.addresses.map((a) => (
                  <option key={a.address} value={a.address}>
                    {host(a.address)} ({r.name(a.name)})
                  </option>
                ))}
              </Select>
            </SettingRow>
          )}
          {status.enabled && (
            <SettingRow
              label="HTTPS address"
              htmlFor="remote-proxy"
              hint="Optional. If a reverse proxy serves Nightport over HTTPS, put its address here: new pairing codes use it, and Nightport accepts requests for that name."
            >
              <input
                id="remote-proxy"
                className={`text-input${(proxyText ?? status.proxy) ? ' recording-cover' : ''}`}
                value={proxyText ?? status.proxy ?? ''}
                placeholder={STAND_IN_PROXY}
                maxLength={300}
                onChange={(e) => setProxyText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={() => {
                  if (proxyText === null || proxyText.trim() === (status.proxy ?? '')) return setProxyText(null);
                  void unwrap(api.remote.setProxy({ proxy: proxyText.trim() || null }))
                    .then((s) => {
                      setStatus(s);
                      setProxyText(null);
                    })
                    .catch(report);
                }}
                data-testid="remote-proxy"
              />
            </SettingRow>
          )}
          {status.enabled &&
            !status.proxy &&
            status.listen &&
            !status.addresses.find((a) => a.address === status.listen)?.tailscale && (
              <SettingNote testId="remote-lan-note">
                Between your VPN's router and this PC the traffic is plain HTTP on your LAN, so pick a network only your
                own devices are on. Windows may ask once to let Nightport through its firewall: allow it on private
                networks.
              </SettingNote>
            )}

          {status.devices.length > 0 && (
            <div data-testid="remote-devices">
              {status.devices.map((d) => (
                <div key={d.id} data-testid={`remote-device-${d.id}`}>
                  <SettingRow
                    label={r.name(d.name)}
                    hint={
                      <span className="set-status">
                        <span
                          className={`status-dot ${d.connected ? 'ok' : 'off'}`}
                          aria-label={d.connected ? 'Connected' : 'Not connected'}
                        />
                        {d.connected
                          ? 'Connected now'
                          : d.lastSeen
                            ? `Last used ${when(d.lastSeen)}`
                            : 'Waiting for the phone to scan the code'}
                      </span>
                    }
                  >
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => void remove(d)}
                      data-testid={`remote-revoke-${d.id}`}
                    >
                      Remove
                    </button>
                  </SettingRow>
                </div>
              ))}
            </div>
          )}

          {status.enabled && status.address && !pairing && (
            <SettingRow label="Pair a phone" htmlFor="remote-phone-name" hint="Give it a name, then scan the code.">
              <input
                id="remote-phone-name"
                className={`text-input${name && name !== FIRST_PHONE_NAME ? ' recording-cover' : ''}`}
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                data-testid="remote-name"
              />
              <button
                type="button"
                disabled={!name.trim()}
                onClick={() =>
                  void unwrap(api.remote.pair({ name: name.trim() }))
                    .then((p) => {
                      setPairing(p);
                      return unwrap(api.remote.status()).then(setStatus);
                    })
                    .catch(report)
                }
                data-testid="remote-pair"
              >
                Show pairing code
              </button>
            </SettingRow>
          )}

          {pairing && (
            <div className="remote-qr set-qr" data-testid="remote-qr">
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(pairing.qrSvg)}`}
                alt="Pairing code for the phone"
                width={220}
                height={220}
                className="recording-cover"
              />
              <div>
                <p>
                  Scan this with {r.name(pairing.device.name)}'s camera, with Tailscale on. It works once, for 10
                  minutes.
                </p>
                <p className="muted small-label">
                  Then in Chrome, choose Add to Home screen to open Nightport like an app. The code holds the phone's
                  key, so don't share a screenshot of it.
                </p>
                <button type="button" className="secondary small" onClick={() => setPairing(null)}>
                  Hide code
                </button>
              </div>
            </div>
          )}
        </>
      ) : failed ? (
        <LoadFailed what="phone access" onRetry={() => setAgain((n) => n + 1)} />
      ) : statusPhase === 'loader' ? (
        <SettingNote>Loading…</SettingNote>
      ) : null}
    </SettingsGroup>
  );
}
