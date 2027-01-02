// Report a problem. Nightport sends nothing: it puts the report together, shows every word of it, and only then copies
// it and opens the support page, where I send it myself.
import { useState } from 'react';
import type { AppInfo } from '../../../electron/shared/types';
import { buildSanitizedDebugBundle, sanitizeDebugText } from '../../components/debugBundle';
import type { ProfilesStoreValue } from '../../public-ui/profilesStore';
import { Button, Dialog, Switch, TextArea } from '../../ui';
import { api, unwrap } from '../../api';
import { isRemote } from '../../remote/bridge';
import { DISCORD, SUPPORT } from '../pages/About';

export function reportText(said: string, details: string | null): string {
  // Somebody may paste a key or a path with their name in it: those go, whatever the box holds.
  return [sanitizeDebugText(said.trim()), details].filter(Boolean).join('\n\n');
}

export function ReportDialog({
  store,
  info,
  onClose,
}: {
  store: ProfilesStoreValue;
  info: AppInfo | null;
  onClose(): void;
}) {
  const [said, setSaid] = useState('');
  const [details, setDetails] = useState(true);
  const [reading, setReading] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const text = reportText(
    said,
    details
      ? buildSanitizedDebugBundle({
          edition: store.edition,
          info,
          platform: navigator.platform,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          connectionsCount: store.connections.length,
          profilesCount: store.profiles.length,
          crewsCount: store.crews.length,
        })
      : null,
  );
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied('yes');
        return true;
      },
      () => {
        setCopied('no');
        return false;
      },
    );

  /** A copy somebody built from the source: its people are on Discord. */
  const community = info?.officialBuild === false;
  const open = async () => {
    if (!(await copy())) return;
    if (community) return void window.open(DISCORD, '_blank', 'noopener');
    const page = () => void window.open(SUPPORT, '_blank', 'noopener');
    if (info && !isRemote) await unwrap(api.app.openSupport()).catch(page);
    else page();
  };

  return (
    <Dialog
      title="Report a problem"
      subtitle={
        reading
          ? 'This is all of it. Nothing is sent from here: you copy it, and send it yourself.'
          : 'You read all of it first, and you send it yourself.'
      }
      onClose={onClose}
      dirty={said.trim() !== '' && copied !== 'yes'}
      testId="report-dialog"
      footer={
        reading ? (
          <>
            <Button kind="quiet" onClick={() => setReading(false)}>
              Back
            </Button>
            <Button onClick={() => void copy()} icon={copied === 'yes' ? 'check' : 'copy'} testId="copy-debug-bundle">
              {copied === 'yes' ? 'Copied' : copied === 'no' ? 'Copy failed' : 'Copy'}
            </Button>
            <Button kind="main" onClick={() => void open()} testId="open-support">
              {community ? 'Copy and open Discord' : 'Copy and open the support page'}
            </Button>
          </>
        ) : (
          <>
            <Button kind="quiet" onClick={onClose} data-cancel>
              Cancel
            </Button>
            <Button kind="main" disabled={!text} onClick={() => setReading(true)} testId="report-read">
              Read the report
            </Button>
          </>
        )
      }
    >
      {reading ? (
        <pre className="sp-read" tabIndex={0} aria-label="The report" data-testid="report-text">
          {text}
        </pre>
      ) : (
        <div className="sp-stack">
          <TextArea
            value={said}
            onChange={(e) => {
              setSaid(e.target.value);
              setCopied(null);
            }}
            rows={5}
            aria-label="What happened, and what did you expect?"
            placeholder="What happened, and what did you expect?"
            testId="report-said"
          />
          <div className="sp-switch-line">
            <Switch
              checked={details}
              onChange={(on) => {
                setDetails(on);
                setCopied(null);
              }}
              label="Add technical details"
              testId="report-details"
            />
            <span>
              Add technical details: the version, this computer&apos;s kind and the folder names, never your chats or
              files
            </span>
          </div>
        </div>
      )}
    </Dialog>
  );
}
