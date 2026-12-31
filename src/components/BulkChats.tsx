import { Select } from './Select';
import { useEffect, useRef, useState } from 'react';
import type { Chat, ModelOption, EffortLevel } from '../../electron/shared/types';
import { useAnswerers, isAnswering } from '../answerers';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import './bulk-chats.css';

export function BulkChats({
  chats,
  busy,
  close,
}: {
  chats: Chat[];
  busy: (id: number) => boolean;
  close: (done: boolean) => void;
}) {
  const [original] = useState(chats);
  const r = useRedactor();
  const dlg = useRef<HTMLDialogElement>(null);
  const options = useAnswerers();
  const [key, setKey] = useState('');
  const target = options.find((o) => o.key === key);
  const common = original.every((c) => c.provider === original[0]?.provider) ? original[0]?.provider : undefined;
  const provider = target?.provider ?? common;
  const [models, setModels] = useState<ModelOption[]>([]);
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [pattern, setPattern] = useState('');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const finished = results.length > 0 && !running;
  const locked = running || finished;
  useEffect(() => {
    const d = dlg.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    let live = true;
    setModels([]);
    setStatus('');
    if (provider && provider !== 'api') {
      setStatus('Loading models...');
      unwrap(api.providers.models({ provider }))
        .then((list) => {
          if (live) {
            setModels(list);
            setStatus(list.length ? '' : 'No models available');
          }
        })
        .catch(() => {
          if (live) setStatus('Could not load models');
        });
    }
    return () => {
      live = false;
    };
  }, [provider]);
  const changes = original.map((c, i) => ({
    c,
    move: !!target && (!isAnswering(target, c) || (target.provider === 'api' && target.profileId !== c.profileId)),
    title:
      !r.on && pattern.trim()
        ? original.length === 1
          ? pattern.trim()
          : pattern.replace(/\{name\}|\{n\}/g, (m) => (m === '{name}' ? c.title : String(i + 1))).trim()
        : c.title,
  }));
  const moves = changes.filter((x) => x.move).length;
  const sharedModel = !moves && original.every((c) => c.model === original[0]?.model) ? original[0]?.model : null;
  const selected = models.find((m) => m.value === (model || sharedModel));
  const valid =
    (!key || target) &&
    (!model || selected) &&
    changes.some(({ move, c, title }) => move || title !== c.title || model || effort) &&
    changes.every(({ title }) => title.length > 0 && title.length <= 200);
  async function apply() {
    if (!valid || locked) return;
    setRunning(true);
    const lines: string[] = [];
    for (const { c, move, title } of changes) {
      const chatId = c.id;
      const done: string[] = [];
      try {
        if (busy(chatId)) throw new Error('Finish active work first');
        if (move && target) {
          const { key: _key, name: _name, ...to } = target;
          await unwrap(api.chats.switchTo({ chatId, ...to }));
          done.push('AI changed');
        }
        if (model || effort) {
          await unwrap(
            api.chats.setOptions({
              chatId,
              ...(model
                ? { model, ultra: false, effort: (effort || null) as EffortLevel | null }
                : { effort: effort as EffortLevel }),
            }),
          );
          done.push('Settings saved');
        }
        if (title !== c.title) {
          await unwrap(api.chats.rename({ id: chatId, title }));
          done.push('Renamed');
        }
      } catch (e) {
        done.push(e instanceof Error ? e.message : 'Could not update');
      }
      lines.push(done.join(' · ') || 'Unchanged');
      setResults([...lines]);
    }
    setRunning(false);
  }
  return (
    <dialog
      className="palette-backdrop confirm-backdrop"
      ref={dlg}
      aria-labelledby="bulk-heading"
      onCancel={(e) => {
        e.preventDefault();
        if (!running) close(finished);
      }}
    >
      <div className="confirm batch-edit">
        <h2 id="bulk-heading">
          Edit {original.length} {original.length === 1 ? 'chat' : 'chats'}
        </h2>
        <fieldset disabled={locked}>
          <label>
            AI or account
            <Select
              data-testid="bulk-ai"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setModel('');
                setEffort('');
              }}
            >
              <option value="">Keep current</option>
              {options.map((o) => (
                <option value={o.key} key={o.key}>
                  {o.name}
                </option>
              ))}
            </Select>
          </label>
          {provider && provider !== 'api' && (
            <>
              <label>
                Model
                <Select
                  data-testid="bulk-model"
                  disabled={!models.length}
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setEffort('');
                  }}
                >
                  <option value="">{status || (moves ? 'Use defaults on AI change' : 'Keep current')}</option>
                  {models.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.displayName}
                    </option>
                  ))}
                </Select>
              </label>
              {selected && selected.efforts.length > 0 && (
                <label>
                  Effort
                  <Select data-testid="bulk-effort" value={effort} onChange={(e) => setEffort(e.target.value)}>
                    <option value="">{model ? 'Model default' : 'Keep current'}</option>
                    {selected.efforts.map((e) => (
                      <option key={e} value={e}>
                        {e}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
            </>
          )}
          {!r.on && (
            <label>
              Name
              <input
                data-testid="bulk-name"
                value={pattern}
                placeholder="Keep names or try Builder {n} – {name}"
                onChange={(e) => setPattern(e.target.value)}
              />
            </label>
          )}
        </fieldset>
        {model && <small>Choosing a model turns off Ultra and uses the selected effort.</small>}
        {moves > 0 && (
          <small>
            {moves} will switch. The new AI can receive chat history on the next message, including scheduled messages.
            This uses its allowance. Old plan reminders may be cancelled. Nothing sends now.
          </small>
        )}
        <ul>
          {changes.map(({ c, title }, i) => (
            <li key={c.id}>
              {r.name(c.title)}
              {!locked && title !== c.title && <> → {r.name(title)}</>}
              <small>
                {r.on && results[i] ? 'Reviewed' : (results[i] ?? (busy(c.id) ? 'Busy, will skip' : c.provider))}
              </small>
            </li>
          ))}
        </ul>
        {changes.some((x) => !x.title || x.title.length > 200) && <small>Names must have 1 to 200 characters.</small>}
        <div className="batch-actions">
          <button className="secondary" disabled={running} onClick={() => close(finished)}>
            {finished ? 'Done' : 'Cancel'}
          </button>
          {!finished && (
            <button
              className="primary"
              data-testid="bulk-apply"
              disabled={!valid || running}
              onClick={() => void apply()}
            >
              {running ? results.length + ' / ' + original.length : 'Apply changes'}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
