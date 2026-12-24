// Live search against the Official MCP Registry (https://registry.modelcontextprotocol.io/v0).
// Read-only metadata lookup: validates every returned URL and package identifier strictly so
// untrusted registry entries can never inject shell flags/metacharacters, point at private LAN
// destinations, or buffer unbounded HTTP responses. No Electron imports.
import { isIP } from 'node:net';
import { MCP_SECRET_NAME, mcpName, type McpTransport } from '../shared/mcp';
import type { McpPluginAuth, McpRegistryEntry } from '../shared/mcp-catalog';
import { UserError } from '../store/repo';

export const OFFICIAL_MCP_REGISTRY_BASE = 'https://registry.modelcontextprotocol.io/v0';
const MAX_REGISTRY_BYTES = 512 * 1024;

// Strict ecosystem package identifiers: never start with '-' or '.', never contain '..' or spaces.
const SAFE_NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]{0,127}\/)?[a-z0-9][a-z0-9._-]{0,127}$/;
const SAFE_PYPI_NAME = /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/i;
const SAFE_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SAFE_PYPI_VERSION = /^[0-9]+(?:\.[0-9]+){1,3}(?:(?:a|b|rc|post|dev)[0-9]+)?$/;

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal'))
    return true;
  const ipKind = isIP(h);
  if (ipKind === 4) {
    const parts = h.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b! >= 16 && b! <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b! >= 64 && b! <= 127) return true;
    return false;
  }
  if (ipKind === 6) {
    if (h === '::1' || h === '::' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
    // An IPv4 address written as IPv6 (Node spells it in hex): never needed by a public server.
    if (h.startsWith('::ffff:')) return true;
    return false;
  }
  return false;
}

