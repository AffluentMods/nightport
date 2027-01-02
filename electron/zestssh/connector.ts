// Main-process desktop connector for an installed ZestSSH desktop app (stage 1: discovery,
// status, host aliases only, and per-chat default-deny grants).
//
// Security invariants:
// - Tokens stay in OS protected storage (ZestSshSecretStore) and never appear in status, IPC, logs or errors.
// - No real SSH connections, no session opens, no terminal reads, no command execution, no direct SSH fallback.
// - Proof verification runs before any bearer token is sent on 127.0.0.1.
// - Per-chat grants default to DENY, fail closed on malformed/expired/revoked records, and clear on parent changes.
// - Empty hostIds in a grant means NO hosts, NEVER all hosts.
// - All config/grant/token mutations are serialized through one queue.
// No Electron imports.
import { UserError } from '../store/repo';
import {
  buildChatGrantRecord,
  evaluateChatGrant,
  isValidChatId,
  isValidPort,
  loadPersistedState,
  savePersistedState,
  toGrantView,
  type PersistedZestSshState,
} from './grants';
import { validateZestSshToken, type ZestSshSecretStore, type ZestSshStateStore } from './storage';
import { filterHostAliases, ZestSshProtocolClient, type ZestSshHttpTransport } from './transport';
import {
  ZESTSSH_STAGE1_ALLOWED_TOOLS,
  type ZestSshCapabilities,
  type ZestSshChatGrantView,
  type ZestSshChatHostAliasesResult,
  type ZestSshConfigureInput,
  type ZestSshConnectorState,
  type ZestSshGrantDenyReason,
  type ZestSshHostAlias,
  type ZestSshHostAliasResult,
  type ZestSshLogger,
  type ZestSshSetChatGrantInput,
  type ZestSshStatus,
} from './types';

export interface ZestSshConnectorDeps {
  readonly stateStore: ZestSshStateStore;
  readonly secretStore: ZestSshSecretStore;
  readonly transport: ZestSshHttpTransport;
  readonly log?: ZestSshLogger;
  readonly now?: () => number;
  readonly clientVersion?: string;
  readonly nonceGenerator?: () => string;
}

const NOOP_LOG: ZestSshLogger = {
  info() {},
  warn() {},
};

const DENY_MESSAGES: Record<ZestSshGrantDenyReason, string> = {
  invalid_chat_id: 'Invalid chat identity.',
  connector_disabled: 'ZestSSH connector is turned off.',
  not_configured: 'ZestSSH connector is not configured with a token.',
  no_grant: 'This chat has no ZestSSH host grant (default deny).',
  revoked: 'This chat grant was revoked.',
  expired: 'This chat grant has expired.',
  stage1_disabled: 'SSH connections, terminal reads, and command execution are disabled in stage 1.',
};

export class ZestSshConnector {
  private readonly stateStore: ZestSshStateStore;
  private readonly secretStore: ZestSshSecretStore;
  private readonly protocol: ZestSshProtocolClient;
  private readonly log: ZestSshLogger;
  private readonly now: () => number;
  private readonly nonceGenerator?: () => string;

  private state: PersistedZestSshState;
  private configured = false;
  private liveState: ZestSshConnectorState = 'disabled';
  private problem: string | null = null;
  private checkedAt: number | null = null;
  private capabilities: ZestSshCapabilities | null = null;
  private cachedHosts: readonly ZestSshHostAlias[] = [];
  private addressesHiddenByServer: boolean | null = null;
  /** Monotonic epoch incremented on any config/token/port/disconnect mutation to reject stale reads and probes. */
  private configEpoch = 0;
  /** Monotonic sequence for token reads and probes so older reads/probes never overwrite newer ones. */
  private refreshSeq = 0;
  private appliedReadSeq = 0;
  private appliedProbeSeq = 0;

