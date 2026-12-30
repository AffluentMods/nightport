---
id: G-037
type: gotcha-card
domain: world
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Pooled parts parked under FallenPartsDestroyHeight are destroyed: park them high.'
when_to_use: 'Object pools for crowds, projectiles and pickups.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-037 Parked parts below the kill height are destroyed

**Gotcha.** Parts below Workspace.FallenPartsDestroyHeight are destroyed, including pooled parts parked out of sight.

## Do this instead

Park pooled parts high (for example at y 10,000), anchored, not low.

```luau
--!strict
print(workspace.FallenPartsDestroyHeight)
```

## Traps

- The pool slowly empties and spawns fail later, far from the cause.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Object pools park parts above the map.

## Sources

- Workspace.FallenPartsDestroyHeight, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Workspace

Back to [the index](_30-gotchas-moc.md).
