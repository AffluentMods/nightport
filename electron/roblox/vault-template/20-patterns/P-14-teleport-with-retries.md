---
id: P-14
type: pattern-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'TeleportAsync from the server with TeleportOptions, pcall and retries, TeleportInitFailed handled; ReserveServer is retired.'
when_to_use: 'Moving players between places: lobby to match, hub to minigame, party to a private round.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-14 Teleports that retry, and parties that stay together

**Pattern.** Teleport only from the server with TeleportService:TeleportAsync. For a private match, set TeleportOptions.ReservedServerId to a fresh GUID (one routing field per teleport). Wrap the call in retries, and retry again from TeleportInitFailed, which can fire after the call itself succeeded.

## Code

```luau
--!strict
local HttpService = game:GetService("HttpService")
local TeleportService = game:GetService("TeleportService")

local ATTEMPTS, RETRY_DELAY, FLOOD_DELAY = 5, 1, 15

local function teleport(placeId: number, players: { Player }, options: TeleportOptions?): boolean
	for attempt = 1, ATTEMPTS do
		local ok, err =
			pcall(TeleportService.TeleportAsync, TeleportService, placeId, players, options)
		if ok then
			return true
		end
		warn(`Teleport attempt {attempt} failed: {err}`)
		task.wait(RETRY_DELAY)
	end
	return false
end

-- A private match: everyone in the list lands in the same new server.
local function toPrivateMatch(placeId: number, players: { Player }): boolean
	local options = Instance.new("TeleportOptions")
	-- ReservedServerId is newer than older bundled Luau type definitions (September 2026), hence the cast.
	local newer: any = options
	newer.ReservedServerId = HttpService:GenerateGUID(false)
	return teleport(placeId, players, options)
end

TeleportService.TeleportInitFailed:Connect(
	function(
		player: Player,
		result: Enum.TeleportResult,
		message: string,
		placeId: number,
		options: TeleportOptions
	)
		warn(`Teleport of {player.UserId} failed: {result.Name} {message}`)
		task.wait(if result == Enum.TeleportResult.Flooded then FLOOD_DELAY else RETRY_DELAY)
		teleport(placeId, { player }, options)
	end
)

return { teleport = teleport, toPrivateMatch = toPrivateMatch }
```

## Parties

`player.PartyId` is the player's party ("" for none). `SocialService:GetPlayersByPartyId(id)` lists party members in this server; `GetPartyAsync(id)` lists them across servers. Teleport a whole party in one TeleportAsync call with one ReservedServerId. TeleportPartyAsync is deprecated.

## Traps

- TeleportService:ReserveServer and TeleportOptions.ShouldReserveServer are retired: use ReservedServerId with a GUID.
- Setting two routing fields (ReservedServerId and ServerInstanceId) on one TeleportOptions errors.
- Teleport data is visible to the client and unencrypted, and the client copy can be spoofed: never put rewards or secrets in it.
- Retrying without a cap or a flood delay makes it worse when Roblox is flooded.

## Limits

- In Studio only TeleportAsync works, only within the same experience, and VIP server teleports fail in Team Test.
- TeleportOptions.ReservedServerId is in the current docs but newer than the bundled type definitions, so the code casts to set it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] All teleports go through one server function with capped retries.
- [ ] TeleportInitFailed is handled.
- [ ] Nothing sensitive is in teleport data.

## Sources

- Teleport between places, Roblox Creator Docs: https://create.roblox.com/docs/projects/teleport
- TeleportOptions, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TeleportOptions
- SocialService (parties), Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/SocialService

Back to [the index](_20-patterns-moc.md).