  /** Serializes all state, grant, and token mutations to prevent read-modify-write races. */
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(deps: ZestSshConnectorDeps) {
    this.stateStore = deps.stateStore;
    this.secretStore = deps.secretStore;
    this.protocol = new ZestSshProtocolClient(deps.transport, deps.clientVersion);
    this.log = deps.log ?? NOOP_LOG;
    this.now = deps.now ?? (() => Date.now());
    this.nonceGenerator = deps.nonceGenerator;
    this.state = loadPersistedState(this.stateStore);
    // Not asked while it is off: on Linux the question can open the keyring's password window.
    this.syncIdleStatus(!this.state.enabled || this.secretStore.isAvailable());
  }

  /**
   * At Nightport's start. Whoever never set this up isn't asked for the password of a Linux keyring because of it,
   * before there is a window.
   */
  async wake(): Promise<void> {
    if (this.state.enabled || (this.secretStore.hasRootToken?.() ?? true)) await this.init();
  }

  /**
   * Initializes configured state from OS protected storage without opening any network connection.
   * Safe to call on app startup before the first status probe. Discards stale reads if config changes mid-read.
   */
  async init(): Promise<ZestSshStatus> {
    await this.mutationQueue;
    const epochAtStart = this.configEpoch;
    const seqAtStart = ++this.refreshSeq;
    const tokenRead = await this.readRootTokenPure();
    if (this.configEpoch !== epochAtStart || seqAtStart < this.appliedReadSeq) {
      return this.status();
    }
    this.applyTokenRead(tokenRead, seqAtStart);
    return this.status();
  }

  /**
   * Commits a token-read outcome consistently across all callers (init, configure, refreshStatus, setChatGrant).
   * Prevents configured:false with state:'ready' and configured:true with stale 'unconfigured'/'storage_unavailable'.
   */
  private applyTokenRead(
    tokenRead:
      | { readonly ok: true; readonly token: string | null }
      | { readonly ok: false; readonly state: ZestSshConnectorState; readonly problem: string },
    seq: number,
  ): void {
    this.appliedReadSeq = Math.max(this.appliedReadSeq, seq);
    if (!tokenRead.ok) {
      this.appliedProbeSeq = Math.max(this.appliedProbeSeq, seq);
      this.configured = false;
      this.clearLiveCache();
      if (this.state.enabled) {
        this.liveState = tokenRead.state;
        this.problem = tokenRead.problem;
      } else {
        this.liveState = 'disabled';
        this.problem = null;
      }
      return;
    }
    if (tokenRead.token === null) {
      this.appliedProbeSeq = Math.max(this.appliedProbeSeq, seq);
      this.configured = false;
      this.clearLiveCache();
      this.syncIdleStatus(this.secretStore.isAvailable());
      return;
    }
    this.configured = true;
    this.syncIdleStatus(this.secretStore.isAvailable());
  }

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationQueue.then(fn, fn);
    this.mutationQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private clearLiveCache(): void {
    this.capabilities = null;
    this.cachedHosts = [];
    this.addressesHiddenByServer = null;
    this.checkedAt = null;
  }

  private syncIdleStatus(storageAvailable: boolean): void {
    if (!this.state.enabled) {
      this.liveState = 'disabled';
      this.problem = null;
      return;
    }
    if (!storageAvailable) {
      this.liveState = 'storage_unavailable';
      this.problem = 'This computer has no safe place for the token, so it can not be kept.';
      return;
    }
    if (!this.configured) {
      this.liveState = 'unconfigured';
      this.problem = 'Paste the token from ZestSSH first.';
      return;
    }
    if (
      this.liveState === 'disabled' ||
      this.liveState === 'unconfigured' ||
      this.liveState === 'storage_unavailable'
    ) {
      this.liveState = 'unreachable';
      this.problem = 'Status has not been checked yet.';
    }
  }

