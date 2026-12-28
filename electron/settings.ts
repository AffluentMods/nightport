// App settings with defaults. Values live in the `settings` table as JSON.
import type { EffortLevel, ProviderId } from './shared/types';
import { EFFORT_LEVELS, PROVIDER_IDS } from './shared/types';
import type { Store } from './store/repo';

/**
 * Deny rules, in Claude Code permission-rule syntax. They go to the Agent SDK as `disallowedTools`,
 * which it enforces in every permission mode. Read and Edit paths follow gitignore patterns:
 * `**` anywhere under the working folder, `~/` the home folder.
 */
export const DEFAULT_DENY_RULES: readonly string[] = [
  'Read(**/.env)',
  'Read(**/.env.local)',
  'Read(**/.env.*.local)',
  'Read(**/.env.production)',
  'Edit(**/.env)',
  'Edit(**/.env.local)',
  'Read(~/.ssh/**)',
  'Read(~/.aws/**)',
  'Read(~/.claude/.credentials.json)',
  'Read(~/.codex/auth.json)',
  'Read(~/.gemini/oauth_creds.json)',
  // Obsidian keeps plugin settings (some with API keys) in .obsidian. The vault's own is also
  // covered by rules Nightport always adds (vault/rules.ts).
  'Read(**/.obsidian/**)',
];

export const DENY_RULES_KEY = 'denyRules';
export const DEFAULTS_KEY = 'providerDefaults';
export const TOOL_LOG_KEY = 'toolEventLog';
export const WINDOW_KEY = 'windowBounds';
export const TIER2_CAP_KEY = 'tier2MonthlyCapUsd';

export const PLAN_EMPTY_KEY = 'whenPlanEmpty';

/** What a chat does when its plan is used up: ask me, or go on by itself once it is back. */
export function whenPlanEmpty(store: Store): 'ask' | 'wait' {
  return store.getSetting<unknown>(PLAN_EMPTY_KEY, 'ask') === 'wait' ? 'wait' : 'ask';
}

/** The monthly cap on Tier 2 API spend in US dollars, or null for none (the Console limit still holds). */
export function tier2Cap(store: Store): number | null {
  const v = store.getSetting<unknown>(TIER2_CAP_KEY, null);
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

/** A rule is a tool name, optionally with a pattern in parentheses: `Bash`, `Read(**\/.env)`, `mcp__server__tool`. */
export const RULE_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\([^()\n]{1,300}\))?$/;

export function validateRules(rules: string[]): { rules: string[]; invalid: string[] } {
  const clean = rules.map((r) => r.trim()).filter(Boolean);
  return {
    rules: [...new Set(clean.filter((r) => RULE_PATTERN.test(r)))],
    invalid: clean.filter((r) => !RULE_PATTERN.test(r)),
  };
}

export const denyRules = (store: Store): string[] => rulesIn(store.getSetting<unknown>(DENY_RULES_KEY, undefined));

/** The rules in what the setting holds, or the ones a new copy starts with. */
export function rulesIn(rules: unknown): string[] {
  return Array.isArray(rules)
    ? rules.filter((r): r is string => typeof r === 'string' && RULE_PATTERN.test(r))
    : [...DEFAULT_DENY_RULES];
}

export type ProviderDefaults = Partial<Record<ProviderId, { model: string | null; effort: EffortLevel | null }>>;

export function providerDefaults(store: Store): ProviderDefaults {
  const raw = store.getSetting<unknown>(DEFAULTS_KEY, {});
  const out: ProviderDefaults = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of PROVIDER_IDS) {
    const v = (raw as Record<string, unknown>)[id] as { model?: unknown; effort?: unknown } | undefined;
    if (!v) continue;
    out[id] = {
      model: typeof v.model === 'string' && v.model ? v.model : null,
      effort: EFFORT_LEVELS.includes(v.effort as EffortLevel) ? (v.effort as EffortLevel) : null,
    };
  }
  return out;
}

/** The tool log was removed (2026-12-03): nothing is written, whatever was saved. */
export function toolEventLogEnabled(_store: Store): boolean {
  return false;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

/** The last window position and size, if one was saved and it looks sane. */
export function savedWindowBounds(store: Store): WindowBounds | null {
  const v = store.getSetting<unknown>(WINDOW_KEY, null) as Partial<WindowBounds> | null;
  if (!v || typeof v !== 'object') return null;
  const nums = [v.x, v.y, v.width, v.height];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (v.width! < 400 || v.height! < 300 || v.width! > 20000 || v.height! > 20000) return null;
  return { x: v.x!, y: v.y!, width: v.width!, height: v.height!, maximized: v.maximized === true };
}
