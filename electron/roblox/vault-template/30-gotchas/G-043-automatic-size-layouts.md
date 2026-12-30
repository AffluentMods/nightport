---
id: G-043
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Auto-canvas lists must top-align, AutomaticSize children need Offset, CanvasPosition is in px.'
when_to_use: 'Scrolling lists, shops, inventories.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-043 Three layout rules that look fine in preview

**Gotcha.** A Center or Bottom aligned list in a ScrollingFrame with an automatic canvas pushes overflow out of reach; Scale-sized children of an AutomaticSize parent collapse; CanvasPosition is in screen pixels, not offsets.

## Do this instead

Top-align lists in auto-canvas scroll frames, size children of AutomaticSize parents with Offset, and convert CanvasPosition by the UIScale in effect.

## Traps

- These only break on some screen sizes: test at phone and 1920 wide.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] A UI lint checks these three rules.

## Sources

- ScrollingFrame, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ScrollingFrame
- Automatic sizing, Roblox Creator Docs: https://create.roblox.com/docs/ui/size-modifiers

Back to [the index](_30-gotchas-moc.md).
