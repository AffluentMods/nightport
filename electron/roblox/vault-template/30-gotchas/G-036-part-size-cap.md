---
id: G-036
type: gotcha-card
domain: world
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Part size caps at 2,048 studs: build long roads and floors in segments.'
when_to_use: 'Runners, long maps, big floors.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-036 Parts stop at 2,048 studs

**Gotcha.** A part's size on any axis is capped at 2,048 studs; longer floors and roads are cut.

## Do this instead

Build long courses from segments and stream them (P-15).

## Traps

- A cut floor leaves players falling at the far end with no error.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No part over 2,048 studs on an axis.

## Sources

- BasePart.Size, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/BasePart

Back to [the index](_30-gotchas-moc.md).