/** Public HTTPS URL only: rejects credentials, URL templates ({...}), and private/local hosts. */
export function safePublicHttpsUrl(raw: string): string | null {
  if (!raw || raw.includes('{') || raw.includes('}')) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (isPrivateOrLocalHost(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

function splitNameAndVersion(raw: string, sep: '@' | '=='): { pkg: string; ver: string | null } {
  if (sep === '==') {
    const idx = raw.indexOf('==');
    return idx === -1 ? { pkg: raw, ver: null } : { pkg: raw.slice(0, idx), ver: raw.slice(idx + 2) };
  }
  // Scoped npm packages start with '@scope/pkg' so search for '@' after the slash.
  const start = raw.startsWith('@') ? raw.indexOf('/') + 1 : 0;
  if (raw.startsWith('@') && start === 0) return { pkg: '', ver: null };
  const at = raw.indexOf('@', start);
  return at === -1 ? { pkg: raw, ver: null } : { pkg: raw.slice(0, at), ver: raw.slice(at + 1) };
}

function pinNpmPackage(rawId: string, fallbackVersion: string): string | null {
  const { pkg, ver } = splitNameAndVersion(rawId, '@');
  if (!SAFE_NPM_NAME.test(pkg) || pkg.includes('..')) return null;
  const chosen = ver ?? (fallbackVersion || null);
  // Without one exact version, whatever its author publishes later would run at the next start.
  return chosen && SAFE_VERSION.test(chosen) ? `${pkg}@${chosen}` : null;
}

function pinPypiPackage(rawId: string, fallbackVersion: string): string | null {
  const { pkg, ver } = splitNameAndVersion(rawId, '==');
  if (!SAFE_PYPI_NAME.test(pkg) || pkg.includes('..')) return null;
  const chosen = ver ?? (fallbackVersion || null);
  return chosen && SAFE_PYPI_VERSION.test(chosen) ? `${pkg}==${chosen}` : null;
}

interface RawRegistryItem {
  server?: {
    name?: unknown;
    title?: unknown;
    description?: unknown;
    version?: unknown;
    repository?: { url?: unknown };
    remotes?: unknown[];
    packages?: unknown[];
  };
  name?: unknown;
  title?: unknown;
  description?: unknown;
  version?: unknown;
  repository?: { url?: unknown };
  remotes?: unknown[];
  packages?: unknown[];
}

function cleanSecretNames(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof (item as { name?: unknown }).name === 'string' ? (item as { name: string }).name.trim() : '';
    if (name && MCP_SECRET_NAME.test(name) && !out.includes(name)) out.push(name);
  }
  return out.slice(0, 12);
}

/** Parses one server record from the Official MCP Registry v0 API into a safe, reviewable entry. */
export function parseRegistryRecord(raw: unknown): (McpRegistryEntry & { fullName: string }) | null {
  if (!raw || typeof raw !== 'object') return null;
  const envelope = raw as RawRegistryItem;
  const s = envelope.server && typeof envelope.server === 'object' ? envelope.server : envelope;
  const rawName = typeof s.name === 'string' ? s.name.trim() : '';
  if (!rawName) return null;
  const shortPart = rawName.includes('/') ? rawName.slice(rawName.lastIndexOf('/') + 1) : rawName;
  const name = mcpName(shortPart) || mcpName(rawName);
  if (!name) return null;

  const title = typeof s.title === 'string' && s.title.trim() ? s.title.trim().slice(0, 80) : shortPart.slice(0, 80);
  const description = typeof s.description === 'string' ? s.description.replace(/\s+/g, ' ').trim().slice(0, 220) : '';
  const version = typeof s.version === 'string' ? s.version.trim().slice(0, 40) : '';
  const repoUrl =
    s.repository && typeof s.repository.url === 'string' ? safePublicHttpsUrl(s.repository.url.trim()) : null;

  // Prefer remote streamable-http / sse endpoints when available (zero local install).
  if (Array.isArray(s.remotes)) {
    for (const r of s.remotes) {
      if (!r || typeof r !== 'object') continue;
      const rec = r as { type?: unknown; url?: unknown; headers?: unknown };
      const url = typeof rec.url === 'string' ? safePublicHttpsUrl(rec.url.trim()) : null;
      if (!url) continue;
      const t = typeof rec.type === 'string' ? rec.type.trim().toLowerCase() : '';
      // Strictly accept only supported transports (reject unknown types instead of falling through).
      let transport: McpTransport | null = null;
      if (t === 'streamable-http' || t === 'http') transport = 'http';
      else if (t === 'sse') transport = 'sse';
      if (!transport) continue;

      const secretNames = cleanSecretNames(rec.headers);
      const auth: McpPluginAuth = secretNames.length > 0 ? 'api_key' : 'oauth';
      const headers = Object.fromEntries(secretNames.map((n) => [n, `<your ${n}>`]));
      return {
        fullName: rawName,
        name,
        title,
        description,
        version,
        repositoryUrl: repoUrl,
        transport,
        url,
        command: null,
        args: [],
        secretNames,
        auth,
        setupText: JSON.stringify(
          {
            mcpServers: {
              [name]: {
                type: transport,
                url,
                ...(secretNames.length ? { headers } : {}),
              },
            },
          },
          null,
          2,
        ),
        source: 'registry',
      };
    }
  }

  // Otherwise accept safe, version-pinned npm (npx) or pypi (uvx) stdio packages.
  if (Array.isArray(s.packages)) {
    for (const p of s.packages) {
      if (!p || typeof p !== 'object') continue;
      const rec = p as {
        registryType?: unknown;
        registry_type?: unknown;
        identifier?: unknown;
        name?: unknown;
        version?: unknown;
        environmentVariables?: unknown;
        environment_variables?: unknown;
      };
      const kind = String(rec.registryType ?? rec.registry_type ?? '')
        .trim()
        .toLowerCase();
      const pkg = String(rec.identifier ?? rec.name ?? '').trim();
      const pkgVer = typeof rec.version === 'string' ? rec.version.trim() : version;
      if (!pkg) continue;
      const secretNames = cleanSecretNames(rec.environmentVariables ?? rec.environment_variables);
      const auth: McpPluginAuth = secretNames.length > 0 ? 'api_key' : 'none';
      const env = Object.fromEntries(secretNames.map((n) => [n, `<your ${n}>`]));

      if (kind === 'npm') {
        const pinned = pinNpmPackage(pkg, pkgVer);
        if (!pinned) continue;
        const args = ['-y', pinned];
        return {
          fullName: rawName,
          name,
          title,
          description,
          version: pkgVer,
          repositoryUrl: repoUrl,
          transport: 'stdio',
          url: null,
          command: 'npx',
          args,
          secretNames,
          auth,
          setupText: JSON.stringify(
            { mcpServers: { [name]: { command: 'npx', args, ...(secretNames.length ? { env } : {}) } } },
            null,
            2,
          ),
          source: 'registry',
        };
      }
      if (kind === 'pypi') {
        const pinned = pinPypiPackage(pkg, pkgVer);
        if (!pinned) continue;
        const args = [pinned];
        return {
          fullName: rawName,
          name,
          title,
          description,
          version: pkgVer,
          repositoryUrl: repoUrl,
          transport: 'stdio',
          url: null,
          command: 'uvx',
          args,
          secretNames,
          auth,
          setupText: JSON.stringify(
            { mcpServers: { [name]: { command: 'uvx', args, ...(secretNames.length ? { env } : {}) } } },
            null,
            2,
          ),
          source: 'registry',
        };
      }
    }
  }

  return null;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get('content-length') ?? '0');
  if (Number.isFinite(len) && len > maxBytes) {
    throw new UserError('The public MCP Registry returned a response that was too large.');
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new UserError('The public MCP Registry returned a response that was too large.');
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new UserError('The public MCP Registry returned a response that was too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export async function searchOfficialMcpRegistry(
  query: string,
  opts?: { limit?: number; fetchFn?: typeof fetch; timeoutMs?: number },
): Promise<McpRegistryEntry[]> {
  const q = query.trim();
  if (!q) return [];
  const limit = Math.min(Math.max(opts?.limit ?? 15, 1), 25);
  const url = `${OFFICIAL_MCP_REGISTRY_BASE}/servers?search=${encodeURIComponent(q)}&limit=${limit}`;
  const fetcher = opts?.fetchFn ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts?.timeoutMs ?? 10_000);
  try {
    const res = await fetcher(url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: ac.signal,
    });
    if (!res.ok) throw new UserError(`The public MCP Registry answered HTTP ${res.status}.`);
    const rawText = await readBoundedText(res, MAX_REGISTRY_BYTES);
    let body: { servers?: unknown } | null = null;
    try {
      body = JSON.parse(rawText) as { servers?: unknown };
    } catch {
      throw new UserError('The public MCP Registry returned unreadable data.');
    }
    const rows = Array.isArray(body?.servers) ? body.servers : [];
    const usedNames = new Set<string>();
    const out: McpRegistryEntry[] = [];
    for (const row of rows) {
      const parsed = parseRegistryRecord(row);
      if (!parsed) continue;
      let finalName = parsed.name;
      if (usedNames.has(finalName)) {
        const qualified = mcpName(parsed.fullName);
        if (!qualified || usedNames.has(qualified)) continue;
        finalName = qualified;
      }
      usedNames.add(finalName);
      const { fullName: _drop, ...entry } = parsed;
      if (finalName !== entry.name) {
        entry.name = finalName;
        // Keep setupText aligned with the disambiguated publisher-qualified name.
        try {
          const obj = JSON.parse(entry.setupText) as { mcpServers: Record<string, unknown> };
          const firstVal = Object.values(obj.mcpServers)[0];
          entry.setupText = JSON.stringify({ mcpServers: { [finalName]: firstVal } }, null, 2);
        } catch {
          // Keep original setupText if re-keying fails.
        }
      }
      out.push(entry);
    }
    return out;
  } catch (err) {
    if (err instanceof UserError) throw err;
    if (err instanceof Error && err.name === 'AbortError')
      throw new UserError('The public MCP Registry took too long to answer. Try again.');
    throw new UserError('Could not reach the public MCP Registry. Check your internet connection and try again.');
  } finally {
    clearTimeout(timer);
  }
}
