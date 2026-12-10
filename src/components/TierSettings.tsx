import { useEffect, useState } from 'react';
import type { Tier, TierEntry, TierWeek } from '../../electron/shared/types';
import { TIERS } from '../../electron/shared/types';
import { api, unwrap } from '../api';

const NAMES: Record<TierEntry['provider'], string> = {
  'claude-api': 'Claude (API, Sonnet)',
  ollama: 'Ollama (on this PC)',
  codex: 'Codex',
  claude: 'Claude (Claude Code)',
};

const TIER_JOBS: Record<Tier, string> = {
  1: 'Tier 1: local, quick answers',
  2: 'Tier 2: plans and reviews',
  3: 'Tier 3: builds',
};

/** The tier map: which model answers, plans or builds (its tier says which). Only this screen changes it. */
export function TierSettings({ onError }: { onError(message: string): void }) {
  const [tiers, setTiers] = useState<TierEntry[] | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    unwrap(api.tiers.list()).then(setTiers).catch(report);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (entry: TierEntry) =>
    void unwrap(api.tiers.set(entry))
      .then(setTiers)
      .catch((e: unknown) => {
        report(e);
        void unwrap(api.tiers.list()).then(setTiers);
      });

  if (!tiers) return null;
  return (
    <>
      <h2>Tiers</h2>
      <p className="muted">
        Quick, simple things go to your local model, plans go to Codex, and Claude builds. Tiers 1 and 2 never act; only
        Tier 3 changes files. Claude and Codex can also hand small jobs to the local model, so your plans go to the work
        only they can do. A model can propose moving work up a tier, but only you send it on.
      </p>
      <div className="panel">
        <table className="status-table tier-table" data-testid="tier-map">
          <thead>
            <tr>
              <th>Model</th>
              <th>Tier</th>
              <th>Priority</th>
              <th>On</th>
            </tr>
          </thead>
          <tbody>
            {/* Claude through the API stays off without a key, so it isn't shown. */}
            {tiers
              .filter((t) => t.provider !== 'claude-api' || t.enabled)
              .map((t) => (
                <tr key={t.provider} data-testid={`tier-${t.provider}`}>
                  <td className="status-name">{NAMES[t.provider]}</td>
                  <td>
                    <select
                      value={t.tier}
                      aria-label={`${NAMES[t.provider]} tier`}
                      disabled={t.provider === 'claude'}
                      title={
                        t.provider === 'claude' ? 'Claude Code can change files, so it stays in Tier 3.' : undefined
                      }
                      onChange={(e) => save({ ...t, tier: Number(e.target.value) as Tier })}
                    >
                      {TIERS.map((n) => (
                        <option key={n} value={n}>
                          {TIER_JOBS[n]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="text-input priority-input"
                      type="number"
                      min={0}
                      max={1000}
                      defaultValue={t.priority}
                      aria-label={`${NAMES[t.provider]} priority`}
                      data-testid={`tier-priority-${t.provider}`}
                      onBlur={(e) => {
                        const n = Math.round(Number(e.target.value));
                        if (Number.isFinite(n) && n !== t.priority && n >= 0 && n <= 1000) save({ ...t, priority: n });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={t.enabled}
                      aria-label={`${NAMES[t.provider]} on`}
                      onChange={(e) => save({ ...t, enabled: e.target.checked })}
                    />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <h3>Outside the tiers</h3>
      <ul className="plain-list outside-tiers" data-testid="outside-tiers">
        <li>
          <strong>Images.</strong> Gemini makes them, or ComfyUI on this PC when you ask for a local one. Type{' '}
          <code>/image</code> in any chat; Claude and your local model can make them too. Set up under Images and local
          AI.
        </li>
        <li>
          <strong>Homelab assistant.</strong> Your lab's read-only tools, from <code>/lab</code>. Your local model can
          look things up there when you ask it about your servers. Set up under Settings, Tools.
        </li>
        <li>
          <strong>Commands.</strong> <code>/status</code>, <code>/helper</code> and the rest run in Nightport itself and
          never reach a model.
        </li>
      </ul>
      <TierWeekTable />
    </>
  );
}

/** The last 7 days by tier (the source's experiment 11): what each tier did, and how often I moved work. */
function TierWeekTable() {
  const [week, setWeek] = useState<TierWeek[] | null>(null);
  useEffect(() => {
    unwrap(api.tiers.economics())
      .then(setWeek)
      .catch(() => setWeek(null));
  }, []);
  if (!week) return null;
  return (
    <>
      <h3>This week by tier</h3>
      <div className="panel">
        <table className="status-table tier-week" data-testid="tier-week">
          <thead>
            <tr>
              <th>Tier</th>
              <th>My messages</th>
              <th>Tokens</th>
              <th>Cost</th>
              <th>Rerouted</th>
              <th>Overridden</th>
            </tr>
          </thead>
          <tbody>
            {week.map((w) => (
              <tr key={w.tier} data-testid={`tier-week-${w.tier}`}>
                <td>Tier {w.tier}</td>
                <td>{w.messages}</td>
                <td>{(w.inputTokens + w.outputTokens).toLocaleString()}</td>
                <td>${w.costUsd.toFixed(2)}</td>
                <td>{w.reroutes}</td>
                <td>{w.overrides}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small-label">
        Rerouted: sent here by a prefix, /route or Change. Overridden: by /route or Change, against the router. Cost is
        exact for Claude (API) and estimated for the others.
      </p>
    </>
  );
}
