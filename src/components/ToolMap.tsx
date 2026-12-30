import { useState } from 'react';
import tools from '../../electron/shared/toolSources.json';
import evidence from '../../electron/shared/workflowEvidence.json';
import workflows from '../../electron/shared/workflows.json';
import { TOOL_NAMES, type LiveTools } from '../getStarted/liveStatus';
import type { CreativeTool } from '../getStarted/recommend';
import { isRemote } from '../remote/bridge';
import './tool-map.css';

const PREFS = 'nightport.preferredProductionTools';
function loadPreferences(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PREFS) ?? '[]');
    return Array.isArray(list) ? tools.filter((t) => list.includes(t.name)).map((t) => t.name) : [];
  } catch {
    return [];
  }
}
const keys: Record<string, string> = { Tripo3D: 'tripo3d', Meshy: 'meshy', ElevenLabs: 'elevenlabs' };
export function setupStatus(name: string, live: LiveTools, creative: readonly CreativeTool[]) {
  const match = live.servers.find(
    (s) => s.enabled && s.name.toLowerCase().includes(name.replace(/ MCP$/, '').toLowerCase()),
  );
  if (keys[name] && live.createKeys.includes(keys[name])) return 'Create Studio key saved';
  if (match)
    return match.oauthExpired
      ? 'Sign-in expired'
      : !('projectIds' in match) || match.projectIds === null
        ? 'Possible MCP match'
        : 'Project-specific MCP match';
  return creative.some((c) => TOOL_NAMES[c] === name) ? 'In your setup' : '';
}
export function ToolMap({
  live,
  creative,
  onMcp,
  onCreate,
}: {
  live: LiveTools;
  creative: CreativeTool[];
  onMcp(): void;
  onCreate(): void;
}) {
  const [job, choose] = useState(workflows[0]!);
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [preferred, setPreferred] = useState(loadPreferences);
  const [freeOnly, setFreeOnly] = useState(false);
  function toggle(name: string) {
    const next = preferred.includes(name) ? preferred.filter((n) => n !== name) : [...preferred, name];
    setPreferred(next);
    setNotice('');
    try {
      localStorage.setItem(PREFS, JSON.stringify(next));
    } catch {
      setNotice('Preferences only apply while this page is open.');
    }
  }
  if (isRemote) return null;
  const shown = workflows.filter((w) =>
    [w.name, ...w.tools].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const active = shown.includes(job) ? job : shown[0];
  const options = tools
    .filter((t) => active?.tools.includes(t.name) && (!freeOnly || t.cost.startsWith('Free')))
    .map((t) => ({ ...t, status: setupStatus(t.name, live, creative) }))
    .sort(
      (a, b) =>
        Number(preferred.includes(b.name)) - Number(preferred.includes(a.name)) ||
        Number(!!b.status) - Number(!!a.status),
    );
  const notes = evidence.filter(
    (e) =>
      e.workflow === active?.name &&
      (!freeOnly || !['Tripo API pricing', 'Meshy API pricing', 'ElevenLabs non-EEA terms'].includes(e.label)),
  );
  const copy = async () => {
    if (!active) return;
    const prompt = [
      'Help me with ' +
        active.name +
        '. Use my existing setup first. Verify availability and project permissions before assuming any tool works. Ask before installing, spending, uploading, reading diagnostics or changing accounts.',
      active.steps,
      active.check,
      ...notes.map((e) => e.note + ' ' + e.url),
      freeOnly
        ? 'Use only free options. Verify license and plan limits first.'
        : 'Check current plan and price before recommending a paid tool.',
      ...options.filter((t) => preferred.includes(t.name)).map((t) => 'I prefer ' + t.name + '.'),
      ...options.map(
        (t) => t.name + ' (' + t.cost + ', ' + (t.status || 'unconfirmed') + '): ' + t.about + ' ' + t.url,
      ),
      'Return a plan, a small working example and concrete checks. Report what remains untested.',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(prompt);
      setNotice('Copied. Paste into your project chat.');
    } catch {
      setNotice('Clipboard unavailable. Select the steps to copy them.');
    }
  };
  return (
    <details className="tool-map">
      <summary>
        Explore tools and workflows{' '}
        <span>
          {workflows.length} workflows / {tools.length} tools
        </span>
      </summary>
      <p>
        Start with your current tools. These are alternatives. A saved key or matching MCP server name does not prove
        the tool works in your project.
      </p>
      <input
        type="search"
        aria-label="Find a workflow or tool"
        placeholder="Find a workflow or tool"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          setNotice('');
        }}
      />
      <label className="tm-check">
        <input
          type="checkbox"
          checked={freeOnly}
          onChange={(e) => {
            setFreeOnly(e.target.checked);
            setNotice('');
          }}
        />
        Show tools with free options only
      </label>
      {active ? (
        <div className="tm-layout">
          <nav aria-label="Workflows">
            {shown.map((w) => (
              <button
                className="ghost"
                key={w.name}
                type="button"
                aria-pressed={active === w}
                onClick={() => {
                  choose(w);
                  setNotice('');
                }}
              >
                {w.name}
              </button>
            ))}
          </nav>
          <section>
            <h2>{active.name}</h2>
            <ol>
              {active.steps.split('. ').map((s) => (
                <li key={s}>{s.replace(/\.$/, '')}.</li>
              ))}
            </ol>
            <p>
              <strong>Check the result</strong> {active.check}
            </p>
            {!!notes.length && (
              <details>
                <summary>Sources and limits ({notes.length})</summary>
                {notes.map((e) => (
                  <p key={e.url}>
                    {e.note}{' '}
                    <a href={e.url} target="_blank" rel="noreferrer">
                      {e.label}
                    </a>{' '}
                    · {e.checked}
                  </p>
                ))}
              </details>
            )}
            {!options.length && <p>No verified free option listed. Clear the filter for other choices.</p>}
            {options.map((t) => (
              <article key={t.name}>
                <div>
                  <a href={t.url} target="_blank" rel="noreferrer">
                    {t.name} ↗
                  </a>
                  <span>{t.cost}</span>
                  <button
                    type="button"
                    className="ghost small"
                    aria-label={'Prefer ' + t.name}
                    aria-pressed={preferred.includes(t.name)}
                    onClick={() => toggle(t.name)}
                  >
                    {preferred.includes(t.name) ? 'Preferred' : 'Prefer'}
                  </button>
                </div>
                {t.status && <strong>{t.status}</strong>}
                <p>{t.about}</p>
              </article>
            ))}
            <p>
              Links open official setup pages. Check current terms before use. MCP servers give an AI tools. Review each
              server and restrict it to the projects that need it.
            </p>
            <div className="tm-controls">
              <button type="button" onClick={() => void copy()}>
                Copy plan for chat
              </button>
              <button className="secondary" type="button" onClick={onMcp}>
                Tools and MCP
              </button>
              {options.some((t) => keys[t.name]) && (
                <button className="secondary" type="button" onClick={onCreate}>
                  Create Studio
                </button>
              )}
            </div>
            <div role="status">{notice}</div>
          </section>
        </div>
      ) : (
        <p role="status">No matching workflow. Try a tool name or clear the search.</p>
      )}
    </details>
  );
}
