import { useEffect, useState } from 'react';
import type { ImageSettings as Settings } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { FoldingRow } from '../settings/parts';
import { SettingRow, SettingsGroup } from './SettingsKit';
import { Select } from './Select';

const KEY = /^[A-Za-z0-9_.-]{20,200}$/;

/**
 * Images and local AI: Gemini on the Google plan or on a key, its model and daily limit; ComfyUI's folder and workflow; the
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
    <FoldingRow
      id="settings-images"
      testId="images-section"
      icon="image"
      title="Make pictures"
      subtitle={
        s.geminiKey
          ? s.comfyFolder
            ? 'Gemini makes them, about 3 cents each. Say "local", and this computer makes them for free'
            : 'Gemini makes them, about 3 cents each'
          : s.geminiPlan
            ? s.comfyFolder
              ? 'Gemini makes them on your Google plan, once you are signed in to it. Say "local", and this computer makes them for free'
              : 'Gemini makes them on your Google plan, once you are signed in to it'
            : s.comfyFolder
              ? 'This computer makes them, for free'
              : 'Nobody makes them yet. Gemini can, on your Google plan, or this computer for free'
      }
      button={s.geminiKey || s.geminiPlan || s.comfyFolder ? 'More' : 'Set up'}
    >
      <p className="set-note">
        Type <code>/image</code> in a chat, or ask an AI for a picture. Pictures are kept in the chat&apos;s own folder,
        never in a project.
      </p>
      <SettingsGroup
        title="With Gemini"
        description="Sign in to Gemini under Your AIs, and chats make pictures on your Google plan: no key, no extra price, and they count toward the plan's limits. With a key from Google AI Studio saved here, that is used instead: it needs billing on, and Google charges about 3 cents a picture. The key stays on this computer, locked away, and goes only to Google."
      >
        <div className="image-settings">
          <SettingRow
            label="API key"
            hint={
              <span data-testid="gemini-key-state">
                {s.geminiKey ? 'A Gemini API key is saved.' : 'No Gemini API key yet.'}
              </span>
            }
            htmlFor="gemini-key-input"
          >
            <input
              id="gemini-key-input"
              className="text-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder={s.geminiKey ? 'Replace it with a new key' : 'Paste the key'}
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
          </SettingRow>
          <SettingRow label="Model" htmlFor="gemini-model" hint={s.geminiKey ? undefined : 'Save a key to pick one.'}>
            <Select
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
            </Select>
          </SettingRow>
          <SettingRow
            label="Pictures a day"
            htmlFor="gemini-limit"
            hint={
              <span data-testid="gemini-today">
                {s.geminiToday === 1 ? '1 made today' : `${s.geminiToday} made today`}, by you and your AIs together.
              </span>
            }
          >
            <input
              id="gemini-limit"
              className="text-input priority-input"
              type="number"
              min={0}
              max={500}
              defaultValue={s.geminiDailyLimit}
              onBlur={(e) => {
                // What stays in the box is what is saved: nothing typed keeps the old number, too much is 500.
                const typed = e.target.value.trim();
                const n = typed === '' ? s.geminiDailyLimit : Math.min(500, Math.max(0, Math.round(Number(typed))));
                e.target.value = String(n);
                if (n !== s.geminiDailyLimit) apply(api.images.setDailyLimit({ limit: n }));
              }}
              data-testid="gemini-limit"
            />
          </SettingRow>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="On this computer"
        description="ComfyUI makes pictures on your own graphics card, for free. A small model on this computer takes quick text jobs from Claude and ChatGPT, so your plans go to the work only they can do."
      >
        <SettingRow
          label="ComfyUI"
          hint={
            <>
              <span className="mono" data-testid="comfy-folder">
                {s.comfyFolder ?? 'Not on this computer, or in a folder Nightport does not know'}
              </span>
              <div data-testid="comfy-state">
                {s.comfyRunning
                  ? s.comfyOurs
                    ? 'Running. Nightport started it and stops it after ten minutes without an image, to free the graphics card.'
                    : 'Running. You started it, so Nightport leaves it alone.'
                  : 'Not running. Nightport starts it, on this computer only, when you ask for a picture from it.'}
              </div>
            </>
          }
        >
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
        </SettingRow>
        <SettingRow
          label={
            <>
              Workflow:{' '}
              <span data-testid="comfy-workflow" title={s.workflow ?? undefined}>
                {s.workflow ? fileName(s.workflow) : `${s.builtInWorkflow} (built in)`}
              </span>
            </>
          }
          hint="ComfyUI's Export (API) file, with its prompt node titled POSITIVE. There's no video maker yet."
        >
          <button type="button" className="secondary" onClick={() => apply(api.images.chooseWorkflow())}>
            Choose workflow
          </button>
          {s.workflow && (
            <button type="button" className="secondary" onClick={() => apply(api.images.useBuiltInWorkflow())}>
              Use built-in
            </button>
          )}
        </SettingRow>
        <SettingRow
          label="The small model for quick jobs"
          hint={
            <span data-testid="local-model">
              {s.localModel
                ? `Quick jobs go to ${s.localModel}, Ollama's default model for new chats.`
                : 'No local model found. Is Ollama running?'}
            </span>
          }
        />
      </SettingsGroup>
    </FoldingRow>
  );
}
