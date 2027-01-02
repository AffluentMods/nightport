// Settings, About: which version this is, what is new, updates, and help from a person.
import { useState } from 'react';
import type { Result, UpdateStatus } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { UpdateDialog } from '../../components/UpdateDialog';
import { WhatsNewDialog } from '../../components/WhatsNewDialog';
import { COPYRIGHT_LINE } from '../../public-ui/catalog';
import { isRemote } from '../../remote/bridge';
import { Button, Card, Fold, Section, Switch } from '../../ui';
import { updateNote } from '../../updateNote';
import { installLabel, setUpdateStatus, useUpdates } from '../../updates';
import { OnYourComputer, Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { ReportDialog } from '../popups/ReportDialog';
import { WhatsNewThree } from '../popups/WhatsNewThree';
import { Head } from './Head';

export const DISCORD = 'https://discord.gg/NnkUwxSdFX';
export const SUPPORT = 'https://nightport.affluentlabs.dev/support';

/** The line under the version: how it stands, in a sentence. */
function standing(s: UpdateStatus | null): string {
  if (!s) return '';
  if (!s.available) return s.reason ?? '';
  if (s.state === 'ready' && s.offer) return `${s.offer.version} is here and ready to install.`;
  if (s.state === 'checking') return 'Looking for a newer version.';
  if (s.state === 'installing') return 'Installing the new version.';
  if (s.state === 'downloading') {
    const done = s.progress ? ` ${Math.floor((s.progress.received / s.progress.total) * 100)}%` : '';
    return `Downloading ${s.offer?.version ?? 'the new version'}.${done}`;
  }
  if (s.state === 'up-to-date') return 'You have the newest version.';
  return s.lastCheck ? 'Could not look for a newer version last time.' : 'Nightport has not looked for updates yet.';
}

const checked = (s: UpdateStatus) =>
  s.lastCheck ? new Date(s.lastCheck).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never';

export function AboutPage({ store, desktop, info, tour }: SettingsContext) {
  const status = useUpdates();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [popup, setPopup] = useState<'new' | 'notes' | 'update' | 'report' | null>(null);
  const version = status?.version ?? info?.version;
  const working = status?.state === 'checking' || status?.state === 'downloading' || status?.state === 'installing';

  const run = (call: () => Promise<Result<UpdateStatus>>) => {
    setBusy(true);
    setProblem(null);
    unwrap(call())
      .then(setUpdateStatus)
      .catch((e: unknown) => setProblem(wordsOf(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="sp-parts" data-testid="about-section">
      <Head
        title={`Nightport ${version ?? ''}`.trim()}
        sub={<span data-testid="update-standing">{isRemote ? '' : standing(status)}</span>}
      />
      <div id="settings-updates" data-testid="update-card">
        {isRemote ? (
          <OnYourComputer what="Updates are installed" />
        ) : (
          <>
            <Card>
              <Setting
                icon="sparkle"
                title="What is new"
                subtitle="The changes in this version, and in every one before it"
                trailing={
                  <>
                    <Button kind="quiet" size="sm" onClick={() => setPopup('notes')} testId="open-whats-new">
                      All changes
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => setPopup('new')}
                      aria-label="Read what is new"
                      testId="open-whats-new-three"
                    >
                      Read
                    </Button>
                  </>
                }
              />
              {desktop && status?.available && (
                <Setting
                  icon="refresh"
                  title="Look for an update"
                  subtitle={
                    <>
                      <span data-testid="update-last-check">Last checked: {checked(status)}.</span> Nightport looks by
                      itself every six hours, and says nothing about you or this computer
                    </>
                  }
                  trailing={
                    <>
                      <Button
                        size="sm"
                        disabled={busy || working}
                        onClick={() => run(() => api.update.check())}
                        testId="update-check"
                      >
                        Check now
                      </Button>
                      {status.state === 'ready' && (
                        <Button
                          kind="main"
                          size="sm"
                          disabled={busy}
                          onClick={() => setPopup('update')}
                          testId="update-install"
                        >
                          {installLabel(status.way)}
                        </Button>
                      )}
                    </>
                  }
                />
              )}
              {desktop && status && status.atQuit !== null && (
                <Setting
                  icon="clock"
                  title="Install updates when I quit"
                  subtitle="A downloaded update goes in after Nightport has closed. It never restarts by itself"
                  trailing={
                    <Switch
                      id="update-at-quit"
                      checked={status.atQuit}
                      disabled={busy}
                      onChange={(on) => run(() => api.update.setAtQuit({ on }))}
                      label="Install updates when I quit"
                      testId="update-at-quit"
                    />
                  }
                />
              )}
            </Card>
            {status && !status.available && (
              <p className="visually-hidden" data-testid="update-reason">
                {status.reason}
              </p>
            )}
            {status?.available && updateNote(status) && (
              <p className="sp-note up-notes" data-testid="update-notes">
                {updateNote(status)}
              </p>
            )}
            {status?.failed && (
              <p className="sp-problem" role="alert" data-testid="update-failed-note">
                {status.failed.version} didn&apos;t install{status.failed.atQuit ? ' as Nightport closed' : ''}, so this
                is still {status.version}. {status.failed.atQuit && 'It is not tried again by itself.'}
              </p>
            )}
            {(problem || (status?.available && status.error)) && (
              <p className="sp-problem" role="alert">
                {problem ?? status?.error}
              </p>
            )}
          </>
        )}
      </div>

      <div id="set-help">
        <Section title="Get help">
          <Card>
            <Setting
              icon="users"
              title="Ask the community"
              subtitle="A question or an idea, on Discord"
              trailing={
                <a className="sp-link" href={DISCORD} target="_blank" rel="noopener noreferrer">
                  Open Discord
                </a>
              }
            />
            <Setting
              icon="user"
              title="Private support"
              subtitle="For an account, a payment or something about security"
              trailing={
                <a className="sp-link" href={SUPPORT} target="_blank" rel="noopener noreferrer">
                  Open the support page
                </a>
              }
            />
            <Setting
              icon="alert"
              title="Report a problem"
              subtitle="You read all of it before you send it"
              trailing={
                <Button size="sm" onClick={() => setPopup('report')} testId="open-report">
                  Report
                </Button>
              }
            />
          </Card>
        </Section>
      </div>

      <div id="settings-about">
        <Card>
          <Setting icon="file" title="Licence" subtitle="Open source, GPL-3.0" />
        </Card>
        <Fold summary="About this copy" testId="about-facts">
          <dl className="sp-facts">
            {store.edition !== null && (
              <div>
                <dt>Edition</dt>
                <dd>{store.edition === 'public' ? 'Public (open source)' : 'Private'}</dd>
              </div>
            )}
            {info && (
              <>
                <div>
                  <dt>Version</dt>
                  <dd>{info.version}</dd>
                </div>
                <div>
                  <dt>Build</dt>
                  <dd>
                    {info.packaged
                      ? info.officialBuild
                        ? 'Official release'
                        : 'Installed (source build)'
                      : 'Development (separate data folder)'}
                  </dd>
                </div>
                <div>
                  <dt>Runs on</dt>
                  <dd>
                    Electron {info.electron}, Node {info.node}, SQLite {info.sqlite}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </Fold>
      </div>
      <p className="sp-note">{COPYRIGHT_LINE}</p>

      <WhatsNewDialog open={popup === 'notes'} currentVersion={version} onClose={() => setPopup(null)} />
      {popup === 'update' && status?.offer && <UpdateDialog status={status} onClose={() => setPopup(null)} />}
      {popup === 'new' && (
        <Over>
          <WhatsNewThree
            onTour={isRemote ? undefined : tour}
            onAll={() => {
              // One after the other, so that the focus goes back to where the first one was opened.
              setPopup(null);
              setTimeout(() => setPopup('notes'));
            }}
            onClose={() => setPopup(null)}
          />
        </Over>
      )}
      {popup === 'report' && (
        <Over>
          <ReportDialog store={store} info={info} onClose={() => setPopup(null)} />
        </Over>
      )}
    </div>
  );
}
