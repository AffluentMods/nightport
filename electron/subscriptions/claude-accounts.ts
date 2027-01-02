// My Claude accounts (personal and work). Claude Code keeps one sign-in per config folder, so each
// account other than the default gets a folder of its own here, and a chat on that account runs
// Claude Code with CLAUDE_CONFIG_DIR pointing at it. The default account is the `claude` command's
// own sign-in (no CLAUDE_CONFIG_DIR). I choose the account per chat; nothing switches accounts on
// its own (in particular, never to get round one account's usage limits). No Electron imports.
import { existsSync, mkdirSync, rmdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { ClaudeAccount } from '../shared/types';
import { type Store, UserError } from '../store/repo';

export const DEFAULT_ACCOUNT_ID = 'personal';
const LIST_KEY = 'claudeAccounts';
const HELPER_KEY = 'claudeHelperAccount';

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'account';

/** Only an empty folder goes: whatever a program left in it stays. */
function removeEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Not empty, or gone already.
  }
}

export class ClaudeAccounts {
  /** Added while Nightport runs and not signed in to yet, and whether its folder was made for it. */
  private readonly fresh = new Map<string, boolean>();

  constructor(
    private readonly store: Store,
    /** Where the extra accounts' sign-ins live: <data folder>\claude-accounts\<id>. */
    readonly root: string,
  ) {}

  /** The default account first, then the ones I added. */
  list(): ClaudeAccount[] {
    const extra = this.store.getSetting<{ id: string; name: string }[]>(LIST_KEY, []);
    return [
      {
        id: DEFAULT_ACCOUNT_ID,
        name: this.store.getSetting<string>('claudeDefaultName', 'Personal'),
        isDefault: true,
        isHelper: this.helper() === null,
      },
      ...extra.map((a) => ({ id: a.id, name: a.name, isDefault: false, isHelper: this.helper() === a.id })),
    ];
  }

  /** An account by id; null (or the default's id) is the default. Throws for one that isn't there. */
  get(id: string | null): ClaudeAccount {
    const want = id ?? DEFAULT_ACCOUNT_ID;
    const a = this.list().find((x) => x.id === want);
    if (!a) throw new UserError("That Claude account isn't in Settings any more.");
    return a;
  }

  /** The folder Claude Code keeps this account's sign-in in; null for the default (its own). */
  configDir(id: string | null): string | null {
    if (!id || id === DEFAULT_ACCOUNT_ID) return null;
    return path.join(this.root, this.get(id).id);
  }

  add(name: string): ClaudeAccount {
    const clean = name.trim();
    const extra = this.store.getSetting<{ id: string; name: string }[]>(LIST_KEY, []);
    if (this.list().some((a) => a.name.toLowerCase() === clean.toLowerCase()))
      throw new UserError(`There's already an account called ${clean}.`);
    let id = slug(clean);
    for (let n = 2; id === DEFAULT_ACCOUNT_ID || extra.some((a) => a.id === id); n++) id = `${slug(clean)}-${n}`;
    const dir = path.join(this.root, id);
    const made = !existsSync(dir);
    mkdirSync(dir, { recursive: true });
    this.store.setSetting(LIST_KEY, [...extra, { id, name: clean }]);
    this.fresh.set(id, made);
    return this.get(id);
  }

  rename(id: string, name: string): ClaudeAccount {
    const clean = name.trim();
    if (!clean) throw new UserError('Give the account a name.');
    if (this.list().some((a) => a.id !== id && a.name.toLowerCase() === clean.toLowerCase()))
      throw new UserError(`There's already an account called ${clean}.`);
    if (id === DEFAULT_ACCOUNT_ID) this.store.setSetting('claudeDefaultName', clean);
    else {
      this.get(id);
      this.store.setSetting(
        LIST_KEY,
        this.store
          .getSetting<{ id: string; name: string }[]>(LIST_KEY, [])
          .map((a) => (a.id === id ? { ...a, name: clean } : a)),
      );
    }
    return this.get(id);
  }

  /** Removes an account and its sign-in folder (which signs it out of Nightport). */
  remove(id: string, chatsUsing: number): void {
    if (id === DEFAULT_ACCOUNT_ID) throw new UserError("The default account is the `claude` command's own; it stays.");
    if (chatsUsing > 0)
      throw new UserError(
        `${chatsUsing} chat${chatsUsing === 1 ? ' runs' : 's run'} on this account. Archive ${chatsUsing === 1 ? 'it' : 'them'} first.`,
      );
    const dir = this.configDir(id)!;
    this.store.setSetting(
      LIST_KEY,
      this.store.getSetting<{ id: string; name: string }[]>(LIST_KEY, []).filter((a) => a.id !== id),
    );
    if (this.helper() === id) this.setHelper(null);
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
    const all = this.store.getSetting<{ id: string; name: string }[]>(LIST_KEY, []);
    if (!all.some((a) => a.id === id)) return false;
    if (this.helper() === id) this.setHelper(null);
    this.store.setSetting(
      LIST_KEY,
      all.filter((a) => a.id !== id),
    );
    if (made) removeEmpty(path.join(this.root, id));
    return true;
  }

  /** The account /helper uses: null for the default. */
  helper(): string | null {
    const id = this.store.getSetting<string | null>(HELPER_KEY, null);
    const extra = this.store.getSetting<{ id: string }[]>(LIST_KEY, []);
    return id && extra.some((a) => a.id === id) ? id : null;
  }

  setHelper(id: string | null): void {
    this.store.setSetting(HELPER_KEY, id && id !== DEFAULT_ACCOUNT_ID ? this.get(id).id : null);
  }
}
