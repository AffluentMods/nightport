---
id: G-048
type: gotcha-card
domain: world
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Invisible walls must reach the ceiling; pads test zones, not height.'
when_to_use: 'Lobbies, queues, arenas with invisible bounds.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-048 Invisible colliders and height-tested pads

**Gotcha.** Short invisible walls let players stand on top of them in mid air; floor pads that test height miss players who jump or crouch, and pads with no way off trap them.

## Do this instead

Run invisible colliders to the ceiling, test pads with a zone query (GetPartBoundsInBox) instead of height, and give every pad a way back.

## Traps

- Players find the top of every short invisible wall.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Invisible walls reach the ceiling.

## Sources

- WorldRoot spatial queries, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/WorldRoot

Back to [the index](_30-gotchas-moc.md).
