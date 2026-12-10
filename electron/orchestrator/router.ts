// The capability router: which model a specialist role runs on for one game. Pure: it is given the
// role, the user's ranked matrix, what is connected, and a way to ask the budget; it returns a choice
// and the reasons in words. It only picks who does the work. It grants nothing: a tool that asks on
// a card still asks, whoever was routed.
import type {
  BudgetDecision,
  EffortLevel,
  ModelRef,
  OrchestratorRole,
  ProviderId,
  RoleAssignment,
  TaskDomain,
} from '../shared/types';

/** A provider that can take work now. */
export interface ConnectedProvider {
  provider: ProviderId;
  /** Signed in and not out of usage. */
  healthy: boolean;
  /** The model it runs when none is named (for telling model families apart on shared providers). */
  defaultModel?: string | null;
}

export interface RouteInput {
  role: OrchestratorRole;
  /** The user's ranked order for the role's kind of task. */
  ranking: ModelRef[];
  connected: ConnectedProvider[];
  /** Reviews go to another model family than the builder's, when two or more are connected. */
  crossModelReview: boolean;
  /** Who builds this game (the coding role's routed model), if known. */
  builder?: ModelRef | null;
  /** The game's budget for a provider at an effort; left out: no budget. */
  budget?(provider: ProviderId, effort: EffortLevel | null): BudgetDecision;
}

/** The maker of a model: what "a different model" means for a review. */
export function modelFamily(provider: ProviderId, model?: string | null): string {
  if (provider === 'claude' || provider === 'claude-api') return 'anthropic';
  if (provider === 'codex') return 'openai';
  if (provider === 'gemini') return 'google';
  const m = (model ?? '').toLowerCase();
  // A provider that serves many makers' models (an API key, a router service, Ollama): by the name.
  if (/claude/.test(m)) return 'anthropic';
  if (/gpt|(^|[/:-])o[1-9]\b|codex|openai/.test(m)) return 'openai';
  if (/gemini|gemma|google/.test(m)) return 'google';
  if (/llama|meta/.test(m)) return 'meta';
  if (/mistral|mixtral|codestral/.test(m)) return 'mistral';
  if (/deepseek/.test(m)) return 'deepseek';
  if (/qwen/.test(m)) return 'qwen';
  return m ? `${provider}:${m.split(/[/:]/)[0]}` : provider;
}

const REVIEW_DOMAINS: readonly TaskDomain[] = ['security_review'];
const key = (r: ModelRef) => `${r.provider}|${r.model ?? ''}`;
const FAMILY_SKIP = "is the builder's model family, and a review goes to a different one.";
const AT_LIMIT = 'at its limit';

/**
 * Routes one role. The order tried: the role's own default, the user's ranking for that kind of
 * task, the role's fallback chain, then anything else connected (a local model last). A candidate
 * is skipped when it isn't connected or healthy, when a review would land on the builder's family,
 * or when the game's budget sends the work to a fallback. A budget that says pause stops the routing.
 */
