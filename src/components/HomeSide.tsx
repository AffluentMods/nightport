// Home's right column: workspace pulse (today's tokens and weekly plan windows; the 5-hour
// session limit already lives in the bottom status bar and Recording mode lives in the title bar)
// plus Android chat tools when ADB is present.
import { useEffect, useState } from 'react';
import type { AndroidStatus, UsageSummary } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { hasDesktopBridge } from '../public-ui/profilesStore';

const WINDOW_NAMES: Record<string, string> = { five_hour: 'Session (5 hours)', seven_day: 'Weekly' };

export function HomeSide({
  usage,
  todayTokens = null,
  onOpenUsage,
  onError,
}: {
  usage: UsageSummary | null;
  todayTokens?: number | null;
  onOpenUsage?(): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [android, setAndroid] = useState<AndroidStatus | null>(null);
  useEffect(() => {
    if (!hasDesktopBridge()) return;
    let live = true;
    // Only whether the tools are there: asking for the phones would start adb's own server, which stays
    // running after Nightport closes.
    void unwrap(api.android.status())
      .then((s) => live && setAndroid(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  // The 5-hour session window is already shown in the bottom status bar: keep weekly and per-model
  // windows here so Home does not repeat the same bar twice.
  const allWindows = usage?.plan?.available ? usage.plan.windows : [];
  const windows = allWindows.filter((w) => w.id !== 'five_hour');

  return (
    <aside className="hm-side" aria-label="Workspace pulse and limits">
      {android?.adbFound && (
        <section className="hm-side-card" data-testid="home-toggles">
          <h2>Device bridge</h2>
          <label className="hm-toggle">
            <span className="hm-toggle-text">
              <strong>Android chat tools</strong>
              <span>Chats can see and drive the device</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={android.bridgeEnabled}
              onChange={(e) =>
                void unwrap(api.android.setBridgeEnabled({ enabled: e.target.checked }))
                  .then(setAndroid)
                  .catch(fail)
              }
              data-testid="home-toggle-android"
            />
          </label>
        </section>
      )}

      <section className="hm-side-card" data-testid="home-usage">
        <h2>Workspace pulse</h2>
        {todayTokens !== null && (
          <div className="hm-pulse-row">
            <span>Today&apos;s tokens</span>
            <strong data-testid="home-tokens">
              {todayTokens.toLocaleString()} {todayTokens === 1 ? 'token' : 'tokens'} today
            </strong>
          </div>
        )}
        {windows.length === 0
          ? allWindows.length === 0 && (
              <p className="hm-side-empty">No plan reading yet. It shows here after a Claude chat answers.</p>
            )
          : windows.map((w) => {
              const pct = Math.max(0, Math.min(100, Math.round(w.usedPercent)));
              return (
                <div key={w.id} className="hm-meter">
                  <div className="hm-meter-row">
                    <span>
                      {WINDOW_NAMES[w.id] ?? w.label}
                      {WINDOW_NAMES[w.id] && (
                        <span className="hm-meter-who">, {usage?.account ? rec.name(usage.account) : 'Claude'}</span>
                      )}
                    </span>
                    <strong>{pct}%</strong>
                  </div>
                  <div
                    className={`hm-meter-bar${pct >= 95 ? ' is-danger' : pct >= 80 ? ' is-warn' : ''}`}
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-label={`${WINDOW_NAMES[w.id] ?? w.label}: ${pct}% used`}
                  >
                    <span style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
        {onOpenUsage && (
          <button type="button" className="hm-link" onClick={onOpenUsage} data-testid="home-usage-open">
            Open Account and Usage
          </button>
        )}
      </section>
    </aside>
  );
}
