---
id: P-25
type: pattern-card
domain: patterns
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Instrument onboarding funnels, economy sinks/sources, and clean thumbnail or pricing A/B tests with Roblox AnalyticsService.'
when_to_use: 'Preparing any game for soft-launch, optimizing FTUE drop-off, or diagnosing monetization and retention.'
tags:
  - playbook/roblox
  - patterns/luau
  - analytics
---

# P-25 Analytics funnel and A/B testing

**Pattern.** Instrument 5 to 8 crisp onboarding steps with `AnalyticsService:LogOnboardingFunnelStepEvent` and track every currency faucet/sink with `LogEconomyEvent` before buying a single ad or sponsor click. Never guess where players quit.

## Recommended onboarding funnel steps

1. `1 - Spawned` (character loaded into hub/arena)
2. `2 - FirstAction` (first roll, pickup, chop, or jump within 15 s)
3. `3 - FirstReward` (first coin/loot earned)
4. `4 - FirstUpgrade` (first shop/dropper/stat upgrade bought)
5. `5 - FirstRoundComplete` (finished first round, wave, or stage)
6. `6 - SecondRoundStarted` (core loop confirmed)

## Economy & A/B testing discipline

- **Economy events:** Log `Enum.AnalyticsEconomyFlowType.Source` and `.Sink` with consistent `itemSku` names so Creator Hub immediately reveals inflation (faucets >> sinks) or starvation.
- **Test one variable at a time:** When testing thumbnails (`R-11.02`) or Starter Pack prices (`R-09.02`), hold the rest of the experience constant for at least 48 to 72 hours (or >= 1,000 impressions per variant) before calling a winner.
- **Guard calls:** Wrap `AnalyticsService` calls in `pcall` and skip noisy per-frame events; batch or fire only on state transitions.

```luau
--!strict
local function funnelCompletion(started: number, finished: number): number
	return if started > 0 then finished / started else 0
end

return funnelCompletion
```

## Traps

- Logging 40 granular micro-steps in the onboarding funnel and burying the actual 50% cliff.
- Changing thumbnail, title, and spawn layout on the same afternoon so you have no idea which change helped or hurt the thumbnail's QPTR or the first-play bounce.

## Limits

- `AnalyticsService` has per-minute rate limits; never log inside `Heartbeat` or on every single coin pickup in a fast dropper (aggregate per-batch or per-round).
- Not yet run in Roblox Studio (`studio_verified: no`): static/doc-checked only; test in an isolated throwaway place first.

## Review checklist

- [ ] Onboarding funnel logs 5 to 8 clear steps from spawn to second round.
- [ ] Currency sources and sinks are logged with `LogEconomyEvent`.
- [ ] No analytics call runs inside a tight loop or per-frame callback.

## Sources

- Roblox Creator Hub, AnalyticsService: https://create.roblox.com/docs/reference/engine/classes/AnalyticsService

Back to [the index](_20-patterns-moc.md).