export function resolveSpecialistAssignment(i: RouteInput): RoleAssignment {
  const { role } = i;
  const base = {
    roleId: role.id,
    roleName: role.name,
    taskDomain: role.taskDomain,
    crossModelApplied: false,
  };
  const live = new Map(i.connected.filter((c) => c.healthy).map((c) => [c.provider, c]));
  if (!live.size)
    return {
      ...base,
      status: 'unavailable',
      provider: null,
      model: null,
      effort: null,
      reasons: ['No model is connected and ready. Connect one in Settings.'],
    };

  const candidates: ModelRef[] = [];
  const seen = new Set<string>();
  const push = (r: ModelRef | null | undefined) => {
    if (!r || seen.has(key(r))) return;
    seen.add(key(r));
    candidates.push({ provider: r.provider, model: r.model ?? null });
  };
  if (role.defaultProvider) push({ provider: role.defaultProvider, model: role.defaultModel });
  for (const r of i.ranking) push(r);
  for (const r of role.fallbackChain) push(r);
  const rest = [...live.keys()].sort((a, b) => Number(a === 'ollama') - Number(b === 'ollama'));
  for (const p of rest) if (!candidates.some((c) => c.provider === p)) push({ provider: p });

  const familyOf = (r: ModelRef) => modelFamily(r.provider, r.model ?? live.get(r.provider)?.defaultModel);
  const families = new Set(candidates.filter((c) => live.has(c.provider)).map(familyOf));
  const builderFamily = i.builder ? familyOf(i.builder) : null;
  const mustDiffer =
    i.crossModelReview && REVIEW_DOMAINS.includes(role.taskDomain) && builderFamily !== null && families.size >= 2;

  const attempt = (differ: boolean): RoleAssignment & { hardPause: boolean } => {
    const reasons: string[] = [];
    let effort = role.effort;
    let movedOffBuilder = false;
    for (const c of candidates) {
      if (!live.has(c.provider)) {
        reasons.push(`${c.provider} is not connected or is out of usage.`);
        continue;
      }
      if (differ && familyOf(c) === builderFamily) {
        reasons.push(`${c.provider} ${FAMILY_SKIP}`);
        movedOffBuilder = true;
        continue;
      }
      const d = i.budget?.(c.provider, effort) ?? null;
      if (d && !d.allowed) {
        reasons.push(d.reason);
        if (d.action === 'pause')
          return { ...base, status: 'paused', provider: null, model: null, effort: null, reasons, hardPause: true };
        continue;
      }
      if (d?.action === 'downgrade_effort' && d.downgradedEffort) {
        reasons.push(d.reason);
        effort = d.downgradedEffort;
      }
      if (c !== candidates[0]) reasons.push(`Routed to ${c.provider}${c.model ? ` (${c.model})` : ''}.`);
      return {
        ...base,
        status: 'assigned',
        provider: c.provider,
        model: c.model ?? null,
        effort,
        crossModelApplied: movedOffBuilder,
        reasons,
        hardPause: false,
      };
    }
    // Every candidate was at its limit and sent on: with nowhere left to go, the game waits.
    const budgetStopped = reasons.some((r) => r.includes(AT_LIMIT));
    return {
      ...base,
      status: budgetStopped ? 'paused' : 'unavailable',
      provider: null,
      model: null,
      effort: null,
      reasons: [
        ...reasons,
        budgetStopped ? "No fallback is left within this game's budget." : 'No connected model can take this role.',
      ],
      hardPause: false,
    };
  };

  let { hardPause, ...result } = attempt(mustDiffer);
  // The review rule yields when it would leave the review with no model at all: a review by the
  // builder's own family is better than none, and the reasons say so.
  if (mustDiffer && result.status !== 'assigned' && !hardPause) {
    const { hardPause: _again, ...second } = attempt(false);
    if (second.status === 'assigned')
      result = {
        ...second,
        crossModelApplied: false,
        reasons: [
          ...result.reasons,
          "No other model family can take the review right now, so it stays on the builder's.",
          ...second.reasons,
        ],
      };
  }
  return result;
}

/**
 * Routes a whole team: the builder (the first coding role) first, so the reviewer can be kept off
 * its model family.
 */
export function routeTeam(
  roles: OrchestratorRole[],
  o: Omit<RouteInput, 'role' | 'ranking' | 'builder'> & { rankingFor(domain: TaskDomain): ModelRef[] },
): RoleAssignment[] {
  const out = new Map<string, RoleAssignment>();
  const builderRole = roles.find((r) => r.taskDomain === 'coding');
  let builder: ModelRef | null = null;
  if (builderRole) {
    const a = resolveSpecialistAssignment({ ...o, role: builderRole, ranking: o.rankingFor('coding') });
    out.set(builderRole.id, a);
    if (a.status === 'assigned' && a.provider) builder = { provider: a.provider, model: a.model };
  }
  for (const role of roles) {
    if (out.has(role.id)) continue;
    out.set(role.id, resolveSpecialistAssignment({ ...o, role, ranking: o.rankingFor(role.taskDomain), builder }));
  }
  return roles.map((r) => out.get(r.id)!);
}
