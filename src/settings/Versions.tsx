// My own versions of an AI: the list, in the order new chats offer them, and the popup that makes or changes one.
import { useState } from 'react';
import { PROFILE_COLORS, type AiVersion, type ModelProfile } from '../../electron/shared/profiles';
import { isReady, useReadiness } from '../aiReady';
import { sameAi, useAccountGone, useAnswerers, versionTarget } from '../answerers';
import { aiDisplayName, answererDisplayName } from '../components/chat20/aiPermissions';
import { ProfileGlyph } from '../components/ProfileGlyph';
import { crewsUsingProfile, reorderList } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { Button, confirmDialog, Menu, Section, Tag } from '../ui';
import { Over, Setting, wordsOf, type SettingsContext } from './parts';
import { ProfileDialog } from './popups/ProfileDialog';

const EFFORT = { low: 'quick', medium: 'medium', high: 'deep' } as const;

const isOn = (p: ModelProfile): p is AiVersion => p.on !== undefined;

export function Versions({ store, desktop, startChat, onError }: SettingsContext) {
  const r = useRedactor();
  const { profiles, versions, connectionById, crews } = store;
  const forNew = store.newChats?.chosen ?? null;
  const readiness = useReadiness();
  const accountGone = useAccountGone();
  const answerers = useAnswerers();
  const [editing, setEditing] = useState<ModelProfile | 'new' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const run = (work: Promise<unknown>) => void work.catch((e: unknown) => onError(wordsOf(e)));

  const copy = async (p: ModelProfile) => {
    const used = new Set([...profiles, ...versions].map((x) => x.color.toLowerCase()));
    const same = {
      name: `${p.name.slice(0, 35)} copy`,
      model: p.model,
      icon: p.icon,
      color: PROFILE_COLORS.find((c) => !used.has(c)) ?? p.color,
      effort: p.effort,
      always: p.always,
    };
    setEditing(
      await (isOn(p)
        ? store.addVersion({ ...same, on: p.on })
        : store.addProfile({ ...same, connectionId: p.connectionId })),
    );
  };
  const remove = async (p: ModelProfile) => {
    const groups = crewsUsingProfile(crews, p.id).map((c) => c.name);
    const ok = await confirmDialog({
      title: `Delete "${r.name(p.name)}"?`,
      body: `Chats on it stay, and ${isOn(p) ? `go on with plain ${aiDisplayName(p.on.provider)}` : 'ask which AI to go on with'}.${groups.length ? ` It also leaves ${groups.map((g) => r.name(g)).join(', ')}.` : ''}`,
      confirm: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await (isOn(p) ? store.removeVersion(p.id) : store.removeProfile(p.id));
    setSaid(`Deleted "${r.name(p.name)}".`);
  };
  const move = (list: readonly ModelProfile[], from: number, to: number) => {
    const ids = reorderList(
      list.map((p) => p.id),
      from,
      to,
    );
    run(list === versions ? store.reorderVersions(ids) : store.reorderProfiles(ids));
  };
  /** What it runs on, in words, and whether that can't answer now. */
  const about = (p: ModelProfile): { words: string; stuck: boolean } => {
    const level = p.effort ? `, ${EFFORT[p.effort]}` : '';
    if (!isOn(p))
      return {
        words: `${p.model}${level}. On ${r.name(connectionById.get(p.connectionId)?.label ?? 'a key that is gone')}`,
        stuck: !connectionById.has(p.connectionId),
      };
    const ai = aiDisplayName(p.on.provider);
    if (accountGone(p)) return { words: `The ${ai} account it runs on is gone`, stuck: true };
    const target = versionTarget(p);
    const base = answerers.find((a) => !a.profileId && sameAi(a, target));
    const name = base ? answererDisplayName(base) : ai;
    return isReady(readiness, target) === false
      ? { words: `${name} is not connected. Connect it above, or choose another AI`, stuck: true }
      : { words: `${name}${p.model ? `, ${p.model}` : ''}${level}`, stuck: false };
  };

  return (
    <div id="settings-profiles" data-testid="profiles-section">
      <Section title="Your own versions" card>
        <Setting
          icon="sparkle"
          title="Save an AI with its own name and settings"
          subtitle={'For example "Fast Claude" or "Careful reviewer"'}
          trailing={
            // In a phone's browser only one on a key can be made.
            desktop &&
            (!isRemote || store.connections.length > 0) && (
              <Button size="sm" onClick={() => setEditing('new')} testId="add-profile-btn">
                Make one
              </Button>
            )
          }
        />
        {profiles.length + versions.length > 0 && (
          <div className="sp-list" data-testid="profiles-list">
            {[versions, profiles].flatMap((list: readonly ModelProfile[]) =>
              list.map((p, i) => {
                const { words, stuck } = about(p);
                return (
                  <div key={p.id} data-testid={`profile-row-${p.id}`}>
                    <Setting
                      leading={<ProfileGlyph icon={p.icon} color={p.color} size={16} framed />}
                      title={r.name(p.name)}
                      subtitle={words}
                      trailing={
                        !(isRemote && isOn(p)) && (
                          <>
                            {forNew === p.id && <Tag tone="ok">New chats</Tag>}
                            <Button
                              size="sm"
                              onClick={() => setEditing(p)}
                              aria-label={
                                stuck ? `Choose another AI for ${r.name(p.name)}` : `Change ${r.name(p.name)}`
                              }
                              testId={`profile-edit-${p.id}`}
                            >
                              {stuck ? 'Choose another' : 'Change'}
                            </Button>
                            <Menu
                              label={`More for ${r.name(p.name)}`}
                              testId={`profile-menu-${p.id}`}
                              items={[
                                ...(startChat
                                  ? [
                                      {
                                        id: 'chat',
                                        label: 'New chat with it',
                                        icon: 'plus' as const,
                                        run: () => startChat(p),
                                      },
                                    ]
                                  : []),
                                {
                                  id: 'up',
                                  label: 'Move up',
                                  disabled: i === 0,
                                  run: () => move(list, i, i - 1),
                                },
                                {
                                  id: 'down',
                                  label: 'Move down',
                                  disabled: i === list.length - 1,
                                  run: () => move(list, i, i + 1),
                                },
                                {
                                  id: 'new-chats',
                                  label: forNew === p.id ? 'Stop using it for new chats' : 'Use it for new chats',
                                  testId: `profile-new-chats-${p.id}`,
                                  run: () =>
                                    run(
                                      store
                                        .setForNewChats(forNew === p.id ? null : p.id)
                                        .then(() =>
                                          setSaid(
                                            forNew === p.id
                                              ? 'New chats start on an AI that is ready, as before.'
                                              : `New chats start on "${r.name(p.name)}".`,
                                          ),
                                        ),
                                    ),
                                },
                                { id: 'copy', label: 'Make a copy', icon: 'copy', run: () => run(copy(p)) },
                                {
                                  id: 'delete',
                                  label: 'Delete',
                                  icon: 'trash',
                                  danger: true,
                                  separatorBefore: true,
                                  testId: `profile-delete-${p.id}`,
                                  run: () => run(remove(p)),
                                },
                              ]}
                            />
                          </>
                        )
                      }
                    />
                  </div>
                );
              }),
            )}
          </div>
        )}
      </Section>
      {said && (
        <p className="sp-note" role="status">
          {said}
        </p>
      )}
      {editing && (
        <Over>
          <ProfileDialog
            store={store}
            profile={editing === 'new' ? null : editing}
            onSaved={(name) => {
              setEditing(null);
              setSaid(`Saved "${r.name(name)}". Pick it under the message box of any chat.`);
            }}
            onClose={() => setEditing(null)}
          />
        </Over>
      )}
    </div>
  );
}
