// The tier map (Phase 10.1, remade 2026-11-19): Tier 1 Local (Ollama), Tier 2 Plan (Codex), Tier 3
// Build (Claude). Which tier each model is in, its role, and its priority inside the tier.
// Only the Settings screen changes it, through IPC. Nothing a model can reach (the memory tools, the
// stdio server) has a way to write it.
import type { DatabaseSync } from 'node:sqlite';
import type { ProviderId, Tier, TierEntry, TierProvider, TierRole } from '../shared/types';
import { UserError } from './repo';

interface Row {
  provider: TierProvider;
  tier: Tier;
  role: TierRole;
  priority: number;
  enabled: number;
}

const toEntry = (r: Row): TierEntry => ({
  provider: r.provider,
  tier: r.tier,
  role: r.role,
  priority: r.priority,
  enabled: r.enabled === 1,
});

/** A tier's job, which is its models' role: Tier 1 answers, Tier 2 plans and reviews, Tier 3 builds. */
export const TIER_ROLE: Record<Tier, TierRole> = { 1: 'answer', 2: 'plan', 3: 'build' };

/** Models that can change files. They stay in Tier 3, so Tiers 1 and 2 never act. */
const ACTING: ReadonlySet<TierProvider> = new Set(['claude']);

export class Tiers {
  constructor(private readonly db: DatabaseSync) {}

  list(): TierEntry[] {
    return (
      this.db
        .prepare('SELECT provider, tier, role, priority, enabled FROM tiers ORDER BY tier, priority, provider')
        .all() as unknown as Row[]
    ).map(toEntry);
  }

  /** A model's row; null for a model outside the tiers (Gemini). */
  get(provider: ProviderId): TierEntry | null {
    const row = this.db
      .prepare('SELECT provider, tier, role, priority, enabled FROM tiers WHERE provider = ?')
      .get(provider) as unknown as Row | undefined;
    return row ? toEntry(row) : null;
  }

  /** Changes one model's row. Returns the whole map. Called only from Settings. */
  set(e: TierEntry): TierEntry[] {
    if (ACTING.has(e.provider) && e.tier !== 3)
      throw new UserError(
        'Claude through Claude Code can change files, so it stays in Tier 3. Tiers 1 and 2 never act.',
        'sb_tier_acts',
      );
    const r = this.db
      .prepare('UPDATE tiers SET tier = ?, role = ?, priority = ?, enabled = ? WHERE provider = ?')
      .run(e.tier, TIER_ROLE[e.tier], e.priority, e.enabled ? 1 : 0, e.provider);
    if (r.changes === 0) throw new UserError("That model isn't in the tier map.");
    return this.list();
  }

  /** Enabled models in a tier, highest priority first; `ready` filters out ones that can't answer now. */
  inTier(tier: Tier, ready: (p: TierProvider) => boolean = () => true): TierProvider[] {
    return this.list()
      .filter((t) => t.tier === tier && t.enabled && ready(t.provider))
      .map((t) => t.provider);
  }
}
