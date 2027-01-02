// Protected token storage and non-secret state storage interfaces for the ZestSSH connector.
// Keeps tokens strictly in OS-backed protected storage (safeStorage / Keychain / DPAPI / Secret Service)
// and never in SQLite, plain JSON settings, renderer state, prompts, or logs. No Electron imports.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Cipher } from '../secrets';
import { UserError } from '../store/repo';
import { ZESTSSH_TOKEN_PREFIX } from './types';

/** Non-secret connector config & per-chat grants setting key in Nightport's Store. */
export const ZESTSSH_STATE_KEY = 'zestssh.connector.v1';

/** Non-secret setting store interface matching Nightport's electron/store/repo.ts Store. */
export interface ZestSshStateStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

/**
 * OS-backed secret storage interface for ZestSSH bearer tokens.
 * Production desktop wires this to safeStorage (via CipherSecretStore); tests inject a mock.
 */
export interface ZestSshSecretStore {
  /** Whether OS encryption is currently available. When false, token writes MUST fail closed. */
  isAvailable(): boolean;
  /** Whether a root token is kept, without opening it. Asks the OS for nothing. */
  hasRootToken?(): boolean;
  /** Reads the root ZestSSH token, or null when unset. Throws on read/decrypt error. */
  getRootToken(): Promise<string | null> | string | null;
  /** Writes the root ZestSSH token, or deletes it when null. */
  setRootToken(token: string | null): Promise<void> | void;
  /** Reads a delegated per-chat token (contract v2), or null when unset. */
  getChatToken(chatId: number): Promise<string | null> | string | null;
  /** Writes or deletes a delegated per-chat token. */
  setChatToken(chatId: number, token: string | null): Promise<void> | void;
  /** Deletes the root token and every per-chat delegated token. */
  clearAllTokens(): Promise<void> | void;
}

/** Strict ZestSSH token shape: zmcp_ followed by base64url characters, no spaces or control chars. */
const TOKEN_SHAPE = /^zmcp_[A-Za-z0-9_-]{11,251}$/;

/** Validates and trims a ZestSSH bearer token. Throws a safe UserError without echoing the value. */
export function validateZestSshToken(raw: string): string {
  if (typeof raw !== 'string') {
    throw new UserError('Enter a valid ZestSSH token.', 'zestssh_invalid_token');
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith(ZESTSSH_TOKEN_PREFIX) || !TOKEN_SHAPE.test(trimmed)) {
    throw new UserError(
      'That does not look like a ZestSSH MCP token (expected a zmcp_ token copied from ZestSSH).',
      'zestssh_invalid_token',
    );
  }
  return trimmed;
}

const CHAT_TOKEN_FILE = /^zestssh-chat-([1-9]\d{0,15})\.key$/;
const ROOT_TOKEN_FILE = 'zestssh-root.key';

const STORAGE_UNAVAILABLE_MESSAGE =
  'OS protected storage is unavailable, so Nightport will not store ZestSSH tokens in plain text.';

/**
 * Production secret store adapter backed by Nightport's Cipher (Electron safeStorage).
 * Uses atomic temp-file + rename writes and fails closed when OS encryption is unavailable.
 */
export class CipherZestSshSecretStore implements ZestSshSecretStore {
  constructor(
    private readonly dir: string,
    private readonly cipher: Cipher,
  ) {}

  isAvailable(): boolean {
    return this.cipher.available();
  }

  hasRootToken(): boolean {
    return existsSync(this.rootPath());
  }

  private rootPath(): string {
    return path.join(this.dir, ROOT_TOKEN_FILE);
  }

  private chatPath(chatId: number): string {
    if (!Number.isSafeInteger(chatId) || chatId <= 0) {
      throw new UserError('Invalid chat id for token storage.', 'zestssh_invalid_chat_id');
    }
    return path.join(this.dir, `zestssh-chat-${chatId}.key`);
  }

  private readEncrypted(file: string): string | null {
    let raw: Buffer;
    try {
      raw = readFileSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new UserError('Could not read protected ZestSSH token storage.', 'zestssh_storage_read_failed');
    }
    if (!this.cipher.available()) {
      throw new UserError(STORAGE_UNAVAILABLE_MESSAGE, 'zestssh_storage_unavailable');
    }
    try {
      const text = this.cipher.decrypt(raw).trim();
      if (!text) return null;
      return validateZestSshToken(text);
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError('Stored ZestSSH token could not be decrypted.', 'zestssh_storage_decrypt_failed');
    }
  }

  private writeEncrypted(file: string, token: string | null): void {
    if (token === null) {
      rmSync(file, { force: true });
      return;
    }
    const clean = validateZestSshToken(token);
    if (!this.cipher.available()) {
      throw new UserError(STORAGE_UNAVAILABLE_MESSAGE, 'zestssh_storage_unavailable');
    }
    const encrypted = this.cipher.encrypt(clean);
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${file}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    writeFileSync(tmp, encrypted, { mode: 0o600 });
    renameSync(tmp, file);
  }

  getRootToken(): string | null {
    return this.readEncrypted(this.rootPath());
  }

  setRootToken(token: string | null): void {
    this.writeEncrypted(this.rootPath(), token);
  }

  getChatToken(chatId: number): string | null {
    return this.readEncrypted(this.chatPath(chatId));
  }

  setChatToken(chatId: number, token: string | null): void {
    this.writeEncrypted(this.chatPath(chatId), token);
  }

  clearAllTokens(): void {
    rmSync(this.rootPath(), { force: true });
    let entries: string[];
    try {
      entries = readdirSync(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const name of entries) {
      if (CHAT_TOKEN_FILE.test(name)) {
        rmSync(path.join(this.dir, name), { force: true });
      }
    }
  }
}
