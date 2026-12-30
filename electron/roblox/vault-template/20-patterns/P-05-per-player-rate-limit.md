---
id: P-05
type: pattern-card
domain: security
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'A token bucket per player and remote: a few quick calls are fine, a flood is dropped and counted. Pure and tested.'
when_to_use: 'Adding any RemoteEvent or RemoteFunction a client can fire: buying, attacking, collecting, chatting to the server.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-05 A per-player rate limit for every remote

**Pattern.** Each remote gets a bucket per player: it holds a few tokens, refills at a steady rate, and every call spends one. An empty bucket drops the call. Dropped calls are counted so a cheat shows up in the logs.

## Code

The pure limiter (it takes the clock as an argument, so the test can control time; this block runs in the check):

```luau run
--!strict
export type Limiter = {
	allow: (key: number, now: number) -> boolean,
	forget: (key: number) -> (),
	dropped: () -> number,
}

local function newLimiter(burst: number, perSecond: number): Limiter
	local buckets: { [number]: { tokens: number, at: number } } = {}
	local droppedCount = 0
	return {
		allow = function(key: number, now: number): boolean
			local b = buckets[key]
			if not b then
				b = { tokens = burst, at = now }
				buckets[key] = b
			end
			b.tokens = math.min(burst, b.tokens + (now - b.at) * perSecond)
			b.at = now
			if b.tokens >= 1 then
				b.tokens -= 1
				return true
			end
			droppedCount += 1
			return false
		end,
		forget = function(key: number)
			buckets[key] = nil
		end,
		dropped = function(): number
			return droppedCount
		end,
	}
end

-- Tests: 3 at once is fine, the 4th is dropped, a second later one more is allowed.
local limit = newLimiter(3, 1)
for i = 1, 3 do
	assert(limit.allow(1, 0), `call {i} of the burst`)
end
assert(not limit.allow(1, 0), "fourth dropped")
assert(limit.allow(2, 0), "other players have their own bucket")
assert(limit.allow(1, 1), "refills over time")
assert(limit.dropped() == 1, "drops are counted")
print("rate limit ok")
```

On the server, one limiter per remote, keyed by `player.UserId`, with `os.clock()` as the clock; forget the player on `PlayerRemoving`:

```luau
--!strict
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local newLimiter =
	require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("RateLimit")) :: any
local buy = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("Buy") :: RemoteEvent
local limit = newLimiter(3, 2)

buy.OnServerEvent:Connect(function(player: Player, itemId: unknown)
	if not limit.allow(player.UserId, os.clock()) then
		return
	end
	if type(itemId) ~= "string" or #itemId > 40 then
		return
	end
	-- validated: hand on to the shop logic
end)

Players.PlayerRemoving:Connect(function(player: Player)
	limit.forget(player.UserId)
end)
```

## Traps

- One shared limiter for all players lets one cheater lock everyone out: key by UserId.
- Kicking on the first dropped call punishes lag spikes. Drop and count; act only on a sustained pattern.
- Forgetting buckets on leave grows a table for the whole server life.
- The limit is not the validation: check the arguments too (P-06 covers remotes).

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every client-fired remote passes a limiter before any work.
- [ ] Buckets are keyed by UserId and cleared on PlayerRemoving.

## Sources

- Security tactics and cheat mitigation, Roblox Creator Docs: https://create.roblox.com/docs/scripting/security/security-tactics
- Remote events and callbacks, Roblox Creator Docs: https://create.roblox.com/docs/scripting/events/remote

Back to [the index](_20-patterns-moc.md).
