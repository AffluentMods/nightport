import { useEffect, useState } from 'react';
import type { WorkspaceAccess } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

/**
 * An API chat's project access: off until I turn it on, and asked each time, saying plainly that
 * what the model reads is sent to its provider. A new folder, profile or connection turns it off.
 */
export function WorkspaceAccessButton({
  chatId,
  profileId,
  onError,
}: {
  chatId: number;
  profileId: string | null;
  onError(e: unknown): void;
}) {
  const [access, setAccess] = useState<WorkspaceAccess | null>(null);

  useEffect(() => {
    let live = true;
    unwrap(api.chats.workspaceAccess({ chatId }))
      .then((a) => live && setAccess(a))
      .catch(() => live && setAccess(null));
    return () => {
      live = false;
    };
  }, [chatId, profileId]);

  if (!access) return null;

  const toggle = async () => {
    try {
      if (!access.on) {
        const ok = await confirmDialog({
          title: 'Let this chat read the project?',
          body: `It can list, read and search files in ${access.root}. What it reads is sent to ${
            access.provider || 'the model provider'
          }. It can't change files or run anything, and secret files stay blocked.`,
          confirm: 'Allow reading',
        });
        if (!ok) return;
      }
      setAccess(await unwrap(api.chats.setWorkspaceAccess({ chatId, on: !access.on })));
    } catch (e) {
      onError(e);
    }
  };

  return (
    <button
      type="button"
      className={`control ghost small${access.on ? ' active' : ''}`}
      aria-pressed={access.on}
      title={
        access.on
          ? `Reading ${access.root}; what it reads goes to ${access.provider || 'the provider'}. Click to turn off.`
          : 'Project access is off: this chat cannot read your files.'
      }
      onClick={() => void toggle()}
      data-testid="workspace-access"
    >
      <Icon name="folder" size={13} />
      {access.on ? 'Project: on' : 'Project: off'}
    </button>
  );
}
