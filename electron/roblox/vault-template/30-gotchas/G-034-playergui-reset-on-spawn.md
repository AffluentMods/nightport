---
id: G-034
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'UI in PlayerGui resets on respawn unless ResetOnSpawn is false.'
when_to_use: 'Building HUDs, shops and menus.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-034 UI in PlayerGui is wiped on respawn

**Gotcha.** ScreenGuis with ResetOnSpawn true, and loose Folders in PlayerGui, are destroyed when the character respawns.

## Do this instead

Set ResetOnSpawn = false on lasting UI and keep it in a ScreenGui, not a Folder.

```luau
--!strict
local gui = Instance.new("ScreenGui")
gui.ResetOnSpawn = false
print(gui.ResetOnSpawn)
```

## Traps

- References held to destroyed UI fail silently after the first death.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Lasting UI has ResetOnSpawn false.

## Sources

- ScreenGui, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ScreenGui

Back to [the index](_30-gotchas-moc.md).
