// Typed contract, pure formatting helpers, and preload adapter for the Brain's Markdown card index.
// When main wires window.switchboard.cards, defaultCardsApi delegates straight to real IPC.
// Until wired, it returns clean empty results rather than showing invented data as real.
import {
  BRAIN_CARD_CREATABLE_TYPES,
  BRAIN_CARD_STATUSES,
  BRAIN_CARD_SYSTEM_TYPES,
  BRAIN_CARD_TYPES,
  type BrainCardCreatableType,
  type BrainCardStatus,
  type BrainCardSystemType,
  type BrainCardType,
  type Result,
} from '../../electron/shared/types';

export const CARD_TYPES = BRAIN_CARD_TYPES;
export type CardType = BrainCardType;

export const CARD_SYSTEM_TYPES = BRAIN_CARD_SYSTEM_TYPES;
export type CardSystemType = BrainCardSystemType;

export const CARD_CREATABLE_TYPES = BRAIN_CARD_CREATABLE_TYPES;
export type CardCreatableType = BrainCardCreatableType;

export const CARD_STATUSES = BRAIN_CARD_STATUSES;
export type CardStatus = BrainCardStatus;

export const isSystemCardType = (type: CardType): type is CardSystemType =>
  (CARD_SYSTEM_TYPES as readonly string[]).includes(type);

export const isCreatableCardType = (type: CardType): type is CardCreatableType =>
  (CARD_CREATABLE_TYPES as readonly string[]).includes(type);

export type CardPreset = 'stale' | 'adrs' | 'assets';
export type CardSort = 'title' | 'updated' | 'verified' | 'status';

export interface BrainCard {
  id: string;
  /** A project's slug, or 'playbooks' for the shared vault. */
  scope: string;
  scopeName: string;
  projectId: number | null;
  /** Relative to its root, forward slashes. */
  path: string;
  title: string;
  type: CardType;
  domain: string;
  status: CardStatus;
  /** YYYY-MM-DD or null. */
  lastVerified: string | null;
  reviewCycleDays: number | null;
  daysSinceVerified: number | null;
  stale: boolean;
  hasCover: boolean;
  summary: string;
  updatedMs: number;
}

export interface CardScopeOption {
  scope: string;
  name: string;
  count: number;
}

export interface CardListInput {
  scope?: string;
  includePlaybooks?: boolean;
  preset?: CardPreset;
  type?: CardType;
  status?: CardStatus;
  domain?: string;
  query?: string;
  sort?: CardSort;
  limit?: number;
}

export interface CardListResult {
  cards: BrainCard[];
  total: number;
  scopes: CardScopeOption[];
  domains: string[];
}

export interface CardLinkRef {
  id: string;
  title: string;
}

export interface CardDetail {
  card: BrainCard;
  /** Markdown without front matter. */
  body: string;
  absPath: string;
  links: CardLinkRef[];
  backlinks: CardLinkRef[];
}

export interface CardPropsInput {
  type: CardType;
  domain: string;
  status: CardStatus;
  lastVerified: string | null;
  reviewCycleDays: number | null;
}

export interface CardCreatePropsInput {
  type: CardCreatableType;
  domain: string;
  status: CardStatus;
  lastVerified: string | null;
  reviewCycleDays: number | null;
}

export interface CardSaveInput {
  id: string;
  props: CardPropsInput;
  body?: string;
}

export interface CardCreateInput {
  scope: string;
  /** Relative folder, like '50-Decisions'. */
  folder: string;
  title: string;
  props: CardCreatePropsInput;
  body: string;
}

export type CardDistillInput = ({ chatId: number } | { text: string }) & {
  kind: 'rule-card' | 'adr';
};

export interface CardDistillResult {
  title: string;
  type: 'rule-card' | 'adr';
  domain: string;
  body: string;
  suggestedFolder: string;
}

export interface CardsApi {
  list(input?: CardListInput): Promise<Result<CardListResult>>;
  get(input: { id: string }): Promise<Result<CardDetail>>;
  save(input: CardSaveInput): Promise<Result<BrainCard>>;
  create(input: CardCreateInput): Promise<Result<BrainCard>>;
  cover(input: { id: string }): Promise<Result<string | null>>;
  openExternal(input: { id: string }): Promise<Result<void>>;
  folders(input: { scope: string }): Promise<Result<string[]>>;
  distill(input: CardDistillInput): Promise<Result<CardDistillResult>>;
}

// ---- Plain-word labels and pure UI helpers ----

export const CARD_TYPE_LABEL: Record<CardType, string> = {
  'rule-card': 'Rule card',
  'pattern-card': 'Pattern',
  'gotcha-card': 'Gotcha',
  'blueprint-card': 'Blueprint',
  'craft-card': 'Craft guide',
  moc: 'Index',
  manifest: 'Manifest',
  sop: 'Procedure',
  adr: 'Decision',
  project: 'Project',
  asset: 'Asset',
  source: 'Source',
  note: 'Note',
};

