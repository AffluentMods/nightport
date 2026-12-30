---
id: P-15
type: pattern-card
domain: performance
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'With StreamingEnabled, parts may not exist on the client yet: wait with a timeout, mark must-have models Persistent, prefetch before moving.'
when_to_use: 'Writing any LocalScript that touches Workspace, or moving a player somewhere new.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-15 Client code that works with streaming on

**Pattern.** Assume nothing in Workspace exists on the client. Find things with WaitForChild and a timeout (or FindFirstChild and a nil check), mark the few models every client must always have as Persistent, and on the server call RequestStreamAroundAsync before moving a character far.

## Code

Client:

```luau
--!strict
local Workspace = game:GetService("Workspace")

-- Never index a Workspace path directly: any missing link throws.
local map = Workspace:WaitForChild("Map", 10)
if not map then
	warn("Map did not stream in")
	return
end
local shop = map:WaitForChild("Shop", 10)
print(shop)
```

Server, before a teleport within the place:

```luau
--!strict
local function moveTo(player: Player, target: CFrame)
	local character = player.Character
	if not character then
		return
	end
	pcall(player.RequestStreamAroundAsync, player, target.Position, 5)
	character:PivotTo(target)
end

return moveTo
```

## Model streaming modes

`Model.ModelStreamingMode`: Atomic (the model and all its parts arrive and leave together), Persistent (sent soon after join, never streamed out; wait for `Workspace.PersistentLoaded`), PersistentPerPlayer (Persistent for players added with `Model:AddPersistentPlayer`), Nonatomic, Default. Use Persistent only for small things every client always needs: it costs memory on every phone.

Distant scenery can stay visible after it streams out with SLIM (`Model.LevelOfDetail = Enum.ModelLevelOfDetail.SLIM`), for static models in a published place; it replaces StreamingMesh.

## Traps

- WaitForChild with no timeout yields forever if the part never streams in.
- GetChildren and spatial queries on the client see only what is streamed in.
- On CharacterAdded the character's parts may not be there yet: wait for them.
- ChildAdded and CollectionService signals fire again when things stream back in: guard one-shot effects.
- Testing only with a huge radius: test with StreamingTargetRadius at its minimum, 64.

## Limits

- Streaming covers Workspace only; ReplicatedStorage is always fully replicated.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No LocalScript indexes Workspace paths directly.
- [ ] Every WaitForChild in client code has a timeout.
- [ ] Persistent is used only for small, always-needed models.

## Sources

- Instance streaming, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming
- Streaming techniques, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming/techniques
- SLIM, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming/slim

Back to [the index](_20-patterns-moc.md).
