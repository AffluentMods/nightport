import { useEffect, useState } from 'react';
import type { BrowserStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import { confirmDialog } from './ConfirmDialog';
import { SettingRow, SettingsGroup } from './SettingsKit';

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`;
};

/**
 * My browser, for my chats (private edition): the Nightport extension, in a Chrome or Edge profile I
 * keep for it, lets every chat and huddle open, read, scroll and screenshot pages in its own tab
 * group; clicking, typing and keys ask on a card unless I allowed the site. Off by default.
 */
export function BrowserSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sites, setSites] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (isRemote) return;
    let live = true;
    const load = () =>
      void unwrap(api.browser.status())
        .then((s) => {
          if (!live || !s) return;
          setStatus((before) => {
            if (!before) setSites(s.allowedSites.join('\n'));
            return s;
          });
        })
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 3000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);

  if (isRemote || !status) return null;

  const setEnabled = (enabled: boolean) =>
    void unwrap(api.browser.setEnabled({ enabled }))
      .then((s) => {
        setStatus(s);
        if (!enabled) setCode(null);
      })
      .catch(report);
  const showCode = () =>
    void unwrap(api.browser.pairingCode())
      .then((c) => {
        setCode(c);
        setCopied(false);
      })
      .catch(report);
  const copyCode = () =>
    code &&
    void navigator.clipboard
      .writeText(code)
      .then(() => setCopied(true))
      .catch(report);
  const reset = async () => {
    const ok = await confirmDialog({
      title: 'Make a new pairing code?',
      body: 'The extension stops working until you paste the new code into it.',
      confirm: 'Make a new code',
    });
    if (!ok) return;
    void unwrap(api.browser.resetPairing())
      .then((s) => {
        setStatus(s);
        setCode(null);
      })
      .catch(report);
  };
  const saveSites = () =>
    void unwrap(api.browser.setSites({ sites: sites.split(/[\n,]+/) }))
      .then((s) => {
        setStatus(s);
        setSites(s.allowedSites.join('\n'));
      })
      .catch(report);

  return (
    <div data-testid="browser-settings">
      <SettingsGroup
        title="Browser"
        id="browser-settings"
        description="Lets your chats and huddles use your browser through the Nightport extension, only in its own Nightport tab group. Reading, scrolling and screenshots happen without asking; opening a site, clicking, typing and keys ask on a card first, unless the site is on your list. A chat on Auto asks once: after your yes it uses the browser without asking, on any page, until that chat closes. Close the Nightport tab group to stop it."
      >
        <SettingRow
          label="Let chats use my browser"
          htmlFor="browser-enabled"
          hint={
            status.enabled ? (
              <span className="set-status" data-testid="browser-status">
                <span className={`status-dot ${status.connected ? 'ok' : 'off'}`} aria-hidden="true" />
                {status.connected
                  ? `Extension connected${status.agent ? ` (${status.agent})` : ''}, last seen ${ago(status.lastSeen)}.`
                  : 'Waiting for the extension. Load it and paste the pairing code into it.'}
              </span>
            ) : (
              'Off by default.'
            )
          }
        >
          <input
            id="browser-enabled"
            type="checkbox"
            role="switch"
            className="switch"
            checked={status.enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            data-testid="browser-enabled"
          />
        </SettingRow>

        {status.enabled && (
          <>
            <SettingRow
              label="1. A browser profile just for Nightport"
              hint="Sign in there only to the sites you want it to use. A page can try to talk a model into things; in its own profile it can't reach your real accounts."
            />
            <SettingRow
              label="2. Load the extension"
              hint={
                <>
                  In that profile open <span className="mono">chrome://extensions</span> (or{' '}
                  <span className="mono">edge://extensions</span>), turn on Developer mode, choose Load unpacked and
                  pick the extension folder. Its ID should read <span className="mono">{status.extensionId}</span>.
                  {folder && (
                    <div className="mono" data-testid="browser-folder">
                      {folder}
                    </div>
                  )}
                </>
              }
            >
              <button
                type="button"
                className="secondary small"
                onClick={() => void unwrap(api.browser.showExtension()).then(setFolder).catch(report)}
                data-testid="browser-show-extension"
              >
                Show the folder
              </button>
            </SettingRow>
            <SettingRow
              label="3. Pair it"
              hint={
                <>
                  Click the Nightport extension, paste the code and choose Pair. The code is a key to your browser link:
                  keep it to yourself.
                  {code && (
                    <div>
                      <code className="browser-code" data-testid="browser-code">
                        {code}
                      </code>
                    </div>
                  )}
                </>
              }
            >
              {code ? (
                <button type="button" className="secondary small" onClick={copyCode}>
                  {copied ? 'Copied' : 'Copy code'}
                </button>
              ) : (
                <button type="button" className="secondary small" onClick={showCode} data-testid="browser-show-code">
                  Show pairing code
                </button>
              )}
              <button type="button" className="ghost small" onClick={() => void reset()} data-testid="browser-reset">
                New code
              </button>
            </SettingRow>
            <SettingRow
              label="Sites it may use without asking"
              htmlFor="browser-sites"
              hint="One per line. Mail, banks and payments, sign-ins, password managers, and account or settings pages always ask, even when listed (except in a chat on Auto after your first yes)."
              stack
            >
              <textarea
                id="browser-sites"
                className="text-input browser-sites"
                rows={3}
                value={sites}
                placeholder={'reddit.com\nnews.ycombinator.com'}
                onChange={(e) => setSites(e.target.value)}
                onBlur={saveSites}
                data-testid="browser-sites"
              />
            </SettingRow>
          </>
        )}
      </SettingsGroup>
    </div>
  );
}
