// Settings, AIs and accounts: every model I sign in to with a plan, each with its accounts. Claude
// Code and Codex keep one sign-in per folder, so I can keep several accounts of each; every chat
// runs on the one I pick when I start it and keeps it. Gemini (Antigravity) keeps one sign-in for
// this Windows user, so it has one. Nightport never reads a sign-in and never switches accounts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AccountProvider, ProviderAccountInfo, ProviderStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { claudeAccountsChanged } from '../claudeAccounts';
import { useRedactor } from '../recording';
import { Icon, ModelTag } from './Icon';
import { confirmDialog } from './ConfirmDialog';
import { Menu } from './Menu';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { Select } from './Select';

/**
 * Where an account with no folder of its own signs in: the sign-in already on this PC, shared with
 * that AI's other apps. Said plainly, so a Codex sign-in someone made in the Codex app (or ChatGPT's)
 * isn't a mystery here.
 */
const SHARED_SIGN_IN: Record<AccountProvider, string> = {
  claude: "the sign-in Claude Code already has on this PC (shared with Claude Code's other apps)",
  codex:
    'the sign-in Codex already has on this PC (shared with the Codex app, its editor extension and the codex command)',
};
type Filter = 'all' | 'claude' | 'codex' | 'gemini';

/** What a phone's page shows in place of the accounts, which only the PC lists: whether each model is ready there. */
export function ModelsOnPc({ onError }: { onError(message: string): void }) {
  const r = useRedactor();
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  useEffect(() => {
    void unwrap(api.providers.status())
      .then(setStatuses)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);
  return (
    <SettingsGroup
      title="Models on your computer"
      description="Whether each one is ready. Accounts are added and signed in to in Nightport on your computer."
    >
      {statuses ? (
        <div className="acct-list" data-testid="models-on-pc">
          {statuses
            .filter((s) => !s.unused)
            .map((s) => (
              <div key={s.id} className="acct-row">
                <span className={`status-dot ${s.ok ? 'ok' : 'bad'}`} aria-label={s.ok ? 'Ready' : 'Needs attention'} />
                <div className="acct-words">
                  <span className="acct-name">
                    <ModelTag provider={s.id} />
                  </span>
                  <span className="acct-detail">{r.text(s.detail)}</span>
                </div>
              </div>
            ))}
        </div>
      ) : (
        <SettingNote>Checking each model...</SettingNote>
      )}
    </SettingsGroup>
  );
}

export function AccountsSettings({ onError }: { onError(message: string): void }) {
  const r = useRedactor();
  const [accounts, setAccounts] = useState<ProviderAccountInfo[] | null>(null);
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState<AccountProvider | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<{ provider: AccountProvider; id: string; name: string } | null>(null);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const load = useCallback(() => {
    void unwrap(api.accounts.list({ status: true }))
      .then(setAccounts)
      .catch(report);
    void unwrap(api.providers.status()).then(setStatuses).catch(report);
  }, [report]);

  useEffect(() => {
    load();
    // Back from signing in in the console window: check again.
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const changed = (p: Promise<unknown>) =>
    void p
      .then(() => {
        claudeAccountsChanged();
        load();
      })
      .catch(report);

  const of = (p: AccountProvider) => (accounts ?? []).filter((a) => a.provider === p);
  const status = (id: string) => statuses?.find((s) => s.id === id) ?? null;
  const counts = useMemo(
    () => ({ claude: of('claude').length, codex: of('codex').length, gemini: status('gemini') ? 1 : 0 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, statuses],
  );
  const shows = (f: Filter) => filter === 'all' || filter === f;

  const create = async () => {
    const p = adding;
    const label = name.trim();
    if (!p || !label || creating) return;
    setCreating(true);
    try {
      const a = await unwrap(api.accounts.add({ provider: p, name: label }));
      // It is made: the form closes and the account shows, whether its sign-in window opens or not.
      setAdding(null);
      setName('');
      claudeAccountsChanged();
      load();
      await unwrap(api.accounts.signIn({ provider: p, id: a.id }));
    } catch (e) {
      report(e);
    } finally {
      setCreating(false);
    }
  };

  const remove = async (a: ProviderAccountInfo) => {
    const ok = await confirmDialog({
      title: `Remove the ${r.name(a.name)} account?`,
      body: "Its sign-in is deleted from Nightport. The account itself isn't touched, and you can add it again.",
      confirm: 'Remove account',
      danger: true,
    });
    if (ok) changed(unwrap(api.accounts.remove({ provider: a.provider, id: a.id })));
  };

  const row = (a: ProviderAccountInfo) => {
    const tid = `${a.provider}-account`;
    const editing = renaming?.provider === a.provider && renaming.id === a.id;
    const where = a.folder ? r.path(a.folder) : SHARED_SIGN_IN[a.provider];
    return (
      <div key={a.id} className="acct-row" data-testid={`${tid}-${a.id}`}>
        <span
          className={`status-dot ${a.signedIn ? 'ok' : 'bad'}`}
          aria-label={a.signedIn ? 'Signed in' : 'Not signed in'}
        />
        <div className="acct-words">
          {editing ? (
            <form
              className="acct-rename"
              onSubmit={(e) => {
                e.preventDefault();
                changed(unwrap(api.accounts.rename({ provider: a.provider, id: a.id, name: renaming.name })));
                setRenaming(null);
              }}
            >
              <input
                className="text-input"
                value={renaming.name}
                maxLength={40}
                aria-label="Account name"
                autoFocus
                onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  // Only the rename ends; Settings stays open.
                  e.preventDefault();
                  setRenaming(null);
                }}
                data-testid={`${tid}-rename-input-${a.id}`}
              />
              <button type="submit" className="small" disabled={!renaming.name.trim()}>
                Save
              </button>
            </form>
          ) : (
            <span className="acct-name">
              {r.name(a.name)}
              {a.forNewChats && <span className="acct-badge">new chats</span>}
            </span>
          )}
          <span className="acct-detail">
            {a.detail ? r.text(a.detail) : 'Checking'} · {a.folder ? <span className="mono">{where}</span> : where}
          </span>
        </div>
        <button
          type="button"
          className="secondary small"
          onClick={() => void unwrap(api.accounts.signIn({ provider: a.provider, id: a.id })).catch(report)}
          data-testid={`${tid}-sign-in-${a.id}`}
        >
          {a.signedIn ? 'Sign in again' : 'Sign in'}
        </button>
        <Menu
          label={`More for the ${r.name(a.name)} account`}
          testId={`${tid}-menu-${a.id}`}
          items={[
            {
              id: 'new',
              label: 'Use for new chats',
              icon: 'check',
              disabled: a.forNewChats,
              testId: `${tid}-default-${a.id}`,
              run: () => changed(unwrap(api.accounts.setForNewChats({ provider: a.provider, id: a.id }))),
            },
            {
              id: 'rename',
              label: 'Rename',
              icon: 'pencil',
              disabled: r.on,
              testId: `${tid}-rename-${a.id}`,
              run: () => setRenaming({ provider: a.provider, id: a.id, name: a.name }),
            },
            {
              id: 'folder',
              label: 'Open its folder',
              icon: 'folder',
              testId: `${tid}-folder-${a.id}`,
              run: () => void unwrap(api.accounts.openFolder({ provider: a.provider, id: a.id })).catch(report),
            },
            ...(a.builtIn
              ? []
              : [
                  {
                    id: 'remove',
                    label: 'Remove from Nightport',
                    icon: 'trash' as const,
                    danger: true,
                    separatorBefore: true,
                    testId: `${tid}-remove-${a.id}`,
                    run: () => void remove(a),
                  },
                ]),
          ]}
        />
      </div>
    );
  };

  const card = (p: AccountProvider, label: string) => {
    const s = status(p);
    const list = of(p);
    return (
      <section className="acct-card" data-testid={`accounts-card-${p}`} aria-label={label}>
        <div className="acct-card-head">
          <ModelTag provider={p} />
          <span className="acct-card-meta">
            {list.length} {list.length === 1 ? 'account' : 'accounts'}
            {s ? ` · ${s.ok ? 'CLI ready' : r.text(s.detail)}` : ''}
          </span>
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              setAdding(p);
              setName('');
            }}
            data-testid={`accounts-add-${p}`}
          >
            <Icon name="plus" size={14} />
            Add
          </button>
        </div>
        <div className="acct-list" data-testid={`${p}-accounts`}>
          {accounts ? list.map(row) : <SettingNote>Checking each account...</SettingNote>}
        </div>
      </section>
    );
  };

  const gemini = status('gemini');
  const others = (statuses ?? []).filter(
    (s) => !s.unused && s.id !== 'claude' && s.id !== 'codex' && s.id !== 'gemini',
  );
  const claude = of('claude');

  return (
    <>
      <SettingsGroup
        title="Accounts"
        id="settings-claude-accounts"
        description="Each account runs the model's own app in a folder of its own. Nightport never reads your sign-in, and never switches a chat to another account by itself."
        actions={
          <>
            <button type="button" className="secondary small" onClick={load} data-testid="accounts-check">
              <Icon name="refresh" size={14} />
              Check all
            </button>
            <button
              type="button"
              className="small"
              onClick={() => {
                setAdding('claude');
                setName('');
              }}
              data-testid="accounts-add"
            >
              <Icon name="plus" size={14} />
              Add account
            </button>
          </>
        }
        bare
      >
        <div className="acct-filter segmented" role="group" aria-label="Show">
          {(
            [
              ['all', `All (${counts.claude + counts.codex + counts.gemini})`],
              ['claude', `Claude (${counts.claude})`],
              ['codex', `Codex (${counts.codex})`],
              ['gemini', `Gemini (${counts.gemini})`],
            ] as const
          ).map(([f, label]) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              data-testid={`accounts-filter-${f}`}
            >
              {label}
            </button>
          ))}
        </div>

        {adding && (
          <form
            className="acct-add set-card"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
            data-testid="account-add-sheet"
          >
            <SettingRow label="Model" htmlFor="account-add-provider">
              <Select
                id="account-add-provider"
                value={adding}
                onChange={(e) => setAdding(e.target.value as AccountProvider)}
                data-testid="account-add-provider"
              >
                <option value="claude">Claude</option>
                <option value="codex">Codex</option>
              </Select>
            </SettingRow>
            <SettingRow
              label="Name"
              htmlFor="account-add-name"
              hint="Create and sign in opens a console window and your browser: finish there, then come back. Removing an account later deletes its sign-in from Nightport, not the account."
            >
              <input
                id="account-add-name"
                className="text-input"
                value={name}
                maxLength={40}
                placeholder={adding === 'claude' ? 'Work' : 'Codex 2'}
                onChange={(e) => setName(e.target.value)}
                data-testid="account-add-name"
              />
            </SettingRow>
            <div className="acct-add-actions">
              <button type="button" className="ghost small" onClick={() => setAdding(null)}>
                Cancel
              </button>
              <button
                type="submit"
                className="small"
                disabled={!name.trim() || creating}
                data-testid="account-add-create"
              >
                {creating ? 'Creating...' : 'Create and sign in'}
              </button>
            </div>
          </form>
        )}

        <div className="acct-cards" data-testid="provider-status">
          {shows('claude') && card('claude', 'Claude')}
          {shows('codex') && card('codex', 'Codex')}
          {shows('gemini') && gemini && (
            <section className="acct-card" data-testid="accounts-card-gemini" aria-label="Gemini">
              <div className="acct-card-head">
                <ModelTag provider="gemini" />
                <span className="acct-card-meta">1 account · {gemini.ok ? 'CLI ready' : r.text(gemini.detail)}</span>
              </div>
              <div className="acct-list">
                <div className="acct-row">
                  <span
                    className={`status-dot ${gemini.ok ? 'ok' : 'bad'}`}
                    aria-label={gemini.ok ? 'Ready' : 'Needs attention'}
                  />
                  <div className="acct-words">
                    <span className="acct-name">Antigravity</span>
                    <span className="acct-detail">
                      {r.text(gemini.detail)}
                      {gemini.path ? (
                        <>
                          {' '}
                          · <span className="mono">{r.path(gemini.path)}</span>
                        </>
                      ) : null}
                    </span>
                  </div>
                </div>
              </div>
              <p className="acct-note">
                Gemini runs on Antigravity&apos;s own sign-in, which it keeps once for this Windows user, so Nightport
                can&apos;t keep a second Gemini account apart from it.
                {!gemini.ok && gemini.signIn ? ` ${r.text(gemini.signIn)}` : ''}
              </p>
            </section>
          )}
        </div>

        {claude.length > 1 && shows('claude') && (
          <div className="set-card">
            <SettingRow label="Helpers (/helper) use" htmlFor="claude-helper-account" hint="Helpers are Claude chats.">
              <Select
                id="claude-helper-account"
                value={claude.find((a) => a.isHelper)?.id ?? claude[0]!.id}
                onChange={(e) => changed(unwrap(api.claudeAccounts.setHelper({ id: e.target.value })))}
                data-testid="claude-helper-account"
              >
                {claude.map((a) => (
                  <option key={a.id} value={a.id}>
                    {r.name(a.name)}
                  </option>
                ))}
              </Select>
            </SettingRow>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="Local and API models"
        id="settings-models"
        description="Models that run on this computer or on a key you add under API keys and model servers. They don't need an account here."
      >
        {statuses ? (
          others.length ? (
            <div className="acct-list" data-testid="provider-status-local">
              {others.map((s) => (
                <div key={s.id} className="acct-row">
                  <span
                    className={`status-dot ${s.ok ? 'ok' : 'bad'}`}
                    aria-label={s.ok ? 'Ready' : 'Needs attention'}
                  />
                  <div className="acct-words">
                    <span className="acct-name">
                      <ModelTag provider={s.id} />
                    </span>
                    <span className="acct-detail">
                      {r.text(s.detail)}
                      {!s.ok && s.signIn ? ` ${r.text(s.signIn)}` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <SettingNote>No local or API models are set up.</SettingNote>
          )
        ) : (
          <SettingNote>Checking each model...</SettingNote>
        )}
      </SettingsGroup>
    </>
  );
}