export const CARD_TYPE_TOOLTIP: Partial<Record<CardType, string>> = {
  adr: 'Architecture decision record (ADR)',
  sop: 'Standard operating procedure (SOP)',
  moc: 'Map of content (index of related cards)',
  manifest: 'Vault entry guide generated with a knowledge pack',
  'pattern-card': 'Reusable code or architecture pattern',
  'gotcha-card': 'Known pitfall, trap, or platform quirk to avoid',
  'blueprint-card': 'Starting design and tuning blueprint for a genre or system',
  'craft-card': 'Quality bar or craft practice guide',
};

export const CARD_STATUS_LABEL: Record<CardStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  'needs-review': 'Needs re-checking',
  superseded: 'Superseded',
  archived: 'Archived',
  '': 'No status',
};

export const CARD_SORT_LABEL: Record<CardSort, string> = {
  updated: 'Recently updated',
  title: 'Title (A to Z)',
  verified: 'Last checked',
  status: 'Status',
};

/** Today's local date in YYYY-MM-DD form for lastVerified inputs. */
export function todayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Validates an optional YYYY-MM-DD date string. Returns null for empty input, or an error sentence. */
export function validateIsoDate(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'Use YYYY-MM-DD format (for example 2026-12-10).';
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m! - 1 || dt.getUTCDate() !== d) {
    return 'That calendar date does not exist.';
  }
  return null;
}

/** Parses optional review cycle days input into a positive integer or null. */
export function parseReviewCycleDays(raw: string): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, error: null };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 3650) {
    return { value: null, error: 'Review cycle must be a whole number between 1 and 3650 days.' };
  }
  return { value: n, error: null };
}

/** Human-readable verification line for a card row or tile. */
export function formatVerifiedText(card: Pick<BrainCard, 'lastVerified' | 'daysSinceVerified' | 'stale'>): string {
  if (!card.lastVerified) return card.stale ? 'Never checked' : 'Not set';
  if (card.daysSinceVerified === null) return card.lastVerified;
  if (card.daysSinceVerified === 0) return 'Checked today';
  if (card.daysSinceVerified === 1) return '1 day ago';
  return `${card.daysSinceVerified} days ago`;
}

/** Accepts only image data URLs returned by cards.cover. */
export function isSafeCoverUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url);
}

/** Picks the best initial folder from available folders and a suggested folder name. */
export function pickInitialFolder(folders: readonly string[], suggested?: string | null): string {
  if (suggested && folders.includes(suggested)) return suggested;
  if (suggested) return suggested;
  return folders[0] ?? '';
}

/** Unwraps an IPC Result or throws a plain Error with the message. */
export async function unwrapCards<T>(p: Promise<Result<T>>): Promise<T> {
  const res = await p;
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

// ---- Preload adapter ----

function preloadCardsApi(): CardsApi | null {
  const sb = (window as unknown as { switchboard?: { cards?: CardsApi } }).switchboard;
  return sb?.cards ?? null;
}

const NOT_WIRED_ERROR = 'The Brain card index is not connected in this build yet.';

/**
 * Default adapter used by the Brain and DistillDialog.
 * Delegates directly to window.switchboard.cards once main/preload exposes it.
 */
export const cardsApi: CardsApi = {
  async list(input) {
    const live = preloadCardsApi();
    if (live) return live.list(input);
    return { ok: true, data: { cards: [], total: 0, scopes: [], domains: [] } };
  },
  async get(input) {
    const live = preloadCardsApi();
    if (live) return live.get(input);
    return { ok: false, error: NOT_WIRED_ERROR };
  },
  async save(input) {
    const live = preloadCardsApi();
    if (live) return live.save(input);
    return { ok: false, error: NOT_WIRED_ERROR };
  },
  async create(input) {
    const live = preloadCardsApi();
    if (live) return live.create(input);
    return { ok: false, error: NOT_WIRED_ERROR };
  },
  async cover(input) {
    const live = preloadCardsApi();
    if (live) return live.cover(input);
    return { ok: true, data: null };
  },
  async openExternal(input) {
    const live = preloadCardsApi();
    if (live) return live.openExternal(input);
    return { ok: false, error: NOT_WIRED_ERROR };
  },
  async folders(input) {
    const live = preloadCardsApi();
    if (live) return live.folders(input);
    return { ok: true, data: [] };
  },
  async distill(input) {
    const live = preloadCardsApi();
    if (live) return live.distill(input);
    return { ok: false, error: NOT_WIRED_ERROR };
  },
};
