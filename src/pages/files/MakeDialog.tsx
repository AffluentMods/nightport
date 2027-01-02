// Make something: a picture, a sound or a 3D model for a project. What it uses up stands above the button, before
// the press. Pictures come from Gemini or this PC; sounds and models from my own accounts elsewhere.
import { useCallback, useEffect, useState } from 'react';
import type {
  CreateProvider,
  CreateProviderStatus,
  CreateSpendCap,
  ImageSettings,
  Project,
} from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { MAKER } from '../../createWords';
import { NO_LIVE_TOOLS, toolConnection, type LiveTools } from '../../getStarted/liveStatus';
import type { CreativeTool } from '../../getStarted/recommend';
import { useRedactor } from '../../recording';
import { Button, Dialog, Field, Fold, Notice, Segments, Select, TextArea, TextInput } from '../../ui';
import { say } from '../project/words';
import '../project/dialogs.css';

export type MakeKind = 'picture' | 'sound' | '3d';
type Detail = 'low_poly' | 'mid_poly' | 'high_poly';

/** What it opens with, when I asked for another one like a file. */
export interface MakeStart {
  kind: MakeKind;
  prompt: string;
}

const EXAMPLE: Record<MakeKind, string> = {
  picture: 'A small lighthouse at night, calm colours',
  sound: 'A short wooden door creak, no music',
  '3d': 'A small wooden harbour lantern, simple shapes',
};

const DETAIL: Record<Detail, string> = {
  low_poly: 'Low (up to 2,000 triangles)',
  mid_poly: 'Medium (up to 6,000 triangles)',
  high_poly: 'High (up to 18,000 triangles)',
};

const MCP_OF: Record<CreateProvider, CreativeTool> = { tripo3d: 'tripo', meshy: 'meshy', elevenlabs: 'elevenlabs' };