  /**
   * Pure read of the root token from protected storage: NEVER mutates `this.configured` or `this.liveState`.
   * Callers MUST verify their captured `configEpoch` before applying the result.
   */
  private async readRootTokenPure(): Promise<
    | { readonly ok: true; readonly token: string | null }
    | { readonly ok: false; readonly state: ZestSshConnectorState; readonly problem: string }
  > {
    if (!this.secretStore.isAvailable()) {
      return {
        ok: false,
        state: 'storage_unavailable',
        problem: 'This computer has no safe place for the token, so it can not be kept.',
      };
    }
    try {
      const token = await this.secretStore.getRootToken();
      if (token === null) {
        return { ok: true, token: null };
      }
      const clean = validateZestSshToken(token);
      return { ok: true, token: clean };
    } catch (error) {
      this.log.warn('zestssh.storage.read_failed', {
        code: error instanceof UserError ? (error.code ?? 'user_error') : 'unknown',
      });
      return {
        ok: false,
        state: 'storage_unavailable',
        problem: 'Stored ZestSSH token could not be read from protected storage.',
      };
    }
  }

  /** Returns the current safe status snapshot. Contains zero tokens, hashes, or host addresses. */
  status(): ZestSshStatus {
    const now = this.now();
    const activeChatGrantCount = Object.values(this.state.grants).filter((g) => toGrantView(g, now).active).length;
    const storageAvailable = this.secretStore.isAvailable();
    return {
      stage: 'stage1_discovery_only',
      enabled: this.state.enabled,
      configured: this.configured,
      storageAvailable,
      port: this.state.port,
      state: this.liveState,
      problem: this.problem,
      checkedAt: this.checkedAt,
      capabilities: this.capabilities,
      hostCount: this.liveState === 'ready' ? this.cachedHosts.length : 0,
      addressesHiddenByServer: this.liveState === 'ready' ? this.addressesHiddenByServer : null,
      activeChatGrantCount,
    };
  }

