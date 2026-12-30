---
id: G-032
type: gotcha-card
domain: social
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'IsInGroup is cached per visit: check after the join prompt with a delayed second look.'
when_to_use: 'Group join rewards and member perks.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-032 Group membership is cached per visit

**Gotcha.** Player:IsInGroup is cached for the visit; asking right after the in-game join prompt returns the old answer.

## Do this instead

Ask only after the join prompt resolves, then look again after a short delay on the server; pay once, and record it in saved data.

```luau
--!strict
local GroupService = game:GetService("GroupService")
local GROUP_ID = 0 -- your group
local function promptJoin(player: Player)
	pcall(GroupService.PromptJoinAsync, GroupService, GROUP_ID)
	task.wait(2)
	local ok, member = pcall(player.IsInGroupAsync, player, GROUP_ID)
	print(ok and member)
end
return promptJoin
```

## Traps

- Paying on the client's word: check membership on the server.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] The reward is paid once, on the server, after a second look.

## Sources

- Player.IsInGroup, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Player
- GroupService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/GroupService

Back to [the index](_30-gotchas-moc.md).
