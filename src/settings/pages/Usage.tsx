// Settings, Plans and usage: how much of each plan is left, in a sentence first and then a bar each; what a chat does
// when one runs out; and the numbers for whoever wants them, in a fold.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OrchestratorState, UsagePeriod, UsageReport, UsageRow } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { ModelComparison, type ModelPerformanceReport } from '../../components/ModelComparison';
import { describeProjectLimit, projectHasLimit } from '../../components/OrchestratorPane';
import { useRecording, useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { Button, Card, ChoiceCard, Field, Fold, Section, Segments, TextInput, type SegmentOption } from '../../ui';
import { checkedWords } from '../../words';
import { Setting, wordsOf, type SettingsContext } from '../parts';
import { aiName, LimitBar, PlanRows, plansShown, usePlans } from '../plans';
import { plansSentence } from '../usage-words';
import { Head } from './Head';

const num = (n: number) => n.toLocaleString('en-US');
const money = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;

const PERIOD_WORDS: Record<UsagePeriod['key'], string> = {
  today: 'Today',
  week: 'Last 7 days',
  month: 'This month',
};

const rowName = (r: UsageRow) =>
  r.provider === 'router'
    ? 'Router'
    : r.provider === 'images'
      ? 'Pictures'
      : r.provider === 'api'
        ? 'Your own keys'
        : aiName(r.provider);

/** What a row cost, in words: money where money was charged, and who covers it otherwise. */
function CostCell({ r }: { r: UsageRow }) {
  const free = (
    <>
      Free<span className="cell-note">on this computer</span>
    </>
  );
  if (r.provider === 'images')
    return r.costUsd > 0 ? (
      <>
        about {money(r.costUsd)}
        <span className="cell-note">Gemini, at Google's prices</span>
      </>
    ) : (
      free
    );
  if (r.provider === 'claude')
    return (
      <>
        Your plan
        {r.costUsd > 0 && <span className="cell-note">about {money(r.costUsd)} at the prices for a key</span>}
      </>
    );
  if (r.provider === 'claude-api' || r.provider === 'router')
    return r.costUsd > 0 ? (
      <>
        {money(r.costUsd)}
        {!r.exact && <span className="cell-note">partly estimated</span>}
      </>
    ) : (
      <>Free</>
    );
  if (r.provider === 'ollama') return free;
  // Claude on a key has known prices. Any other company's, or a server on this computer: Nightport doesn't know them.
  if (r.provider === 'api')
    return r.costUsd > 0 ? (
      <>
        {money(r.costUsd)}
        <span className="cell-note">Claude only. Keys from other companies are not counted</span>
      </>
    ) : (
      <>
        Not counted here<span className="cell-note">whoever the key is from may charge for it</span>
      </>
    );
  return <>Your plan</>;
}

export function UsagePage({ onError, open }: SettingsContext) {
  const recording = useRecording().state.on;
  const { accounts, plans, checking, check } = usePlans();
  const [report, setReport] = useState<UsageReport | null>(null);
  const [performance, setPerformance] = useState<ModelPerformanceReport | null>(null);
  const [measuring, setMeasuring] = useState(false);

  const load = useCallback(() => {
    unwrap(api.usage.report())
      .then(setReport)
      .catch((e: unknown) => onError(wordsOf(e)));
  }, [onError]);
  useEffect(() => {
    load();
    // A finished turn changes the numbers.
    return api.chats.onEvent(({ event }) => {
      if ((event.kind === 'busy' && !event.busy) || event.kind === 'usage') load();
    });
  }, [load]);
  const used = useMemo(
    () => new Set<string>(report?.periods.find((x) => x.key === 'month')?.rows.map((x) => x.provider) ?? []),
    [report],
  );
  const measure = async () => {
    setMeasuring(true);
    try {
      setPerformance(await unwrap(api.usage.modelPerformance()));
    } catch (e) {
      onError(wordsOf(e));
    } finally {
      setMeasuring(false);
    }
  };
  if (performance && !isRemote && !recording)
    return (
      <div className="sp-parts" data-testid="usage-pane">
        <div className="sp-buttons">
          <Button size="sm" icon="chevronLeft" onClick={() => setPerformance(null)}>
            Back to plans and usage
          </Button>
        </div>
        <ModelComparison report={performance} onRefresh={measure} />
      </div>
    );

  // An AI that has no plan here and answered nothing this month isn't one of mine.
  const shown = plansShown(accounts, plans, used);
  const checked = Math.max(0, ...Object.values(plans).map((p) => p?.checkedAt ?? 0));
  return (
    <div className="sp-parts" data-testid="usage-pane">
      <Head
        title="Plans and usage"
        sub={
          <span data-testid="usage-lede" role="status">
            {plansSentence(shown.map((a) => ({ name: a.name, plan: plans[a.key] })))}
          </span>
        }
        actions={
          <Button size="sm" icon="refresh" disabled={checking} onClick={() => check(true)} testId="plan-check">
            {checking ? 'Checking' : 'Check again'}
          </Button>
        }
      />
      <div id="settings-usage" data-testid="usage-plan">
        <Card>
          <PlanRows accounts={shown} plans={plans} />
        </Card>
        {checked > 0 && (
          <p className="sp-note" data-testid="plan-checked">
            Read {checkedWords(checked)}. What runs on your plans or on this computer costs nothing extra.
          </p>
        )}
      </div>

      {!isRemote && <WhenEmpty onError={onError} />}
      {!isRemote && <ProjectLimits onOpen={() => open('orchestrator')} />}
      {report && <WithKey report={report} onSaved={load} onError={onError} />}

      <Fold summary="Details for each AI" testId="usage-details">
        {report ? <Details report={report} /> : <p className="sp-note">Counting.</p>}
        {!isRemote && !recording && (
          <div className="sp-buttons">
            <Button size="sm" disabled={measuring} onClick={() => void measure()} testId="open-performance">
              {measuring ? 'Counting' : 'How well each model does'}
            </Button>
          </div>
        )}
      </Fold>
    </div>
  );
}

/** What a chat does when its plan is used up. */
function WhenEmpty({ onError }: { onError(m: string): void }) {
  const [value, setValue] = useState<'ask' | 'wait' | null>(null);
  useEffect(() => {
    unwrap(api.settings.get())
      .then((x) => setValue(x.whenPlanEmpty))
      .catch(() => undefined);
  }, []);
  const pick = (next: 'ask' | 'wait') => {
    const before = value;
    setValue(next);
    unwrap(api.settings.setWhenPlanEmpty({ value: next })).catch((e: unknown) => {
      setValue(before);
      onError(wordsOf(e));
    });
  };
  return (
    <div id="usage-empty">
      <Section title="When a plan runs out">
        <div className="sp-choices" role="group" aria-label="When a plan runs out">
          <ChoiceCard
            title="Wait, and go on by itself"
            subtitle="The chat continues when the plan starts again"
            selected={value === 'wait'}
            disabled={value === null}
            onClick={() => pick('wait')}
            testId="plan-empty-wait"
          />
          <ChoiceCard
            title="Ask me which other AI to use"
            subtitle="The chat stops until you pick"
            selected={value === 'ask'}
            disabled={value === null}
            onClick={() => pick('ask')}
            testId="plan-empty-ask"
          />
        </div>
      </Section>
    </div>
  );
}

/** The projects with a limit of their own, and the way to set one. */
function ProjectLimits({ onOpen }: { onOpen(): void }) {
  const r = useRedactor();
  const [state, setState] = useState<OrchestratorState | null>(null);
  useEffect(() => {
    unwrap(api.orchestrator.state())
      .then(setState)
      .catch(() => undefined);
  }, []);
  const limited = state?.games.filter(projectHasLimit) ?? [];
  return (
    <Card testId="usage-projects">
      <Setting
        icon="folder"
        title="Limits for each project"
        subtitle={
          limited.length
            ? limited.map((g) => `${r.name(g.gameName)}: ${describeProjectLimit(g)}`).join('. ')
            : 'None, so any project can use a whole plan'
        }
        trailing={
          <Button size="sm" onClick={onOpen} testId="usage-open-limits">
            {limited.length ? 'Change' : 'Set one'}
          </Button>
        }
      />
    </Card>
  );
}

/** What Claude costs through a key, and the limit on it. */
function WithKey({ report, onSaved, onError }: { report: UsageReport; onSaved(): void; onError(m: string): void }) {
  const { spentUsd, capUsd, hasKey } = report.tier2;
  const router = report.periods.find((x) => x.key === 'month')!.rows.find((r) => r.provider === 'router');
  const [text, setText] = useState(capUsd === null ? '' : String(capUsd));
  const usd = text.trim() === '' ? null : Number(text);
  const fine = usd === null || (Number.isFinite(usd) && usd >= 0 && usd <= 100_000);
  const need = hasKey || spentUsd > 0 || capUsd !== null;
  return (
    <div id="usage-api" data-testid="usage-api">
      <Section title="Claude with a key" card>
        {!need ? (
          <Setting
            title="Nothing to pay"
            subtitle="Claude is not used with a key. Once it is, you can set a monthly limit here"
          />
        ) : (
          <div className="sp-pad sp-stack">
            <p data-testid="cap-covers">
              This counts every chat that runs Claude on a key from Anthropic, the Brain, and notes saved from chats. At
              the limit they stop. Keys from other companies are not counted or stopped: set a limit for those where the
              key is from.
            </p>
            {capUsd !== null ? (
              <LimitBar
                label="This month"
                pct={capUsd > 0 ? (spentUsd / capUsd) * 100 : 100}
                detail={`${money(spentUsd)} of ${money(capUsd)}`}
                testId="tier2-budget"
              />
            ) : (
              <p data-testid="tier2-budget">{money(spentUsd)} this month, with no limit set.</p>
            )}
            {!isRemote && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!fine || usd === capUsd) return;
                  unwrap(api.settings.setTier2Cap({ usd }))
                    .then(onSaved)
                    .catch((x: unknown) => onError(wordsOf(x)));
                }}
              >
                <Field
                  label="Monthly limit in dollars"
                  htmlFor="usage-cap"
                  error={fine ? undefined : 'A number from 0 to 100,000, or nothing for no limit.'}
                  hint="Leave it empty for no limit."
                >
                  <div className="sp-inline">
                    <TextInput
                      id="usage-cap"
                      inputMode="decimal"
                      value={text}
                      placeholder="No limit"
                      onChange={(e) => setText(e.target.value)}
                      aria-invalid={!fine}
                      testId="usage-cap"
                    />
                    <Button type="submit" disabled={!fine || usd === capUsd} testId="usage-cap-save">
                      Save
                    </Button>
                  </div>
                </Field>
              </form>
            )}
            <p className="sp-note" data-testid="router-spend">
              {router && router.costUsd > 0
                ? `The router spent ${money(router.costUsd)} this month deciding where messages go.`
                : 'The router has cost nothing this month.'}
            </p>
          </div>
        )}
      </Section>
    </div>
  );
}

