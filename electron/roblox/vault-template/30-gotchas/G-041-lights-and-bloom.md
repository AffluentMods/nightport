---
id: G-041
type: gotcha-card
domain: lighting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Few short-range lights, no lights at camera cuts, and bloom low but not zero.'
when_to_use: 'Lighting a lobby, a room or a reveal stage.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-041 Light pops and Neon without bloom

**Gotcha.** Many local lights plus bloom white the screen out, and a light near a camera cut pops; Bloom Intensity 0 makes Neon flat.

## Do this instead

Keep local lights few and short range (24 studs or less), avoid lights at camera cut points, and leave bloom on at a low intensity instead of zero.

## Traps

- Rooms lit by many lamps look fine on PC and blow out on phones.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No more than a handful of local lights per view.

## Sources

- Lighting, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Lighting
- BloomEffect, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/BloomEffect

Back to [the index](_30-gotchas-moc.md).
