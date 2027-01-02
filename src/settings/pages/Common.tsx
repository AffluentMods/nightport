// Settings, Common: what people change most, in one list, with the way to each page that holds more.
import { useEffect, useState } from 'react';
import type { AppInfo, LinkStatus, Notices } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { ProfileSettings } from '../../components/ProfileSettings';
import { isRemote } from '../../remote/bridge';
import { useSimpleView } from '../../simpleView';
import { THEMES, savedTextSize, savedTheme } from '../../theme';
import { Button, Card, Section, Switch } from '../../ui';
import { Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { NewChatsDialog } from '../popups/NewChatsDialog';
import { NoticesDialog } from '../popups/NoticesDialog';
import { useReadyLine } from '../useAis';
import { Head } from './Head';
import { TEXT_SIZE_WORDS } from './Look';

const MODE_WORDS: Record<AppInfo['newChatMode'], string> = {
  default: 'Asks first: a new chat waits for your yes',
  acceptEdits: 'Asks when it matters: a new chat changes files, and asks before commands',
  auto: 'Auto: a new chat works without asking',
  plan: 'Looks only: a new chat reads and explains',
};

export function CommonPage(ctx: SettingsContext) {
  const { desktop, onError, go, open } = ctx;
  const [mode, setMode] = useState<AppInfo['newChatMode'] | null>(null);
  const [notices, setNotices] = useState<Notices | null>(null);
  /** What the switch turns on again: what I had chosen before it was off. */
  const [chosen, setChosen] = useState<Notices>({ needsMe: true, finished: true });
  const [link, setLink] = useState<LinkStatus | null>(null);
  const [popup, setPopup] = useState<'mode' | 'notices' | null>(null);
  const [simpleView, setSimpleView] = useSimpleView();
  const ready = useReadyLine(desktop && !isRemote);

  useEffect(() => {
    if (!desktop) return;
    unwrap(api.settings.get())
      .then((s) => {
        setMode(s.newChatMode ?? 'default');
        setNotices(s.notices ?? null);
        if (s.noticesBefore) setChosen(s.noticesBefore);
      })
      .catch((e: unknown) => onError(wordsOf(e)));
    if (isRemote) return;
    // Main looks at every network adapter for this, which holds it up for a moment: Settings is drawn first.
    const later = setTimeout(() => {
      unwrap(api.link.status())
        .then(setLink)
        .catch(() => undefined);
    }, 80);
    return () => clearTimeout(later);
  }, [desktop, onError]);

  const saveNotices = (next: Notices) => {
    const before = notices;
    setNotices(next);
    if (next.needsMe || next.finished) setChosen(next);
    unwrap(api.settings.setNotices(next)).catch((e: unknown) => {
      setNotices(before);
      onError(wordsOf(e));
    });
  };

  const phones = link?.devices.length ?? 0;
  const theme = THEMES.find((t) => t.id === savedTheme())!;

  return (
    <>
      <Head title="Settings" sub="What people change most." />
      <div id="set-common">
        <Card>
          <Setting
            icon="bolt"
            title="Your AIs"
            subtitle={ready}
            trailing={
              <Button size="sm" onClick={() => go('ais')} aria-label="Manage your AIs" testId="common-ais">
                Manage
              </Button>
            }
          />
          {mode && !isRemote && (
            <Setting
              icon="shield"
              title="What AIs may do"
              subtitle={MODE_WORDS[mode]}
              trailing={
                <Button
                  size="sm"
                  onClick={() => setPopup('mode')}
                  aria-label="Change what AIs may do"
                  testId="common-mode"
                >
                  Change
                </Button>
              }
            />
          )}
          <Setting
            icon="phone"
            title="Your phone"
            subtitle={phones ? `${phones === 1 ? '1 phone' : `${phones} phones`} connected` : 'Not connected'}
            trailing={
              <Button
                size="sm"
                onClick={() => go('phone')}
                aria-label={phones ? 'Manage your phones' : 'Connect your phone'}
                testId="common-phone"
              >
                {phones ? 'Manage' : 'Connect'}
              </Button>
            }
          />
          <Setting
            icon="eye"
            title="Look and text size"
            subtitle={`${theme.name}, ${TEXT_SIZE_WORDS[savedTextSize()].toLowerCase()} text`}
            trailing={
              <Button size="sm" onClick={() => go('look')} aria-label="Change look and text size" testId="common-look">
                Change
              </Button>
            }
          />
          {notices && !isRemote && (
            <Setting
              id="set-notices"
              icon="bell"
              title="Tell me when"
              subtitle={noticeWords(notices)}
              trailing={
                <>
                  <Button kind="quiet" size="sm" onClick={() => setPopup('notices')} testId="common-notices-choose">
                    Choose
                  </Button>
                  <Switch
                    checked={notices.needsMe || notices.finished}
                    onChange={(on) => saveNotices(on ? chosen : { needsMe: false, finished: false })}
                    label="Tell me when"
                    testId="common-notices"
                  />
                </>
              }
            />
          )}
        </Card>
      </div>

      <div id="set-view">
        <Section title="View">
          <Card>
            <Setting
              testId="setting-simple-view"
              title="Simple view"
              subtitle="Shows what most people need. Nothing is switched off, only put away"
              trailing={
                <Switch
                  checked={simpleView}
                  onChange={(on) => void setSimpleView(on)}
                  label="Simple view"
                  testId="simple-view-switch"
                />
              }
            />
          </Card>
        </Section>
      </div>

      {desktop && (
        <div id="settings-profile" data-testid="profile-section">
          <ProfileSettings onError={onError} />
        </div>
      )}

      <Section title="On pages of their own">
        <Card>
          {(
            [
              [
                'getStarted',
                'Practice',
                'Make a change on made-up files, and take it back',
                'settings-nav-get-started',
              ],
              ['notes', 'What they remember', 'What your AIs keep for later', 'settings-nav-notes'],
              ['skills', 'Skills', 'Steps that teach an AI one job', 'settings-nav-skills'],
              [
                'orchestrator',
                'Limits for each project',
                'How much of a plan a project may use',
                'settings-nav-limits',
              ],
              ['shortcuts', 'Keyboard shortcuts', 'See them all, and change any', 'settings-nav-shortcuts'],
            ] as const
          ).map(([to, title, sub, testId]) => (
            <Setting key={to} title={title} subtitle={sub} chevron onClick={() => open(to)} testId={testId} />
          ))}
        </Card>
      </Section>

      {popup === 'mode' && mode && (
        <Over>
          <NewChatsDialog
            mode={mode}
            onClose={() => setPopup(null)}
            onSave={(next) =>
              unwrap(api.settings.setNewChatMode({ mode: next })).then(() => {
                setMode(next);
                setPopup(null);
              })
            }
          />
        </Over>
      )}
      {popup === 'notices' && notices && (
        <Over>
          <NoticesDialog notices={notices} onChange={saveNotices} onClose={() => setPopup(null)} />
        </Over>
      )}
      {!desktop && <p className="sp-note">The rest is set in Nightport on your computer.</p>}
    </>
  );
}

export function noticeWords(n: Notices): string {
  if (n.needsMe && n.finished) return 'An AI needs me, or is finished';
  if (n.needsMe) return 'An AI needs me';
  if (n.finished) return 'An AI is finished';
  return 'Nothing. Nightport still shows it in its window';
}
