---
id: G-050
type: gotcha-card
domain: physics
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'ScaleTo on the server takes ownership back: rescale rarely and re-assert ownership.'
when_to_use: 'Growing players in .io and eat-and-grow games.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-050 Scaling a model on the server takes back network ownership

**Gotcha.** Model:ScaleTo on the server rebuilds welds and hands network ownership to the server, which lags a client-driven vehicle or creature.

## Do this instead

Rescale rarely (only past a size threshold) and re-assert the client's network ownership after each weld change.

## Traps

- Growing every level causes a lag spike every level.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Network ownership is re-set after any weld change.

## Sources

- Model:ScaleTo, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Model
- Network ownership, Roblox Creator Docs: https://create.roblox.com/docs/physics/network-ownership

Back to [the index](_30-gotchas-moc.md).
