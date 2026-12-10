// API keys, kept only as safeStorage ciphertext (Windows DPAPI) in Nightport's data folder: never
// in SQLite, settings, logs, IPC to the page, or the environment of a process Nightport starts.
// The cipher is passed in, so this is tested on plain Node.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { UserError } from './store/repo';

// link: the Desktop link certificate's private key (never settable from the page).
export const SECRET_NAMES = [
  'tier2',
  'router',
  'lab',
  'gemini',
  'link',
  'browser',
  'meshy',
  'tripo3d',
  'elevenlabs',
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Why a key can't be stored: no OS encryption (on Linux, no keyring, only plain text). */
const UNAVAILABLE =
  process.platform === 'linux'
    ? "There's no keyring to keep the key in (Nightport won't store it as plain text). Install and unlock GNOME Keyring or KWallet, then try again."
    : process.platform === 'darwin'
      ? "The macOS Keychain can't encrypt the key, so Nightport won't store it."
      : "Windows can't encrypt the key for this account, so Nightport won't store it.";

export interface Cipher {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

export class Secrets {
  constructor(
    private readonly dir: string,
    private readonly cipher: Cipher,
  ) {}

  private file(name: SecretName): string {
    return path.join(this.dir, `${name}.key`);
  }

  /** Stores a key, or removes it with null. */
  set(name: SecretName, value: string | null): void {
    if (value === null) {
      rmSync(this.file(name), { force: true });
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file(name), this.cipher.encrypt(value.trim()));
  }

  /** The key, or null. Read only when a request needs it; never cached in a place the page can reach. */
  get(name: SecretName): string | null {
    try {
      return this.cipher.decrypt(readFileSync(this.file(name))) || null;
    } catch {
      return null;
    }
  }

  has(name: SecretName): boolean {
    return this.get(name) !== null;
  }

  private connectionFile(id: string): string {
    // A uuid v4, so the name can't reach outside the keys folder.
    if (!CONNECTION_ID.test(id)) throw new UserError('That connection id is not allowed.');
    return path.join(this.dir, `conn-${id}.key`);
  }

  /** A connection's API key (docs/contracts.md): stored, or removed with null. */
  setConnection(id: string, value: string | null): void {
    const file = this.connectionFile(id);
    if (value === null || !value.trim()) {
      rmSync(file, { force: true });
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(file, this.cipher.encrypt(value.trim()));
  }

  /** The connection's key, read only when a request needs it. */
  getConnection(id: string): string | null {
    try {
      return this.cipher.decrypt(readFileSync(this.connectionFile(id))) || null;
    } catch {
      return null;
    }
  }

  hasConnection(id: string): boolean {
    return this.getConnection(id) !== null;
  }

  private mcpFile(server: string): string {
    if (!MCP_FILE_NAME.test(server)) throw new UserError('That server name is not allowed.');
    return path.join(this.dir, `mcp-${server}.key`);
  }

  private writeAtomic(file: string, data: Buffer): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${file}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  }

  /**
   * An MCP server's environment variables or headers, as one encrypted file; null or nothing removes
   * it. The values are decrypted only to connect to that server.
   */
  setMcp(server: string, values: Record<string, string> | null): void {
    const file = this.mcpFile(server);
    if (!values || Object.keys(values).length === 0) {
      rmSync(file, { force: true });
      return;
    }
    if (!this.cipher.available())
      throw new UserError("Windows can't encrypt the server's keys for this account, so Nightport won't store them.");
    this.writeAtomic(file, this.cipher.encrypt(JSON.stringify(values)));
  }

  getMcp(server: string): Record<string, string> {
    try {
      const parsed = JSON.parse(this.cipher.decrypt(readFileSync(this.mcpFile(server)))) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'));
    } catch {
      return {};
    }
  }

  private mcpOAuthFile(server: string): string {
    if (!MCP_FILE_NAME.test(server)) throw new UserError('That server name is not allowed.');
    return path.join(this.dir, `mcp-oauth-${server}.key`);
  }

  /**
   * An MCP server's OAuth tokens and client registration, encrypted as one file; null removes it.
   * Written atomically via temp file + rename so an interrupted write never loses both tokens.
   * Never sent to the page, logged, or passed to a model.
   */
  setMcpOAuth(server: string, value: Record<string, unknown> | null): void {
    const file = this.mcpOAuthFile(server);
    if (!value) {
      rmSync(file, { force: true });
      return;
    }
    if (!this.cipher.available())
      throw new UserError("Windows can't encrypt the sign-in for this account, so Nightport won't store it.");
    this.writeAtomic(file, this.cipher.encrypt(JSON.stringify(value)));
  }

  getMcpOAuth(server: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(this.cipher.decrypt(readFileSync(this.mcpOAuthFile(server)))) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  hasMcpOAuth(server: string): boolean {
    const data = this.getMcpOAuth(server);
    if (!data) return false;
    const tokens = data.tokens;
    return Boolean(tokens && typeof tokens === 'object' && typeof (tokens as { access_token?: unknown }).access_token === 'string');
  }
}

const CONNECTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Same rule as a server's name (shared/mcp.ts), so a name can't reach outside the keys folder. */
const MCP_FILE_NAME = /^[a-z][a-z0-9_]{0,39}$/;
