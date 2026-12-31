// Loopback-only HTTP transport interface and ZestSSH MCP protocol client (6.1.1 + v2).
// Enforces proof verification BEFORE sending any bearer token, strict 127.0.0.1 loopback validation,
// one-call-at-a-time serialization, zero retries, and stage-1 tool allowlisting (list_hosts only).
// No Electron imports and no direct network/SSH connections.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isValidPort, sanitizeLabel } from './grants';
import {
  ZESTSSH_HANDSHAKE_VERSIONS,
  ZESTSSH_MAX_HOSTS,
  ZESTSSH_MAX_PROOFS,
  ZESTSSH_MAX_RESPONSE_BYTES,
  ZESTSSH_MCP_PATH,
  ZESTSSH_MUTATING_TOOLS,
  ZESTSSH_PROBE_TIMEOUT_MS,
  ZESTSSH_PROOF_LABEL,
  ZESTSSH_PROOF_PATH,
  ZESTSSH_STAGE1_ALLOWED_TOOLS,
  ZESTSSH_STATELESS_VERSION,
  ZESTSSH_V2_TOOLS,
  type ZestSshCapabilities,
  type ZestSshConnectorState,
  type ZestSshHostAlias,
} from './types';

export interface ZestSshHttpRequest {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

export interface ZestSshHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Injectable transport so tests run fully offline with zero sockets or OS connections. */
export interface ZestSshHttpTransport {
  request(req: ZestSshHttpRequest): Promise<ZestSshHttpResponse>;
}

export type ProofResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'unreachable' | 'invalid_response' | 'token_mismatch';
      readonly problem: string;
    };

export interface DiscoveryResult {
  readonly protocolVersion: string;
  readonly stateless: boolean;
  readonly sessionId: string | null;
  readonly serverName: string | null;
  readonly serverVersion: string | null;
  readonly apiVersion: number | null;
}

export interface ProtocolFailure {
  readonly ok: false;
  readonly state: ZestSshConnectorState;
  readonly problem: string;
}

export type ProbeSuccess = {
  readonly ok: true;
  readonly capabilities: ZestSshCapabilities;
  readonly hosts: readonly ZestSshHostAlias[];
  readonly addressesHiddenByServer: boolean | null;
};

export type ProbeResult = ProbeSuccess | ProtocolFailure;

const HEX_64 = /^[0-9a-f]{64}$/;
const NONCE_HEX = /^[0-9a-f]{32,128}$/;
const PROTOCOL_NAME = /^[a-z0-9._-]{1,32}$/;
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

/** Computes SHA-256 hex of a token (matches ZestSSH mcpTokenHash). */
export function zestSshTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Computes the expected HMAC-SHA-256 proof for 127.0.0.1:<port> and nonce (matches ZestSSH _prove). */
export function computeZestSshProof(token: string, port: number, nonce: string): string {
  const hash = zestSshTokenHash(token);
  const message = `${ZESTSSH_PROOF_LABEL}\n127.0.0.1:${port}\n${nonce}`;
  return createHmac('sha256', Buffer.from(hash, 'utf8')).update(message, 'utf8').digest('hex');
}

/** Validates that a request URL targets ONLY http://127.0.0.1:<validPort>/mcp or /mcp/proof. */
export function assertLoopbackMcpUrl(rawUrl: string, expectedPort: number): URL {
  if (!isValidPort(expectedPort)) {
    throw new Error('Invalid ZestSSH loopback port.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid ZestSSH loopback URL.');
  }
  if (parsed.protocol !== 'http:') throw new Error('ZestSSH loopback transport requires http://127.0.0.1.');
  if (parsed.hostname !== '127.0.0.1') throw new Error('ZestSSH transport only allows 127.0.0.1 loopback.');
  if (parsed.username || parsed.password) throw new Error('ZestSSH loopback URL must not include credentials.');
  if (Number(parsed.port) !== expectedPort) throw new Error('ZestSSH loopback URL port mismatch.');
  if (parsed.pathname !== ZESTSSH_MCP_PATH && parsed.pathname !== ZESTSSH_PROOF_PATH) {
    throw new Error('ZestSSH loopback URL path is not allowed.');
  }
  return parsed;
}

