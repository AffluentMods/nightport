import type { AppInfo } from '../../electron/shared/types';

export interface DebugBundleInput {
  /** Product name so sibling builds can reuse this helper without hard-coding a brand. */
  appName?: string;
  edition: 'public' | 'private' | null;
  info: AppInfo | null;
  platform?: string;
  viewport?: string;
  reducedMotion?: boolean;
  connectionsCount?: number;
  profilesCount?: number;
  crewsCount?: number;
}

const SECRET_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // Provider and VCS API keys / tokens
  { re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, replacement: '[REDACTED_KEY]' },
  { re: /\bsk-proj-[A-Za-z0-9_-]{8,}/g, replacement: '[REDACTED_KEY]' },
  { re: /\bsk-or-v1-[A-Za-z0-9_-]{8,}/g, replacement: '[REDACTED_KEY]' },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_KEY]' },
  { re: /\bAIza[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_KEY]' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{16,}/g, replacement: '[REDACTED_TOKEN]' },
  { re: /\bgh[pousr]_[A-Za-z0-9_]{16,}/g, replacement: '[REDACTED_TOKEN]' },
  // Authorization headers
  { re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, replacement: '$1 [REDACTED]' },
  // Query or key=value secret assignments
  {
    re: /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password)\s*([:=])\s*([^\s&"';,]+)/gi,
    replacement: '$1$2[REDACTED]',
  },
];

const HOME_PATH_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // Windows user profile directory (with either backslash or forward slash)
  { re: /[A-Za-z]:\\Users\\[^\\/\s"']+/g, replacement: '~' },
  { re: /[A-Za-z]:\/Users\/[^\\/\s"']+/g, replacement: '~' },
  // macOS and Linux home directories
  { re: /\/Users\/[^/\s"']+/g, replacement: '~' },
  { re: /\/home\/[^/\s"']+/g, replacement: '~' },
];

/**
 * Strips API keys, auth headers, secret assignments, and OS user home directory names from a
 * string before it leaves the app in a copied debug report.
 */
export function sanitizeDebugText(input: string): string {
  let out = input;
  for (const { re, replacement } of SECRET_PATTERNS) {
    out = out.replace(re, replacement);
  }
  for (const { re, replacement } of HOME_PATH_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

/**
 * Builds a plain-text, sanitized diagnostic report safe to paste into a bug report.
 * Never includes chat text, API keys, tokens, or OS user account names.
 */
export function buildSanitizedDebugBundle(input: DebugBundleInput): string {
  const appName = input.appName ?? 'Nightport';
  const editionLabel =
    input.edition === 'public' ? 'Public (open source)' : input.edition === 'private' ? 'Private' : 'Unknown';
  const info = input.info;

  const lines: string[] = [
    `${appName} debug bundle (sanitized)`,
    `Edition: ${editionLabel}`,
    `Version: ${info ? info.version : 'Unknown'}`,
    `Build: ${info ? (info.packaged ? 'Installed' : 'Development') : 'Unknown'}`,
  ];

  if (info) {
    lines.push(`Runtime: Electron ${info.electron}, Node ${info.node}, SQLite ${info.sqlite}`);
    lines.push(`Data folder: ${sanitizeDebugText(info.userData)}`);
    lines.push(`Database: ${sanitizeDebugText(info.database)}`);
    if (info.folder) {
      lines.push(`App folder: ${sanitizeDebugText(info.folder)}`);
    }
  }

  if (input.platform) {
    lines.push(`Platform: ${sanitizeDebugText(input.platform)}`);
  }
  if (input.viewport) {
    lines.push(`Viewport: ${sanitizeDebugText(input.viewport)}`);
  }
  if (typeof input.reducedMotion === 'boolean') {
    lines.push(`Reduced motion: ${input.reducedMotion ? 'reduce' : 'no-preference'}`);
  }

  const counts: string[] = [];
  if (typeof input.connectionsCount === 'number') counts.push(`${input.connectionsCount} connections`);
  if (typeof input.profilesCount === 'number') counts.push(`${input.profilesCount} profiles`);
  if (typeof input.crewsCount === 'number') counts.push(`${input.crewsCount} crews`);
  if (counts.length > 0) {
    lines.push(`Configured: ${counts.join(', ')}`);
  }

  lines.push('Sanitized: no chat messages, API keys, tokens, or user home names included.');
  return sanitizeDebugText(lines.join('\n'));
}
