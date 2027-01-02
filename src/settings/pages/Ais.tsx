// Settings, Your AIs: each AI I can use and how it stands, the keys I pay by the message with, my own versions, and
// what every AI knows about me. Nightport never sees a login, and never moves a chat to another account.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SIGN_IN_AIS,
  SIGN_IN_NAMES,
  type AiReady,
  type SignInAi,
  type SignInStatus,
} from '../../../electron/shared/sign-in';
import {
  PROVIDER_NAMES,
  type ProviderAccountInfo,
  type ProviderId,
  type ProviderStatus,
} from '../../../electron/shared/types';
import { checkReadiness, programMissing } from '../../aiReady';
import { api, unwrap } from '../../api';
import { claudeAccountsChanged } from '../../claudeAccounts';
import { ConnectAIsSection } from '../../components/ConnectAIsPanel';
import { ConnectionsSettings } from '../../components/ConnectionsSettings';
import { CrewEditor } from '../../components/CrewEditor';
import { LoadFailed } from '../../components/LoadFailed';
import { FreeAiDialog, FreeAiRow } from '../../freeai/FreeAiDialog';
import { MemoryTextDialog, type MemoryFile } from '../../pages/library/MemoryTextDialog';
import { ABOUT_ME, MY_RULES } from '../../pages/library/memoryText';
import { useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import {
  Button,
  Card,
  confirmDialog,
  Dialog,
  Field,
  Fold,
  Menu,
  ModelIcon,
  Notice,
  Row,
  Section,
  Select,
  Tag,
  TextInput,
} from '../../ui';
import { OnYourComputer, Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { AddAccountDialog } from '../popups/AddAccountDialog';
import { KeyDialog } from '../popups/KeyDialog';
import { SignInDialog } from '../popups/SignInDialog';
import { useAis } from '../useAis';
import { Versions } from '../Versions';
import { Head } from './Head';

/** What answers here besides the accounts, by a name people know. None of these is a name I gave. */
const OTHERS: Partial<Record<ProviderId, string>> = {
  ollama: 'Ollama, on this computer',
  'claude-api': 'Claude, with your key',
  api: 'Your own key or server',
};

interface SigningIn {
  ai: SignInAi;
  account: string | null;
  name?: string;
  /** The name of one that was added for this sign-in. */
  added?: string;
  follow?: boolean;
}

export function AisPage(ctx: SettingsContext) {
  const { store, desktop, editNote, setUp, onError } = ctx;
  const [adding, setAdding] = useState(false);
  const addKey = () => setAdding(true);
  const [memory, setMemory] = useState<MemoryFile | null>(null);
  const [saved, setSaved] = useState('');
  return (
    <div className="sp-parts" data-testid="ais-section">
      {desktop && !isRemote ? (
        <Accounts onError={onError} setUp={setUp} />
      ) : (
        <>
          <Head title="Your AIs" sub="Each uses your own account with that company." />
          {isRemote ? <OnPc onError={onError} /> : <OnYourComputer what="You sign in to your AIs" />}
        </>
      )}

      <div id="settings-keys">
        <Section title="For people with API keys">
          <Card>
            <Setting
              icon="shield"
              title="Add a key or your own server"
              subtitle="Pay for what you use, straight to the provider"
              trailing={
                desktop &&
                !isRemote && (
                  <Button size="sm" onClick={addKey} testId="add-connection-btn">
                    Add
                  </Button>
                )
              }
            />
          </Card>
          <ConnectionsSettings store={store} />
        </Section>
      </div>

      <Versions {...ctx} />

      <div id="settings-crews">
        <Fold
          // Somebody who has groups sees them; for everybody else they are out of the way.
          key={String(store.crews.length > 0)}
          defaultOpen={store.crews.length > 0}
          summary="Groups of your own versions that answer together"
          testId="crews-fold"
        >
          <CrewEditor store={store} onGoToProfiles={() => ctx.go('ais', '#settings-profiles')} />
        </Fold>
      </div>

      {desktop && !isRemote && (
        <div id="settings-memory">
          <Section title="What every AI knows" card>
            <Setting
              icon="user"
              title="About you"
              subtitle="Who you are and how you like to work. Every chat starts with it"
              trailing={
                <Button size="sm" onClick={() => setMemory('about')} testId="edit-about-me">
                  Change
                </Button>
              }
            />
            <Setting
              icon="list"
              title="Your rules"
              subtitle="What every AI must and must not do. You can also ask any chat to change them"
              trailing={
                <Button size="sm" onClick={() => setMemory('rules')} testId="edit-rules">
                  Change
                </Button>
              }
            />
          </Section>
          {saved && <Notice tone="ok" message={saved} onDismiss={() => setSaved('')} testId="memory-saved" />}
        </div>
      )}

      {desktop && !isRemote && (
        <div id="settings-connect">
          <Fold summary="Let other AI apps use Nightport">
            <ConnectAIsSection onError={onError} plain />
          </Fold>
        </div>
      )}

      {memory && (
        <Over>
          <MemoryTextDialog
            key={memory}
            file={memory}
            onClose={() => setMemory(null)}
            onSaved={(words) => {
              setMemory(null);
              setSaved(words);
            }}
            onOpenFile={() => editNote(memory === 'about' ? ABOUT_ME : MY_RULES)}
          />
        </Over>
      )}
      {adding && (
        <Over>
          <KeyDialog store={store} onClose={() => setAdding(false)} />
        </Over>
      )}
    </div>
  );
}

const GEMINI: Record<AiReady | 'looking', string> = {
  ready: 'Signed in. It keeps one account on this computer',
  'sign-in': 'Signed out',
  missing: 'Its program is not on this computer yet',
  'too-old': 'Its program is too old to say',
  unsure: 'It did not say if it is signed in',
  looking: 'Looking',
};

function Accounts({ onError, setUp }: { onError(message: string): void; setUp(): void }) {
  const r = useRedactor();
  const { accounts, statuses, gemini, failed, checking, load } = useAis();
  const [running, setRunning] = useState<Partial<Record<SignInAi, SignInStatus>>>({});
  const [signingIn, setSigningIn] = useState<SigningIn | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<ProviderAccountInfo | null>(null);
  const [freeAi, setFreeAi] = useState(false);

  // A sign-in goes on when its popup is closed: its row says so, and the list is read again when it is over.
  useEffect(() => {
    let live = true;
    const take = (s: SignInStatus) => live && setRunning((now) => ({ ...now, [s.ai]: s }));
    for (const ai of SIGN_IN_AIS)
      void unwrap(api.aiSignIn.status({ ai }))
        .then(take)
        .catch(() => undefined);
    const stop = api.aiSignIn.onChanged((s) => {
      take(s);
      if (s.state !== 'done' && s.state !== 'failed' && s.state !== 'cancelled') return;
      // An account that was only added to sign in to goes again when that didn't happen.
      claudeAccountsChanged();
      if (s.state === 'done') checkReadiness(true);
      load(s.state === 'done');
    });
    return () => {
      live = false;
      stop();
    };
  }, [load]);

  const changed = (work: Promise<unknown>) =>
    work
      .then(() => {
        claudeAccountsChanged();
        load();
      })
      .catch((e: unknown) => onError(wordsOf(e)));
  const removeNow = async (a: ProviderAccountInfo) => {
    if (waits(a.provider, a.id)) {
      await unwrap(api.aiSignIn.cancel({ ai: a.provider }));
      const left = await unwrap(api.accounts.list({ status: false }));
      if (!left.some((x) => x.provider === a.provider && x.id === a.id)) return;
    }
    await unwrap(api.accounts.remove({ provider: a.provider, id: a.id }));
  };
  const remove = async (a: ProviderAccountInfo) => {
    const ok = await confirmDialog({
      title: `Remove the ${r.name(a.name)} account?`,
      body: "Its sign-in is deleted from Nightport. The account itself isn't touched, and you can add it again.",
      confirm: 'Remove account',
      danger: true,
    });
    if (ok) await changed(removeNow(a));
  };

  const of = useCallback((ai: SignInAi) => (accounts ?? []).filter((a) => a.provider === ai), [accounts]);
  const status = (id: string) => statuses?.find((s) => s.id === id) ?? null;
  const waits = (ai: SignInAi, account: string | null) => {
    const s = running[ai];
    return s && (s.state === 'starting' || s.state === 'waiting') && s.account === account;
  };
  const claude = of('claude');
  const others = useMemo(
    () => (statuses ?? []).filter((s) => !s.unused && !(SIGN_IN_AIS as readonly string[]).includes(s.id)),
    [statuses],
  );

  const side = (o: {
    ai: SignInAi;
    account: string | null;
    name: string;
    ready: boolean;
    testId: string;
    menu?: React.ReactNode;
    onRemove?(): void;
  }) => (
    <>
      {o.ready ? (
        <Tag tone="ok">Ready</Tag>
      ) : (
        <Button
          size="sm"
          kind="main"
          onClick={() => {
            const follow = waits(o.ai, o.account);
            setSigningIn({
              ai: o.ai,
              account: o.account,
              ...(of(o.ai).length > 1 ? { name: o.name } : {}),
              ...(follow ? { follow } : {}),
            });
          }}
          aria-label={`Sign in to ${o.name}`}
          testId={o.testId}
        >
          {waits(o.ai, o.account) ? 'Show' : 'Sign in'}
        </Button>
      )}
      {o.onRemove && (
        <Button
          size="sm"
          kind="quiet"
          onClick={o.onRemove}
          aria-label={`Remove ${o.name}`}
          testId={`${o.testId}-remove`}
        >
          Remove
        </Button>
      )}
      {o.menu}
    </>
  );

  const accountRow = (a: ProviderAccountInfo) => {
    const ai: SignInAi = a.provider === 'codex' ? 'codex' : 'claude';
    const account = a.builtIn ? null : a.id;
    const several = of(ai).length > 1;
    const name = several ? `${SIGN_IN_NAMES[ai]} (${r.name(a.name)})` : SIGN_IN_NAMES[ai];
    const missing = programMissing({ ok: a.signedIn === true, detail: a.detail ?? '' }) || programMissing(status(ai));
    const words = waits(ai, account)
      ? 'Waiting for your browser'
      : a.signedIn === undefined
        ? 'Looking'
        : a.signedIn
          ? `Signed in${several && a.forNewChats ? `. Used for new ${SIGN_IN_NAMES[ai]} chats` : ''}`
          : missing
            ? 'Its program is not on this computer yet'
            : a.builtIn
              ? 'Signed out'
              : 'Not signed in';
    const tid = `${ai}-account`;
    return (
      <div key={`${ai}-${a.id}`} data-testid={`${tid}-${a.id}`}>
        <Setting
          leading={<ModelIcon provider={ai} size={18} account={ai === 'claude' ? account : undefined} />}
          title={name}
          subtitle={words}
          trailing={side({
            ai,
            account,
            name: several ? r.name(a.name) : SIGN_IN_NAMES[ai],
            ready: a.signedIn === true && !waits(ai, account),
            onRemove: a.builtIn || a.signedIn !== false ? undefined : () => void remove(a),
            testId: `${tid}-sign-in-${a.id}`,
            menu: (
              <Menu
                label={`More for ${name}`}
                testId={`${tid}-menu-${a.id}`}
                items={[
                  {
                    id: 'new',
                    label: 'Use for new chats',
                    icon: 'check',
                    disabled: a.forNewChats,
                    testId: `${tid}-default-${a.id}`,
                    run: () => void changed(unwrap(api.accounts.setForNewChats({ provider: a.provider, id: a.id }))),
                  },
                  {
                    id: 'again',
                    label: 'Sign in again',
                    detail: 'To another account, say',
                    icon: 'refresh',
                    testId: `${tid}-again-${a.id}`,
                    run: () => setSigningIn({ ai, account, ...(several ? { name: r.name(a.name) } : {}) }),
                  },
                  {
                    id: 'rename',
                    label: 'Rename',
                    icon: 'pencil',
                    disabled: r.on,
                    testId: `${tid}-rename-${a.id}`,
                    run: () => setRenaming(a),
                  },
                  {
                    id: 'folder',
                    label: 'Open its folder',
                    icon: 'folder',
                    testId: `${tid}-folder-${a.id}`,
                    run: () =>
                      void unwrap(api.accounts.openFolder({ provider: a.provider, id: a.id })).catch((e: unknown) =>
                        onError(wordsOf(e)),
                      ),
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
            ),
          })}
        />
      </div>
    );
  };

  return (
    <>
      <Head
        title="Your AIs"
        sub="Each uses your own account with that company."
        actions={
          <Button size="sm" icon="refresh" disabled={checking} onClick={() => load(true)} testId="accounts-check">
            {checking ? 'Checking' : 'Check again'}
          </Button>
        }
      />
      <div id="settings-claude-accounts">
        {failed && <LoadFailed what="your AIs" onRetry={() => load(true)} />}
        <Card testId="provider-status">
          {accounts ? (
            <>
              {of('claude').map(accountRow)}
              {of('codex').map(accountRow)}
            </>
          ) : (
            !failed && <Row title="Looking at your AIs" />
          )}
          <div data-testid="accounts-card-gemini">
            <Setting
              leading={<ModelIcon provider="gemini" size={18} />}
              title="Gemini"
              subtitle={waits('gemini', null) ? 'Waiting for your browser' : GEMINI[gemini ?? 'looking']}
              trailing={side({
                ai: 'gemini',
                account: null,
                name: 'Gemini',
                ready: gemini === 'ready' && !waits('gemini', null),
                testId: 'gemini-sign-in',
                menu: gemini === 'ready' && (
                  <Menu
                    label="More for Gemini"
                    testId="gemini-menu"
                    items={[
                      {
                        id: 'again',
                        label: 'Sign in again',
                        icon: 'refresh',
                        run: () => setSigningIn({ ai: 'gemini', account: null }),
                      },
                    ]}
                  />
                ),
              })}
            />
          </div>
          <div id="settings-models" className="sp-setting">
            <FreeAiRow onReady={load} />
            {others.length > 0 && (
              <ul className="sp-items" data-testid="provider-status-local">
                {others.map((s) => (
                  <li key={s.id}>
                    <ModelIcon provider={s.id} size={18} />
                    <span className="sp-item-words">
                      <strong>{OTHERS[s.id] ?? PROVIDER_NAMES[s.id]}</strong>
                      <small>
                        {r.text(s.detail)}
                        {!s.ok && s.signIn ? ` ${r.text(s.signIn)}` : ''}
                      </small>
                    </span>
                    {s.ok && <Tag tone="ok">Ready</Tag>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Setting
            id="set-add-account"
            icon="plus"
            title="Add another AI or account"
            subtitle="Your browser opens to sign in"
            trailing={
              <Button size="sm" disabled={!accounts} onClick={() => setAdding(true)} testId="accounts-add">
                Sign in
              </Button>
            }
          />
          {claude.length > 1 && (
            <Setting
              title="Helpers use"
              subtitle="The Claude account that helper chats (/helper) run on"
              trailing={
                <Select
                  id="claude-helper-account"
                  aria-label="Claude account for helpers"
                  value={claude.find((a) => a.isHelper)?.id ?? claude[0]!.id}
                  onChange={(e) => void changed(unwrap(api.claudeAccounts.setHelper({ id: e.target.value })))}
                  data-testid="claude-helper-account"
                >
                  {claude.map((a) => (
                    <option key={a.id} value={a.id}>
                      {r.name(a.name)}
                    </option>
                  ))}
                </Select>
              }
            />
          )}
          <Setting
            id="set-setup"
            icon="sparkle"
            title="Set up again"
            subtitle="The first steps once more. Nothing you have is changed"
            trailing={
              <Button size="sm" onClick={setUp} testId="open-onboarding-preview">
                Start
              </Button>
            }
          />
        </Card>
      </div>

      {signingIn && (
        <Over>
          <SignInDialog
            key={`${signingIn.ai}-${signingIn.account}`}
            {...signingIn}
            onChanged={() => load(true)}
            onFreeAi={() => {
              setSigningIn(null);
              setFreeAi(true);
            }}
            onClose={() => setSigningIn(null)}
          />
        </Over>
      )}
      {freeAi && <FreeAiDialog onClose={() => setFreeAi(false)} />}
      {adding && accounts && (
        <Over>
          <AddAccountDialog
            accounts={accounts}
            geminiReady={gemini === 'ready'}
            onPicked={(ai, account, name) => {
              setAdding(false);
              claudeAccountsChanged();
              load();
              setSigningIn({ ai, account, ...(name ? { name: r.name(name), added: name } : {}) });
            }}
            onClose={() => setAdding(false)}
          />
        </Over>
      )}
      {renaming && (
        <Over>
          <RenameDialog
            first={renaming.name}
            onSave={async (name) => {
              await unwrap(api.accounts.rename({ provider: renaming.provider, id: renaming.id, name }));
              claudeAccountsChanged();
              load();
              setRenaming(null);
            }}
            onClose={() => setRenaming(null)}
          />
        </Over>
      )}
    </>
  );
}

function RenameDialog({
  first,
  onSave,
  onClose,
}: {
  first: string;
  onSave(name: string): Promise<void>;
  onClose(): void;
}) {
  const [name, setName] = useState(first);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Dialog
      title="Rename this account"
      onClose={onClose}
      dirty={name !== first}
      testId="account-rename"
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="main" type="submit" form="account-rename" disabled={!name.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="account-rename"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim()).catch((err: unknown) => setProblem(wordsOf(err)));
        }}
      >
        <Field label="Name" htmlFor="account-rename-name" hint="Only Nightport shows it.">
          <TextInput
            id="account-rename-name"
            value={name}
            maxLength={40}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
            testId="account-rename-name"
          />
        </Field>
        {problem && (
          <p className="sp-problem" role="alert" data-testid="account-rename-problem">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** What a phone shows: whether each AI is ready on the computer. */
function OnPc({ onError }: { onError(message: string): void }) {
  const r = useRedactor();
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  useEffect(() => {
    void unwrap(api.providers.status())
      .then(setStatuses)
      .catch((e: unknown) => onError(wordsOf(e)));
  }, [onError]);
  return (
    <div id="settings-claude-accounts">
      <Card testId="models-on-pc">
        {statuses ? (
          statuses
            .filter((s) => !s.unused)
            .map((s) => (
              <Setting
                key={s.id}
                leading={<ModelIcon provider={s.id} size={18} />}
                title={(SIGN_IN_NAMES as Partial<Record<string, string>>)[s.id] ?? r.text(s.detail)}
                subtitle={s.ok ? undefined : r.text(s.detail)}
                trailing={s.ok ? <Tag tone="ok">Ready</Tag> : <Tag tone="warn">Needs you</Tag>}
              />
            ))
        ) : (
          <Row title="Looking at your AIs" />
        )}
      </Card>
      <OnYourComputer what="Accounts are added and signed in to" />
    </div>
  );
}
