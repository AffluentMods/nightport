---
id: G-040
type: gotcha-card
domain: camera
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'After a character swap set CameraSubject again; scripted cameras set Focus too.'
when_to_use: 'Custom characters, cutscenes, kitchen or vehicle cameras.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-040 The camera loses its subject when the character changes

**Gotcha.** After replacing or rebuilding a character, the camera keeps the old subject; with a scripted camera, Camera.Focus must follow it too, or streaming and lighting work around the wrong place.

## Do this instead

Set CameraSubject to the new humanoid (every frame while scripted), and set Camera.Focus with the CFrame.

```luau
--!strict
local camera = workspace.CurrentCamera
local function follow(humanoid: Humanoid, at: CFrame)
	camera.CameraSubject = humanoid
	camera.CFrame = at
	camera.Focus = at
end
return follow
```

## Traps

- The camera popper pulls the camera in through thin walls: test small rooms.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Scripted cameras set both CFrame and Focus.

## Sources

- Camera, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Camera

Back to [the index](_30-gotchas-moc.md).
