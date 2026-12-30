---
id: G-007
type: gotcha-card
domain: input
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Pick UI and prompts by UserInputService.PreferredInput, not TouchEnabled.'
when_to_use: 'Button hints, mobile layouts, gamepad menus.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-007 TouchEnabled does not mean phone

**Gotcha.** TouchEnabled, GamepadEnabled and GetLastInputType guess the player's device badly (touch laptops, gamepads on PC).

## Do this instead

Use UserInputService.PreferredInput and its changed signal (P-16).

```luau
--!strict
local UserInputService = game:GetService("UserInputService")
local function update()
	local touch = UserInputService.PreferredInput == Enum.PreferredInput.Touch
	print("touch layout", touch)
end
update()
UserInputService:GetPropertyChangedSignal("PreferredInput"):Connect(update)
```

## Traps

- Deciding once at join: players switch from keyboard to gamepad mid session.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] UI layout and prompts follow PreferredInput.

## Sources

- UserInputService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/UserInputService

Back to [the index](_30-gotchas-moc.md).
