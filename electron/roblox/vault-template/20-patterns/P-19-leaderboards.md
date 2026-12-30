---
id: P-19
type: pattern-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'A leaderstats folder for the in-server list, and an OrderedDataStore with integer scores keyed by UserId for global and friends boards.'
when_to_use: 'Showing rankings: coins, wins, time, levels, in this server or across all players.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-19 Leaderboards: leaderstats now, OrderedDataStore for all time

**Pattern.** The player list reads a Folder named leaderstats under each player. All-time boards keep one integer score per player in an OrderedDataStore keyed by tostring(UserId), written by the server and read with GetSortedAsync on a slow timer.

## Code

```luau
--!strict
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")

local board = DataStoreService:GetOrderedDataStore("WinsAllTime")

Players.PlayerAdded:Connect(function(player: Player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats" -- exactly this name
	local wins = Instance.new("IntValue")
	wins.Name = "Wins"
	wins.Parent = stats
	stats.Parent = player
end)

local function recordWins(player: Player, wins: number)
	-- Ordered stores hold integers only.
	pcall(board.SetAsync, board, tostring(player.UserId), math.floor(wins))
end

local function topTen(): { { key: string, value: number } }
	local ok, pages = pcall(board.GetSortedAsync, board, false, 10)
	if not ok then
		return {}
	end
	return (pages :: DataStorePages):GetCurrentPage() :: any
end

return { recordWins = recordWins, topTen = topTen }
```

Read the top list every 60 seconds or so, not per player: GetSortedAsync shares the List budget of 5 + 2 per player per minute. Roblox can also show a platform Friends and Global leaderboard from one OrderedDataStore you register in the Creator Hub.

## Traps

- Decimals in an OrderedDataStore: values must be integers. Store tenths as whole numbers (123 for 12.3).
- Writing the board on every coin change: throttled fast. Write on leave and at checkpoints.
- Keys from names: names change, UserIds do not.
- A board updated every frame from GetSortedAsync burns the List budget for the whole server.

## Limits

- Page size is at most 100. Updates can take a few seconds to show; for live cross-server boards use MemoryStore sorted maps.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] leaderstats is created for every player, including those already in the server.
- [ ] Board writes are integers keyed by UserId, written by the server only.
- [ ] The top list refreshes on a timer of a minute or so.

## Sources

- OrderedDataStore, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/OrderedDataStore
- Leaderboards, Roblox Creator Docs: https://create.roblox.com/docs/players/leaderboards

Back to [the index](_20-patterns-moc.md).