const money = (usd: number) => (usd > 0 && usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`);

export function MakeDialog({
  projects,
  projectId,
  start,
  onAsk,
  onStarted,
  onSettings,
  onClose,
}: {
  projects: readonly Project[];
  /** The project it is for, when one is open. */
  projectId: number | null;
  start: MakeStart | null;
  /** A new chat in a project with these words in its box, not sent. */
  onAsk(projectId: number, words: string): void;
  /** It is being made, or waits for a yes on the page. */
  onStarted(words: string): void;
  /** Where the makers of pictures are set up. */
  onSettings(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const [kind, setKind] = useState<MakeKind>(start?.kind ?? 'picture');
  const [prompt, setPrompt] = useState(start?.prompt ?? '');
  const [target, setTarget] = useState(projectId !== null ? String(projectId) : '');
  const [images, setImages] = useState<ImageSettings | null>(null);
  const [pictureMaker, setPictureMaker] = useState<'gemini' | 'local'>('gemini');
  const [modelMaker, setModelMaker] = useState<'tripo3d' | 'meshy'>('tripo3d');
  const [detail, setDetail] = useState<Detail>('low_poly');
  const [providers, setProviders] = useState<CreateProviderStatus[] | null>(null);
  const [cap, setCap] = useState<CreateSpendCap | null>(null);
  const [capDraft, setCapDraft] = useState('');
  const [tools, setTools] = useState<LiveTools>(NO_LIVE_TOOLS);
  const [keyDraft, setKeyDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, p, c] = await Promise.all([
        unwrap(api.images.settings()),
        unwrap(api.createStudio.providers()),
        unwrap(api.createStudio.getSpendCap({ scope: 'global_daily' })),
      ]);
      setImages(i);
      if (!i.geminiKey && i.comfyFolder) setPictureMaker('local');
      setProviders(p);
      setCap(c);
      setCapDraft(c.maxUsd.toFixed(2));
    } catch (e) {
      setError(say(e));
    }
  }, []);
  useEffect(() => {
    void load();
    void unwrap(api.mcp.list())
      .then((m) => setTools({ servers: m.servers, createKeys: [] }))
      .catch(() => undefined);
  }, [load]);

  const provider: CreateProvider = kind === 'sound' ? 'elevenlabs' : modelMaker;
  const service = providers?.find((p) => p.provider === provider);
  const inChats = Boolean(toolConnection(MCP_OF[provider], tools));
  const makers = images ? [images.geminiKey && 'gemini', images.comfyFolder && 'local'].filter(Boolean) : [];

  const price =
    kind !== 'picture' ? (service?.estimateUsd ?? 0) : pictureMaker === 'gemini' ? (images?.geminiPriceUsd ?? 0) : 0;
  const overCap = cap !== null && price > cap.remainingUsd;
  const limitReached =
    kind === 'picture' && pictureMaker === 'gemini' && images !== null && images.geminiToday >= images.geminiDailyLimit;

  /** Whether it can be made here at all, and what that uses up. */
  let ready = false;
  let words: string;
  if (kind === 'picture') {
    if (!images)
      words = error ? 'Nightport could not see what makes pictures here.' : 'Looking at what makes pictures here...';
    else if (!makers.length)
      words =
        'Nothing makes pictures here yet. Add a Gemini key, or use ComfyUI on this computer. A chat can also make one its own way.';
    else if (limitReached)
      words =
        images.geminiDailyLimit === 0
          ? 'Pictures from Gemini are turned off: the limit for a day is 0.'
          : `The ${images.geminiDailyLimit} pictures you allow Gemini a day are made. Tomorrow there are new ones, or raise the limit in Settings.`;
    else if (pictureMaker === 'gemini') {
      ready = true;
      words = `Made by Gemini, about ${money(price)} on your Gemini key. This would be picture ${images.geminiToday + 1} of your ${images.geminiDailyLimit} today.`;
    } else {
      ready = true;
      words = `Made on this computer by ComfyUI. No extra cost.${images.comfyRunning ? '' : ' It has to start first, which takes a moment.'}`;
    }
  } else if (!providers)
    words = error ? 'Nightport could not see what is connected.' : 'Looking at what is connected...';
  else if (service?.configured) {
    ready = true;
    words = `Made by ${MAKER[provider]}, about ${money(price)} on your account there. Nightport asks once more before it is sent.`;
  } else
    words = inChats
      ? `${MAKER[provider]} works in your chats, so a chat can make this. To make it here, add its key below.`
      : `${MAKER[provider]} is not connected yet. Add its key below. You need an account there.`;
  if (ready && overCap) {
    ready = false;
    words = `That is about ${money(price)}, and ${money(cap!.remainingUsd)} is left of what you allow for a day (${money(cap!.maxUsd)}). You can change that below.`;
  }

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };

  const make = () =>
    act(async () => {
      if (kind === 'picture') {
        await unwrap(
          api.createStudio.makePicture({ projectId: Number(target), prompt: prompt.trim(), maker: pictureMaker }),
        );
        return onStarted('Started. It lands in Files and media.');
      }
      const job = await unwrap(
        api.createStudio.requestJob({
          gameId: target || null,
          provider,
          assetKind: kind === 'sound' ? 'sfx' : '3d_model',
          polyTier: detail,
          prompt: prompt.trim(),
        }),
      );
      try {
        await unwrap(api.createStudio.approveJob({ jobId: job.id }));
      } catch {
        // No yes to the second question, or the service said no: the page shows which, with what can be done.
        return onStarted('Nothing was made yet. See below what it waits for.');
      }
      onStarted(
        kind === '3d'
          ? 'Started. That takes a few minutes, and you can leave this page.'
          : 'Started. It lands in Files and media.',
      );
    });

  const saveKey = (remove: boolean) =>
    act(async () => {
      await unwrap(api.createStudio.setProviderKey({ provider, apiKey: remove ? null : keyDraft.trim() }));
      setKeyDraft('');
      await load();
    });

  const saveCap = () =>
    act(async () => {
      const usd = Number(capDraft);
      if (!capDraft.trim() || !Number.isFinite(usd) || usd < 0)
        throw new Error('Enter an amount in dollars, 0 or more.');
      const next = await unwrap(api.createStudio.setSpendCap({ scope: 'global_daily', maxUsd: usd }));
      setCap(next);
      setCapDraft(next.maxUsd.toFixed(2));
    });

  const needsTarget = kind === 'picture' && !target;
  return (
    <Dialog
      title="Make something"
      subtitle="Describe it. You see what it uses up before anything is made."
      dirty={Boolean(prompt.trim()) && prompt !== start?.prompt}
      onClose={onClose}
      testId="make"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {ready || !target ? (
            <Button
              kind="main"
              disabled={!ready || busy || !prompt.trim() || needsTarget}
              onClick={() => void make()}
              testId="make-go"
            >
              {busy ? 'Starting...' : 'Make it'}
            </Button>
          ) : (
            <Button
              kind="main"
              disabled={!prompt.trim()}
              onClick={() =>
                onAsk(
                  Number(target),
                  `Make this ${kind === '3d' ? '3D model' : kind} and save it in the project's assets folder: ${prompt.trim()}`,
                )
              }
              testId="make-ask"
            >
              Open a chat with this
            </Button>
          )}
        </>
      }
    >
      <div className="pd-makers">
        <Segments
          className="pd-start"
          label="What to make"
          value={kind}
          onChange={(k) => {
            setKind(k as MakeKind);
            setKeyDraft('');
            setError(null);
          }}
          options={[
            { value: 'picture', label: 'Picture', testId: 'make-kind-picture' },
            { value: 'sound', label: 'Sound', testId: 'make-kind-sound' },
            { value: '3d', label: '3D model', testId: 'make-kind-3d' },
          ]}
        />
        <TextArea
          rows={3}
          value={prompt}
          maxLength={2000}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={EXAMPLE[kind]}
          aria-label="What it should be"
          testId="make-prompt"
        />
        <Field label="For which project" htmlFor="make-target">
          <Select id="make-target" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="make-target">
            <option value="">{kind === 'picture' ? 'Choose a project' : "No project: Nightport's own folder"}</option>
            {projects
              .filter((p) => !p.general)
              .map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {r.name(p.name)}
                </option>
              ))}
          </Select>
        </Field>
        {kind === 'picture' && makers.length > 1 && (
          <Field label="Made by" htmlFor="make-by">
            <Select
              id="make-by"
              value={pictureMaker}
              onChange={(e) => setPictureMaker(e.target.value as typeof pictureMaker)}
            >
              <option value="gemini">Gemini</option>
              <option value="local">This computer (ComfyUI)</option>
            </Select>
          </Field>
        )}
        {kind === '3d' && (
          <>
            <Field label="Made by" htmlFor="make-by">
              <Select
                id="make-by"
                value={modelMaker}
                onChange={(e) => setModelMaker(e.target.value as typeof modelMaker)}
              >
                <option value="tripo3d">Tripo3D</option>
                <option value="meshy">Meshy</option>
              </Select>
            </Field>
            <Field label="Detail" htmlFor="make-detail">
              <Select id="make-detail" value={detail} onChange={(e) => setDetail(e.target.value as Detail)}>
                {(Object.keys(DETAIL) as Detail[]).map((d) => (
                  <option key={d} value={d}>
                    {DETAIL[d]}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <p className="pd-note" role="status" data-testid="make-uses">
          {words}
        </p>
        {kind === 'picture' && images && (!makers.length || limitReached) && (
          <Button size="sm" className="pd-start" onClick={onSettings} testId="make-settings">
            Set up pictures
          </Button>
        )}
        {error && <Notice tone="danger" message={r.text(error)} testId="make-error" />}
        {kind !== 'picture' && service && (
          <Fold
            key={`${provider}-${service.configured}`}
            defaultOpen={!service.configured && !inChats}
            summary={service.configured ? `The ${MAKER[provider]} key` : `Connect ${MAKER[provider]}`}
            testId="make-key"
          >
            <div className="pd-key">
              <div className="pd-line">
                <TextInput
                  type="password"
                  autoComplete="off"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && keyDraft.trim() && void saveKey(false)}
                  placeholder={service.configured ? 'Paste another key' : 'Paste the key'}
                  aria-label={`${MAKER[provider]} key`}
                  testId="make-key-input"
                />
                <Button disabled={busy || !keyDraft.trim()} onClick={() => void saveKey(false)}>
                  Save key
                </Button>
                {service.configured && (
                  <Button kind="quiet" disabled={busy} onClick={() => void saveKey(true)}>
                    Remove key
                  </Button>
                )}
              </div>
              <p className="pd-note">
                Kept encrypted on this computer and sent only to {MAKER[provider]}. {service.licenseNote}
              </p>
            </div>
          </Fold>
        )}
        {cap && (
          <Fold summary={`At most ${money(cap.maxUsd)} a day`} testId="make-cap">
            <div className="pd-key">
              <div className="pd-line">
                <TextInput
                  type="number"
                  min={0}
                  max={10000}
                  step={0.5}
                  value={capDraft}
                  onChange={(e) => setCapDraft(e.target.value)}
                  aria-label="The most this page may spend a day, in US dollars"
                  testId="make-cap-input"
                />
                <Button disabled={busy} onClick={() => void saveCap()}>
                  Save
                </Button>
              </div>
              <p className="pd-note">
                {money(cap.spentUsd)} spent today{cap.pendingUsd > 0 ? `, ${money(cap.pendingUsd)} under way` : ''}.
                What you make here stops before it goes over.
              </p>
            </div>
          </Fold>
        )}
      </div>
    </Dialog>
  );
}
