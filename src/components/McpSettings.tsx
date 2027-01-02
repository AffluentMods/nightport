import { useEffect, useState } from 'react';
import {
  type McpProbeResult,
  type McpServerView,
  type McpState,
  type ParsedMcpServer,
} from '../../electron/shared/mcp';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Section } from '../ui/Section';
import { FoldingRow, Over, Setting } from '../settings/parts';
import { ConnectToolDialog } from '../settings/popups/ConnectToolDialog';
import { SettingNote, SettingsGroup } from './SettingsKit';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { LabSettings } from './LabSettings';
import { Menu } from './Menu';
import {
  ToolServerDialog,
  type ToolServerDraft,
  blankDraft,
  draftFromExample,
  draftFromParsed,
  draftFromRegistry,
  draftFromSetupText,
  draftFromView,
} from './ToolServerDialog';
import { TOOL_SERVER_OFFERED, takeToolServer } from '../toolServerHandoff';
import {
  EXAMPLES_CHECKED,
  MCP_PLUGIN_CATEGORIES,
  MCP_PLUGIN_CATEGORY_LABELS,
  TOOL_SERVER_EXAMPLES,
  authLabel,
  findCatalogPlugin,
  searchMcpCatalog,
  type McpPluginCategory,
  type McpRegistryEntry,
} from './toolServerExamples';
import './toolservers.css';
import { LoadFailed } from './LoadFailed';
import { ToolTrouble } from './ToolTrouble';
import { useLoadingPhase } from './loadingPhase';

// Settings, Extra tools: the button that connects a tool (settings/popups/ConnectToolDialog), the ones I have (each
// a row: what it is, whether it works, Edit, an on and off switch) and ready-made ones. Editing one, and filling in
// everything by hand, happens in ToolServerDialog. The homelab's
// own tools sit below, apart. Keys are stored encrypted and never come back to this page: only
// their names do.

type Test = { running: true } | { running: false; result: McpProbeResult };

