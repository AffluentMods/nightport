// "Your own version of an AI": a name, the AI I am signed in to (or my key or server) it is based on, how hard it
// thinks, and what it should always do.
// The exact model, its shape and its color are in the fold: a good one is picked already.
import { useEffect, useId, useMemo, useState } from 'react';
import {
  DEFAULT_ICON,
  isProfileColor,
  PROFILE_ALWAYS_MAX,
  PROFILE_COLORS,
  type Connection,
  type ModelProfile,
  type VersionBase,
  type VersionProvider,
} from '../../../electron/shared/profiles';
import type { EffortLevel, ModelOption } from '../../../electron/shared/types';
import { isReady, useReadiness, withReadiness } from '../../aiReady';
import { sameAi, useAnswerers, type Answerer } from '../../answerers';
import { api, unwrap } from '../../api';
import { answererDisplayName } from '../../components/chat20/aiPermissions';
import { ProfileGlyph } from '../../components/ProfileGlyph';
import {
  isPublicConnectionKind,
  labelForColor,
  PROFILE_ICON_LIST,
  PROVIDER_UI_BY_KIND,
  shortKindLabel,
} from '../../public-ui/catalog';
import { validateProfileDraft, type ProfileDraft, type ProfilesStoreValue } from '../../public-ui/profilesStore';
import { useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { Button, Dialog, Field, Fold, Segments, Select, TextArea, TextInput } from '../../ui';
import { wordsOf } from '../parts';

/** A model to pick, of an AI or on a key. */
interface Model {
  id: string;
  name: string;
  /** The levels it has; left out: not known. */
  efforts?: readonly EffortLevel[];
  first?: boolean;
}
const ofAi = (m: ModelOption): Model => ({
  id: m.value,
  name: m.displayName,
  efforts: m.efforts,
  ...(m.isDefault ? { first: true } : {}),
});

const SHAPE: Record<VersionProvider, ModelProfile['icon']> = {
  claude: 'asterisk',
  codex: 'hexagon',
  gemini: 'spark',
  ollama: 'leaf',
};
/** An account of mine that isn't there any more, in the list of what it is based on. */
const GONE = 'gone';

const baseOf = (a: Answerer): VersionBase => ({
  provider: a.provider as VersionProvider,
  account: a.claudeAccount ?? a.codexAccount ?? null,
});
const answererOf = (on: VersionBase) => ({
  provider: on.provider,
  claudeAccount: on.provider === 'claude' ? on.account : null,
  codexAccount: on.provider === 'codex' ? on.account : null,
});

const knownModels = (c: Connection | undefined): readonly string[] =>
  c && isPublicConnectionKind(c.kind) ? PROVIDER_UI_BY_KIND[c.kind].fallbackModels : [];

function firstDraft(store: ProfilesStoreValue, on: VersionBase | null): ProfileDraft {
  const conn = on ? undefined : store.connections[0];
  const used = new Set([...store.profiles, ...store.versions].map((p) => p.color.toLowerCase()));
  return {
    name: '',
    on,
    connectionId: conn?.id ?? '',
    model: '',
    icon: on ? SHAPE[on.provider] : conn ? DEFAULT_ICON[conn.kind] : 'spark',
    color: PROFILE_COLORS.find((c) => !used.has(c.toLowerCase())) ?? PROFILE_COLORS[0],
    effort: null,
    always: '',
  };
}

const draftOf = (p: ModelProfile): ProfileDraft => ({
  name: p.name,
  on: p.on ?? null,
  connectionId: p.connectionId,
  model: p.model,
  icon: p.icon,
  color: p.color,
  effort: p.effort,
  always: p.always ?? '',
});

export function ProfileDialog({
  store,
  profile,
  onSaved,
  onClose,
}: {
  store: ProfilesStoreValue;
  /** The one to change; none makes a new one. */
  profile: ModelProfile | null;
  onSaved(name: string): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const readiness = useReadiness();
  const answerers = useAnswerers();
  // A version stays of its kind: on an AI I am signed in to, or on a key. A phone's browser makes them on a key only.
  const ais = isRemote || (profile && !profile.on) ? [] : answerers.filter((a) => !a.profileId && a.provider !== 'api');
  const keys = profile?.on ? [] : store.connections;
  const [draft, setDraft] = useState<ProfileDraft>(() => {
    if (profile) return draftOf(profile);
    const ready = ais.find((a) => isReady(readiness, a)) ?? (keys.length ? undefined : ais[0]);
    return firstDraft(store, ready ? baseOf(ready) : null);
  });
  const [first] = useState(draft);
  const [live, setLive] = useState<Model[] | null>(null);
  /** It isn't in the list, or I want to write it. */
  const [typing, setTyping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const { fetchConnectionModels, pauseFocusRefresh } = store;
  useEffect(() => pauseFocusRefresh(), [pauseFocusRefresh]);

  const conn = store.connectionById.get(draft.connectionId);
  const { on } = draft;
  const ai = on && ais.find((a) => sameAi(a, answererOf(on)));
  const change = (c: Partial<ProfileDraft>) => {
    setDraft((d) => ({ ...d, ...c }));
    setError(null);
  };

  const provider = on?.provider;
  useEffect(() => {
    let alive = true;
    setLive(null);
    void (
      provider
        ? unwrap(api.providers.models({ provider })).then((all) => all.map(ofAi))
        : fetchConnectionModels(draft.connectionId)
    )
      .catch((): Model[] => [])
      .then((list) => alive && setLive(list));
    return () => {
      alive = false;
    };
  }, [provider, draft.connectionId, fetchConnectionModels]);

  const models = useMemo<Model[]>(
    () => (live?.length ? live : knownModels(conn).map((m) => ({ id: m, name: m }))),
    [live, conn],
  );
  // What is saved is what the list shows: a new one takes the first, and a saved one that isn't listed stays as it is.
  useEffect(() => {
    if (live === null || typing) return;
    // An AI picks its own; only Gemini has its levels in the model's name, so a level there needs a model.
    if (provider && !draft.model && !(provider === 'gemini' && draft.effort)) return;
    const usual = models.find((m) => m.first);
    if (!draft.model && usual) setDraft((d) => ({ ...d, model: usual.id }));
    else if (!draft.model && models[0]) setDraft((d) => ({ ...d, model: models[0]!.id }));
    else if (draft.model && !models.some((m) => m.id === draft.model)) setTyping(true);
  }, [live, models, typing, provider, draft.model, draft.effort]);
  const picked = models.find((m) => m.id === draft.model);
  const noLevels = picked?.efforts !== undefined && !picked.efforts.length;
  const moved = Boolean(profile?.on && on && !sameAi(answererOf(profile.on), answererOf(on)));

  const color = isProfileColor(draft.color) ? draft.color : PROFILE_COLORS[2];
  const save = async () => {
    const wrong = on && !ai ? 'Pick what it is based on.' : validateProfileDraft(draft, store.connections);
    if (wrong) return setError(wrong);
    setSaving(true);
    const input = {
      name: draft.name.trim(),
      model: draft.model.trim(),
      icon: draft.icon,
      color: draft.color.trim().toLowerCase(),
      effort: draft.effort,
      always: draft.always.trim(),
    };
    try {
      if (on) await (profile ? store.updateVersion(profile.id, { ...input, on }) : store.addVersion({ ...input, on }));
      else {
        const onKey = { ...input, connectionId: draft.connectionId };
        await (profile ? store.updateProfile(profile.id, onKey) : store.addProfile(onKey));
      }
      onSaved(input.name);
    } catch (e) {
      setError(wordsOf(e));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="Your own version of an AI"
      subtitle="The same AI, with a name and settings you choose."
      onClose={onClose}
      dirty={JSON.stringify({ ...draft, model: '' }) !== JSON.stringify({ ...first, model: '' })}
      testId="profile-editor"
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="main" type="submit" form={`${id}-form`} disabled={saving} testId="profile-save-btn">
            {saving ? 'Saving' : 'Save'}
          </Button>
        </>
      }
    >
      <form
        id={`${id}-form`}
        className="sp-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name" htmlFor={`${id}-name`}>
          <TextInput
            id={`${id}-name`}
            value={draft.name}
            maxLength={40}
            placeholder="Careful reviewer"
            onChange={(e) => change({ name: e.target.value })}
            testId="profile-name-input"
          />
        </Field>
        <div className="sp-beside">
          <Field
            label="Based on"
            htmlFor={`${id}-conn`}
            hint={moved ? 'Chats that are on it now stay with the AI they have, without this version.' : undefined}
          >
            <Select
              id={`${id}-conn`}
              value={on ? (ai?.key ?? GONE) : draft.connectionId}
              onChange={(e) => {
                const next = store.connectionById.get(e.target.value);
                const nextAi = ais.find((a) => a.key === e.target.value);
                const shape = nextAi ? SHAPE[baseOf(nextAi).provider] : next && DEFAULT_ICON[next.kind];
                setTyping(false);
                change({
                  on: nextAi ? baseOf(nextAi) : null,
                  connectionId: next?.id ?? '',
                  // Another account of the same AI has the same models.
                  ...(nextAi && nextAi.provider === provider ? {} : { model: '' }),
                  ...(nextAi?.provider === 'ollama' ? { effort: null } : {}),
                  ...(shape && !profile ? { icon: shape } : {}),
                });
              }}
              data-testid="profile-connection-select"
            >
              {on && !ai && (
                <option value={GONE} disabled>
                  An account that is gone
                </option>
              )}
              {ais.map((a) => (
                <option key={a.key} value={a.key}>
                  {withReadiness(answererDisplayName(a), isReady(readiness, a))}
                </option>
              ))}
              {keys.map((c) => (
                <option key={c.id} value={c.id}>
                  {r.name(c.label)} ({shortKindLabel(c.kind)})
                </option>
              ))}
            </Select>
          </Field>
          {provider !== 'ollama' && (
            <div className="ui-field">
              <span className="ui-field-label">How hard it thinks</span>
              <Segments
                label="How hard it thinks"
                value={draft.effort ?? 'normal'}
                onChange={(v) => change({ effort: v === 'normal' ? null : v })}
                options={[
                  { value: 'low', label: 'Quick', testId: 'profile-effort-low' },
                  { value: 'normal', label: 'Normal', testId: 'profile-effort-normal' },
                  // Only for one that was saved with it: between Normal and Deep for most models.
                  ...(first.effort === 'medium' ? [{ value: 'medium' as const, label: 'Medium' }] : []),
                  { value: 'high', label: 'Deep', testId: 'profile-effort-high' },
                ]}
              />
              {noLevels && <span className="ui-field-hint">{picked!.name} always thinks the same.</span>}
            </div>
          )}
        </div>
        <Field
          label="What should it always do?"
          htmlFor={`${id}-always`}
          hint="It reads this before every message. It describes the job and allows nothing."
        >
          <TextArea
            id={`${id}-always`}
            value={draft.always}
            maxLength={PROFILE_ALWAYS_MAX}
            rows={3}
            placeholder="Check my work and name only real problems."
            onChange={(e) => change({ always: e.target.value })}
            testId="profile-always"
          />
        </Field>
        <Fold
          // Nothing to pick from: the model has to be written, so its field shows.
          key={String(!provider && live !== null && !models.length)}
          defaultOpen={!provider && live !== null && !models.length}
          summary="Color, shape and exact model"
          testId="profile-more"
        >
          <div className="sp-stack">
            <Field label="Model" htmlFor={`${id}-model`} hint={live === null ? 'Asking which there are.' : undefined}>
              {typing || !models.length ? (
                <TextInput
                  id={`${id}-model`}
                  value={draft.model}
                  spellCheck={false}
                  placeholder={provider ? 'Empty: the one it picks itself' : "The model's name, as its maker writes it"}
                  onChange={(e) => {
                    setTyping(true);
                    change({ model: e.target.value });
                  }}
                  testId="profile-model-input"
                />
              ) : (
                <Select
                  id={`${id}-model`}
                  value={draft.model}
                  onChange={(e) => change({ model: e.target.value })}
                  data-testid="profile-model-select"
                >
                  {provider && !(provider === 'gemini' && draft.effort) && (
                    <option value="">The one it picks itself</option>
                  )}
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {provider ? m.name : m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {models.length > 0 && (
              <Button
                size="sm"
                kind="quiet"
                onClick={() => {
                  if (typing && !models.some((m) => m.id === draft.model))
                    change({ model: provider ? '' : models[0]!.id });
                  setTyping(!typing);
                }}
              >
                {typing ? 'Pick from the list' : 'Write its name myself'}
              </Button>
            )}
            <div className="sp-swatches" role="group" aria-label="Shape">
              {PROFILE_ICON_LIST.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="sp-swatch"
                  aria-label={s.label}
                  aria-pressed={draft.icon === s.id}
                  title={s.label}
                  onClick={() => change({ icon: s.id })}
                  data-testid={`profile-icon-${s.id}`}
                >
                  <ProfileGlyph icon={s.id} color={color} size={16} />
                </button>
              ))}
            </div>
            <div className="sp-swatches" role="group" aria-label="Color">
              {PROFILE_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className="sp-swatch"
                  aria-label={labelForColor(hex)}
                  aria-pressed={draft.color.toLowerCase() === hex}
                  title={labelForColor(hex)}
                  onClick={() => change({ color: hex })}
                  data-testid={`profile-color-${hex.slice(1)}`}
                >
                  <span className="sp-swatch-color" style={{ backgroundColor: hex }} aria-hidden="true" />
                </button>
              ))}
            </div>
            <div className="sp-inline">
              <input
                type="color"
                className="sp-color"
                aria-label="Another color"
                value={color}
                onChange={(e) => change({ color: e.target.value })}
              />
              <TextInput
                aria-label="Color as a code"
                value={draft.color}
                maxLength={7}
                onChange={(e) => change({ color: e.target.value })}
              />
            </div>
          </div>
        </Fold>
        {error && (
          <p className="sp-problem" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
