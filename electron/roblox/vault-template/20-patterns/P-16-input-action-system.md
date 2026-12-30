---
id: P-16
type: pattern-card
domain: input
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Gameplay controls as InputContext, InputAction and InputBinding with a key, a gamepad button and a touch button each.'
when_to_use: 'Adding any gameplay control (sprint, jump, attack, interact, abilities), or switching controls between modes.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-16 Controls with the Input Action System

**Pattern.** Each mode is an InputContext (Play, Menu, Vehicle); each control is an InputAction under it with three InputBindings: keyboard or mouse, gamepad, and a touch button. Code listens to the action, never to raw keys. Switching mode is enabling one context and disabling another.

## Code

Built in code here so it is complete; in a real game, make the instances in Studio (Window, Input, Input Action Manager) under `ReplicatedStorage.Inputs` and keep only the listening part in code.

```luau
--!strict
local Players = game:GetService("Players")

local player = Players.LocalPlayer

local context = Instance.new("InputContext")
context.Name = "PlayContext"
context.Priority = 2000 -- runs ahead of the default player script contexts
context.Sink = true

local sprint = Instance.new("InputAction")
sprint.Name = "Sprint"
sprint.Type = Enum.InputActionType.Bool
sprint.Parent = context

local key = Instance.new("InputBinding")
key.KeyCode = Enum.KeyCode.LeftShift
key.Parent = sprint
local pad = Instance.new("InputBinding")
pad.KeyCode = Enum.KeyCode.ButtonL3
pad.Parent = sprint

context.Parent = player:WaitForChild("PlayerGui")

local function setSpeed(speed: number)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid.WalkSpeed = speed
	end
end

sprint.Pressed:Connect(function()
	setSpeed(24)
end)
sprint.Released:Connect(function()
	setSpeed(16)
end)
```

For touch, add a third InputBinding whose `UIButton` is the on-screen sprint button. Analog actions (Direction2D for a camera stick) fire StateChanged only when the value changes: read `GetState()` every frame instead.

## Prompts that match the device

`UserInputService.PreferredInput` is KeyboardAndMouse, Gamepad, Touch or MicroGamepad. Switch button hints on `GetPropertyChangedSignal("PreferredInput")`; the styling system has matching selectors (`@PreferredInputTouch`).

## Traps

- ContextActionService:BindAction is planned for deprecation: new controls use the Input Action System.
- Checking TouchEnabled to decide the UI: a laptop with a touch screen is not a phone. Use PreferredInput.
- Forgetting the touch binding: a third of players cannot use the control.
- InputAction:Fire is deprecated; InputBinding:Fire works only on a Scriptable binding.

## Limits

- Speed set on the client is a feel shortcut, not security: under Server Authority (P-20) movement is simulated on the server.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every gameplay control has keyboard, gamepad and touch bindings.
- [ ] Modes switch by enabling contexts, not by rebinding.
- [ ] Button hints follow PreferredInput.

## Sources

- Input Action System, Roblox Creator Docs: https://create.roblox.com/docs/input/input-action-system
- InputAction, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/InputAction
- UserInputService.PreferredInput, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/UserInputService

Back to [the index](_20-patterns-moc.md).
