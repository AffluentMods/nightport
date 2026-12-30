---
id: G-035
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'TextSize is clamped at 100: use UIScale for bigger text.'
when_to_use: 'Hero numbers, titles, countdowns.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-035 TextSize stops at 100

**Gotcha.** TextSize above 100 is clamped, so huge numbers and titles stop growing.

## Do this instead

For bigger text, scale the label with UIScale or TextScaled inside a sized frame.

## Traps

- Spec values over 100 look right in a design tool and wrong in Roblox.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No TextSize above 100.

## Sources

- TextLabel, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TextLabel

Back to [the index](_30-gotchas-moc.md).