  /**
   * Configures enabled flag, loopback port, and/or root token.
   * Replacing/removing the root token or changing the port immediately clears all per-chat grants
   * and per-chat delegated tokens so grants never outlive their parent.
   */
  configure(input: ZestSshConfigureInput): Promise<ZestSshStatus> {
    return this.enqueueMutation(async () => {
      if (input.port !== undefined && !isValidPort(input.port)) {
        throw new UserError('Port must be a whole number from 1024 to 65535.', 'zestssh_invalid_port');
      }
      if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
        throw new UserError('Enabled must be true or false.', 'zestssh_invalid_enabled');
      }

      const nextPort = input.port ?? this.state.port;
      const nextEnabled = input.enabled ?? this.state.enabled;
      const portChanged = nextPort !== this.state.port;
      let parentTokenChanged = false;

      if (input.rootToken !== undefined) {
        if (input.rootToken === null) {
          await this.secretStore.clearAllTokens();
          this.configured = false;
          parentTokenChanged = true;
          this.log.info('zestssh.token.cleared', { port: nextPort });
        } else {
          const clean = validateZestSshToken(input.rootToken);
          if (!this.secretStore.isAvailable()) {
            throw new UserError(
              'OS protected storage is unavailable, so Nightport will not store the ZestSSH token.',
              'zestssh_storage_unavailable',
            );
          }
          // Check if token changed without ever logging it.
          let prevToken: string | null = null;
          try {
            prevToken = await this.secretStore.getRootToken();
          } catch {
            prevToken = null;
          }
          parentTokenChanged = prevToken !== clean;
          if (parentTokenChanged) {
            await this.secretStore.clearAllTokens();
          }
          try {
            await this.secretStore.setRootToken(clean);
          } catch (error) {
            if (parentTokenChanged) {
              this.configured = false;
              this.state = {
                version: 1,
                enabled: this.state.enabled,
                port: this.state.port,
                grants: {},
              };
              this.configEpoch += 1;
              this.appliedReadSeq = this.appliedProbeSeq = ++this.refreshSeq;
              savePersistedState(this.stateStore, this.state);
              this.clearLiveCache();
              this.syncIdleStatus(this.secretStore.isAvailable());
            }
            throw error;
          }
          this.configured = true;
          this.log.info('zestssh.token.saved', { port: nextPort, replaced: parentTokenChanged });
        }
      } else {
        // Refresh configured flag from protected storage inside the serialized mutation queue.
        const current = await this.readRootTokenPure();
        if (!current.ok) {
          this.state = {
            version: 1,
            enabled: nextEnabled,
            port: nextPort,
            grants: portChanged ? {} : this.state.grants,
          };
          this.configEpoch += 1;
          savePersistedState(this.stateStore, this.state);
          this.applyTokenRead(current, ++this.refreshSeq);
          return this.status();
        }
        this.applyTokenRead(current, ++this.refreshSeq);
      }

      const dropGrants = parentTokenChanged || portChanged;
      if (dropGrants && !parentTokenChanged) {
        // Port changed while keeping token: clear any per-chat delegated tokens bound to old port.
        for (const grant of Object.values(this.state.grants)) {
          await this.secretStore.setChatToken(grant.chatId, null);
        }
      }

      this.state = {
        version: 1,
        enabled: nextEnabled,
        port: nextPort,
        grants: dropGrants ? {} : this.state.grants,
      };
      this.configEpoch += 1;
      this.appliedReadSeq = this.appliedProbeSeq = ++this.refreshSeq;
      savePersistedState(this.stateStore, this.state);

      if (!nextEnabled || dropGrants) {
        this.clearLiveCache();
      }
      this.syncIdleStatus(this.secretStore.isAvailable());
      return this.status();
    });
  }

  /** Turns off the connector, deletes all stored tokens, and clears all per-chat grants. */
  disconnectAndForget(): Promise<ZestSshStatus> {
    return this.enqueueMutation(async () => {
      await this.secretStore.clearAllTokens();
      this.configured = false;
      this.state = {
        version: 1,
        enabled: false,
        port: this.state.port,
        grants: {},
      };
      this.configEpoch += 1;
      this.appliedReadSeq = this.appliedProbeSeq = ++this.refreshSeq;
      savePersistedState(this.stateStore, this.state);
      this.clearLiveCache();
      this.liveState = 'disabled';
      this.problem = null;
      this.log.info('zestssh.disconnected');
      return this.status();
    });
  }

  /**
   * Probes ZestSSH on loopback (proof -> discovery -> tools/list -> list_hosts aliases only)
   * and updates live status and capabilities. Never sends a token if proof fails.
   * Captures configuration epoch and port BEFORE reading protected storage so slow/stale reads
   * (tokens, null, or errors) and stale probes are discarded without clobbering newer state or cache.
   */
  async refreshStatus(options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<ZestSshStatus> {
    // Wait for any in-flight config/grant mutation before capturing configuration snapshot.
    await this.mutationQueue;

    const epochAtStart = this.configEpoch;
    const portAtStart = this.state.port;
    const seqAtStart = ++this.refreshSeq;

    if (!this.state.enabled) {
      this.clearLiveCache();
      this.liveState = 'disabled';
      this.problem = null;
      this.appliedReadSeq = Math.max(this.appliedReadSeq, seqAtStart);
      this.appliedProbeSeq = Math.max(this.appliedProbeSeq, seqAtStart);
      return this.status();
    }

    const tokenRead = await this.readRootTokenPure();

    // Discard stale read (including errors and null) before probing or mutating status/cache.
    if (
      this.configEpoch !== epochAtStart ||
      !this.state.enabled ||
      this.state.port !== portAtStart ||
      seqAtStart < this.appliedReadSeq
    ) {
      return this.status();
    }

    this.applyTokenRead(tokenRead, seqAtStart);
    if (!tokenRead.ok || tokenRead.token === null) {
      return this.status();
    }

    const probe = await this.protocol.probe(portAtStart, tokenRead.token, {
      nonce: this.nonceGenerator?.(),
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    });

    // Discard stale probe without touching newer configuration, status, or valid cache.
    if (
      this.configEpoch !== epochAtStart ||
      !this.state.enabled ||
      this.state.port !== portAtStart ||
      !this.configured ||
      seqAtStart < this.appliedProbeSeq
    ) {
      return this.status();
    }

    const checkedAt = this.now();
    this.checkedAt = checkedAt;
    this.appliedProbeSeq = seqAtStart;

    if (!probe.ok) {
      this.capabilities = null;
      this.cachedHosts = [];
      this.addressesHiddenByServer = null;
      this.liveState = probe.state;
      this.problem = probe.problem;
      this.log.warn('zestssh.probe.failed', { port: portAtStart, state: probe.state });
      return this.status();
    }

    this.capabilities = probe.capabilities;
    this.cachedHosts = probe.hosts;
    this.addressesHiddenByServer = probe.addressesHiddenByServer;
    this.liveState = 'ready';
    this.problem = null;
    this.log.info('zestssh.probe.ready', {
      port: portAtStart,
      tier: probe.capabilities.contractTier,
      hostCount: probe.hosts.length,
      addressesHiddenByServer: probe.addressesHiddenByServer,
    });
    return this.status();
  }

  /**
   * Lists sanitized host aliases for the desktop settings/grant picker UI.
   * Always strips address, port, user, group and filters client-side on alias/tags only.
   */
  async listHostAliases(options?: {
    query?: string;
    refresh?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ZestSshHostAliasResult> {
    if (options?.refresh !== false || this.liveState !== 'ready') {
      await this.refreshStatus({ timeoutMs: options?.timeoutMs, signal: options?.signal });
    }
    if (this.liveState !== 'ready') {
      return {
        ok: false,
        state: this.liveState,
        problem: this.problem ?? 'ZestSSH is not ready.',
        hosts: [],
      };
    }
    return {
      ok: true,
      hosts: filterHostAliases(this.cachedHosts, options?.query),
      addressesHiddenByServer: this.addressesHiddenByServer,
      checkedAt: this.checkedAt ?? this.now(),
    };
  }

  /**
   * Lists host aliases visible to a specific Nightport chat.
   * Enforces per-chat default-deny grant BEFORE any transport call, then intersects server aliases
   * strictly with grant.hostIds (empty hostIds returns [], NEVER all hosts).
   */
  async listHostAliasesForChat(
    chatId: number,
    options?: { query?: string; refresh?: boolean; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<ZestSshChatHostAliasesResult> {
    await this.mutationQueue;
    if (this.state.enabled && !this.configured) {
      await this.init();
    }
    const now = this.now();
    const decision = evaluateChatGrant(this.state, this.configured, chatId, now);
    if (!decision.allowed) {
      return {
        allowed: false,
        ok: false,
        reason: decision.reason,
        problem: DENY_MESSAGES[decision.reason],
        hosts: [],
      };
    }

    // Empty grant host list means zero hosts immediately without even probing transport.
    if (decision.hostIds.length === 0) {
      return {
        allowed: true,
        ok: true,
        grant: decision.grant,
        hosts: [],
      };
    }

    const result = await this.listHostAliases(options);
    if (!result.ok) {
      return {
        allowed: true,
        ok: false,
        grant: decision.grant,
        state: result.state,
        problem: result.problem,
        hosts: [],
      };
    }

    // Re-check grant after await (contract rule 9: checked at the last moment).
    const postDecision = evaluateChatGrant(this.state, this.configured, chatId, this.now());
    if (!postDecision.allowed) {
      return {
        allowed: false,
        ok: false,
        reason: postDecision.reason,
        problem: DENY_MESSAGES[postDecision.reason],
        hosts: [],
      };
    }

    const allowedSet = new Set(postDecision.hostIds);
    const scoped = result.hosts.filter((h) => allowedSet.has(h.id));
    return {
      allowed: true,
      ok: true,
      grant: postDecision.grant,
      hosts: scoped,
    };
  }

  /** Lists all stored per-chat grants (non-secret metadata only). */
  listChatGrants(): ZestSshChatGrantView[] {
    const now = this.now();
    return Object.values(this.state.grants)
      .map((g) => toGrantView(g, now))
      .sort((a, b) => a.chatId - b.chatId);
  }

  /** Reads one chat's grant, or null if none exists (default deny). */
  getChatGrant(chatId: number): ZestSshChatGrantView | null {
    if (!isValidChatId(chatId)) return null;
    const key = String(chatId);
    const record = Object.hasOwn(this.state.grants, key) ? this.state.grants[key] : undefined;
    return record ? toGrantView(record, this.now()) : null;
  }

  /** Creates or updates a per-chat grant. Must only be invoked by an explicit desktop user action. */
  setChatGrant(input: ZestSshSetChatGrantInput): Promise<ZestSshChatGrantView> {
    return this.enqueueMutation(async () => {
      if (!this.state.enabled) {
        throw new UserError('Turn on the ZestSSH connector before granting a chat access.', 'zestssh_disabled');
      }
      const tokenRead = await this.readRootTokenPure();
      this.applyTokenRead(tokenRead, ++this.refreshSeq);
      if (!tokenRead.ok) {
        throw new UserError(tokenRead.problem, 'zestssh_storage_unavailable');
      }
      if (tokenRead.token === null) {
        throw new UserError('Configure a ZestSSH token before granting a chat access.', 'zestssh_unconfigured');
      }
      const now = this.now();
      const record = buildChatGrantRecord(input, this.state.grants, now);
      const nextGrants = { ...this.state.grants, [String(record.chatId)]: record };
      this.state = { ...this.state, grants: nextGrants };
      savePersistedState(this.stateStore, this.state);
      this.log.info('zestssh.grant.set', {
        chatId: record.chatId,
        hostCount: record.hostIds.length,
        hasExpiry: record.expiresAt !== null,
      });
      return toGrantView(record, now);
    });
  }

  /** Immediately revokes a chat's grant and removes any stored per-chat delegated token. */
  revokeChatGrant(chatId: number): Promise<void> {
    return this.enqueueMutation(async () => {
      if (!isValidChatId(chatId)) {
        throw new UserError('Chat id must be a positive integer.', 'zestssh_invalid_chat_id');
      }
      await this.secretStore.setChatToken(chatId, null);
      const key = String(chatId);
      const existing = Object.hasOwn(this.state.grants, key) ? this.state.grants[key] : undefined;
      if (!existing) return;
      const revoked = { ...existing, revokedAt: this.now() };
      this.state = { ...this.state, grants: { ...this.state.grants, [key]: revoked } };
      savePersistedState(this.stateStore, this.state);
      this.log.info('zestssh.grant.revoked', { chatId });
    });
  }

  /** Removes a deleted or archived chat's grant and any per-chat token completely. */
  forgetChat(chatId: number): Promise<void> {
    return this.enqueueMutation(async () => {
      if (!isValidChatId(chatId)) return;
      await this.secretStore.setChatToken(chatId, null);
      const key = String(chatId);
      if (!Object.hasOwn(this.state.grants, key)) return;
      const { [key]: _removed, ...rest } = this.state.grants;
      this.state = { ...this.state, grants: rest };
      savePersistedState(this.stateStore, this.state);
      this.log.info('zestssh.grant.forgotten', { chatId });
    });
  }

  /**
   * Explicit stage-1 gate for any future tool router:
   * Only `list_hosts` (aliases only) is allowed in stage 1. Every session, terminal read,
   * command, script, job, or direct-SSH action is refused unconditionally.
   */
  assertStage1ActionAllowed(
    action: string,
    chatId?: number,
  ):
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: ZestSshGrantDenyReason; readonly problem: string } {
    if (!ZESTSSH_STAGE1_ALLOWED_TOOLS.has(action)) {
      this.log.warn('zestssh.stage1.blocked_action', {
        action: action.replace(/[^\w.-]/g, '').slice(0, 40),
        hasChatId: chatId !== undefined,
      });
      return {
        allowed: false,
        reason: 'stage1_disabled',
        problem: DENY_MESSAGES.stage1_disabled,
      };
    }
    if (chatId !== undefined) {
      const decision = evaluateChatGrant(this.state, this.configured, chatId, this.now());
      if (!decision.allowed) {
        return {
          allowed: false,
          reason: decision.reason,
          problem: DENY_MESSAGES[decision.reason],
        };
      }
    }
    return { allowed: true };
  }
}