interface LabTools {
  loading: boolean;
  tools?: { name: string; description: string }[];
  excluded?: string[];
  error?: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the list of a server's tools costs, in words; nothing when it wasn't measured. */
const costOf = (r: McpProbeResult | null) =>
  r?.ok && r.tools.length && r.tokens ? `About ${r.tokens.toLocaleString('en-US')} tokens` : null;

function ToolList({ tools }: { tools: { name: string; description: string; readOnly?: boolean }[] }) {
  return (
    <ul className="mcp-tools">
      {tools.map((t) => (
        <li key={t.name}>
          <code>{t.name}</code>
          {t.readOnly && <span className="mcp-tag">Read-only</span>}
          {t.description && <span className="mcp-tool-desc">{t.description}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Whether it works, in a word or two, once it has been tested. */
function Status({ test, enabled, testId }: { test: Test | undefined; enabled: boolean; testId: string }) {
  if (test?.running)
    return (
      <span className="ts-status" role="status" data-testid={testId}>
        Testing...
      </span>
    );
  // Off says so first: an earlier test doesn't mean chats have it.
  if (!enabled) return <span className="ts-status">Off</span>;
  if (test && !test.result.ok)
    return (
      <span className="ts-status bad" data-testid={testId}>
        {test.result.needsAuth ? 'Not signed in' : 'Not working'}
      </span>
    );
  if (test)
    return (
      <span className="ts-status ok" data-testid={testId}>
        {test.result.tools.length ? `Working, ${plural(test.result.tools.length, 'tool')}` : 'Working, no tools'}
      </span>
    );
  return null;
}

export function McpSettings({ onError }: { onError(message: string): void }) {
  const rec = useRedactor();
  const { edition } = useProfilesStore();
  const [state, setState] = useState<McpState | null>(null);
  const [failed, setFailed] = useState(false);
  const statePhase = useLoadingPhase(state === null && !failed);
  const [projects, setProjects] = useState<{ id: number; name: string }[]>([]);
  /** The dialog, when it's open. `n` remounts it for the next server from the same setup text. */
  const [connecting, setConnecting] = useState(false);
  const [dialog, setDialog] = useState<{ n: number; draft: ToolServerDraft } | null>(null);
  /** Servers still to review from pasted setup text, after the one in the dialog. */
  const [queue, setQueue] = useState<ParsedMcpServer[]>([]);
  const [tests, setTests] = useState<Record<string, Test>>({});
  const [oauthRunning, setOauthRunning] = useState<string | null>(null);
  const [dirQuery, setDirQuery] = useState('');
  const [dirCategory, setDirCategory] = useState<McpPluginCategory | 'all' | 'registry'>('all');
  const [registryState, setRegistryState] = useState<{
    loading: boolean;
    query: string;
    items: McpRegistryEntry[];
    error: string | null;
  }>({ loading: false, query: '', items: [], error: null });
  const [labTools, setLabTools] = useState<LabTools | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () =>
    unwrap(api.mcp.list())
      .then((s) => {
        setState(s);
        setFailed(false);
      })
      .catch((e: unknown) => {
        setFailed(true);
        report(e);
      });
  useEffect(() => {
    void load();
    unwrap(api.projects.list())
      .then((list) => setProjects(list.map((p) => ({ id: p.id, name: p.name }))))
      .catch(report);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A server the assistant filled in: the dialog opens with it, for me to check and finish.
  useEffect(() => {
    const take = () => {
      const offer = takeToolServer();
      if (!offer) return;
      setQueue([]);
      setDialog((cur) => ({ n: (cur?.n ?? 0) + 1, draft: draftFromSetupText(offer.setup, offer.projectIds) }));
    };
    take();
    window.addEventListener(TOOL_SERVER_OFFERED, take);
    return () => window.removeEventListener(TOOL_SERVER_OFFERED, take);
  }, []);

  const forget = (name: string) =>
    setTests((t) => {
      const { [name]: _gone, ...rest } = t;
      return rest;
    });

  const test = (name: string) => {
    setTests((t) => ({ ...t, [name]: { running: true } }));
    unwrap(api.mcp.test({ name }))
      .then((result) => setTests((t) => ({ ...t, [name]: { running: false, result } })))
      .catch((e: unknown) => {
        forget(name);
        report(e);
      });
  };

  // On a refusal, what's saved comes back (a change shown at once is undone).
  const change = (p: Promise<McpState>) =>
    void p.then(setState).catch((e: unknown) => {
      report(e);
      void load();
    });

  const open = (draft: ToolServerDraft) => setDialog((cur) => ({ n: (cur?.n ?? 0) + 1, draft }));
  const close = () => {
    setDialog(null);
    setQueue([]);
  };

  const saved = (next: McpState, name: string, tested: McpProbeResult | null, more: ParsedMcpServer[]) => {
    setState(next);
    if (dialog?.draft.replacing) forget(dialog.draft.replacing);
    const [head, ...rest] = [...more, ...queue];
    setQueue(rest);
    if (head) open(draftFromParsed(head));
    else setDialog(null);
    // A test that just passed in the dialog stands; otherwise: does it start, and what does it offer?
    if (tested) setTests((t) => ({ ...t, [name]: { running: false, result: tested } }));
    else test(name);
  };

  const remove = async (s: McpServerView) => {
    if (
      !(await confirmDialog({
        title: `Remove ${s.name}?`,
        body: 'Your chats lose its tools at once, and the key saved for it is deleted.',
        confirm: 'Remove server',
        danger: true,
      }))
    )
      return;
    forget(s.name);
    change(unwrap(api.mcp.remove({ name: s.name })));
  };

  const signInServer = async (s: McpServerView) => {
    if (oauthRunning || s.transport === 'stdio' || !s.url) return;
    setOauthRunning(s.name);
    setTests((t) => ({ ...t, [s.name]: { running: true } }));
    try {
      const res = await unwrap(
        api.mcp.oauthSignIn({
          server: {
            name: s.name,
            transport: s.transport,
            command: s.command,
            args: s.args,
            url: s.url,
            secrets: s.secretNames.map((n) => ({ name: n, value: null })),
            enabled: s.enabled,
            trustReadOnly: s.trustReadOnly,
            projectIds: s.projectIds,
          },
          replacing: s.name,
          save: false,
        }),
      );
      setState(res.state);
      setTests((t) => ({ ...t, [s.name]: { running: false, result: res.probe } }));
    } catch (e) {
      forget(s.name);
      report(e);
    } finally {
      setOauthRunning(null);
    }
  };

  const signOutServer = (s: McpServerView) => {
    forget(s.name);
    change(unwrap(api.mcp.oauthSignOut({ name: s.name })));
  };

  const searchRegistry = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setRegistryState({ loading: false, query: '', items: [], error: null });
      return;
    }
    setRegistryState({ loading: true, query: trimmed, items: [], error: null });
    try {
      const items = await unwrap(api.mcp.registrySearch({ query: trimmed }));
      setRegistryState({ loading: false, query: trimmed, items, error: null });
    } catch (e) {
      setRegistryState({
        loading: false,
        query: trimmed,
        items: [],
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const showLabTools = () => {
    setLabTools({ loading: true });
    unwrap(api.mcp.labTools())
      .then((r) => setLabTools({ loading: false, tools: r.tools, excluded: r.excluded }))
      .catch((e: unknown) => setLabTools({ loading: false, error: e instanceof Error ? e.message : String(e) }));
  };

  const who = (s: McpServerView) => {
    if (s.projectIds === null) return 'All chats';
    // Only shown: the projects' stand-ins while recording mode is on.
    const names = s.projectIds
      .map((id) => projects.find((p) => p.id === id)?.name)
      .filter(Boolean)
      .map((n) => rec.name(n));
    if (names.length === 0) return 'No project it was for is left';
    return names.length <= 2 ? `Only ${names.join(' and ')}` : `Only ${names.length} projects`;
  };
  const installedNames = new Set(state?.servers.map((s) => s.name) ?? []);
  const availableCount = TOOL_SERVER_EXAMPLES.filter((e) => !installedNames.has(e.name)).length;
  const examples =
    dirCategory === 'registry'
      ? []
      : searchMcpCatalog(dirQuery, dirCategory).filter((e) => !installedNames.has(e.name));

  return (
    <>
      <div id="mcp-servers">
        <Section title="Add another">
          <Card>
            <Setting
              icon="plug"
              title="Connect a tool"
              subtitle="For example 3D models, a calendar or your own server"
              trailing={
                <Button size="sm" disabled={!state} onClick={() => setConnecting(true)} testId="mcp-add">
                  Connect
                </Button>
              }
            />
          </Card>
        </Section>
        {state && statePhase === 'ready' ? (
          <div className="set-card ts-list" data-testid="mcp-servers" hidden={!state.servers.length}>
            {state.servers.map((s) => {
              const t = tests[s.name];
              const done = t && !t.running ? t.result : null;
              const catalogMeta = findCatalogPlugin(s.name);
              return (
                <div key={s.name} className={`ts-row${s.enabled ? '' : ' off'}`} data-testid={`mcp-server-${s.name}`}>
                  <span className="ts-tile" aria-hidden="true">
                    <Icon name={s.transport === 'stdio' ? 'terminal' : 'external'} size={16} />
                  </span>
                  <div className="ts-text">
                    <strong>{s.name}</strong>
                    <span className="ts-line">
                      <Status test={tests[s.name]} enabled={s.enabled} testId={`mcp-status-${s.name}`} />
                      {costOf(done) && <span data-testid={`mcp-cost-${s.name}`}>{costOf(done)}</span>}
                      <span>{s.transport === 'stdio' ? 'A program on this computer' : 'A web address'}</span>
                      <span>{who(s)}</span>
                      {s.oauthSignedIn && (
                        <span className={s.oauthExpired ? 'mcp-oauth-expired' : undefined}>
                          {s.oauthExpired ? 'Session expired' : 'Signed in (OAuth)'}
                        </span>
                      )}
                      {s.secretNames.length > 0 && <span>{plural(s.secretNames.length, 'key')} kept encrypted</span>}
                    </span>
                    {s.oauthExpired && s.transport !== 'stdio' && !(done && !done.ok && done.needsAuth) && (
                      <div>
                        <button
                          type="button"
                          className="small"
                          disabled={oauthRunning === s.name}
                          onClick={() => void signInServer(s)}
                          data-testid={`mcp-row-oauth-${s.name}`}
                        >
                          <Icon name="external" size={13} />
                          {oauthRunning === s.name ? 'Waiting for browser...' : 'Sign in again'}
                        </button>
                      </div>
                    )}
                    {done && !done.ok && (
                      <>
                        <ToolTrouble result={done} url={s.url} testId={`mcp-test-result-${s.name}`} />
                        {done.needsAuth && s.transport !== 'stdio' && (
                          <div>
                            <button
                              type="button"
                              className="small"
                              disabled={oauthRunning === s.name}
                              onClick={() => void signInServer(s)}
                              data-testid={`mcp-row-oauth-${s.name}`}
                            >
                              <Icon name="external" size={13} />
                              {oauthRunning === s.name ? 'Waiting for browser...' : 'Sign in in browser'}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {done?.ok && done.tools.length > 0 && (
                      <details className="mcp-found" data-testid={`mcp-test-result-${s.name}`}>
                        <summary>
                          <Icon name="check" size={13} />
                          See its {plural(done.tools.length, 'tool')}
                        </summary>
                        {costOf(done) && (
                          <p className="mcp-cost">
                            {costOf(done)} is the size of this list. A chat that carries it spends that on each message;
                            a chat with many tools looks them up when it needs one instead.
                          </p>
                        )}
                        <ToolList tools={done.tools} />
                      </details>
                    )}
                    {catalogMeta && (
                      <details className="ts-inline-caps">
                        <summary>What it can and cannot do</summary>
                        <div className="ts-caps-cols">
                          <div>
                            <span className="ts-caps-label">Can do</span>
                            <ul>
                              {catalogMeta.canDo.map((line) => (
                                <li key={line}>{line}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <span className="ts-caps-label">Limits</span>
                            <ul>
                              {catalogMeta.cannotDo.map((line) => (
                                <li key={line}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </details>
                    )}
                  </div>
                  <div className="ts-ctl">
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => {
                        setQueue([]);
                        open(draftFromView(s));
                      }}
                      data-testid={`mcp-edit-${s.name}`}
                    >
                      Edit
                    </button>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={s.enabled}
                      aria-label={`Use ${s.name}`}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setState((cur) =>
                          cur
                            ? { ...cur, servers: cur.servers.map((x) => (x.name === s.name ? { ...x, enabled } : x)) }
                            : cur,
                        );
                        change(unwrap(api.mcp.setEnabled({ name: s.name, enabled })));
                      }}
                      data-testid={`mcp-enabled-${s.name}`}
                    />
                    <Menu
                      label={`More for ${s.name}`}
                      testId={`mcp-menu-${s.name}`}
                      items={[
                        {
                          id: 'test',
                          label: tests[s.name]?.running ? 'Testing...' : 'Test it now',
                          icon: 'plug',
                          disabled: tests[s.name]?.running,
                          testId: 'mcp-test',
                          run: () => test(s.name),
                        },
                        ...(s.transport !== 'stdio'
                          ? [
                              {
                                id: 'oauth-signin',
                                label:
                                  oauthRunning === s.name
                                    ? 'Waiting for browser...'
                                    : s.oauthSignedIn
                                      ? 'Sign in again'
                                      : 'Sign in in browser',
                                icon: 'external' as const,
                                disabled: oauthRunning === s.name,
                                testId: 'mcp-oauth-menu-signin',
                                run: () => void signInServer(s),
                              },
                            ]
                          : []),
                        ...(s.oauthSignedIn
                          ? [
                              {
                                id: 'oauth-signout',
                                label: 'Sign out',
                                icon: 'x' as const,
                                testId: 'mcp-oauth-menu-signout',
                                run: () => signOutServer(s),
                              },
                            ]
                          : []),
                        {
                          id: 'remove',
                          label: 'Remove',
                          icon: 'trash',
                          danger: true,
                          separatorBefore: true,
                          testId: 'mcp-remove',
                          run: () => void remove(s),
                        },
                      ]}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : failed ? (
          <LoadFailed what="your tools" onRetry={() => void load()} />
        ) : statePhase === 'loader' ? (
          <p className="muted">Loading…</p>
        ) : null}
      </div>

      {state && (availableCount > 0 || dirCategory === 'registry') && (
        <Card>
          <FoldingRow
            id="mcp-plugins"
            testId="mcp-examples"
            icon="star"
            title="Ready-made tools"
            subtitle={`${availableCount} you can add in a few steps`}
            button="Look"
          >
            <SettingNote>
              Each one here was checked against its maker&apos;s own page on {EXAMPLES_CHECKED}. The public registry is
              a wider list that nobody here has checked. Nothing is downloaded or connected until you say so.
            </SettingNote>
            <div className="ts-dir-bar">
              <div className="ts-dir-search-row">
                <input
                  type="search"
                  className="text-input ts-dir-search"
                  value={dirQuery}
                  placeholder={
                    dirCategory === 'registry'
                      ? 'Search the public MCP Registry (press Enter)...'
                      : 'Filter plugins by name, category, or capability...'
                  }
                  aria-label="Search plugins and MCP servers"
                  onChange={(e) => setDirQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && dirCategory === 'registry') {
                      e.preventDefault();
                      void searchRegistry(dirQuery);
                    }
                  }}
                  data-testid="mcp-directory-search"
                />
                {dirCategory === 'registry' && (
                  <button
                    type="button"
                    className="secondary small"
                    disabled={registryState.loading || !dirQuery.trim()}
                    onClick={() => void searchRegistry(dirQuery)}
                    data-testid="mcp-registry-search-btn"
                  >
                    {registryState.loading ? 'Searching...' : 'Search registry'}
                  </button>
                )}
              </div>
              <div className="ts-pills" role="tablist" aria-label="Plugin categories">
                <button
                  type="button"
                  role="tab"
                  aria-selected={dirCategory === 'all'}
                  className={`ts-pill${dirCategory === 'all' ? ' active' : ''}`}
                  onClick={() => setDirCategory('all')}
                  data-testid="mcp-cat-all"
                >
                  All ({availableCount})
                </button>
                {MCP_PLUGIN_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={dirCategory === cat}
                    className={`ts-pill${dirCategory === cat ? ' active' : ''}`}
                    onClick={() => setDirCategory(cat)}
                    data-testid={`mcp-cat-${cat}`}
                  >
                    {MCP_PLUGIN_CATEGORY_LABELS[cat]}
                  </button>
                ))}
                <button
                  type="button"
                  role="tab"
                  aria-selected={dirCategory === 'registry'}
                  className={`ts-pill${dirCategory === 'registry' ? ' active' : ''}`}
                  onClick={() => {
                    setDirCategory('registry');
                    if (dirQuery.trim() && registryState.query !== dirQuery.trim()) {
                      void searchRegistry(dirQuery);
                    }
                  }}
                  data-testid="mcp-cat-registry"
                >
                  Public registry
                </button>
              </div>
            </div>

            {dirCategory === 'registry' ? (
              <div className="ts-registry-wrap" data-testid="mcp-registry-panel">
                <p className="ts-help">
                  Searching sends your search text to registry.modelcontextprotocol.io. Entries there are published by
                  third parties and are not reviewed by Nightport: check the web address or command before adding.
                </p>
                {registryState.error && (
                  <p className="ts-error" role="alert" data-testid="mcp-registry-error">
                    {registryState.error}
                  </p>
                )}
                {!registryState.loading && registryState.items.length === 0 && !registryState.error && (
                  <div className="set-card">
                    <SettingNote testId="mcp-registry-empty">
                      {registryState.query
                        ? `No compatible servers found for "${registryState.query}".`
                        : 'Type a service name above and press Enter to search the public MCP Registry.'}
                    </SettingNote>
                  </div>
                )}
                {registryState.items.length > 0 && (
                  <div className="ts-ready">
                    {registryState.items.map((item) => (
                      <div key={item.name} className="set-card ts-example" data-testid={`mcp-registry-${item.name}`}>
                        <div className="ts-example-head">
                          <strong>{item.title}</strong>
                          <div className="ts-badges">
                            <span className="ts-badge">Public registry</span>
                            <span className="ts-badge">{authLabel(item.auth)}</span>
                          </div>
                        </div>
                        <p>{item.description || (item.url ?? `${item.command ?? ''} ${item.args.join(' ')}`.trim())}</p>
                        <button type="button" className="secondary small" onClick={() => open(draftFromRegistry(item))}>
                          Review and set up
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : examples.length === 0 ? (
              <div className="set-card">
                <SettingNote testId="mcp-directory-empty">
                  No verified plugins match "{dirQuery}". Switch to Public registry to search all published MCP servers.
                </SettingNote>
              </div>
            ) : (
              <div className="ts-ready">
                {examples.map((e) => (
                  <div key={e.name} className="set-card ts-example" data-testid={`mcp-example-${e.name}`}>
                    <div className="ts-example-head">
                      <strong>{e.title}</strong>
                      <div className="ts-badges">
                        <span className="ts-badge">{e.maintainer === 'official' ? 'Official' : 'Community'}</span>
                        <span className="ts-badge">{authLabel(e.auth)}</span>
                      </div>
                    </div>
                    <p>{e.blurb}</p>
                    <details className="ts-example-caps">
                      <summary>Can and cannot do</summary>
                      <ul>
                        {e.canDo.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                        {e.cannotDo.map((line) => (
                          <li key={line} className="ts-limit-item">
                            Limit: {line}
                          </li>
                        ))}
                      </ul>
                    </details>
                    <button type="button" className="secondary small" onClick={() => open(draftFromExample(e))}>
                      Set up {e.title}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </FoldingRow>
        </Card>
      )}

      {state && edition === 'private' && (
        <SettingsGroup
          title="Your homelab"
          description="Built in: the homelab's own read-only tools. Separate from the servers above."
          bare
        >
          <div className="panel mcp-list">
            <div className="mcp-row" data-testid="mcp-lab">
              <div className="mcp-main">
                <div className="mcp-title">
                  <strong>Lab AI</strong>
                  <span className="mcp-tag">Built in</span>
                  {state.lab.forClaude && (
                    <span className="mcp-tag" data-testid="lab-claude-tag">
                      In Claude chats
                    </span>
                  )}
                </div>
                <div className="mcp-detail">The homelab's read-only tools, over MCP</div>
                <div className="mcp-choice" id="lab-for-claude">
                  <label className="check mcp-check">
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={state.lab.forClaude}
                      onChange={(e) => {
                        // Shown at once; the saved state comes back right after.
                        const enabled = e.target.checked;
                        setState((cur) => (cur ? { ...cur, lab: { ...cur.lab, forClaude: enabled } } : cur));
                        change(unwrap(api.mcp.setLabForClaude({ enabled })));
                      }}
                      data-testid="lab-for-claude"
                    />
                    <span>
                      <strong>Use the lab in Claude chats</strong>
                      <span className="field-hint">
                        {' '}
                        Claude asks before each run, and what the lab sends back is marked as untrusted data. Open chats
                        get it right away.
                      </span>
                    </span>
                  </label>
                </div>
                <p className="mcp-text">
                  Your homelab's read-only tools. Type <code>/lab</code> in any chat to list them, or{' '}
                  <code>/lab tool_name {'{"argument": "value"}'}</code> to run one. Your local model uses them when you
                  ask it about your servers. Without an app key, the lab asks you to sign in through your browser.
                </p>
                <LabSettings saved={state.lab.appKey} onChanged={() => void load()} onError={onError} />
                {labTools?.loading && (
                  <p className="mcp-note" role="status">
                    {state.lab.appKey ? 'Asking the lab...' : 'Asking the lab. Sign in in your browser if it asks.'}
                  </p>
                )}
                {labTools?.error && (
                  <pre className="mcp-error" role="alert" data-testid="lab-tools-error">
                    {labTools.error}
                  </pre>
                )}
                {labTools?.tools && (
                  <details className="mcp-found" open data-testid="lab-tools">
                    <summary>
                      <Icon name="check" size={13} />
                      {plural(labTools.tools.length, 'read-only tool')}
                      {labTools.excluded?.length ? `, ${labTools.excluded.length} left out (not marked read-only)` : ''}
                    </summary>
                    <ToolList tools={labTools.tools} />
                  </details>
                )}
              </div>
              <div className="mcp-actions">
                <button
                  type="button"
                  className="secondary small"
                  disabled={labTools?.loading}
                  onClick={showLabTools}
                  data-testid="lab-show-tools"
                >
                  Show tools
                </button>
              </div>
            </div>
          </div>
        </SettingsGroup>
      )}

      {connecting && state && (
        <Over>
          <ConnectToolDialog
            taken={state.servers.map((s) => s.name)}
            onSaved={(next, name, tested, more) => {
              setConnecting(false);
              saved(next, name, tested, more);
            }}
            onForm={(tool) => {
              setConnecting(false);
              open(tool ? draftFromParsed(tool) : blankDraft());
            }}
            onClose={() => setConnecting(false)}
          />
        </Over>
      )}

      {dialog && (
        <ToolServerDialog
          key={dialog.n}
          start={dialog.draft}
          projects={projects}
          queued={queue.map((q) => q.name)}
          onSaved={saved}
          onClose={close}
        />
      )}
    </>
  );
}
