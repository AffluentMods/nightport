// Connect AIs setup: used in Settings and as an on-demand native modal dialog so people can link
// their local AI tools (Claude Code, Codex, Gemini/Antigravity, local Ollama open models), open
// API connections/profiles, or copy/paste a 1-step setup prompt into external AIs.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SetupClientId, SetupClientInfo, SetupPasteClientId, SetupPasteText } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { FreeAiRow } from '../freeai/FreeAiDialog';
import { useRedactor } from '../recording';
import { Button, Card, Row, Tag } from '../ui';
import { BrandMark, Icon } from './Icon';
import { SettingNote, SettingsGroup } from './SettingsKit';

const PASTE_CLIENTS: { id: SetupPasteClientId; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'cursor', label: 'Cursor / IDE' },
  { id: 'other', label: 'Any other AI' },
];

/** Apps that can be given Nightport's tools: the models on this computer are no app. */
const takesTools = (c: SetupClientInfo) => c.id !== 'ollama';

export function ConnectAIsSection({
  onOpenConnections,
  plain,
  onError,
}: {
  onOpenConnections?: () => void;
  /**
   * On the Your AIs page, in a fold that has the title: the apps, a Link button for those that are here, and the
   * words to paste into another one under a fold of its own.
   */
  plain?: boolean;
  onError(message: string): void;
}) {
  const { connections, profiles } = useProfilesStore();
  const rec = useRedactor();
  const [tab, setTab] = useState<'link' | 'mcp'>('link');
  const [clients, setClients] = useState<SetupClientInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<SetupClientId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pasteTarget, setPasteTarget] = useState<SetupPasteClientId>('claude');
  const [paste, setPaste] = useState<SetupPasteText | null>(null);
  const [copied, setCopied] = useState<'prompt' | 'cmd' | null>(null);

  const refresh = useCallback(
    (again = false) => {
      setLoading(true);
      void unwrap(api.setup.detectClients({ again }))
        .then(setClients)
        .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
        .finally(() => setLoading(false));
    },
    [onError],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    void unwrap(api.setup.pasteText({ id: pasteTarget }))
      .then(setPaste)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [pasteTarget, onError]);

  const handleConnect = async (id: SetupClientId) => {
    setConnecting(id);
    setNotice(null);
    try {
      const res = await unwrap(api.setup.connectClient({ id }));
      setNotice(res.message);
      refresh();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(null);
    }
  };

  const copyText = (kind: 'prompt' | 'cmd', text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(kind);
        setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1600);
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const pasteGroup = (
    <SettingsGroup
      title={plain ? 'Which app is it?' : 'External MCP'}
      description={
        plain
          ? 'Copy the words below and paste them into that app. It sets itself up with them. Everything stays on this computer.'
          : 'Copy this prompt and paste it into Claude Code, Codex, Gemini CLI, Cursor, or any AI that supports MCP tools. Everything stays on this computer.'
      }
    >
      <div className="connect-paste-tabs" role="tablist" aria-label="Target AI">
        {PASTE_CLIENTS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={pasteTarget === p.id}
            className={`pub-filter-chip${pasteTarget === p.id ? ' active' : ''}`}
            onClick={() => setPasteTarget(p.id)}
            data-testid={`setup-paste-target-${p.id}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {paste && (
        <div className="connect-paste-box">
          <div className="connect-paste-head">
            <span className="muted">Ready-to-paste prompt</span>
            <div className="connect-paste-actions">
              {paste.command && (
                <button type="button" className="secondary small" onClick={() => copyText('cmd', paste.command)}>
                  <Icon name={copied === 'cmd' ? 'check' : 'copy'} size={13} />
                  {copied === 'cmd' ? 'Copied command' : 'Copy command'}
                </button>
              )}
              <button
                type="button"
                className="primary small"
                onClick={() => copyText('prompt', paste.prompt)}
                data-testid="setup-copy-prompt"
              >
                <Icon name={copied === 'prompt' ? 'check' : 'copy'} size={13} />
                {copied === 'prompt' ? 'Copied prompt' : 'Copy prompt'}
              </button>
            </div>
          </div>
          <pre className="connect-paste-pre" data-testid="setup-paste-prompt">
            {rec.text(paste.prompt)}
          </pre>
        </div>
      )}
    </SettingsGroup>
  );

  if (plain)
    return (
      <div className="connect-ais" data-testid="connect-ais-section">
        <p className="sp-note">An AI app you link here can search your notes and your chats in Nightport.</p>
        {notice && <SettingNote>{rec.text(notice)}</SettingNote>}
        <Card>
          {clients.filter(takesTools).map((c) => (
            <Row
              key={c.id}
              title={c.name}
              subtitle={
                !c.found && !c.connected
                  ? 'Not on this computer'
                  : c.connected
                    ? 'It can use your notes and chats'
                    : 'Not linked yet'
              }
              trailing={
                c.connected ? (
                  <Tag tone="ok">Linked</Tag>
                ) : c.found ? (
                  <Button
                    size="sm"
                    disabled={connecting !== null}
                    onClick={() => void handleConnect(c.id)}
                    aria-label={`Link ${c.name}`}
                    testId={`setup-connect-${c.id}`}
                  >
                    {connecting === c.id ? 'Linking' : 'Link'}
                  </Button>
                ) : null
              }
              testId={`setup-client-${c.id}`}
            />
          ))}
          <Row
            title={loading ? 'Looking for your AI apps' : 'Is one missing?'}
            subtitle="After you put one on this computer, look again"
            trailing={
              <Button size="sm" kind="quiet" disabled={loading} onClick={() => refresh(true)} testId="setup-look-again">
                Look again
              </Button>
            }
          />
        </Card>
        <details className="connect-paste-fold" data-testid="connect-paste-fold">
          <summary data-testid="connect-tab-mcp">Link another app by pasting</summary>
          {pasteGroup}
        </details>
      </div>
    );

  return (
    <div className="connect-ais" data-testid="connect-ais-section">
      <div className="segmented connect-tabs" role="tablist" aria-label="Connect AIs mode">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'link'}
          className={tab === 'link' ? 'on' : ''}
          onClick={() => setTab('link')}
          data-testid="connect-tab-link"
        >
          Link your AIs &amp; open models
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mcp'}
          className={tab === 'mcp' ? 'on' : ''}
          onClick={() => setTab('mcp')}
          data-testid="connect-tab-mcp"
        >
          Copy/paste setup prompt
        </button>
      </div>

      {notice && <SettingNote>{rec.text(notice)}</SettingNote>}

      {tab === 'link' ? (
        <>
          <SettingsGroup
            title="Local AI apps &amp; open models"
            description="Nightport checks for Claude Code, Codex, Gemini/Antigravity, and local Ollama models. Link any of them now or change them later."
            actions={
              <button type="button" className="secondary small" disabled={loading} onClick={() => refresh(true)}>
                <Icon name="refresh" size={13} />
                {loading ? 'Checking...' : 'Check again'}
              </button>
            }
          >
            <ul className="connect-list">
              <li>
                <FreeAiRow onReady={refresh} />
              </li>
              {clients.map((c) => (
                <li key={c.id} className="connect-row" data-testid={`setup-client-${c.id}`}>
                  <div className="connect-row-main">
                    <strong>{c.name}</strong>
                    <small className="muted">{rec.text(c.detail)}</small>
                  </div>
                  <div className="connect-row-end">
                    {c.connected ? (
                      <span className="badge ok">Connected</span>
                    ) : c.id === 'ollama' || !c.found ? null : (
                      <button
                        type="button"
                        className="primary small"
                        disabled={connecting !== null}
                        onClick={() => void handleConnect(c.id)}
                        data-testid={`setup-connect-${c.id}`}
                      >
                        {connecting === c.id ? 'Connecting...' : 'Link tools'}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </SettingsGroup>

          <SettingsGroup
            title="API keys and your own versions"
            description="Connect Anthropic, OpenAI, Google Gemini, OpenRouter, Ollama, or any OpenAI-compatible server. Add or remove profiles anytime."
            actions={
              onOpenConnections && (
                <button type="button" className="secondary small" onClick={onOpenConnections}>
                  Manage connections &amp; profiles
                </button>
              )
            }
          >
            <div className="connect-summary">
              <span>
                <strong>{connections.length}</strong> connection{connections.length === 1 ? '' : 's'}
              </span>
              <span>
                <strong>{profiles.length}</strong> own version{profiles.length === 1 ? '' : 's'}
              </span>
            </div>
          </SettingsGroup>
        </>
      ) : (
        pasteGroup
      )}
    </div>
  );
}

/** Native modal dialog for Connect AIs (focus trap, Esc + backdrop close, focus return). */
export function ConnectAIsModal({
  onDone,
  onOpenConnections,
  onError,
}: {
  onDone(): void;
  onOpenConnections(): void;
  onError(message: string): void;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  const finish = async () => {
    await api.setup.markDone({ done: true }).catch(() => undefined);
    onDone();
  };

  return (
    <dialog
      ref={ref}
      className="modal-dialog connect-dialog"
      aria-labelledby="connect-modal-title"
      onClose={() => void finish()}
      onClick={(e) => {
        if (e.target === ref.current) void finish();
      }}
      data-testid="connect-ais-modal"
    >
      <div className="modal-card connect-modal-card">
        <header className="modal-head">
          <div className="connect-modal-brand">
            <BrandMark size={28} />
            <div>
              <h2 id="connect-modal-title">Connect your AIs to Nightport</h2>
              <p className="muted">
                Link your local AI apps, open models, or API keys now. You can add or remove any of them later in
                Settings.
              </p>
            </div>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={() => void finish()}>
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="connect-modal-body">
          <ConnectAIsSection
            onOpenConnections={() => {
              void finish();
              onOpenConnections();
            }}
            onError={onError}
          />
        </div>

        <footer className="modal-foot">
          <button type="button" className="ghost" onClick={() => void finish()}>
            Close
          </button>
          <button type="button" className="primary" onClick={() => void finish()} data-testid="connect-ais-done">
            Done
          </button>
        </footer>
      </div>
    </dialog>
  );
}
