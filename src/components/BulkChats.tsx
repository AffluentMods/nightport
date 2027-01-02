import { Select } from './Select';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PROVIDER_NAMES, type Chat, type ModelOption, type EffortLevel } from '../../electron/shared/types';
import { useAnswerers, isAnswering } from '../answerers';
import { isReady, useReadiness, withReadiness } from '../aiReady';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import './bulk-chats.css';

interface RowResult {
  kind: 'ok' | 'unchanged' | 'error';
  text: string;
}

export function BulkChats({
  standalone,
  chats,
  busy,
  close,
}: {
  standalone?: boolean;
  chats: Chat[];
  busy: (id: number) => boolean;
  close: (done: boolean) => void;
}) {
  const [original] = useState(chats);
  const r = useRedactor();
  const dlg = useRef<HTMLDialogElement>(null);
  const options = useAnswerers();
  const readiness = useReadiness();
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
  const [results, setResults] = useState<RowResult[]>([]);
  const finished = results.length > 0 && !running;
  const succeeded = finished && results.some((x) => x.kind === 'ok');
  const locked = running || finished;
  useLayoutEffect(() => {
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
    move: !!target && !isAnswering(target, c),
    title:
      !r.on && pattern.trim()
        ? original.length === 1
          ? pattern.trim()
          : pattern.replace(/\{name\}|\{n\}/g, (m) => (m === '{name}' ? c.title : String(i + 1))).trim()
        : c.title,
  }));
  const moves = changes.filter((x) => x.move).length;
  // Switching accounts on the same provider (Claude or Codex) keeps the existing model and effort in retargetChat.
  const providerChanges = changes.some((x) => x.move && target && x.c.provider !== target.provider);
  const sameModel = !providerChanges && original.every((c) => c.model === original[0]?.model);
  const sharedModel = sameModel ? (original[0]?.model ?? null) : null;
  const selected = model
    ? models.find((m) => m.value === model)
    : sameModel
      ? sharedModel
        ? models.find((m) => m.value === sharedModel)
        : models.find((m) => m.isDefault)
      : undefined;
  const valid =
    (!key || target) &&
    (!model || selected) &&
    (!effort || (selected && selected.efforts.includes(effort as EffortLevel))) &&
    changes.some(({ move, c, title }) => move || title !== c.title || model || effort) &&
    changes.every(({ title }) => title.length > 0 && title.length <= 200);
  const currentLabel = (c: Chat) => {
    const matched = options.find((o) => isAnswering(o, c));
    return matched?.name ?? PROVIDER_NAMES[c.provider];
  };
  async function apply() {
    if (!valid || locked) return;
    setRunning(true);
    const lines: RowResult[] = [];
    for (const { c, move, title } of changes) {
      const chatId = c.id;
      const done: string[] = [];
      let failed = false;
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
        failed = true;
        done.push(e instanceof Error ? e.message : 'Could not update');
      }
      lines.push({
        kind: failed ? 'error' : done.length ? 'ok' : 'unchanged',
        text: done.join(' · ') || 'Unchanged',
      });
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
        if (!running) close(succeeded);
      }}
    >
      <div className="confirm batch-edit">
        <h2 id="bulk-heading">
          Edit {original.length} {original.length === 1 ? 'chat' : 'chats'}
        </h2>
        {standalone && (
          <small>Applying changes updates this chat immediately, even if you cancel workspace setup.</small>
        )}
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
                  {withReadiness(o.name, isReady(readiness, o))}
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
                  <option value="">{status || (providerChanges ? 'Use defaults on AI change' : 'Keep current')}</option>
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
                placeholder={original.length === 1 ? 'Keep current name' : 'Keep names or try Builder {n} - {name}'}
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
          {changes.map(({ c, title }, i) => {
            const res = results[i];
            const detail = res
              ? r.on
                ? res.kind === 'error'
                  ? 'Could not update'
                  : res.kind === 'ok'
                    ? 'Updated'
                    : 'Unchanged'
                : res.text
              : busy(c.id)
                ? 'Busy, will skip'
                : currentLabel(c);
            return (
              <li key={c.id}>
                {r.name(c.title)}
                {!locked && title !== c.title && <> → {r.name(title)}</>}
                <small>{detail}</small>
              </li>
            );
          })}
        </ul>
        {changes.some((x) => !x.title || x.title.length > 200) && <small>Names must have 1 to 200 characters.</small>}
        <div className="batch-actions">
          <button className="secondary" disabled={running} onClick={() => close(succeeded)}>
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
