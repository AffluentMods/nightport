// Get started remembers where I was: the step, what I picked, and the setup I saved (so Undo still
// works), across leaving the page and restarts. Kept in localStorage; Start over clears it. No React.
import type { ModelRef, SetupPasteClientId, TaskDomain } from '../../electron/shared/types';
import type { ClaudePlan, CreativeTool, Focus } from './recommend';

export const WIZARD_STATE_KEY = 'nightport.getStarted.state';

export type Step = 0 | 1 | 2 | 3;

export interface WizardState {
  step: Step;
  /** Steps opened so far: only those get a check mark. */
  seen: Step[];
  plan: ClaudePlan;
  creative: CreativeTool[];
  focus: Focus[];
  client: SetupPasteClientId;
  /** The model order before "Use this setup", so Undo can put it back. Null: not applied. */
  applied: { before: { taskDomain: TaskDomain; ranking: ModelRef[] }[] } | null;
  /** The skills my picks made Always ready, so unpicking puts back only those. */
  skillsOn: string[];
}

const PLANS: readonly ClaudePlan[] = ['none', 'pro', 'max', 'ultra', 'team'];
const TOOLS: readonly CreativeTool[] = ['tripo', 'meshy', 'elevenlabs', 'blender', 'roblox-studio'];
const FOCUS: readonly Focus[] = ['phone-app', 'website', 'software', 'mobile-games', 'roblox', 'research'];
const CLIENTS: readonly SetupPasteClientId[] = ['claude', 'codex', 'gemini', 'cursor', 'other'];
const isStep = (v: unknown): v is Step => v === 0 || v === 1 || v === 2 || v === 3;

export function defaultWizardState(robloxMode: boolean): WizardState {
  return {
    step: 0,
    seen: [0],
    plan: 'none',
    creative: robloxMode ? ['roblox-studio'] : [],
    focus: robloxMode ? ['roblox'] : [],
    client: 'claude',
    applied: null,
    skillsOn: [],
  };
}

/** Reads what was saved, keeping only values it knows; anything else falls back to the default. */
export function parseWizardState(raw: string | null, robloxMode: boolean): WizardState {
  const d = defaultWizardState(robloxMode);
  if (!raw) return d;
  let v: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return d;
    v = parsed as Record<string, unknown>;
  } catch {
    return d;
  }
  const list = <T>(x: unknown, allowed: readonly T[]): T[] | null =>
    Array.isArray(x) ? [...new Set(x.filter((i): i is T => allowed.includes(i as T)))] : null;
  const step = isStep(v.step) ? v.step : d.step;
  const seen = Array.isArray(v.seen) ? [...new Set(v.seen.filter(isStep))] : d.seen;
  const appliedRaw = v.applied as { before?: unknown } | null | undefined;
  const applied =
    appliedRaw && Array.isArray(appliedRaw.before)
      ? {
          before: appliedRaw.before.filter(
            (r): r is { taskDomain: TaskDomain; ranking: ModelRef[] } =>
              !!r &&
              typeof (r as { taskDomain?: unknown }).taskDomain === 'string' &&
              Array.isArray((r as { ranking?: unknown }).ranking),
          ),
        }
      : null;
  return {
    step,
    seen: seen.includes(step) ? seen : [...seen, step],
    plan: PLANS.includes(v.plan as ClaudePlan) ? (v.plan as ClaudePlan) : d.plan,
    creative: list(v.creative, TOOLS) ?? d.creative,
    focus: list(v.focus, FOCUS) ?? d.focus,
    client: CLIENTS.includes(v.client as SetupPasteClientId) ? (v.client as SetupPasteClientId) : d.client,
    applied,
    skillsOn: Array.isArray(v.skillsOn) ? v.skillsOn.filter((x): x is string => typeof x === 'string') : [],
  };
}

export function loadWizardState(robloxMode: boolean): WizardState {
  try {
    return parseWizardState(localStorage.getItem(WIZARD_STATE_KEY), robloxMode);
  } catch {
    return defaultWizardState(robloxMode);
  }
}

export function saveWizardState(s: WizardState): void {
  try {
    localStorage.setItem(WIZARD_STATE_KEY, JSON.stringify(s));
  } catch {
    // Private storage off: it starts at step 1 next time.
  }
}

export function clearWizardState(): void {
  try {
    localStorage.removeItem(WIZARD_STATE_KEY);
  } catch {
    // Nothing saved to clear.
  }
}
