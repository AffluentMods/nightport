---
id: G-010
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Connect PlayerAdded and also loop over existing players, or some players never load.'
when_to_use: 'Any join, leave or character setup code.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-010 PlayerAdded misses players already here

**Gotcha.** Players who joined before a script connected PlayerAdded never fire it for that script (common in Studio and after a slow require).

## Do this instead

Connect PlayerAdded and also run the same function for Players:GetPlayers().

```luau
--!strict
local Players = game:GetService("Players")
local function onJoin(player: Player)
	print("ready", player.UserId)
end
Players.PlayerAdded:Connect(onJoin)
for _, player in Players:GetPlayers() do
	task.spawn(onJoin, player)
end
```

## Traps

- The same goes for CharacterAdded: the first character may already exist.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every PlayerAdded and CharacterAdded handler also handles what already exists.

## Sources

- Players, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Players

Back to [the index](_30-gotchas-moc.md).
