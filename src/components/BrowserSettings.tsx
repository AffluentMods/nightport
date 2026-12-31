import { useEffect, useState } from 'react';
import type { BrowserStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';

/** The extensions page of the common browsers: an app can't open these, so they're copied. */
const EXTENSION_PAGES = [
  { name: 'Chrome', address: 'chrome://extensions' },
  { name: 'Edge', address: 'edge://extensions' },
  { name: 'Brave', address: 'brave://extensions' },
] as const;

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`;
};

/**
 * My browser, for my chats: the Nightport extension, in a Chrome or Edge profile I
 * keep for it, lets every chat and huddle open, read, scroll and screenshot pages in its own tab
 * group; clicking, typing and keys ask on a card unless I allowed the site. Off by default.
 */
export function BrowserSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [sites, setSites] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const enabled = status?.enabled ?? false;
  // Shown only: what is copied, opened and saved stays the real one.
  const r = useRedactor();

  // With the link on, the folder to load and the code to paste show at once: no button to reveal them.
  useEffect(() => {
    if (isRemote || !enabled) return;
    let live = true;
    void unwrap(api.browser.extensionFolder())
      .then((f) => live && setFolder(f))
      .catch(() => undefined);
    void unwrap(api.browser.pairingCode())
      .then((c) => live && setCode(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);

  // "Copied" goes back to "Copy" after a moment.
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  useEffect(() => {
    if (isRemote) return;
    let live = true;
    const load = () =>
      void unwrap(api.browser.status())
        .then((s) => {
          if (!live || !s) return;
          setFailed(false);
          setStatus((before) => {
            if (!before) setSites(s.allowedSites.join('\n'));
            return s;
          });
        })
        .catch(() => live && setFailed(true));
    load();
    const t = window.setInterval(load, 3000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [again]);

  if (isRemote) return null;
  if (!status)
    return failed ? (
      <SettingsGroup title="Browser" id="browser-settings">
        <LoadFailed what="the browser link" onRetry={() => setAgain((n) => n + 1)} />
      </SettingsGroup>
    ) : null;

  const setEnabled = (enabled: boolean) =>
    void unwrap(api.browser.setEnabled({ enabled }))
      .then((s) => {
        setStatus(s);
        if (!enabled) setCode(null);
      })
      .catch(report);
  const copy = (text: string, what: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(what))
      .catch(report);
  const reset = async () => {
    const ok = await confirmDialog({
      title: 'Make a new pairing code?',
      body: 'The extension stops working until you paste the new code into it.',
      confirm: 'Make a new code',
    });
    if (!ok) return;
    void unwrap(api.browser.resetPairing())
      .then(async (s) => {
        setStatus(s);
        setCode(await unwrap(api.browser.pairingCode()));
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
        description="Lets your chats and huddles use your browser through the Nightport extension, only in its own tab group in your existing browser window. Reading and scrolling work in the background without asking. Select the tab yourself for screenshots or element picking. Screenshots need no further approval. Opening a site, clicking, typing and keys ask on a card first, unless the site is on your list. Sending a file asks there too. A chat on Auto asks once: after your yes it uses the browser without asking, on any page, until that chat closes. Close the Nightport tab group to stop it."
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
                  : 'Waiting for the extension: follow the steps below.'}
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
              label="1. Open your browser's extensions page"
              hint="Paste its address into the address bar. Another browser? Open its own extensions page."
              stack
              testId="browser-step-open"
            >
              <ul className="browser-addresses">
                {EXTENSION_PAGES.map((b) => (
                  <li key={b.name}>
                    <span className="browser-address-name">{b.name}</span>
                    <code className="browser-address">{b.address}</code>
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => copy(b.address, b.name)}
                      aria-label={`Copy ${b.address}`}
                      data-testid={`browser-copy-${b.name.toLowerCase()}`}
                    >
                      <Icon name={copied === b.name ? 'check' : 'copy'} size={13} />
                      {copied === b.name ? 'Copied' : 'Copy'}
                    </button>
                  </li>
                ))}
              </ul>
            </SettingRow>
            <SettingRow
              label="2. Load the Nightport extension"
              hint={
                <>
                  Turn on <strong>Developer mode</strong>, choose <strong>Load unpacked</strong> at the top left, and
                  pick this folder.
                </>
              }
              stack
              testId="browser-step-load"
            >
              <div className="browser-field">
                <code className="browser-value" data-testid="browser-folder">
                  {folder ? r.path(folder) : '...'}
                </code>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => void unwrap(api.browser.showExtension()).then(setFolder).catch(report)}
                  data-testid="browser-show-extension"
                >
                  <Icon name="folder" size={13} />
                  Show in folder
                </button>
                <button
                  type="button"
                  className="ghost small"
                  disabled={!folder}
                  onClick={() => folder && copy(folder, 'folder')}
                  data-testid="browser-copy-folder"
                >
                  <Icon name={copied === 'folder' ? 'check' : 'copy'} size={13} />
                  {copied === 'folder' ? 'Copied' : 'Copy path'}
                </button>
              </div>
            </SettingRow>
            <SettingRow
              label="3. Pair it"
              hint="Click the Nightport extension in the toolbar (it may be under the puzzle piece), paste this code and choose Pair. Keep the code to yourself: it's the key to this link."
              stack
              testId="browser-step-pair"
            >
              <div className="browser-field">
                <code className="browser-value recording-cover" data-testid="browser-code">
                  {code ?? '...'}
                </code>
                <button
                  type="button"
                  className="secondary small"
                  disabled={!code}
                  onClick={() => code && copy(code, 'code')}
                  data-testid="browser-copy-code"
                >
                  <Icon name={copied === 'code' ? 'check' : 'copy'} size={13} />
                  {copied === 'code' ? 'Copied' : 'Copy code'}
                </button>
                <button type="button" className="ghost small" onClick={() => void reset()} data-testid="browser-reset">
                  New code
                </button>
              </div>
              <p
                className={`browser-result${status.connected ? ' ok' : ''}`}
                role="status"
                data-testid="browser-result"
              >
                <span className={`status-dot ${status.connected ? 'ok' : 'off'}`} aria-hidden="true" />
                {status.connected
                  ? 'Paired. Ask any chat to look something up in your browser.'
                  : 'Not paired yet. This turns green as soon as the extension pairs.'}
              </p>
              {status.connected && status.bundledVersion && status.extensionVersion !== status.bundledVersion && (
                <p className="browser-result" role="status" data-testid="browser-extension-outdated">
                  <span className="status-dot off" aria-hidden="true" />
                  Extension update ready ({status.extensionVersion ? `v${status.extensionVersion} loaded, ` : ''}v
                  {status.bundledVersion} installed on disk). Open your browser&apos;s extensions page and click Reload
                  on Nightport.
                </p>
              )}
            </SettingRow>
            <SettingNote>
              Tip: use a browser profile just for Nightport, signed in only to sites you want chats to use, so a page
              can never reach your real accounts.
            </SettingNote>
            <SettingRow
              label="Sites it may use without asking"
              htmlFor="browser-sites"
              hint="One per line. Mail, banks and payments, sign-ins, password managers, and account or settings pages always ask, and so does sending a file, even when listed (except in a chat on Auto after your first yes)."
              stack
            >
              <textarea
                id="browser-sites"
                className={`text-input browser-sites${sites.trim() ? ' recording-cover' : ''}`}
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
