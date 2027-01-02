import { useEffect, useRef, useState } from 'react';
import type { LocalVoiceStatus, Result, VoiceSettings as Settings } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { confirmDialog } from './ConfirmDialog';
import { FoldingRow } from '../settings/parts';
import { SettingNote, SettingRow } from './SettingsKit';
import { Select } from './Select';

/** The picker's value for this computer; a connection's is its id, and '' is the first that works. */
const LOCAL = 'local';

const mb = (bytes: number) => Math.max(1, Math.round(bytes / 1_000_000));

/**
 * Settings, Extra tools: what turns my words into text (this computer, or a connection and its
 * model), and my own words to listen for. The mic is in the message box.
 */
export function VoiceSettings({
  onError,
  connectionCount,
}: {
  onError(message: string): void;
  connectionCount: number;
}) {
  const r = useRedactor();
  const [s, setS] = useState<Settings | null>(null);
  const [words, setWords] = useState('');
  const [model, setModel] = useState('');
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    unwrap(api.voice.get())
      .then((v) => {
        setS(v);
        setWords(v.words);
        setModel(v.model);
      })
      .catch(report);
  }, [connectionCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow a download or a removal while this page is open. It goes on when the page is closed.
  const moving = s !== null && ['downloading', 'checking', 'removing'].includes(s.local.state);
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => {
      unwrap(api.voice.get()).then(setS, () => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [moving]);

  if (!s) return null;
  const save = (next: Partial<Pick<Settings, 'connectionId' | 'model' | 'words' | 'engine'>>) =>
    void unwrap(
      api.voice.set({
        connectionId: next.connectionId !== undefined ? next.connectionId : s.connectionId,
        model: (next.model ?? model).trim() || 'gpt-transcribe',
        words: next.words ?? words,
        ...(next.engine ? { engine: next.engine } : {}),
      }),
    )
      .then((v) => {
        setS(v);
        setModel(v.model);
      })
      .catch(report);
  const run = (call: () => Promise<Result<Settings>>) => void unwrap(call()).then(setS).catch(report);
  const local = s.engine === 'local';
  const chosen = s.connections.find((c) => c.id === s.connectionId);
  const canLocal = s.local.state !== 'unsupported';
  return (
    <FoldingRow
      id="settings-voice"
      testId="voice-settings"
      icon="mic"
      title="Speak instead of typing"
      subtitle={
        local
          ? s.local.state === 'downloading'
            ? `Downloading: ${mb(s.local.received)} of ${mb(s.local.total)} MB`
            : s.local.state === 'absent'
              ? `Needs one download first, ${mb(s.local.total)} MB. Then your voice stays on this computer`
              : 'Your voice stays on this computer'
          : 'What you say goes to the connection you picked'
      }
      button={local && s.local.state === 'absent' ? 'Set up' : 'More'}
    >
      <>
        <SettingNote>
          The microphone in the message box (or Ctrl+Shift+Space) turns what you say into text.{' '}
          {local
            ? ''
            : 'After you stop, the sound goes to the connection below, with the names of your projects and folders and your words below, so names come out right. '}
          A recording that fails stays in memory until you try again, delete it or close Nightport.
        </SettingNote>
        {!canLocal && !local && s.connections.length === 0 ? (
          <SettingNote testId="voice-none">
            Add an OpenAI key in Settings, Your AIs (or a server that speaks OpenAI's API, like a local Whisper server)
            to use it.
          </SettingNote>
        ) : (
          <SettingRow label="Who turns speech into text" htmlFor="voice-connection">
            <Select
              id="voice-connection"
              value={local ? LOCAL : chosen ? chosen.id : ''}
              onChange={(e) =>
                save(
                  e.target.value === LOCAL
                    ? { engine: 'local' }
                    : { engine: 'connection', connectionId: e.target.value || null },
                )
              }
              data-testid="voice-connection"
            >
              {(canLocal || local) && <option value={LOCAL}>This computer (free, no key)</option>}
              {(s.connections.length > 0 || !local) && <option value="">The first OpenAI connection with a key</option>}
              {s.connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {r.name(c.label)}
                  {c.hasKey ? '' : ' (no key)'}
                </option>
              ))}
            </Select>
          </SettingRow>
        )}
        {local && (
          <LocalModel
            status={s.local}
            onDownload={() => run(api.voice.download)}
            onCancel={() => run(api.voice.cancelDownload)}
            onRemove={() => {
              // At once: it can wait for the speech program to end.
              setS({ ...s, local: { ...s.local, state: 'removing', error: null } });
              run(api.voice.removeModel);
            }}
          />
        )}
        {!local && s.connections.length > 0 && (
          <SettingRow
            label="Model"
            htmlFor="voice-model"
            hint={
              <span id="voice-model-hint">gpt-transcribe for OpenAI. A local server takes its own model name.</span>
            }
          >
            <input
              id="voice-model"
              className="text-input"
              value={model}
              spellCheck={false}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => model.trim() !== s.model && save({ model })}
              aria-describedby="voice-model-hint"
              data-testid="voice-model"
            />
          </SettingRow>
        )}
        <SettingRow
          label="Words to listen for"
          hint="One per line: names, products, commands."
          htmlFor="voice-words"
          stack
        >
          <textarea
            id="voice-words"
            className="text-input"
            rows={4}
            value={words}
            spellCheck={false}
            placeholder={'One per line: names, products, commands\nNightport\nHarbor Game'}
            onChange={(e) => setWords(e.target.value)}
            onBlur={() => words !== s.words && save({ words })}
            data-testid="voice-words"
          />
        </SettingRow>
        {s.local.windows && (
          <SettingNote testId="voice-windows">
            Windows has voice typing too: press Windows key+H in any text box. It needs no download, but it is
            Microsoft's and may send your voice to them.
          </SettingNote>
        )}
      </>
    </FoldingRow>
  );
}

