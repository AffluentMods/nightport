import { useEffect, useState } from 'react';
import {
  type McpProbeResult,
  type McpServerView,
  type McpState,
  type ParsedMcpServer,
} from '../../electron/shared/mcp';
import { api, unwrap } from '../api';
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
  draftFromSetupText,
  draftFromView,
} from './ToolServerDialog';
import { TOOL_SERVER_OFFERED, takeToolServer } from '../toolServerHandoff';
import { TOOL_SERVER_EXAMPLES } from './toolServerExamples';
import './toolservers.css';

// Settings, Tool servers (MCP servers): what a tool server is in a sentence, the ones I have (each
// a row: what it is, whether it works, Edit, an on and off switch), ready-made examples, and one
// button to add another. Adding and editing happen in one dialog (ToolServerDialog). The homelab's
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
        Not working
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
  const [state, setState] = useState<McpState | null>(null);
  const [projects, setProjects] = useState<{ id: number; name: string }[]>([]);
  /** The dialog, when it's open. `n` remounts it for the next server from the same setup text. */
  const [dialog, setDialog] = useState<{ n: number; draft: ToolServerDraft } | null>(null);
  /** Servers still to review from pasted setup text, after the one in the dialog. */
  const [queue, setQueue] = useState<ParsedMcpServer[]>([]);
  const [tests, setTests] = useState<Record<string, Test>>({});
  const [labTools, setLabTools] = useState<LabTools | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () => unwrap(api.mcp.list()).then(setState).catch(report);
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

  const showLabTools = () => {
    setLabTools({ loading: true });
    unwrap(api.mcp.labTools())
      .then((r) => setLabTools({ loading: false, tools: r.tools, excluded: r.excluded }))
      .catch((e: unknown) => setLabTools({ loading: false, error: e instanceof Error ? e.message : String(e) }));
  };

  const who = (s: McpServerView) => {
    if (s.projectIds === null) return 'All chats';
    const names = s.projectIds.map((id) => projects.find((p) => p.id === id)?.name).filter(Boolean);
    if (names.length === 0) return 'No project it was for is left';
    return names.length <= 2 ? `Only ${names.join(' and ')}` : `Only ${names.length} projects`;
  };
  const examples = TOOL_SERVER_EXAMPLES.filter((e) => !state?.servers.some((s) => s.name === e.name));

  return (
    <>
      <SettingsGroup
        title="Tool servers"
        id="mcp-servers"
        description="A tool server gives your chats something new they can do, like making a 3D model or looking things up in a service you use. Each one comes from its maker (their pages call it an MCP server). Normal chats don't need any."
        bare
      >
        {state ? (
          <div className="set-card ts-list" data-testid="mcp-servers">
            {state.servers.length === 0 && (
              <SettingNote testId="mcp-none">None yet. Add one below, or start from an example.</SettingNote>
            )}
            {state.servers.map((s) => {
              const t = tests[s.name];
              const done = t && !t.running ? t.result : null;
              return (
                <div key={s.name} className={`ts-row${s.enabled ? '' : ' off'}`} data-testid={`mcp-server-${s.name}`}>
                  <span className="ts-tile" aria-hidden="true">
                    <Icon name={s.transport === 'stdio' ? 'terminal' : 'external'} size={16} />
                  </span>
                  <div className="ts-text">
                    <strong>{s.name}</strong>
                    <span className="ts-line">
                      <Status test={tests[s.name]} enabled={s.enabled} testId={`mcp-status-${s.name}`} />
                      <span>{s.transport === 'stdio' ? 'A program on this PC' : 'A web address'}</span>
                      <span>{who(s)}</span>
                      {s.secretNames.length > 0 && <span>{plural(s.secretNames.length, 'key')} kept encrypted</span>}
                    </span>
                    {done && !done.ok && (
                      <pre className="mcp-error" role="alert" data-testid={`mcp-test-result-${s.name}`}>
                        {done.error}
                      </pre>
                    )}
                    {done?.ok && done.tools.length > 0 && (
                      <details className="mcp-found" data-testid={`mcp-test-result-${s.name}`}>
                        <summary>
                          <Icon name="check" size={13} />
                          See its {plural(done.tools.length, 'tool')}
                        </summary>
                        <ToolList tools={done.tools} />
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
            <div className="ts-row ts-addrow">
              <span className="ts-tile" aria-hidden="true">
                <Icon name="plus" size={16} />
              </span>
              <div className="ts-text">
                <strong>Add a tool server</strong>
                <span className="ts-line">
                  Paste what its page gives you, type the command it says to run, or give its web address.
                </span>
              </div>
              <div className="ts-ctl">
                <button
                  type="button"
                  onClick={() => {
                    setQueue([]);
                    open(blankDraft());
                  }}
                  data-testid="mcp-add"
                >
                  <Icon name="plus" size={14} />
                  Add a tool server
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="muted">Loading...</p>
        )}
      </SettingsGroup>

      {state && examples.length > 0 && (
        <SettingsGroup
          title="Ready to add"
          description="Servers people often add. Each opens the same steps with its maker's setup text already filled in. Nothing is downloaded until you add or test it."
          bare
          testId="mcp-examples"
        >
          <div className="ts-ready">
            {examples.map((e) => (
              <div key={e.name} className="set-card ts-example" data-testid={`mcp-example-${e.name}`}>
                <strong>{e.title}</strong>
                <p>{e.blurb}</p>
                <button type="button" className="secondary small" onClick={() => open(draftFromExample(e))}>
                  Set up {e.title}
                </button>
              </div>
            ))}
          </div>
        </SettingsGroup>
      )}

      {state && (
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
