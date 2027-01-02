// The Changes page in a folder git knows nothing of yet, or on a PC without git. Neither is an error.
import { confirmDialog } from './ConfirmDialog';

const TEXT = {
  git_missing: {
    title: "Git isn't installed on this computer",
    body: 'Chats work without it. With Git, this page shows what changed in your files and can put a change back. Install it, then close Nightport and open it again.',
  },
  git_none: {
    title: 'No history in this folder yet',
    body: 'Chats work without it. With a history, this page shows what changed in your files from now on and can put a change back.',
  },
  git_empty: {
    title: 'No first version saved yet',
    body: 'This folder uses Git, but nothing has been saved in it. With a first version, this page shows what changed in your files since.',
  },
};
/** The codes of git:status (electron/git-ops.ts) that this card is for. */
export type NoHistoryCode = keyof typeof TEXT;
export const isNoHistory = (code: string | undefined): code is NoHistoryCode => code !== undefined && code in TEXT;

/** Says what Turn on does before it does it. */
export const confirmTurnOn = (newRepository: boolean) =>
  confirmDialog({
    title: 'Turn on history for this folder?',
    body: `Nightport ${newRepository ? 'makes a hidden .git folder here and ' : ''}saves your files as they are now as the first version. Your files stay as they are, and nothing leaves this computer. Files that may hold passwords or keys, and installed packages, are left out.`,
    confirm: 'Turn on',
  });

export function NoHistory({
  code,
  onTurnOn,
  working,
  waitFor,
  beside = false,
}: {
  code: NoHistoryCode;
  /** Left out where it can't be done from here: on a phone, or in a chat's own copy. */
  onTurnOn?: (() => void) | undefined;
  working: boolean;
  /** Why it can't be pressed now. */
  waitFor?: string | undefined;
  /** What the last answer changed stands above it, from the saved copies. */
  beside?: boolean;
}) {
  const { title, body } = TEXT[code];
  return (
    <section className="no-history" data-testid="no-history" data-code={code}>
      <strong>{title}</strong>
      <p>
        {beside
          ? `The list above is only about the last answer.${code === 'git_missing' ? ' With Git, this page shows every change until you keep it. Install it, then close Nightport and open it again.' : ' With a history, this page shows every change from now on until you keep it.'}`
          : body}
      </p>
      {code === 'git_missing' ? (
        <a href="https://git-scm.com/downloads" target="_blank" rel="noreferrer">
          Get Git
        </a>
      ) : (
        onTurnOn && (
          <button
            type="button"
            className="secondary small"
            disabled={working || waitFor !== undefined}
            title={waitFor}
            onClick={onTurnOn}
            data-testid="history-turn-on"
          >
            {working ? 'Turning on...' : 'Turn on'}
          </button>
        )
      )}
    </section>
  );
}
