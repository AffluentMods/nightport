// Settings, Extra tools: what my AIs can use besides files. Nobody needs any of it for normal work.
import { useState } from 'react';
import { BrowserSettings } from '../../components/BrowserSettings';
import { ImageSettings } from '../../components/ImageSettings';
import { McpSettings } from '../../components/McpSettings';
import { ProjectProfilesSettings } from '../../components/ProjectProfilesSettings';
import { QuickAskSettings } from '../../components/QuickAskSettings';
import { SshSettings } from '../../components/SshSettings';
import { VoiceSettings } from '../../components/VoiceSettings';
import { useRecording } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { Button, Card, Section } from '../../ui';
import { useVaultInfo } from '../../vault';
import { FoldingRow, OnYourComputer, type SettingsContext } from '../parts';
import { Head } from './Head';

export function ToolsPage({ store, desktop, onError }: SettingsContext) {
  const recording = useRecording().state.on;
  const head = (
    <Head title="Extra tools" sub="Things your AIs can use besides files. Normal work needs none of these." />
  );
  if (!desktop || isRemote)
    return (
      <div className="sp-parts" data-testid="tools-section">
        {head}
        <OnYourComputer what="Extra tools are set up" />
      </div>
    );
  return (
    <div className="sp-parts" data-testid="tools-section">
      {head}
      <Card>
        <BrowserSettings onError={onError} />
        <ImageSettings onError={onError} />
        <VoiceSettings onError={onError} connectionCount={store.connections.length} />
      </Card>
      <Section title="From any other app" card>
        <QuickAskSettings onError={onError} />
      </Section>
      <McpSettings onError={onError} />
      <Section title="For some projects and apps" card>
        <ProjectProfilesSettings onError={onError} />
        {!recording && <SshSettings />}
        <ClaudeDesktop onError={onError} />
      </Section>
    </div>
  );
}

/** Lets the Claude desktop app search my notes and save research back. */
function ClaudeDesktop({ onError }: { onError(message: string): void }) {
  const info = useVaultInfo(1);
  const [copied, setCopied] = useState(false);
  const config = info?.desktopConfig;
  return (
    <FoldingRow
      id="set-claude-desktop"
      icon="notes"
      title="The Claude desktop app"
      subtitle="Let it search your notes and save research back"
    >
      {config ? (
        <>
          <p className="sp-note">
            Copy this, then in the Claude desktop app open Settings, Developer, Edit Config, paste it there and start
            the app again.
            {!info.claudeDesktop &&
              " The app isn't installed on this computer; research opens claude.ai in your browser."}
          </p>
          <div className="sp-buttons">
            <Button
              size="sm"
              icon={copied ? 'check' : 'copy'}
              onClick={() =>
                void navigator.clipboard.writeText(config).then(
                  () => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  },
                  () => onError('It could not be copied.'),
                )
              }
            >
              {copied ? 'Copied' : 'Copy the setup'}
            </Button>
          </div>
          <pre className="sp-read recording-cover" data-testid="desktop-config">
            {config}
          </pre>
        </>
      ) : (
        <p className="sp-note">{info ? 'It needs Node.js on this computer, which was not found.' : 'Looking.'}</p>
      )}
    </FoldingRow>
  );
}
