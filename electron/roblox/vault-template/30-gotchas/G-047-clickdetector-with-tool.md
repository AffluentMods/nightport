---
id: G-047
type: gotcha-card
domain: input
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'ClickDetectors do not fire while a Tool is equipped: use ProximityPrompts.'
when_to_use: 'Shops, doors and interactables in games with tools.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-047 ClickDetectors stop while a Tool is equipped

**Gotcha.** With a Tool equipped, clicks go to the Tool and ClickDetectors do not fire.

## Do this instead

Use ProximityPrompts for world interactions, or unequip first.

## Traps

- Shops that only work with empty hands confuse players.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] World interactions use ProximityPrompts.

## Sources

- ClickDetector, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ClickDetector
- ProximityPrompt, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ProximityPrompt

Back to [the index](_30-gotchas-moc.md).
