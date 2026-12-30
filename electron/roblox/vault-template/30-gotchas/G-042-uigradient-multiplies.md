---
id: G-042
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'UIGradient multiplies colors: use a white fill and put colors in the gradient.'
when_to_use: 'Buttons, bars and panels with gradients.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-042 UIGradient multiplies the fill

**Gotcha.** UIGradient multiplies the object's color, so a yellow fill under an orange gradient turns orange-brown.

## Do this instead

Set the fill to white and put the real colors in the gradient.

## Traps

- Matching a design mockup by eye without knowing this.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Gradient fills use a white base color.

## Sources

- UIGradient, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/UIGradient

Back to [the index](_30-gotchas-moc.md).
