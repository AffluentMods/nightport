---
id: P-02
type: pattern-card
domain: architecture
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Use task.wait, task.spawn, task.defer and task.delay, never wait or spawn; keep every connection in a cleaner and disconnect it.'
when_to_use: 'Writing any loop, timer or event handler, or anything that lives for a round, a character or a player session.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-02 The task library and cleaning up after yourself

**Pattern.** Time and threads go through the task library. Everything that must stop when a round, a character or a player ends (connections, instances, callbacks) goes into one cleaner, and the cleaner runs once at the end.

## Code

A small cleaner, enough for most games:

```luau
--!strict
export type Item = RBXScriptConnection | Instance | () -> ()

local Cleaner = {}

function Cleaner.new()
	local items: { Item } = {}
	local cleaner = {}

	function cleaner.add<T>(item: T & Item): T
		table.insert(items, item)
		return item
	end

	function cleaner.clean()
		for i = #items, 1, -1 do
			local item = items[i]
			items[i] = nil
			if typeof(item) == "RBXScriptConnection" then
				item:Disconnect()
			elseif typeof(item) == "Instance" then
				item:Destroy()
			elseif type(item) == "function" then
				item()
			end
		end
	end

	return cleaner
end

return Cleaner
```

Using it for one round:

```luau
--!strict
local Players = game:GetService("Players")

local function runRound(cleaner: { add: (any) -> any, clean: () -> () }, length: number)
	cleaner.add(Players.PlayerRemoving:Connect(function(player: Player)
		print("left mid round", player.UserId)
	end))
	local deadline = os.clock() + length
	while os.clock() < deadline do
		task.wait(1)
	end
	cleaner.clean()
end

return runRound
```

| Old           | Use instead                                                             |
| ------------- | ----------------------------------------------------------------------- |
| `wait(n)`     | `task.wait(n)`                                                          |
| `spawn(f)`    | `task.spawn(f)` (now) or `task.defer(f)` (after this step)              |
| `delay(n, f)` | `task.delay(n, f)` (keep the returned thread to `task.cancel` it)       |
| `tick()`      | `os.clock()` for timing, `workspace:GetServerTimeNow()` for shared time |

## Traps

- A connection to a player or character signal outlives the round unless something disconnects it: memory and duplicate handlers grow every round.
- task.delay keeps running after the thing it was for is gone. Keep its thread and task.cancel it in the cleaner.
- Destroying an Instance disconnects its own signals, but not connections it made to other objects.
- A while true loop with no task.wait freezes the server.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No wait(, spawn(, delay( or tick( in the game's code (selene flags them).
- [ ] Every system that lives for a round, character or session cleans up in one place.

## Sources

- task library, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/libraries/task
- RBXScriptConnection, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/datatypes/RBXScriptConnection

Back to [the index](_20-patterns-moc.md).
