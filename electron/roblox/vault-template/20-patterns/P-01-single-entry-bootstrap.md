---
id: P-01
type: pattern-card
domain: architecture
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'One Script per side loads every ModuleScript in name order: Init all, then Start all. No framework, no hidden order.'
when_to_use: 'Starting a game, adding a system (shop, rounds, data), or untangling scripts that run in random order.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-01 One server script, one client script

**Pattern.** The server has exactly one Script and the client exactly one LocalScript. Each requires every ModuleScript in its Services folder, sorted by name, calls Init on all of them (wiring, no yielding), then Start on each in its own thread.

## Why

Many Scripts run in an order nobody controls, and two systems that need each other race. One entry point per side makes the order explicit, and plain ModuleScripts need no framework (Knit and similar are unmaintained; a team that knows Luau does not need them).

## Code

The server entry point, `src/server/init.server.luau` (Rojo maps it to `ServerScriptService.Server`). The client one is the same with `StarterPlayerScripts` and a `Controllers` folder.

```luau
--!strict
local ServerScriptService = game:GetService("ServerScriptService")

type Service = {
	Init: ((Service) -> ())?,
	Start: ((Service) -> ())?,
}

local folder = ServerScriptService:WaitForChild("Server"):WaitForChild("Services")

-- GetChildren has no guaranteed order: sort so every server starts the same way.
local modules: { ModuleScript } = {}
for _, child in folder:GetChildren() do
	if child:IsA("ModuleScript") then
		table.insert(modules, child)
	end
end
table.sort(modules, function(a, b)
	return a.Name < b.Name
end)

local services: { [string]: Service } = {}
for _, module in modules do
	services[module.Name] = (require :: any)(module) :: Service
end

-- Init: connect events and read config. Must not yield.
for _, module in modules do
	local service = services[module.Name]
	if service.Init then
		service.Init(service)
	end
end

-- Start: may yield (load data, start loops). One thread each, so one slow service holds up no other.
for _, module in modules do
	local service = services[module.Name]
	if service.Start then
		task.spawn(service.Start, service)
	end
end
```

A service module:

```luau
--!strict
local Players = game:GetService("Players")

local RoundService = {}

function RoundService.Init(_self: typeof(RoundService))
	Players.PlayerAdded:Connect(function(player: Player)
		print("joined", player.UserId)
	end)
end

function RoundService.Start(_self: typeof(RoundService))
	-- loops and anything that waits go here
end

return RoundService
```

## Traps

- Yielding inside Init (WaitForChild on a slow part, a DataStore call) stalls every service after it. Yield only in Start.
- Players who joined before PlayerAdded was connected are missed: in Start, loop over Players:GetPlayers() once as well.
- Two services requiring each other at the top of the file make a require cycle. Pass what one needs in Start, or move the shared part to a third module.
- Name prefixes ("10-Data", "20-Shop") are the order. Renaming a module changes when it starts.

## Limits

- A require that errors stops the whole entry script. Keep modules free of side effects at load time.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Exactly one Script under ServerScriptService and one LocalScript under StarterPlayerScripts.
- [ ] No service yields in Init.
- [ ] Existing players are handled as well as PlayerAdded.

## Sources

- ModuleScript, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/ModuleScript
- Script lifecycle and run context, Roblox Creator Docs: https://create.roblox.com/docs/scripting/locations
- task library, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/libraries/task

Back to [the index](_20-patterns-moc.md).
