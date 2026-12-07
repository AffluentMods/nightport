import { useEffect, useState } from 'react';
import type { VoiceSettings as Settings } from '../../electron/shared/types';
import { api, unwrap } from '../api';

/**
 * Settings, Connections, Voice: which connection turns what I say into text, its model, and my own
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
      <h3>Voice</h3>
      <p className="muted">
        The mic in the message box turns what you say into text (Ctrl+Shift+Space starts and stops it). The recording
        goes only to the connection below, with its key, after you stop; nothing is kept. Your project and folder names
        and the words below are sent with it, so names come out right.
      </p>
      {s.connections.length === 0 ? (
        <p className="muted" data-testid="voice-none">
          Add an OpenAI connection with an API key above (or a server that speaks OpenAI's API, like a local Whisper
          server) to use it.
        </p>
      ) : (
        <>
          <label className="field">
            <span className="label">Transcribe with</span>
            <select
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
            </select>
          </label>
          <label className="field">
            <span className="label">Model</span>
            <input
              className="text-input"
              value={model}
              spellCheck={false}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => model.trim() !== s.model && save({ model })}
              aria-describedby="voice-model-hint"
              data-testid="voice-model"
            />
            <span className="hint" id="voice-model-hint">
              gpt-transcribe for OpenAI. A local server takes its own model name.
            </span>
          </label>
        </>
      )}
      <label className="field">
        <span className="label">Words to listen for</span>
        <textarea
          className="text-input"
          rows={4}
          value={words}
          spellCheck={false}
          placeholder={'One per line: names, products, commands\nZestSSH\nAstryx'}
          onChange={(e) => setWords(e.target.value)}
          onBlur={() => words !== s.words && save({ words })}
          data-testid="voice-words"
        />
      </label>
    </section>
  );
}
