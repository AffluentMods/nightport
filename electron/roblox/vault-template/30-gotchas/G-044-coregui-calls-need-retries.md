---
id: G-044
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'SetCore calls fail early: retry in pcall; avoid reading GetGuiInset at load.'
when_to_use: 'Hiding default UI, setting core features at startup.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-044 CoreGui calls fail at startup

**Gotcha.** StarterGui:SetCore and SetCoreGuiEnabled can error early in a session, and GuiService:GetGuiInset reads zero for a moment at start.

## Do this instead

Wrap SetCore calls in pcall with a few retries, and lay out with ScreenInsets rather than reading the inset at load (P-17).

```luau
--!strict
local StarterGui = game:GetService("StarterGui")
for _ = 1, 10 do
	local ok = pcall(StarterGui.SetCoreGuiEnabled, StarterGui, Enum.CoreGuiType.Backpack, false)
	if ok then
		break
	end
	task.wait(0.5)
end
```

## Traps

- A failed SetCore call silently leaves the default UI on.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] CoreGui changes retry until they succeed.

## Sources

- StarterGui:SetCore, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/StarterGui

Back to [the index](_30-gotchas-moc.md).
