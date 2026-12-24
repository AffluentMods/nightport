// _status.json at the vault root (Phase 10.6), for a status display to read: models by tier, paused chats,
// what's waiting for me, budget ratios and rule denials. Counts and ids only: no secrets, no message
// text, no chat titles or handoff summaries (those can come from a model). Rewritten a couple of
// seconds after a change, atomically, so a reader never sees half a file, and only when it says
// something new. It is worked out after every step of every chat, so each of its queries has an index
// (migration 043; status-cost.test.ts holds that). No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { PROVIDER_NAMES, type ProviderId, type Tier } from '../shared/types';
import type { Tiers } from '../store/tiers';
import { type SmallFiles, writtenHere } from '../small-files';

export const STATUS_FILE = '_status.json';
export const STATUS_SCHEMA = 1;

export interface StatusDeps {
  db: DatabaseSync;
  tiers: Tiers;
  /** Whether a model can take a message now (signed in, has a key, not resting). */
  ready(provider: ProviderId): boolean;
  /** Models with a turn running in some chat. */
  busy(): Set<ProviderId>;
  /** Permission requests waiting for me, across chats. */
  waitingPermissions(): number;
  tier2: { spent(): number; cap(): number | null };
  now?(): Date;
  /** Names its work to the freeze recorder (perf-monitor.ts); the answer ends it. */
  op?(name: string): () => void;
}

export interface VaultStatus {
  schema: number;
  generated_at: string;
  models: { provider: ProviderId; name: string; tier: Tier; enabled: boolean; ready: boolean; busy: boolean }[];
  paused_chats: { count: number; ids: number[] };
  waiting: { handoffs: number; handoff_ids: number[]; permissions: number; notes: number };
  budgets: {
    tier2: { spent_usd: number; cap_usd: number | null; ratio: number | null; exact: true };
    router: { spent_usd: number; exact: true };
  };
  rule_denials_24h: number;
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;

export function vaultStatus(d: StatusDeps): VaultStatus {
  const { db } = d;
  const busy = d.busy();
  const paused = (
    db.prepare('SELECT id FROM chats WHERE paused_at IS NOT NULL AND archived_at IS NULL ORDER BY id').all() as {
      id: number;
    }[]
  ).map((r) => r.id);
  const drafts = (
    db.prepare("SELECT id FROM handoffs WHERE status = 'draft' ORDER BY id").all() as { id: number }[]
  ).map((r) => r.id);
  const notes = (db.prepare("SELECT COUNT(*) AS n FROM notes WHERE status = 'pending'").get() as { n: number }).n;
  const denials = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM tool_events WHERE decision = 'rule_denied' AND created_at >= datetime('now', '-1 day')",
      )
      .get() as { n: number }
  ).n;
  const router = (
    db
      .prepare(
        "SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage_events WHERE provider = 'router' AND created_at >= datetime('now', 'start of month')",
      )
      .get() as { c: number }
  ).c;
  const spent = d.tier2.spent();
  const cap = d.tier2.cap();
  return {
    schema: STATUS_SCHEMA,
    generated_at: (d.now?.() ?? new Date()).toISOString(),
    models: d.tiers.list().map((t) => ({
      provider: t.provider as ProviderId,
      name: PROVIDER_NAMES[t.provider as ProviderId],
      tier: t.tier,
      enabled: t.enabled,
      ready: t.enabled && d.ready(t.provider as ProviderId),
      busy: busy.has(t.provider as ProviderId),
    })),
    paused_chats: { count: paused.length, ids: paused },
    waiting: { handoffs: drafts.length, handoff_ids: drafts, permissions: d.waitingPermissions(), notes },
    budgets: {
      tier2: {
        spent_usd: round(spent),
        cap_usd: cap,
        ratio: cap === null ? null : cap > 0 ? round(spent / cap) : 1,
        exact: true,
      },
      router: { spent_usd: round(router), exact: true },
    },
    rule_denials_24h: denials,
  };
}

/** Writes _status.json a moment after the last change, and on a slow timer so the time stays fresh. */
export class StatusWriter {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly refresh: ReturnType<typeof setInterval>;
  /** What the file says now, but for its time. */
  private written = '';

  constructor(
    private readonly root: string,
    private readonly deps: StatusDeps,
    private readonly delayMs = 2000,
    private readonly onError: (e: unknown) => void = () => undefined,
    private readonly files: SmallFiles = writtenHere,
  ) {
    this.refresh = setInterval(() => this.flush(), 5 * 60_000);
    this.refresh.unref?.();
  }

  /** Something changed: write within a couple of seconds, once, however many changes come in. */
  schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush(true);
    }, this.delayMs);
    this.timer.unref?.();
  }

  /** Writes it now; `ifChanged`: only when more than its time would change (the slow timer keeps that fresh). */
  flush(ifChanged = false): void {
    const done = this.deps.op?.('background:status');
    try {
      const status = vaultStatus(this.deps);
      const says = JSON.stringify({ ...status, generated_at: '' });
      if (ifChanged && says === this.written) return;
      this.written = says;
      this.files.replace(path.join(this.root, STATUS_FILE), `${JSON.stringify(status, null, 2)}\n`, (error) => {
        // The next change writes it again, whatever it says.
        this.written = '';
        this.onError(error);
      });
    } catch (e) {
      this.onError(e);
    } finally {
      done?.();
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    clearInterval(this.refresh);
  }
}
