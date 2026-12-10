// Plan tiers and the weighted token count the pacer works in. A subscription plan doesn't say how
// many tokens its window holds, so each tier starts from a rough guess and is corrected every time a
// real usage reading comes in (pacer.ts). No Electron imports.
import type { BudgetTierId, EffortLevel, ProviderId } from '../shared/types';

export interface TierPreset {
  id: BudgetTierId;
  label: string;
  /** Weighted tokens between real usage checks. 0: never checked (nothing to check). */
  probeDeltaTokens: number;
  /** First guess at the weighted tokens in 100% of the window. 0: unlimited or measured in dollars. */
  estimatedWindowTokens: number;
  /** Measured against a monthly spend instead of a plan's window. */
  usd: boolean;
  /** Never limited: a model running on this PC. */
  unlimited: boolean;
}

export const TIER_PRESETS: Record<BudgetTierId, TierPreset> = {
  tier_20: {
    id: 'tier_20',
    label: '$20 plan',
    probeDeltaTokens: 2_000_000,
    estimatedWindowTokens: 20_000_000,
    usd: false,
    unlimited: false,
  },
  tier_100: {
    id: 'tier_100',
    label: '$100 plan',
    probeDeltaTokens: 5_000_000,
    estimatedWindowTokens: 100_000_000,
    usd: false,
    unlimited: false,
  },
  tier_200: {
    id: 'tier_200',
    label: '$200 plan',
    probeDeltaTokens: 10_000_000,
    estimatedWindowTokens: 200_000_000,
    usd: false,
    unlimited: false,
  },
  api_usd: {
    id: 'api_usd',
    label: 'API key (monthly spend cap)',
    probeDeltaTokens: 0,
    estimatedWindowTokens: 0,
    usd: true,
    unlimited: false,
  },
  ollama_local: {
    id: 'ollama_local',
    label: 'Local Ollama (free)',
    probeDeltaTokens: 0,
    estimatedWindowTokens: 0,
    usd: false,
    unlimited: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    probeDeltaTokens: 5_000_000,
    estimatedWindowTokens: 100_000_000,
    usd: false,
    unlimited: false,
  },
};

/** The tier a provider starts on before the user picks one. */
export function defaultTierFor(provider: ProviderId): BudgetTierId {
  if (provider === 'ollama') return 'ollama_local';
  if (provider === 'claude-api' || provider === 'api') return 'api_usd';
  return 'tier_20';
}

/** How much each kind of token counts: output costs a plan the most, a cache read the least. */
export const TOKEN_WEIGHTS = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 } as const;

export interface TurnTokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

const whole = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** One turn's tokens as a single weighted count. */
export function weightedTokens(t: TurnTokens): number {
  return Math.round(
    whole(t.inputTokens) * TOKEN_WEIGHTS.input +
      whole(t.outputTokens) * TOKEN_WEIGHTS.output +
      whole(t.cacheReadTokens) * TOKEN_WEIGHTS.cacheRead +
      whole(t.cacheWriteTokens) * TOKEN_WEIGHTS.cacheWrite,
  );
}

const EFFORT_ORDER: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** One step down in effort, or null when it is already the lowest. */
export function lowerEffort(effort: EffortLevel | null | undefined): EffortLevel | null {
  const i = EFFORT_ORDER.indexOf(effort ?? 'medium');
  return i > 0 ? EFFORT_ORDER[i - 1]! : null;
}
