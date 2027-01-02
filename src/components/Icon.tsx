import { useId } from 'react';
import { PROVIDER_NAMES, type ProviderId } from '../../electron/shared/types';
import { VENDOR_LOGOS } from '#vendor-logos';
import { useIsClaudeWork } from '../workAccount';

// One small icon set, 16px on a 24 grid with a 1.75 stroke, drawn inline (no icon font, no remote
// assets). Icons sit next to text labels; an icon alone always has an aria-label on its button.

const PATHS = {
  pin: 'M8 3h8l-1 8 4 4H5l4-4zM12 15v7',
  plus: 'M12 5v14M5 12h14',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronUp: 'M6 15l6-6 6 6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  notes: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h6M9 16h6',
  settings:
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  folder:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z',
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  compare: 'M4 5h6v14H4zM14 5h6v14h-6z',
  importIcon: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  exportIcon: 'M12 15V3M7 8l5-5 5 5M5 21h14',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  panel: 'M3 4h18v16H3zM15 4v16',
  sidebar: 'M3 4h18v16H3zM9 4v16',
  opinion: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12zM9 10.5h6M9 14h4',
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M7 7h10v10H7z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6',
  pause: 'M8 6v12M16 6v12',
  play: 'M8 5l11 7-11 7z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.01',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  undo: 'M9 7L4 12l5 5M4 12h10a5 5 0 0 1 5 5v2',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  reply: 'M10 7L5 12l5 5M5 12h9a5 5 0 0 1 5 5v2',
  forward: 'M14 7l5 5-5 5M19 12h-9a5 5 0 0 0-5 5v2',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  terminal: 'M4 5h16v14H4zM8 10l3 2-3 2M13 15h3',
  file: 'M6 3h9l4 4v14H6zM15 3v4h4',
  alert: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  paperclip: 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5v.01',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  handoff: 'M5 19L19 5M10 5h9v9',
  more: 'M6 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM18 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  folderPlus:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5zM12 11v6M9 14h6',
  folderOut:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5zM9 14h6M13 11.5l2.5 2.5-2.5 2.5',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  gauge: 'M3.5 17a9 9 0 1 1 17 0M12 17l3.5-5.5',
  shield: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z',
  globe:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5c1-3.6 4-5.5 7.5-5.5s6.5 1.9 7.5 5.5',
  phone:
    'M8 2.8h8a1.6 1.6 0 0 1 1.6 1.6v15.2a1.6 1.6 0 0 1-1.6 1.6H8a1.6 1.6 0 0 1-1.6-1.6V4.4A1.6 1.6 0 0 1 8 2.8zM11 18h2',
  plug: 'M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21',
  bolt: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  book: 'M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11',
  city: 'M3 21h18M5 21V10l5-3v14M10 21V4l9 4v13M13 10h3M13 14h3M7 13h1M7 17h1',
  home: 'M4 11l8-7 8 7M6 10v10h4v-6h4v6h4V10',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  list: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01',
  eye: 'M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20a2.3 2.3 0 0 0 4 0',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.1',
  users:
    'M15 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 19v-1a4 4 0 0 0-3-3.87M15 4.13a3.5 3.5 0 0 1 0 6.74',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`icon ${className ?? ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * Nightport's mark: the logo's lighthouse, harbor and lit skyline on a periwinkle tile, drawn
 * simply enough to read at 16 px (the same drawing as assets/mark.svg).
 */
export function BrandMark({ size = 18 }: { size?: number }) {
  // Gradient ids must be unique on the page, or a hidden mark's ids would break a shown one.
  const id = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const ref = (name: string) => `url(#${name}-${id})`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="brand-mark">
      <defs>
        <linearGradient id={`np-sky-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5468c8" />
          <stop offset="1" stopColor="#a7b6fa" />
        </linearGradient>
        <linearGradient id={`np-water-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4c5ba3" />
          <stop offset="1" stopColor="#262c50" />
        </linearGradient>
        <linearGradient id={`np-beam-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffb65c" />
          <stop offset="1" stopColor="#ffb65c" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`np-tile-${id}`}>
          <rect width="24" height="24" rx="5.4" />
        </clipPath>
      </defs>
      <g clipPath={ref('np-tile')}>
        <rect width="24" height="17.2" fill={ref('np-sky')} />
        <rect y="17.2" width="24" height="6.8" fill={ref('np-water')} />
        <circle cx="10.6" cy="4.6" r="1.75" fill="#c3cdff" />
        <circle cx="11.5" cy="4.05" r="1.55" fill="#6276d2" />
        <rect x="15.8" y="4.4" width="3.6" height="12.8" fill="#b3c0fc" />
        <rect x="12.3" y="9.2" width="3.9" height="8" fill="#8297f4" />
        <rect x="19" y="6.9" width="5" height="10.3" fill="#8a9ef6" />
        <rect x="13.6" y="10.9" width="1.2" height="1.4" fill="#ffb65c" />
        <rect x="20.6" y="8.7" width="1.2" height="1.4" fill="#ffb65c" />
        <rect x="20.6" y="12" width="1.2" height="1.4" fill="#ffb65c" />
        <rect x="11.8" y="16.9" width="12.2" height="0.9" fill="#14151c" />
        <path d="M0 17.6 L0 15.1 Q4.6 13.7 9.4 17.6 Z" fill="#14151c" />
        <path d="M6.3 7.9 L13.4 5.9 L13.4 11.1 Z" fill={ref('np-beam')} />
        <path d="M3.1 15.6 L3.9 9.5 L6.5 9.5 L7.3 15.6 Z" fill="#14151c" />
        <rect x="3.75" y="7.2" width="2.9" height="2.3" fill="#ffc977" />
        <path d="M3.2 7.3 L5.2 5.3 L7.2 7.3 Z" fill="#14151c" />
        <path d="M8.2 19.6 h3.6 M7.4 21.2 h5" stroke="#8090d8" strokeWidth="0.7" strokeLinecap="round" opacity="0.65" />
      </g>
    </svg>
  );
}

export const MODEL_NAMES = PROVIDER_NAMES;
export type ModelId = ProviderId;
export const isModelId = (v: string): v is ModelId => Object.hasOwn(MODEL_NAMES, v);

/** Who makes each model, as I'd say it: "ChatGPT (OpenAI)". */
export const MODEL_MAKERS: Record<ModelId, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  gemini: 'Google',
  ollama: 'local',
  'claude-api': 'API key',
  api: 'your API key',
};

/**
 * A small mark for each model, in its color: plain shapes, not the companies' logos (an asterisk
 * for Claude, a hexagon for Codex, a four-point star for Gemini, a screen for the local model).
 */
export function ModelIcon({
  provider,
  size = 15,
  account,
}: {
  provider: ModelId;
  size?: number;
  /** The chat's Claude account: on the work account, Claude's mark is red rather than orange. */
  account?: string | null;
}) {
  const work = useIsClaudeWork(provider, account);
  // A chat on a model profile is drawn by its profile (name, icon, color); this plain ring is its fallback.
  const color = work
    ? 'var(--color-claude-work)'
    : provider === 'api'
      ? 'var(--color-text-2)'
      : `var(--color-${provider === 'claude-api' ? 'claude' : provider})`;
  const common = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true as const };
  const box = { className: 'model-icon', style: { color } };
  // The real logo in the private edition (Claude through the API shows Claude's); plain marks otherwise.
  const logo = VENDOR_LOGOS[provider === 'claude-api' ? 'claude' : (provider as keyof typeof VENDOR_LOGOS)];
  if (logo)
    return (
      <span {...box}>
        <svg {...common} fill="currentColor">
          {logo}
        </svg>
      </span>
    );
  if (provider === 'gemini')
    return (
      <span {...box}>
        <svg {...common}>
          <path
            d="M12 2.5c.7 5 4.5 8.8 9.5 9.5-5 .7-8.8 4.5-9.5 9.5-.7-5-4.5-8.8-9.5-9.5 5-.7 8.8-4.5 9.5-9.5z"
            fill="currentColor"
          />
        </svg>
      </span>
    );
  return (
    <span {...box}>
      <svg {...common} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        {provider === 'codex' ? (
          <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />
        ) : provider === 'ollama' ? (
          <path d="M4 5h16v11H4zM9 20h6M12 16v4" />
        ) : provider === 'api' ? (
          <circle cx="12" cy="12" r="7.5" />
        ) : (
          <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6L6 18" />
        )}
      </svg>
    </span>
  );
}

/** A model's colored dot with its name: the dot is never the only cue. */
/** A model's color dot; Claude on the work account in red. */
export function ModelDot({
  provider,
  account,
  pulse = false,
}: {
  provider: string;
  account?: string | null;
  pulse?: boolean;
}) {
  const work = useIsClaudeWork(provider, account);
  return (
    <span className={`model-dot ${pulse ? 'pulse ' : ''}m-${work ? 'claude-work' : provider}`} aria-hidden="true" />
  );
}

export function ModelTag({
  provider,
  model,
  account,
  name,
}: {
  provider: ModelId;
  /** Another name for it than its maker's: "Private AI" for the free one. */
  name?: string;
  model?: string | null;
  account?: string | null;
}) {
  const work = useIsClaudeWork(provider, account);
  return (
    <span className="model-tag">
      <span className={`model-dot m-${work ? 'claude-work' : provider}`} aria-hidden="true" />
      <span>{name ?? MODEL_NAMES[provider]}</span>
      {model && <span className="model-name">{model}</span>}
    </span>
  );
}