/** The tokens, by AI and period. */
function Details({ report }: { report: UsageReport }) {
  const [period, setPeriod] = useState<UsagePeriod['key']>('today');
  const p = report.periods.find((x) => x.key === period)!;
  // Money too, but known to be an estimate, or not known at all: not in the sum.
  const leftOut = [
    ...(p.rows.some((r) => r.provider === 'images' && r.costUsd > 0) ? ['Gemini pictures'] : []),
    ...(p.rows.some((r) => r.provider === 'api') ? ['keys from other companies'] : []),
  ];
  const cells = (r: { messages: number; inputTokens: number; cachedTokens?: number; outputTokens: number }) => (
    <>
      <td className="num">{num(r.messages)}</td>
      <td className="num">{num(r.inputTokens)}</td>
      <td className="num">{num(r.cachedTokens ?? 0)}</td>
      <td className="num">{num(r.outputTokens)}</td>
    </>
  );
  return (
    <div className="sp-stack">
      <Segments
        label="Period"
        value={period}
        onChange={(k) => setPeriod(k)}
        options={report.periods.map(
          (x): SegmentOption<UsagePeriod['key']> => ({
            value: x.key,
            label: PERIOD_WORDS[x.key],
            testId: `usage-period-${x.key}`,
          }),
        )}
      />
      <Card className="sp-wide" tabIndex={0} role="region" aria-label="Usage by AI">
        <table className="usage-table" data-testid="usage-table">
          <caption className="visually-hidden">Usage by AI, {PERIOD_WORDS[period].toLowerCase()}</caption>
          <thead>
            <tr>
              <th scope="col">AI</th>
              <th scope="col" className="num">
                Answers
              </th>
              <th scope="col" className="num">
                New text read
              </th>
              <th scope="col" className="num">
                Read again
              </th>
              <th scope="col" className="num">
                Written
              </th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            <tr className="total-row" data-testid="usage-total">
              <th scope="row">All of them</th>
              {cells(p.total)}
              <td>
                {money(p.total.spentUsd)} charged
                {leftOut.length > 0 && <span className="cell-note">without {leftOut.join(' and ')}</span>}
              </td>
            </tr>
            {p.rows.map((r) => (
              <tr key={r.provider} data-testid={`usage-row-${r.provider}`}>
                <th scope="row">{rowName(r)}</th>
                {cells(r)}
                <td>
                  <CostCell r={r} />
                </td>
              </tr>
            ))}
            {p.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  Nothing yet in this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      <p className="sp-note">
        All in tokens, the pieces of words an AI counts in. A chat reads its earlier messages again on every turn; that
        is kept apart, and plans and prices count it at about a tenth.
      </p>
    </div>
  );
}