/** The voice model on this computer: what it costs to get, how the download goes, and removing it. */
function LocalModel({
  status,
  onDownload,
  onCancel,
  onRemove,
}: {
  status: LocalVoiceStatus;
  onDownload(): void;
  onCancel(): void;
  onRemove(): void;
}) {
  const { state, received, total, error } = status;
  // The button that was pressed goes away with its state: keep the keyboard in the row.
  const row = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    // While it is being removed there is no button: the next one gets it.
    const next = pressed.current ? row.current?.querySelector('button') : null;
    if (!next) return;
    pressed.current = false;
    next.focus();
  }, [state]);
  const press = (action: () => void) => () => {
    pressed.current = true;
    action();
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: 'Remove the download for speaking?',
      body: 'Speaking instead of typing stops working on this computer until you download it again.',
      confirm: 'Remove it',
      danger: true,
    });
    if (ok) press(onRemove)();
  };
  if (state === 'unsupported')
    return (
      <SettingNote testId="voice-unsupported" tone="bad">
        Turning speech into text does not work on this kind of computer. Pick a connection instead.
      </SettingNote>
    );
  const from = 'whisper.cpp from GitHub and the Whisper model from Hugging Face';
  const percent = total ? Math.min(100, Math.floor((received / total) * 100)) : 0;
  return (
    <SettingRow
      label="Download for speaking"
      testId="voice-local"
      hint={
        state === 'absent' ? (
          `One download: ${from}. After that it works offline, with nothing to pay.`
        ) : state === 'downloading' ? (
          <>
            <span data-testid="voice-progress">
              Downloading: {mb(received)} of {mb(total)} MB. You can leave this page.
            </span>
            <div
              className="limit-bar"
              style={{ marginTop: 8 }}
              role="progressbar"
              aria-label="Download for speaking"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <span className="limit-fill" style={{ width: `${percent}%` }} />
            </div>
          </>
        ) : state === 'checking' ? (
          'Downloaded. Checking that it runs.'
        ) : state === 'removing' ? (
          <span role="status">Removing it.</span>
        ) : state === 'failed' ? (
          <span role="alert" data-testid="voice-local-error">
            {error}
          </span>
        ) : (
          'Ready. Works offline.'
        )
      }
    >
      <span ref={row} className="set-status">
        {(state === 'absent' || state === 'failed') && (
          <button type="button" className="primary" onClick={press(onDownload)} data-testid="voice-download">
            {state === 'failed' ? 'Try again' : `Download, ${mb(total)} MB`}
          </button>
        )}
        {state === 'failed' && (
          <button type="button" className="secondary" onClick={press(onRemove)} data-testid="voice-remove">
            Remove it
          </button>
        )}
        {(state === 'downloading' || state === 'checking') && (
          <button type="button" className="secondary" onClick={press(onCancel)} data-testid="voice-cancel">
            Cancel download
          </button>
        )}
        {state === 'ready' && (
          <button type="button" className="secondary" onClick={() => void remove()} data-testid="voice-remove">
            Remove it
          </button>
        )}
      </span>
    </SettingRow>
  );
}
