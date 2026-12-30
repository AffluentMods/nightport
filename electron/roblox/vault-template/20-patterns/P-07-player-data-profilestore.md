---
id: P-07
type: pattern-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Load each player with ProfileStore (session locked, autosaved, reconciled), keyed User_{UserId}; kick on a failed load.'
when_to_use: 'Saving anything per player: currency, inventory, settings, progress, purchase history.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-07 Player data with ProfileStore

**Pattern.** One ProfileStore for player data, keys built as User\_{UserId}. On join start a session (cancelled if the player leaves first), add the UserId for erasure requests, reconcile against the template, and kick if it fails. On leave end the session. ProfileStore saves on its own and on shutdown.

## Why ProfileStore

DataStores alone let two servers write the same player at once (a fast rejoin), which duplicates or loses items. ProfileStore by loleris (Apache-2.0, the successor to ProfileService) adds a session lock, autosave (every 300 seconds by default) and shutdown saving. Get it from Wally (`lm-loleris/profilestore`) or the Creator Store, and keep it in ServerScriptService or ServerStorage.

## Code

```luau
--!strict
local Players = game:GetService("Players")
local ServerScriptService = game:GetService("ServerScriptService")

local ProfileStore = require(ServerScriptService:WaitForChild("ProfileStore")) :: any

local TEMPLATE = {
	Coins = 0,
	Level = 1,
	Inventory = {} :: { string },
	Purchases = {} :: { string }, -- PurchaseIds already granted (P-09)
}
export type Data = typeof(TEMPLATE)

local store = ProfileStore.New("PlayerStore", TEMPLATE)
local profiles: { [Player]: any } = {}

local function onJoin(player: Player)
	-- A static key with the UserId lets Roblox's automated erasure (RTBF) templates find it.
	local profile = store:StartSessionAsync(`User_${player.UserId}`, {
		Cancel = function()
			return player.Parent ~= Players
		end,
	})
	if profile == nil then
		player:Kick("Your data could not load. Please rejoin.")
		return
	end
	profile:AddUserId(player.UserId)
	profile:Reconcile() -- fills in fields added to TEMPLATE since the last save
	profile.OnSessionEnd:Connect(function()
		profiles[player] = nil
		player:Kick("Your data was opened in another server. Please rejoin.")
	end)
	if player.Parent == Players then
		profiles[player] = profile
	else
		profile:EndSession()
	end
end

for _, player in Players:GetPlayers() do
	task.spawn(onJoin, player)
end
Players.PlayerAdded:Connect(onJoin)

Players.PlayerRemoving:Connect(function(player: Player)
	local profile = profiles[player]
	if profile then
		profile:EndSession()
	end
end)

-- Other server modules read and change data only through here.
return function(player: Player): Data?
	local profile = profiles[player]
	return if profile then profile.Data :: Data else nil
end
```

Change data in place (`data.Coins += 10`); ProfileStore saves it. Mirror what the HUD needs into attributes or leaderstats for the client; never let the client write data.

## Traps

- Saving with SetAsync on PlayerRemoving as well as ProfileStore: two writers fight over the key. Use one or the other.
- Keys built from names or random ids cannot be found by erasure templates: User\_{UserId} with the literal UserId.
- Changing the shape of TEMPLATE without Reconcile leaves old players missing fields (nil errors).
- Reading data before the profile is loaded: everything that needs data waits for it or treats nil as not loaded yet.
- Steal (a StartSessionAsync option) is for debugging only: it breaks the session lock.

## Limits

- A DataStore value is at most 4,194,304 characters (JSON); a profile near that size needs splitting.
- Erasure templates must be set up in the Creator Dashboard (Data stores manager, RTBF Deletion) with the token {UserId}; ids stored only inside values are not covered.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] One ProfileStore, keys User\_{UserId}, AddUserId called on load.
- [ ] Load failure kicks with a clear message; OnSessionEnd kicks too.
- [ ] Players already in the server are loaded as well as new joins.
- [ ] An erasure template for the key pattern is set in the Creator Dashboard.

## Sources

- ProfileStore API (loleris): https://madstudioroblox.github.io/ProfileStore/api/
- ProfileStore tutorial: https://madstudioroblox.github.io/ProfileStore/tutorial/
- Right to be forgotten for data stores, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores/right-to-be-forgotten
- Data store error codes and limits, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits

Back to [the index](_20-patterns-moc.md).
