import { useEffect, useState } from 'react';
import type { RemotePairing, RemoteStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Phone access (electron/remote): my phone runs this same Nightport over my VPN, on the PC address I
 * pick (a LAN one when the VPN routes into my network, or the PC's Tailscale one). Off by default.
 * Pairing shows a QR code holding the phone's own key; each phone can be removed here, which cuts
 * it off at once. A phone can't change any of this itself.
 */
export function PhoneSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [pairing, setPairing] = useState<RemotePairing | null>(null);
  const [name, setName] = useState('My phone');
  /** The https address being typed (null: not edited, show the saved one). */
  const [proxyText, setProxyText] = useState<string | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (isRemote) return;
    let live = true;
    const load = () =>
      void unwrap(api.remote.status())
        .then((s) => live && setStatus(s))
        .catch(() => undefined);
    load();
    // Kept current while Settings is open: a phone connecting or leaving shows here.
    const timer = setInterval(load, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  // The code is for one phone; once it has connected, it is closed.
  useEffect(() => {
    if (pairing && status?.devices.some((d) => d.id === pairing.device.id && d.lastSeen !== null)) setPairing(null);
  }, [pairing, status]);

  if (isRemote)
    return (
      <>
        <h2>Phone access</h2>
        <p className="muted">You're using Nightport from your phone. Pairing and removing phones is done on the PC.</p>
      </>
    );

  const setEnabled = (enabled: boolean) => {
    setStatus((s) => (s ? { ...s, enabled } : s));
    if (!enabled) setPairing(null);
    void unwrap(api.remote.setEnabled({ enabled })).then(setStatus).catch(report);
  };

  return (
    <>
      <h2>Phone access</h2>
      <p className="muted">
        Use Nightport from your phone, with everything the PC can do. It listens on one address of this PC, the one you
        pick: its LAN address if your VPN routes into your network, or its Tailscale address. Only a paired phone gets
        in. Nightport has to be open on the PC.
      </p>
      {status ? (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={status.enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              data-testid="remote-enabled"
            />
            Allow phone access
          </label>
          {status.enabled && (
            <div className="folder-row key-row">
              <label className="label" htmlFor="remote-listen">
                Listen on
              </label>
              <select
                id="remote-listen"
                className="text-input"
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
                  <option value={status.listen}>{status.listen} (gone)</option>
                )}
                {status.addresses.map((a) => (
                  <option key={a.address} value={a.address}>
                    {a.address} ({a.name})
                  </option>
                ))}
              </select>
            </div>
          )}
          {status.enabled && (
            <div className="folder-row key-row">
              <label className="label" htmlFor="remote-proxy">
                HTTPS address (optional)
              </label>
              <input
                id="remote-proxy"
                className="text-input"
                value={proxyText ?? status.proxy ?? ''}
                placeholder="https://nightport.example.com"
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
            </div>
          )}
          {status.enabled && (
            <p className="muted small-label">
              If a reverse proxy (your Traefik) serves Nightport over HTTPS, put its address here: new pairing codes use
              it, and Nightport accepts requests for that name.
            </p>
          )}
          {status.enabled &&
            !status.proxy &&
            status.listen &&
            !status.addresses.find((a) => a.address === status.listen)?.tailscale && (
              <p className="muted small-label" data-testid="remote-lan-note">
                Between your VPN's router and this PC the traffic is plain HTTP on your LAN, so pick a network only your
                own devices are on. Windows may ask once to let Nightport through its firewall: allow it on private
                networks.
              </p>
            )}
          {status.enabled && (
            <p className="small-label" data-testid="remote-address">
              {status.address ? (
                <>
                  Listening on <span className="mono">{status.address}</span>
                  {status.proxy && (
                    <>
                      , phone opens <span className="mono">{status.proxy}</span>
                    </>
                  )}
                </>
              ) : (
                <span className="muted">{status.problem ?? 'Starting...'}</span>
              )}
            </p>
          )}

          {status.devices.length > 0 && (
            <div className="panel">
              <table className="status-table" data-testid="remote-devices">
                <tbody>
                  {status.devices.map((d) => (
                    <tr key={d.id} data-testid={`remote-device-${d.id}`}>
                      <td className="status-name">{d.name}</td>
                      <td>
                        <span
                          className={`status-dot ${d.connected ? 'ok' : 'off'}`}
                          aria-label={d.connected ? 'Connected' : 'Not connected'}
                        />
                        {d.connected
                          ? 'Connected now'
                          : d.lastSeen
                            ? `Last used ${when(d.lastSeen)}`
                            : 'Waiting for the phone to scan the code'}
                      </td>
                      <td className="account-actions">
                        <button
                          type="button"
                          className="ghost small"
                          onClick={() =>
                            void unwrap(api.remote.revoke({ id: d.id }))
                              .then(setStatus)
                              .catch(report)
                          }
                          data-testid={`remote-revoke-${d.id}`}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {status.enabled && status.address && !pairing && (
            <div className="folder-row key-row">
              <label className="label" htmlFor="remote-phone-name">
                Pair a phone
              </label>
              <input
                id="remote-phone-name"
                className="text-input"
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
            </div>
          )}

          {pairing && (
            <div className="panel remote-qr" data-testid="remote-qr">
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(pairing.qrSvg)}`}
                alt="Pairing code for the phone"
                width={220}
                height={220}
              />
              <div>
                <p>Scan this with {pairing.device.name}'s camera, with Tailscale on. It works once, for 10 minutes.</p>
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
      ) : (
        <p className="muted">Loading...</p>
      )}
    </>
  );
}
