---
id: G-008
type: gotcha-card
domain: input
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'New controls use the Input Action System; ContextActionService binding is planned for deprecation.'
when_to_use: 'Adding or reworking gameplay controls.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-008 ContextActionService is on the way out

**Gotcha.** ContextActionService:BindAction and related methods are not recommended for new work and are planned for deprecation.

## Do this instead

Use the Input Action System (P-16): InputContext, InputAction, InputBinding.

## Traps

- Mixing both systems for the same key makes priority hard to reason about.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] New controls use the Input Action System.

## Sources

- ContextActionService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ContextActionService
- Input Action System, Roblox Creator Docs: https://create.roblox.com/docs/input/input-action-system

Back to [the index](_30-gotchas-moc.md).
