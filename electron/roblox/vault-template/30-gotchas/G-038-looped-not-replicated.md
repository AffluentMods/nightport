---
id: G-038
type: gotcha-card
domain: animation
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Server-set AnimationTrack.Looped does not replicate: loop in the asset or on the client.'
when_to_use: 'Idle loops, emotes, NPC animations.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-038 AnimationTrack.Looped set on the server does not replicate

**Gotcha.** Setting Looped on an AnimationTrack from the server does not reach clients.

## Do this instead

Set looping in the animation asset, or set Looped on the client that plays it.

## Traps

- Works in a solo Studio test, breaks with real clients.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Looping comes from the asset or the client.

## Sources

- AnimationTrack, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/AnimationTrack

Back to [the index](_30-gotchas-moc.md).
