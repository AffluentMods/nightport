// API keys, kept only as safeStorage ciphertext (Windows DPAPI) in Nightport's data folder: never
// in SQLite, settings, logs, IPC to the page, or the environment of a process Nightport starts.
// The cipher is passed in, so this is tested on plain Node.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { UserError } from './store/repo';

// link: the Desktop link certificate's private key (never settable from the page).
// link-identity: this PC's identity key for the link (X25519, the private half; never settable
// from the page, and never sent anywhere).
// account: the Nightport account's tokens (electron/account/account.ts; never settable or readable
// from the page).
// undo: what the saved copies of files are encrypted with (electron/undo; never settable or readable from the page).
export const SECRET_NAMES = [
  'tier2',
  'router',
  'lab',
  'gemini',
  'link',
  'link-identity',
  'account',
  'browser',
  'meshy',
  'tripo3d',
  'elevenlabs',
  'undo',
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
  /**
   * What was read, by file; null when there is no such file. Reading and decrypting blocks the main
   * process, and the same few values are asked for at every tool step, so each file is read once.
   * This is the only place that writes them. Kept in the main process, never sent anywhere.
   */
  private readonly known = new Map<string, string | null>();

  constructor(
    private readonly dir: string,
    private readonly cipher: Cipher,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  /** The file's text, or null when there is none. A failed read or decrypt throws and is asked again. */
  private read(file: string): string | null {
    const had = this.known.get(file);
    if (had !== undefined) return had;
    let data: Buffer;
    try {
      data = readFileSync(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      this.known.set(file, null);
      return null;
    }
    const text = this.cipher.decrypt(data);
    this.known.set(file, text);
    return text;
  }

  /** Forgotten before the change and known again after it: a change that failed asks the disk again. */
  private write(file: string, text: string): void {
    const data = this.cipher.encrypt(text);
    this.known.delete(file);
    this.writeAtomic(file, data);
    this.known.set(file, text);
  }

  private drop(file: string): void {
    this.known.delete(file);
    rmSync(file, { force: true });
    this.known.set(file, null);
  }

  private file(name: SecretName): string {
    return path.join(this.dir, `${name}.key`);
  }

  /** Stores a key, or removes it with null. */
  set(name: SecretName, value: string | null): void {
    if (value === null) {
      this.drop(this.file(name));
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    this.write(this.file(name), value.trim());
  }

  /** The key, or null. Read when first needed; never kept in a place the page can reach. */
  get(name: SecretName): string | null {
    try {
      return this.read(this.file(name)) || null;
    } catch {
      return null;
    }
  }

  /**
   * A key Nightport makes for itself, the first time it is asked for. Throws when there is no safe place for it, and
   * when there is one that can't be read right now: what is encrypted with it would be lost under a new one.
   */
  getOrMake(name: SecretName, make: () => string): string {
    const had = this.read(this.file(name));
    if (had) return had;
    // On Linux without a keyring Chromium has a password everybody can look up; what it sealed begins with v10
    // (tests/qa/linux-keyring). The calls in use refuse there. The ones of the next Electron don't.
    const open =
      this.cipher.available() &&
      !(this.platform === 'linux' && this.cipher.encrypt('made up').subarray(0, 3).toString('latin1') === 'v10');
    if (!open) throw new UserError(UNAVAILABLE);
    const made = make();
    this.write(this.file(name), made);
    return made;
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
      this.drop(file);
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    this.write(file, value.trim());
  }

  /** The connection's key, read when first needed. */
  getConnection(id: string): string | null {
    try {
      return this.read(this.connectionFile(id)) || null;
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

  /** All of it or none: a crash mid-write must not leave half a key where a whole one was. */
  private writeAtomic(file: string, data: Buffer): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${file}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  }

  /**
   * An MCP server's environment variables or headers, as one encrypted file; null or nothing removes
   * it. The values are used only to connect to that server.
   */
  setMcp(server: string, values: Record<string, string> | null): void {
    const file = this.mcpFile(server);
    if (!values || Object.keys(values).length === 0) {
      this.drop(file);
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    this.write(file, JSON.stringify(values));
  }

  /** Parsed anew each time, so a caller that changes its answer changes nobody else's. */
  getMcp(server: string): Record<string, string> {
    try {
      const parsed = JSON.parse(this.read(this.mcpFile(server)) ?? 'null') as unknown;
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
      this.drop(file);
      return;
    }
    if (!this.cipher.available()) throw new UserError(UNAVAILABLE);
    this.write(file, JSON.stringify(value));
  }

  getMcpOAuth(server: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(this.read(this.mcpOAuthFile(server)) ?? 'null') as unknown;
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
    return Boolean(
      tokens && typeof tokens === 'object' && typeof (tokens as { access_token?: unknown }).access_token === 'string',
    );
  }
}

const CONNECTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Same rule as a server's name (shared/mcp.ts), so a name can't reach outside the keys folder. */
const MCP_FILE_NAME = /^[a-z][a-z0-9_]{0,39}$/;
