// Versioned per-chat default-deny grant policy and state sanitization for ZestSSH.
// Chat identity is supplied exclusively by Nightport's main process, never by an agent.
// Per contract v2 rule 5: missing, damaged, expired, or unknown-version records grant nothing.
// No Electron imports.
import { UserError } from '../store/repo';
import { ZESTSSH_STATE_KEY, type ZestSshStateStore } from './storage';
import {
  ZESTSSH_DEFAULT_PORT,
  ZESTSSH_GRANT_LABEL_MAX,
  ZESTSSH_MAX_CHAT_GRANTS,
  ZESTSSH_MAX_GRANT_HOSTS,
  ZESTSSH_MAX_GRANT_TTL_MS,
  ZESTSSH_MAX_PORT,
  ZESTSSH_MIN_PORT,
  type ZestSshChatGrantRecord,
  type ZestSshChatGrantView,
  type ZestSshGrantDecision,
  type ZestSshSetChatGrantInput,
} from './types';

export const ZESTSSH_STATE_VERSION = 1;

export interface PersistedZestSshState {
  readonly version: 1;
  readonly enabled: boolean;
  readonly port: number;
  readonly grants: Record<string, ZestSshChatGrantRecord>;
}

/** Control characters (C0/C1) and Unicode format/bidi characters (category Cf). */
const UNSAFE_TEXT_CHARS = /[\u0000-\u001f\u007f-\u009f]|\p{Cf}/gu;
const HOST_ID_UNSAFE = /[\u0000-\u001f\u007f-\u009f\s]|\p{Cf}/u;

/** Strips control and invisible format/bidi characters and caps length. */
export function sanitizeLabel(raw: string, maxLen = ZESTSSH_GRANT_LABEL_MAX): string {
  const cleaned = raw.replace(UNSAFE_TEXT_CHARS, '').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trimEnd() : cleaned;
}

export function isValidPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isSafeInteger(port) && port >= ZESTSSH_MIN_PORT && port <= ZESTSSH_MAX_PORT;
}

export function isValidChatId(chatId: unknown): chatId is number {
  return typeof chatId === 'number' && Number.isSafeInteger(chatId) && chatId > 0;
}

export function isValidHostId(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 128 && trimmed === raw && !HOST_ID_UNSAFE.test(raw);
}

/** Validates a persisted grant record strictly. Returns null (fail-closed) on any anomaly. */
export function parseGrantRecord(raw: unknown, expectedKey?: string): ZestSshChatGrantRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== ZESTSSH_STATE_VERSION) return null;
  if (!isValidChatId(r.chatId)) return null;
  if (expectedKey !== undefined && String(r.chatId) !== expectedKey) return null;
  if (r.mode !== 'aliases_only') return null;
  if (r.readOnly !== true) return null;
  if (typeof r.label !== 'string') return null;
  const label = sanitizeLabel(r.label, ZESTSSH_GRANT_LABEL_MAX);
  if (!label) return null;
  if (!Array.isArray(r.hostIds) || r.hostIds.length > ZESTSSH_MAX_GRANT_HOSTS) return null;
  const hostIds: string[] = [];
  const seen = new Set<string>();
  for (const item of r.hostIds) {
    if (!isValidHostId(item)) return null;
    if (!seen.has(item)) {
      seen.add(item);
      hostIds.push(item);
    }
  }
  if (typeof r.createdAt !== 'number' || !Number.isSafeInteger(r.createdAt) || r.createdAt <= 0) return null;
  if (r.expiresAt !== null) {
    if (typeof r.expiresAt !== 'number' || !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= r.createdAt) {
      return null;
    }
  }
  if (r.delegatedAccessId !== null) {
    if (typeof r.delegatedAccessId !== 'string' || !isValidHostId(r.delegatedAccessId)) return null;
  }
  if (r.revokedAt !== null) {
    if (typeof r.revokedAt !== 'number' || !Number.isSafeInteger(r.revokedAt) || r.revokedAt <= 0) return null;
  }
  return {
    version: 1,
    chatId: r.chatId,
    label,
    mode: 'aliases_only',
    readOnly: true,
    hostIds,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    delegatedAccessId: r.delegatedAccessId,
    revokedAt: r.revokedAt,
  };
}

/** Reads persisted connector state with strict fail-closed validation. */
export function loadPersistedState(store: ZestSshStateStore): PersistedZestSshState {
  const raw = store.getSetting<unknown>(ZESTSSH_STATE_KEY, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { version: 1, enabled: false, port: ZESTSSH_DEFAULT_PORT, grants: {} };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== ZESTSSH_STATE_VERSION) {
    return { version: 1, enabled: false, port: ZESTSSH_DEFAULT_PORT, grants: {} };
  }
  const enabled = obj.enabled === true;
  const port = isValidPort(obj.port) ? obj.port : ZESTSSH_DEFAULT_PORT;
  const grants: Record<string, ZestSshChatGrantRecord> = {};
  if (obj.grants && typeof obj.grants === 'object' && !Array.isArray(obj.grants)) {
    for (const [key, value] of Object.entries(obj.grants as Record<string, unknown>)) {
      const parsed = parseGrantRecord(value, key);
      if (parsed) {
        grants[key] = parsed;
      }
    }
  }
  return { version: 1, enabled, port, grants };
}

