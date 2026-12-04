import { useEffect, useState } from 'react';
import type { ImageSettings as Settings } from '../../electron/shared/types';
import { api, unwrap } from '../api';

const KEY = /^[A-Za-z0-9_.-]{20,200}$/;

/**
 * Images and local AI: the Gemini key, model and daily limit; ComfyUI's folder and workflow; and the
 * local model Claude and Codex hand quick jobs to. Only this page changes them; no model can.
 */
export function ImageSettings({ onError }: { onError(message: string): void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[] | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () => unwrap(api.images.settings()).then(setS).catch(report);
  useEffect(() => {
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!s?.geminiKey) return setModels(null);
    // The list needs the key, so it's asked once a key is saved. A wrong key shows up here first.
    unwrap(api.images.geminiModels())
      .then(setModels)
      .catch((e: unknown) => {
        setModels([]);
        report(e);
      });
  }, [s?.geminiKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveKey = (value: string | null) =>
    void unwrap(api.settings.setApiKey({ name: 'gemini', key: value }))
      .then(() => {
        setKey('');
        return load();
      })
      .catch(report);
  const apply = (p: Promise<Awaited<ReturnType<typeof api.images.settings>>>) =>
    void unwrap(p).then(setS).catch(report);

  if (!s) return null;
  const typed = key.trim();
  const modelList = models?.length
    ? models.includes(s.geminiModel)
      ? models
      : [s.geminiModel, ...models]
    : [s.geminiModel];
  const fileName = (p: string) => p.split(/[\\/]/).pop();
  return (
    <>
      <h2>Images and local AI</h2>
      <p className="muted">
        Claude and Codex can hand quick text jobs to your local model, so your plans go to the work only they can do.
        Anyone can make an image: type <code>/image</code> in a chat, or ask Claude or your local model. Gemini makes
        them unless you say local. Images are saved in the chat's artifacts folder, never in a project.
      </p>

      <div className="image-settings">
        <h3>Gemini</h3>
        <p className="muted">
          Google's image models, through the Gemini API with a key from Google AI Studio. Image models have no free
          tier, so billing has to be on for the key; Google charges about 3 cents an image. The key is kept with
          Windows' safeStorage and sent to Google's API only.
        </p>
        <div className="folder-row key-row">
          <span className="label" data-testid="gemini-key-state">
            {s.geminiKey ? 'A Gemini API key is saved.' : 'No Gemini API key yet.'}
          </span>
          <input
            className="text-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={s.geminiKey ? 'Replace it with a new key' : 'Paste the key from Google AI Studio'}
            aria-label="Gemini API key"
            onChange={(e) => setKey(e.target.value)}
            data-testid="gemini-key"
          />
          <button
            type="button"
            disabled={!KEY.test(typed)}
            onClick={() => saveKey(typed)}
            data-testid="gemini-key-save"
          >
            Save key
          </button>
          {s.geminiKey && (
            <button type="button" className="secondary" onClick={() => saveKey(null)} data-testid="gemini-key-remove">
              Remove key
            </button>
          )}
        </div>
        <div className="folder-row">
          <label className="label" htmlFor="gemini-model">
            Model
          </label>
          <select
            id="gemini-model"
            value={s.geminiModel}
            disabled={!s.geminiKey}
            onChange={(e) => apply(api.images.setGeminiModel({ model: e.target.value }))}
            data-testid="gemini-model"
          >
            {modelList.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <div className="folder-row">
          <label className="label" htmlFor="gemini-limit">
            Gemini images a day
          </label>
          <input
            id="gemini-limit"
            className="text-input priority-input"
            type="number"
            min={0}
            max={500}
            defaultValue={s.geminiDailyLimit}
            onBlur={(e) => {
              const n = Math.round(Number(e.target.value));
              if (Number.isFinite(n) && n >= 0 && n <= 500 && n !== s.geminiDailyLimit)
                apply(api.images.setDailyLimit({ limit: n }));
            }}
            data-testid="gemini-limit"
          />
          <span className="muted" data-testid="gemini-today">
            {s.geminiToday === 1 ? '1 made today' : `${s.geminiToday} made today`}, by you and the models together.
          </span>
        </div>

        <h3>On this PC</h3>
        <div className="folder-row">
          <span className="label">
            ComfyUI:{' '}
            <span className="mono" data-testid="comfy-folder">
              {s.comfyFolder ?? 'not found'}
            </span>
          </span>
          <button type="button" className="secondary" onClick={() => apply(api.images.chooseComfyFolder())}>
            Choose folder
          </button>
          {s.comfyRunning && s.comfyOurs && (
            <button
              type="button"
              className="secondary"
              onClick={() => apply(api.images.stopComfy())}
              data-testid="comfy-stop"
            >
              Stop ComfyUI
            </button>
          )}
        </div>
        <p className="muted small-label" data-testid="comfy-state">
          {s.comfyRunning
            ? s.comfyOurs
              ? 'Running. Nightport started it and stops it after ten minutes without an image, to free the graphics card.'
              : 'Running. You started it, so Nightport leaves it alone.'
            : 'Not running. Nightport starts it, on this PC only, when a local image is asked for.'}
        </p>
        <div className="folder-row">
          <span className="label">
            Workflow:{' '}
            <span data-testid="comfy-workflow" title={s.workflow ?? undefined}>
              {s.workflow ? fileName(s.workflow) : `${s.builtInWorkflow} (built in)`}
            </span>
          </span>
          <button type="button" className="secondary" onClick={() => apply(api.images.chooseWorkflow())}>
            Choose workflow
          </button>
          {s.workflow && (
            <button type="button" className="secondary" onClick={() => apply(api.images.useBuiltInWorkflow())}>
              Use built-in
            </button>
          )}
        </div>
        <p className="muted small-label">
          A workflow is ComfyUI's Export (API) file, with its prompt node titled POSITIVE, as in your batch scripts.
          There's no video maker yet; a video model and workflow in ComfyUI would be the way to add one.
        </p>
        <p className="muted" data-testid="local-model">
          {s.localModel
            ? `Quick jobs go to ${s.localModel}, Ollama's default for new chats (change it under Models).`
            : 'No local model found. Is Ollama running?'}
        </p>
      </div>
    </>
  );
}
