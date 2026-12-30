---
id: G-031
type: gotcha-card
domain: policy
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Never reward likes or favorites; ask without a reward, and reward the group join modestly.'
when_to_use: 'Any community, social or growth feature.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-031 Never reward likes or favorites

**Gotcha.** Rewarding a like or favorite counts as buying a review; a like goal that rewards the whole server is a grey area.

## Do this instead

Ask for a like or favorite with no reward. Reward joining the community group instead, modestly and never as a requirement (G-032). If the owner keeps a like goal, it is the owner's explicit call, logged in 50-decisions.

## Traps

- Reading like counts through a community proxy is brittle and breaks when rate limits change.
- Giveaway words in the store description draw moderation.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No reward is tied to liking or favoriting.

## Sources

- Community Standards and Terms, Roblox Creator Docs: https://create.roblox.com/docs/production/publishing/publish-experiences-and-places

Back to [the index](_30-gotchas-moc.md).
