// Bundled release notes (single source of truth: release/notes.json).
// No network requests: the JSON is statically bundled at build time and shared by the Home
// "What's new" card, Settings -> About and updates, and the update manifest check.
import rawNotes from '../../release/notes.json';

export const MANIFEST_NOTES_MAX = 2000;

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  items: string[];
}

const SEMVER_RE =
  /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseSemver(text: string): { core: [number, number, number]; pre: string[] } | null {
  const m = SEMVER_RE.exec(text.trim());
  if (!m) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** -1, 0, or 1 as `a` is older than, equal to, or newer than `b` (semver). Returns null if either is invalid. */
export function compareReleaseVersions(a: string, b: string): number | null {
  const va = parseSemver(a);
  const vb = parseSemver(b);
  if (!va || !vb) return null;
  for (let i = 0; i < 3; i++) {
    const d = va.core[i]! - vb.core[i]!;
    if (d !== 0) return Math.sign(d);
  }
  if (va.pre.length === 0 || vb.pre.length === 0) return Math.sign(vb.pre.length - va.pre.length);
  for (let i = 0; i < Math.max(va.pre.length, vb.pre.length); i++) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d !== 0) return Math.sign(d);
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Parses and normalizes raw JSON release notes entries. */
export function parseReleaseNotes(raw: unknown): ReleaseNoteEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ReleaseNoteEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.version !== 'string' || !SEMVER_RE.test(rec.version.trim())) continue;
    if (typeof rec.date !== 'string' || !rec.date.trim()) continue;
    if (!Array.isArray(rec.items)) continue;
    const items = rec.items
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.trim())
      .filter(Boolean);
    if (items.length === 0) continue;
    out.push({ version: rec.version.trim(), date: rec.date.trim(), items });
  }
  return out;
}

/** All release notes bundled at build time, newest first. */
export const RELEASE_NOTES: readonly ReleaseNoteEntry[] = parseReleaseNotes(rawNotes);

/** Finds the bundled release note entry for an exact app version. */
export function releaseNoteFor(
  version: string,
  entries: readonly ReleaseNoteEntry[] = RELEASE_NOTES,
): ReleaseNoteEntry | null {
  const clean = version.trim();
  return entries.find((e) => e.version === clean) ?? null;
}

/**
 * Formats a release entry's items into a plain string that always fits inside the
 * manifest's 2000-character limit (electron/update/manifest.ts).
 */
export function formatManifestNotes(items: readonly string[], maxLen = MANIFEST_NOTES_MAX): string {
  const clean = items.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (clean.length === 0) return '';
  let out = '';
  for (const item of clean) {
    const line = `- ${item}`;
    const candidate = out ? `${out}\n${line}` : line;
    if (candidate.length <= maxLen) {
      out = candidate;
    } else {
      if (!out) return line.slice(0, Math.max(0, maxLen - 3)).trimEnd() + '...';
      break;
    }
  }
  return out;
}

/**
 * Returns the release note entry to display on Home after an update: only when a previously
 * stored `lastSeenVersion` exists and is strictly older than `currentVersion`, and notes exist
 * for `currentVersion`. Fresh installs (where `lastSeenVersion` is equal to `currentVersion` or
 * null) do not show the post-update banner.
 */
export function whatsNewAfterUpdate(
  lastSeenVersion: string | null | undefined,
  currentVersion: string | null | undefined,
  entries: readonly ReleaseNoteEntry[] = RELEASE_NOTES,
): ReleaseNoteEntry | null {
  if (!lastSeenVersion || !currentVersion) return null;
  const cmp = compareReleaseVersions(lastSeenVersion, currentVersion);
  if (cmp === null || cmp >= 0) return null;
  return releaseNoteFor(currentVersion, entries);
}