/** Constant-time search for expectedHex in an array of hex proof strings. */
function matchesAnyProof(expectedHex: string, proofs: readonly unknown[]): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  let matched = false;
  for (const item of proofs) {
    if (typeof item !== 'string' || !HEX_64.test(item)) continue;
    const candidate = Buffer.from(item, 'hex');
    if (candidate.length === expected.length && timingSafeEqual(expected, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | null {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return null;
}

function parseJsonBody(body: string): Record<string, unknown> | null {
  if (Buffer.byteLength(body, 'utf8') > ZESTSSH_MAX_RESPONSE_BYTES) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Verifies ZestSSH owns 127.0.0.1:<port> and recognizes the token hash via GET /mcp/proof?nonce=...
 * NEVER sends an Authorization header. Must pass before any bearer token is transmitted.
 */
export async function verifyServerProof(
  transport: ZestSshHttpTransport,
  port: number,
  token: string,
  options?: { nonce?: string; timeoutMs?: number; signal?: AbortSignal },
): Promise<ProofResult> {
  if (!isValidPort(port)) {
    return { ok: false, reason: 'invalid_response', problem: 'Configured ZestSSH port is out of range.' };
  }
  const nonce = options?.nonce ?? randomBytes(32).toString('hex');
  if (!NONCE_HEX.test(nonce)) {
    return { ok: false, reason: 'invalid_response', problem: 'Invalid proof nonce.' };
  }
  const url = `http://127.0.0.1:${port}${ZESTSSH_PROOF_PATH}?nonce=${nonce}`;
  assertLoopbackMcpUrl(url, port);

  let res: ZestSshHttpResponse;
  try {
    res = await transport.request({
      method: 'GET',
      url,
      headers: {
        host: `127.0.0.1:${port}`,
        accept: 'application/json',
      },
      timeoutMs: options?.timeoutMs ?? ZESTSSH_PROBE_TIMEOUT_MS,
      signal: options?.signal,
    });
  } catch {
    return {
      ok: false,
      reason: 'unreachable',
      problem: `Could not reach ZestSSH on 127.0.0.1:${port}. Make sure ZestSSH is open and its MCP server is enabled.`,
    };
  }

  if (res.status !== 200) {
    return {
      ok: false,
      reason: 'invalid_response',
      problem: `The listener on 127.0.0.1:${port} did not answer ZestSSH proof verification (HTTP ${res.status}). Token was not sent.`,
    };
  }
  const parsed = parseJsonBody(res.body);
  if (!parsed || !Array.isArray(parsed.proofs) || parsed.proofs.length > ZESTSSH_MAX_PROOFS) {
    return {
      ok: false,
      reason: 'invalid_response',
      problem: `The listener on 127.0.0.1:${port} returned an invalid proof response. Token was not sent.`,
    };
  }

  const expected = computeZestSshProof(token, port, nonce);
  if (!matchesAnyProof(expected, parsed.proofs)) {
    return {
      ok: false,
      reason: 'token_mismatch',
      problem:
        'ZestSSH did not recognize this token during proof verification. Check or recreate the token on the AI > MCP server page in ZestSSH settings. Token was not sent.',
    };
  }
  return { ok: true };
}

/** Builds structured capability flags strictly from discovery metadata and tools/list names. */
export function buildCapabilities(
  discovery: Pick<DiscoveryResult, 'protocolVersion' | 'serverName' | 'serverVersion' | 'apiVersion'>,
  rawTools: readonly unknown[],
): ZestSshCapabilities {
  const names = new Set<string>();
  for (const item of rawTools.slice(0, 256)) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const name = (item as Record<string, unknown>).name;
      if (typeof name === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(name)) {
        names.add(name);
      }
    }
  }
  const listedTools = [...names].sort();
  const has = (name: string) => names.has(name);
  const hasAnyV2 = ZESTSSH_V2_TOOLS.some((t) => names.has(t));
  const contractTier = hasAnyV2 ? 'v2' : listedTools.length > 0 ? '6.1.1' : 'none';
  const readOnlyDetected =
    listedTools.length > 0 && listedTools.every((toolName) => !ZESTSSH_MUTATING_TOOLS.has(toolName));

  return {
    protocolVersion: discovery.protocolVersion,
    serverName: discovery.serverName,
    serverVersion: discovery.serverVersion,
    apiVersion: discovery.apiVersion,
    contractTier,
    listedTools,
    readOnlyDetected,
    tools: {
      listHosts: has('list_hosts'),
      listSessions: has('list_sessions'),
      openSession: has('open_session'),
      readOutput: has('read_output'),
      runCommand: has('run_command'),
      listScripts: has('list_scripts'),
      runScript: has('run_script'),
      readScript: has('read_script'),
      proposeScript: has('propose_script'),
      requestAccess: has('request_access'),
      runOnce: has('run_once'),
      listJobs: has('list_jobs'),
      runJob: has('run_job'),
    },
    stage1AllowedTools: listedTools.filter((t) => ZESTSSH_STAGE1_ALLOWED_TOOLS.has(t)),
    stage1BlockedTools: listedTools.filter((t) => !ZESTSSH_STAGE1_ALLOWED_TOOLS.has(t)),
  };
}

/**
 * Extracts strictly alias-only host metadata from ZestSSH's list_hosts structuredContent.
 * Always strips address, port, user, group, and any secret/unknown fields.
 */
export function parseHostAliases(structured: unknown): {
  readonly hosts: readonly ZestSshHostAlias[];
  readonly addressesHiddenByServer: boolean | null;
} | null {
  if (!structured || typeof structured !== 'object' || Array.isArray(structured)) return null;
  const rawHosts = (structured as Record<string, unknown>).hosts;
  if (!Array.isArray(rawHosts)) return null;

  const hosts: ZestSshHostAlias[] = [];
  const seenIds = new Set<string>();
  let sawAnyEndpointField = false;
  let validEntryCount = 0;

  for (const item of rawHosts) {
    if (hosts.length >= ZESTSSH_MAX_HOSTS) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string') continue;
    const id = entry.id.trim();
    if (!id || id.length > 128 || /[\u0000-\u001f\u007f-\u009f\s]|\p{Cf}/u.test(id)) continue;
    if (seenIds.has(id)) continue;

    const rawName = typeof entry.name === 'string' ? entry.name : '';
    const alias = sanitizeLabel(rawName, 120);
    if (!alias) continue;

    validEntryCount++;
    if (
      entry.address !== undefined ||
      entry.port !== undefined ||
      entry.user !== undefined ||
      entry.group !== undefined
    ) {
      sawAnyEndpointField = true;
    }

    const rawProtocol = typeof entry.protocol === 'string' ? entry.protocol.trim().toLowerCase() : '';
    const protocol = PROTOCOL_NAME.test(rawProtocol) ? rawProtocol : 'unknown';

    const tags: string[] = [];
    const seenTags = new Set<string>();
    if (Array.isArray(entry.tags)) {
      for (const rawTag of entry.tags) {
        if (tags.length >= 32) break;
        if (typeof rawTag !== 'string') continue;
        const cleanTag = sanitizeLabel(rawTag, 60);
        if (cleanTag && !seenTags.has(cleanTag)) {
          seenTags.add(cleanTag);
          tags.push(cleanTag);
        }
      }
    }

    seenIds.add(id);
    hosts.push({
      id,
      alias,
      protocol,
      tags,
      sessionOpen: entry.session_open === true,
    });
  }

  return {
    hosts,
    addressesHiddenByServer: validEntryCount === 0 ? null : !sawAnyEndpointField,
  };
}

/** Client-side alias/tag filter so 6.1.1 query strings can never act as an address/group oracle. */
export function filterHostAliases(hosts: readonly ZestSshHostAlias[], query?: string): readonly ZestSshHostAlias[] {
  const needle = typeof query === 'string' ? sanitizeLabel(query, 120).toLowerCase() : '';
  if (!needle) return hosts;
  return hosts.filter(
    (h) => h.alias.toLowerCase().includes(needle) || h.tags.some((t) => t.toLowerCase().includes(needle)),
  );
}

/** Classifies an HTTP error response from ZestSSH without exposing raw server details or tokens. */
function classifyHttpFailure(res: ZestSshHttpResponse): ProtocolFailure {
  const parsed = parseJsonBody(res.body);
  const rpcError = parsed?.error as Record<string, unknown> | undefined;
  const rawMessage = typeof rpcError?.message === 'string' ? rpcError.message : '';
  if (res.status === 401) {
    return {
      ok: false,
      state: 'unauthorized',
      problem:
        'ZestSSH rejected the token. Check or recreate Nightport on the AI > MCP server page in ZestSSH settings.',
    };
  }
  if (res.status === 403) {
    if (/free\s+zestssh\s+plan|squeezed/i.test(rawMessage)) {
      return {
        ok: false,
        state: 'plan_limited',
        problem:
          'ZestSSH free plan allows one AI app at a time. Upgrade to ZestSSH Squeezed or remove the other AI app in ZestSSH.',
      };
    }
    return {
      ok: false,
      state: 'error',
      problem: 'ZestSSH refused the local request (HTTP 403).',
    };
  }
  if (res.status === 503) {
    return {
      ok: false,
      state: 'unreachable',
      problem: 'ZestSSH MCP server is busy right now (HTTP 503). Try again shortly.',
    };
  }
  return {
    ok: false,
    state: 'error',
    problem: `ZestSSH returned an unexpected response (HTTP ${res.status}).`,
  };
}

function isLockedToolError(resultObj: Record<string, unknown>): boolean {
  if (resultObj.isError !== true) return false;
  const content = resultObj.content;
  if (!Array.isArray(content)) return false;
  return content.some(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof (c as Record<string, unknown>).text === 'string' &&
      /\blocked\b/i.test((c as Record<string, unknown>).text as string),
  );
}

/**
 * Serialized ZestSSH MCP protocol client for stage-1 discovery and host alias listing only.
 * Enforces proof verification before sending any bearer token and blocks all non-stage-1 tools.
 */
export class ZestSshProtocolClient {
  private requestCounter = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly transport: ZestSshHttpTransport,
    private readonly clientVersion = '1.7.2',
  ) {}

  /** Serializes all protocol sequences so Nightport sends one call at a time. */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private nextId(): number {
    this.requestCounter += 1;
    return this.requestCounter;
  }

  private async postJsonRpc(
    port: number,
    token: string,
    payload: Record<string, unknown>,
    extraHeaders: Record<string, string>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ZestSshHttpResponse> {
    const url = `http://127.0.0.1:${port}${ZESTSSH_MCP_PATH}`;
    assertLoopbackMcpUrl(url, port);
    return this.transport.request({
      method: 'POST',
      url,
      headers: {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
      timeoutMs,
      signal,
    });
  }

  private async discover(
    port: number,
    token: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ readonly ok: true; readonly discovery: DiscoveryResult } | ProtocolFailure> {
    // 1. Try stateless 2026-07-28 first (ZestSSH 6.1.1+ default).
    const statelessId = this.nextId();
    let res: ZestSshHttpResponse;
    try {
      res = await this.postJsonRpc(
        port,
        token,
        {
          jsonrpc: '2.0',
          id: statelessId,
          method: 'server/discover',
          params: {
            _meta: {
              [META_VERSION]: ZESTSSH_STATELESS_VERSION,
              [META_CAPABILITIES]: {},
              [META_CLIENT_INFO]: { name: 'Nightport', version: this.clientVersion },
            },
          },
        },
        {
          'mcp-protocol-version': ZESTSSH_STATELESS_VERSION,
          'mcp-method': 'server/discover',
        },
        timeoutMs,
        signal,
      );
    } catch {
      return { ok: false, state: 'unreachable', problem: `Lost contact with ZestSSH on 127.0.0.1:${port}.` };
    }

    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return classifyHttpFailure(res);
    }

    const parsedStateless = parseJsonBody(res.body);
    if (res.status === 200 && parsedStateless && parsedStateless.result && typeof parsedStateless.result === 'object') {
      const result = parsedStateless.result as Record<string, unknown>;
      const meta = result._meta as Record<string, unknown> | undefined;
      const serverInfo = meta?.[META_SERVER_INFO] as Record<string, unknown> | undefined;
      return {
        ok: true,
        discovery: {
          protocolVersion: ZESTSSH_STATELESS_VERSION,
          stateless: true,
          sessionId: null,
          serverName: typeof serverInfo?.name === 'string' ? sanitizeLabel(serverInfo.name, 60) : null,
          serverVersion: typeof serverInfo?.version === 'string' ? sanitizeLabel(serverInfo.version, 40) : null,
          apiVersion:
            typeof serverInfo?.zestsshApiVersion === 'number' && Number.isSafeInteger(serverInfo.zestsshApiVersion)
              ? serverInfo.zestsshApiVersion
              : null,
        },
      };
    }

    // 2. Fallback to handshake 2025-11-25 for servers that do not serve stateless 2026-07-28.
    const rpcErrCode = (parsedStateless?.error as Record<string, unknown> | undefined)?.code;
    if (res.status !== 400 && res.status !== 404 && rpcErrCode !== -32022 && rpcErrCode !== -32601) {
      return classifyHttpFailure(res);
    }

    const initId = this.nextId();
    try {
      res = await this.postJsonRpc(
        port,
        token,
        {
          jsonrpc: '2.0',
          id: initId,
          method: 'initialize',
          params: {
            protocolVersion: ZESTSSH_HANDSHAKE_VERSIONS[0],
            capabilities: {},
            clientInfo: { name: 'Nightport', version: this.clientVersion },
          },
        },
        {},
        timeoutMs,
        signal,
      );
    } catch {
      return { ok: false, state: 'unreachable', problem: `Lost contact with ZestSSH on 127.0.0.1:${port}.` };
    }
    if (res.status !== 200) return classifyHttpFailure(res);

    const parsedInit = parseJsonBody(res.body);
    const initResult = parsedInit?.result as Record<string, unknown> | undefined;
    const agreed = initResult?.protocolVersion;
    if (typeof agreed !== 'string' || !(ZESTSSH_HANDSHAKE_VERSIONS as readonly string[]).includes(agreed)) {
      return { ok: false, state: 'error', problem: 'ZestSSH returned an unsupported MCP protocol version.' };
    }
    const sessionId = headerValue(res.headers, 'mcp-session-id');
    const serverInfo = initResult?.serverInfo as Record<string, unknown> | undefined;

    // Complete handshake with notifications/initialized (best-effort notification).
    try {
      await this.postJsonRpc(
        port,
        token,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        {
          'mcp-protocol-version': agreed,
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        timeoutMs,
        signal,
      );
    } catch {
      return { ok: false, state: 'unreachable', problem: `Lost contact with ZestSSH on 127.0.0.1:${port}.` };
    }

    return {
      ok: true,
      discovery: {
        protocolVersion: agreed,
        stateless: false,
        sessionId,
        serverName: typeof serverInfo?.name === 'string' ? sanitizeLabel(serverInfo.name, 60) : null,
        serverVersion: typeof serverInfo?.version === 'string' ? sanitizeLabel(serverInfo.version, 40) : null,
        apiVersion:
          typeof serverInfo?.zestsshApiVersion === 'number' && Number.isSafeInteger(serverInfo.zestsshApiVersion)
            ? serverInfo.zestsshApiVersion
            : null,
      },
    };
  }

  private async listTools(
    port: number,
    token: string,
    discovery: DiscoveryResult,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ readonly ok: true; readonly tools: readonly unknown[] } | ProtocolFailure> {
    const id = this.nextId();
    const payload = discovery.stateless
      ? {
          jsonrpc: '2.0',
          id,
          method: 'tools/list',
          params: {
            _meta: {
              [META_VERSION]: discovery.protocolVersion,
              [META_CAPABILITIES]: {},
              [META_CLIENT_INFO]: { name: 'Nightport', version: this.clientVersion },
            },
          },
        }
      : { jsonrpc: '2.0', id, method: 'tools/list', params: {} };

    const headers: Record<string, string> = {
      'mcp-protocol-version': discovery.protocolVersion,
      ...(discovery.stateless ? { 'mcp-method': 'tools/list' } : {}),
      ...(discovery.sessionId ? { 'mcp-session-id': discovery.sessionId } : {}),
    };

    let res: ZestSshHttpResponse;
    try {
      res = await this.postJsonRpc(port, token, payload, headers, timeoutMs, signal);
    } catch {
      return { ok: false, state: 'unreachable', problem: `Lost contact with ZestSSH on 127.0.0.1:${port}.` };
    }
    if (res.status !== 200) return classifyHttpFailure(res);
    const parsed = parseJsonBody(res.body);
    const result = parsed?.result as Record<string, unknown> | undefined;
    if (!result || !Array.isArray(result.tools)) {
      return { ok: false, state: 'error', problem: 'ZestSSH returned an invalid tools/list response.' };
    }
    return { ok: true, tools: result.tools };
  }

  /**
   * Calls an allowlisted stage-1 tool (strictly `list_hosts` with empty arguments).
   * Any other tool name is refused before touching the transport.
   */
  private async callStage1Tool(
    port: number,
    token: string,
    discovery: DiscoveryResult,
    toolName: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ readonly ok: true; readonly result: Record<string, unknown> } | ProtocolFailure> {
    if (!ZESTSSH_STAGE1_ALLOWED_TOOLS.has(toolName)) {
      return {
        ok: false,
        state: 'error',
        problem: `Tool "${toolName}" is disabled in stage 1 (discovery and host aliases only).`,
      };
    }

    const id = this.nextId();
    // Always pass empty arguments to list_hosts so 6.1.1 query matching cannot act as an address oracle.
    const payload = discovery.stateless
      ? {
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: {},
            _meta: {
              [META_VERSION]: discovery.protocolVersion,
              [META_CAPABILITIES]: {},
              [META_CLIENT_INFO]: { name: 'Nightport', version: this.clientVersion },
            },
          },
        }
      : {
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: {},
          },
        };

    const headers: Record<string, string> = {
      'mcp-protocol-version': discovery.protocolVersion,
      ...(discovery.stateless ? { 'mcp-method': 'tools/call', 'mcp-name': toolName } : {}),
      ...(discovery.sessionId ? { 'mcp-session-id': discovery.sessionId } : {}),
    };

    let res: ZestSshHttpResponse;
    try {
      res = await this.postJsonRpc(port, token, payload, headers, timeoutMs, signal);
    } catch {
      return { ok: false, state: 'unreachable', problem: `Lost contact with ZestSSH on 127.0.0.1:${port}.` };
    }
    if (res.status !== 200) return classifyHttpFailure(res);
    const parsed = parseJsonBody(res.body);
    const result = parsed?.result as Record<string, unknown> | undefined;
    if (!result) {
      return { ok: false, state: 'error', problem: 'ZestSSH returned an invalid tool response.' };
    }
    if (isLockedToolError(result)) {
      return {
        ok: false,
        state: 'locked',
        problem: 'ZestSSH is locked. Unlock ZestSSH to view host aliases.',
      };
    }
    if (result.isError === true) {
      return {
        ok: false,
        state: 'error',
        problem: 'ZestSSH refused the host list request.',
      };
    }
    return { ok: true, result };
  }

  /**
   * Full stage-1 probe:
   * 1. Verify /mcp/proof HMAC (without sending the bearer token).
   * 2. Negotiate protocol (2026-07-28 stateless or 2025-11-25 handshake).
   * 3. Inspect tools/list to detect 6.1.1 vs v2 capabilities.
   * 4. If list_hosts is offered, fetch host aliases and strip all endpoint fields.
   */
  probe(
    port: number,
    token: string,
    options?: { nonce?: string; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<ProbeResult> {
    return this.enqueue(async () => {
      const timeoutMs = options?.timeoutMs ?? ZESTSSH_PROBE_TIMEOUT_MS;
      const proof = await verifyServerProof(this.transport, port, token, {
        nonce: options?.nonce,
        timeoutMs,
        signal: options?.signal,
      });
      if (!proof.ok) {
        return {
          ok: false,
          state: proof.reason === 'unreachable' ? 'unreachable' : 'proof_failed',
          problem: proof.problem,
        };
      }

      const discovered = await this.discover(port, token, timeoutMs, options?.signal);
      if (!discovered.ok) return discovered;

      const listed = await this.listTools(port, token, discovered.discovery, timeoutMs, options?.signal);
      if (!listed.ok) return listed;

      const capabilities = buildCapabilities(discovered.discovery, listed.tools);
      if (!capabilities.tools.listHosts) {
        return {
          ok: true,
          capabilities,
          hosts: [],
          addressesHiddenByServer: null,
        };
      }

      const called = await this.callStage1Tool(
        port,
        token,
        discovered.discovery,
        'list_hosts',
        timeoutMs,
        options?.signal,
      );
      if (!called.ok) return called;

      const parsed = parseHostAliases(called.result.structuredContent);
      if (!parsed) {
        return {
          ok: false,
          state: 'error',
          problem: 'ZestSSH returned host data in an unexpected format.',
        };
      }

      return {
        ok: true,
        capabilities,
        hosts: parsed.hosts,
        addressesHiddenByServer: parsed.addressesHiddenByServer,
      };
    });
  }
}
