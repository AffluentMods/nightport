// My Codex accounts. Codex keeps one sign-in per CODEX_HOME, so each account other than the codex
// command's own gets a folder of its own here, and a chat on that account runs Codex with
// CODEX_HOME pointing at it. Each folder's config.toml keeps the sign-in in that folder
// (cli_auth_credentials_store = "file"), so it never shares the system keyring with another
// account. Nightport never reads the sign-in itself, and nothing switches accounts on its own. No
// Electron imports.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Store, UserError } from '../store/repo';

/** The codex command's own sign-in (its own CODEX_HOME). */
export const CODEX_DEFAULT_ID = 'codex-default';
const LIST_KEY = 'codexAccounts';

export interface CodexAccount {
  id: string;
  name: string;
  isDefault: boolean;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20) || 'account';

/** What a new account's folder holds: Codex keeps its sign-in in that folder, not the keyring. */
export const CODEX_ACCOUNT_CONFIG =
  '# Made by Nightport for this Codex account. Its sign-in stays in this folder.\ncli_auth_credentials_store = "file"\n';

/** Only an empty folder goes, or one that holds nothing but what Nightport wrote: whatever a program left stays. */
function removeEmpty(dir: string): void {
  try {
    const config = path.join(dir, 'config.toml');
    if (readdirSync(dir).join() === 'config.toml' && readFileSync(config, 'utf8') === CODEX_ACCOUNT_CONFIG)
      rmSync(config);
    rmdirSync(dir);
  } catch {
    // Not empty, or gone already.
  }
}

export class CodexAccounts {
  /** Added while Nightport runs and not signed in to yet, and whether its folder was made for it. */
  private readonly fresh = new Map<string, boolean>();

  constructor(
    private readonly store: Store,
    /** Where the added accounts live: <data folder>\codex-accounts\<id>. */
    readonly root: string,
  ) {}

  private extra(): { id: string; name: string }[] {
    return this.store.getSetting<{ id: string; name: string }[]>(LIST_KEY, []);
  }

  list(): CodexAccount[] {
    return [
      { id: CODEX_DEFAULT_ID, name: this.store.getSetting<string>('codexDefaultName', 'Default'), isDefault: true },
      ...this.extra().map((a) => ({ id: a.id, name: a.name, isDefault: false })),
    ];
  }

  get(id: string | null): CodexAccount {
    const want = id ?? CODEX_DEFAULT_ID;
    const a = this.list().find((x) => x.id === want);
    if (!a) throw new UserError("That ChatGPT account isn't in Settings any more.");
    return a;
  }

  /** The account's CODEX_HOME; null for the codex command's own. */
  home(id: string | null): string | null {
    if (!id || id === CODEX_DEFAULT_ID) return null;
    return path.join(this.root, this.get(id).id);
  }

  add(name: string): CodexAccount {
    const clean = name.trim();
    if (!clean) throw new UserError('Give the account a name.');
    const extra = this.extra();
    if (this.list().some((a) => a.name.toLowerCase() === clean.toLowerCase()))
      throw new UserError(`There's already a ChatGPT account called ${clean}.`);
    let id = `codex-${slug(clean)}`;
    for (let n = 2; id === CODEX_DEFAULT_ID || extra.some((a) => a.id === id); n++) id = `codex-${slug(clean)}-${n}`;
    const dir = path.join(this.root, id);
    const made = !existsSync(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'config.toml'), CODEX_ACCOUNT_CONFIG);
    this.store.setSetting(LIST_KEY, [...extra, { id, name: clean }]);
    this.fresh.set(id, made);
    return this.get(id);
  }

  rename(id: string, name: string): CodexAccount {
    const clean = name.trim();
    if (!clean) throw new UserError('Give the account a name.');
    if (this.list().some((a) => a.id !== id && a.name.toLowerCase() === clean.toLowerCase()))
      throw new UserError(`There's already a ChatGPT account called ${clean}.`);
    if (id === CODEX_DEFAULT_ID) this.store.setSetting('codexDefaultName', clean);
    else {
      this.get(id);
      this.store.setSetting(
        LIST_KEY,
        this.extra().map((a) => (a.id === id ? { ...a, name: clean } : a)),
      );
    }
    return this.get(id);
  }

  /** Removes an account and its folder (signing it out of Nightport only, not out of OpenAI). */
  remove(id: string, chatsUsing: number): void {
    if (id === CODEX_DEFAULT_ID) throw new UserError("The default account is the codex command's own; it stays.");
    if (chatsUsing > 0)
      throw new UserError(
        `${chatsUsing} chat${chatsUsing === 1 ? ' runs' : 's run'} on this account. Archive ${chatsUsing === 1 ? 'it' : 'them'} first.`,
      );
    const dir = this.home(id)!;
    this.store.setSetting(
      LIST_KEY,
      this.extra().filter((a) => a.id !== id),
    );
    this.fresh.delete(id);
    rmSync(dir, { recursive: true, force: true });
  }

  isNew(id: string): boolean {
    return this.fresh.has(id);
  }

  settled(id: string): void {
    this.fresh.delete(id);
  }

  /** The sign-in it was added for didn't happen: out of the list again, and its folder when it is ours and empty. */
  takeBack(id: string): boolean {
    const made = this.fresh.get(id);
    if (made === undefined) return false;
    this.fresh.delete(id);
    const all = this.extra();
    if (!all.some((a) => a.id === id)) return false;
    this.store.setSetting(
      LIST_KEY,
      all.filter((a) => a.id !== id),
    );
    if (made) removeEmpty(path.join(this.root, id));
    return true;
  }
}