/** Persists non-secret connector state. Never writes any token or secret field. */
export function savePersistedState(store: ZestSshStateStore, state: PersistedZestSshState): void {
  store.setSetting(ZESTSSH_STATE_KEY, {
    version: 1,
    enabled: state.enabled === true,
    port: isValidPort(state.port) ? state.port : ZESTSSH_DEFAULT_PORT,
    grants: state.grants,
  });
}

export function toGrantView(record: ZestSshChatGrantRecord, now: number): ZestSshChatGrantView {
  const expired = record.expiresAt !== null && now >= record.expiresAt;
  const active = record.revokedAt === null && !expired;
  return {
    ...record,
    hostIds: [...record.hostIds],
    active,
    expired,
  };
}

/**
 * Evaluates whether a chat may list ZestSSH host aliases right now.
 * Default deny: missing, revoked, expired, disabled, or unconfigured all deny.
 */
export function evaluateChatGrant(
  state: PersistedZestSshState,
  configured: boolean,
  chatId: number,
  now: number,
): ZestSshGrantDecision {
  if (!isValidChatId(chatId)) {
    return { allowed: false, reason: 'invalid_chat_id' };
  }
  if (!state.enabled) {
    return { allowed: false, reason: 'connector_disabled' };
  }
  if (!configured) {
    return { allowed: false, reason: 'not_configured' };
  }
  const key = String(chatId);
  const record = Object.hasOwn(state.grants, key) ? state.grants[key] : undefined;
  if (!record) {
    return { allowed: false, reason: 'no_grant' };
  }
  if (record.revokedAt !== null) {
    return { allowed: false, reason: 'revoked' };
  }
  if (record.expiresAt !== null && now >= record.expiresAt) {
    return { allowed: false, reason: 'expired' };
  }
  const view = toGrantView(record, now);
  return {
    allowed: true,
    grant: view,
    hostIds: [...record.hostIds],
  };
}

/** Validates and constructs a new or updated per-chat grant record. */
export function buildChatGrantRecord(
  input: ZestSshSetChatGrantInput,
  existingGrants: Record<string, ZestSshChatGrantRecord>,
  now: number,
): ZestSshChatGrantRecord {
  if (!isValidChatId(input.chatId)) {
    throw new UserError('Chat id must be a positive integer.', 'zestssh_invalid_chat_id');
  }
  if (typeof input.label !== 'string') {
    throw new UserError('Enter a short label for this chat grant.', 'zestssh_invalid_grant_label');
  }
  const label = sanitizeLabel(input.label, ZESTSSH_GRANT_LABEL_MAX);
  if (!label) {
    throw new UserError('Enter a short label for this chat grant.', 'zestssh_invalid_grant_label');
  }
  if (!Array.isArray(input.hostIds)) {
    throw new UserError('Host ids must be a list.', 'zestssh_invalid_host_ids');
  }
  if (input.hostIds.length > ZESTSSH_MAX_GRANT_HOSTS) {
    throw new UserError(`A chat grant may list at most ${ZESTSSH_MAX_GRANT_HOSTS} hosts.`, 'zestssh_invalid_host_ids');
  }
  const hostIds: string[] = [];
  const seen = new Set<string>();
  for (const id of input.hostIds) {
    if (!isValidHostId(id)) {
      throw new UserError('One or more host ids are invalid.', 'zestssh_invalid_host_ids');
    }
    if (!seen.has(id)) {
      seen.add(id);
      hostIds.push(id);
    }
  }

  let expiresAt: number | null = null;
  if (input.expiresInMs !== undefined && input.expiresInMs !== null) {
    if (
      typeof input.expiresInMs !== 'number' ||
      !Number.isSafeInteger(input.expiresInMs) ||
      input.expiresInMs <= 0 ||
      input.expiresInMs > ZESTSSH_MAX_GRANT_TTL_MS
    ) {
      throw new UserError('Grant duration must be between 1 ms and 365 days.', 'zestssh_invalid_grant_ttl');
    }
    const computed = now + input.expiresInMs;
    if (!Number.isSafeInteger(computed) || computed <= now) {
      throw new UserError('Grant expiration timestamp is out of range.', 'zestssh_invalid_grant_ttl');
    }
    expiresAt = computed;
  }

  let delegatedAccessId: string | null = null;
  if (input.delegatedAccessId !== undefined && input.delegatedAccessId !== null) {
    if (!isValidHostId(input.delegatedAccessId)) {
      throw new UserError('Delegated access id is invalid.', 'zestssh_invalid_access_id');
    }
    delegatedAccessId = input.delegatedAccessId;
  }

  const key = String(input.chatId);
  const activeCount = Object.entries(existingGrants).filter(([k, g]) => k !== key && toGrantView(g, now).active).length;
  if (activeCount >= ZESTSSH_MAX_CHAT_GRANTS) {
    throw new UserError(
      `At most ${ZESTSSH_MAX_CHAT_GRANTS} active chat grants are allowed under one ZestSSH token.`,
      'zestssh_grant_limit_reached',
    );
  }

  return {
    version: 1,
    chatId: input.chatId,
    label,
    mode: 'aliases_only',
    readOnly: true,
    hostIds,
    createdAt: now,
    expiresAt,
    delegatedAccessId,
    revokedAt: null,
  };
}
