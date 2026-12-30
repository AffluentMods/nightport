---
id: G-039
type: gotcha-card
domain: audio
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'PlayLocalSound bypasses SoundGroup volume: route UI sounds through the group.'
when_to_use: 'UI sounds and volume settings.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-039 PlayLocalSound ignores SoundGroups

**Gotcha.** SoundService:PlayLocalSound plays outside SoundGroup volume, so a music or effects slider does not affect it.

## Do this instead

Play UI sounds through a Sound parented under the group, or move to the Audio API with an AudioFader per group (P-18).

## Traps

- Players turn effects off and still hear clicks.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every sound respects its group's volume setting.

## Sources

- SoundService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/SoundService

Back to [the index](_30-gotchas-moc.md).
