import type { ProofState } from '../shared/proof';

// Count only current evidence. Preserve owner decisions and unavailable checks separately.
export function evidenceSummary(points: readonly { state: ProofState }[]): string {
  if (!points.length) return 'No evidence requested';
  const counts = { verified: 0, failed: 0, missing: 0, outdated: 0, blocked: 0, review: 0, owner: 0 };
  const labels: Record<ProofState, keyof typeof counts> = {
    holds: 'verified',
    fails: 'failed',
    missing: 'missing',
    old: 'outdated',
    skipped: 'blocked',
    look: 'review',
    yours: 'owner',
  };
  for (const point of points) counts[labels[point.state]]++;
  const names = { review: 'awaiting review', owner: 'awaiting your decision' };
  return Object.entries(counts)
    .filter(([, n]) => n)
    .map(([key, n]) => n + ' ' + (key === 'owner' || key === 'review' ? names[key] : key))
    .join(', ');
}
