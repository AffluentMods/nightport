---
id: G-033
type: gotcha-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'ViewportFrames in a Workspace BillboardGui do not draw: mount it in PlayerGui with an Adornee.'
when_to_use: 'Name tags, pet icons, item previews above parts.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-033 ViewportFrames do not draw in world GUIs

**Gotcha.** A ViewportFrame inside a BillboardGui or SurfaceGui parented to Workspace does not render.

## Do this instead

Put the BillboardGui or SurfaceGui in PlayerGui and set its Adornee to the part; or show a real model on a small stage instead.

```luau
--!strict
local Players = game:GetService("Players")
local function billboard(part: BasePart): BillboardGui
	local gui = Instance.new("BillboardGui")
	gui.Adornee = part
	gui.Size = UDim2.fromOffset(120, 120)
	gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
	local view = Instance.new("ViewportFrame")
	view.Size = UDim2.fromScale(1, 1)
	view.Parent = gui
	return gui
end
return billboard
```

## Traps

- Keep live ViewportFrames to about 24 at once on phones.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] World GUIs with ViewportFrames live in PlayerGui with an Adornee.

## Sources

- ViewportFrame, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ViewportFrame
- BillboardGui, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/BillboardGui

Back to [the index](_30-gotchas-moc.md).
