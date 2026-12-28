import { useEffect, useState } from 'react';
import type { VoiceSettings as Settings } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { Select } from './Select';

/**
 * Settings, Voice and Quick Ask: which connection turns what I say into text, its model, and my own
 * words to listen for. The mic is in the message box.
 */
export function VoiceSettings({
  onError,
  connectionCount,
}: {
  onError(message: string): void;
  connectionCount: number;
}) {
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

  if (!s) return null;
  const save = (next: Partial<Pick<Settings, 'connectionId' | 'model' | 'words'>>) =>
    void unwrap(
      api.voice.set({
        connectionId: next.connectionId !== undefined ? next.connectionId : s.connectionId,
        model: (next.model ?? model).trim() || 'gpt-transcribe',
        words: next.words ?? words,
      }),
    )
      .then((v) => {
        setS(v);
        setModel(v.model);
      })
      .catch(report);
  const chosen = s.connections.find((c) => c.id === s.connectionId);
  return (
    <section className="voice-settings" id="voice-settings" data-testid="voice-settings">
      <SettingsGroup
        title="Dictation"
        description="The mic in the message box (or Ctrl+Shift+Space) turns what you say into text. The recording goes only to the connection below, after you stop, and nothing is kept. Your project and folder names and your words below go with it, so names come out right."
      >
        {s.connections.length === 0 ? (
          <SettingNote testId="voice-none">
            Add an OpenAI connection with an API key in Settings, AIs and accounts (or a server that speaks OpenAI's
            API, like a local Whisper server) to use it.
          </SettingNote>
        ) : (
          <>
            <SettingRow label="Transcribe with" htmlFor="voice-connection">
              <Select
                id="voice-connection"
                value={chosen ? chosen.id : ''}
                onChange={(e) => save({ connectionId: e.target.value || null })}
                data-testid="voice-connection"
              >
                <option value="">The first OpenAI connection with a key</option>
                {s.connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                    {c.hasKey ? '' : ' (no key)'}
                  </option>
                ))}
              </Select>
            </SettingRow>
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
          </>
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
      </SettingsGroup>
    </section>
  );
}
