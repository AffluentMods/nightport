---
id: P-12
type: pattern-card
domain: security
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Check type, range, finiteness, length and ownership of every client argument; never InvokeClient; mind what tables lose.'
when_to_use: 'Writing any OnServerEvent or OnServerInvoke handler.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-12 Validate every remote argument on the server

**Pattern.** Treat every remote argument as forged. Check its type with typeof, numbers for being finite and in range, strings by utf8 length, Instances by class and location, and the player's right to the action. Only then act.

## Code

```luau
--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Check = {}

function Check.number(v: unknown, min: number, max: number): number?
	if typeof(v) ~= "number" then
		return nil
	end
	local n = v :: number
	-- NaN fails every comparison, so test finiteness first.
	if n ~= n or n == math.huge or n == -math.huge or n < min or n > max then
		return nil
	end
	return n
end

function Check.text(v: unknown, maxChars: number): string?
	if typeof(v) ~= "string" then
		return nil
	end
	local len = utf8.len(v :: string)
	return if len and len <= maxChars then v :: string else nil
end

-- An Instance argument must be the right class and live where we expect it.
function Check.part(v: unknown, under: Instance): BasePart?
	if typeof(v) ~= "Instance" then
		return nil
	end
	local inst = v :: Instance
	return if inst:IsA("BasePart") and inst:IsDescendantOf(under) then inst :: BasePart else nil
end

local place = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("PlaceBlock") :: RemoteEvent
place.OnServerEvent:Connect(function(player: Player, slot: unknown, rotation: unknown)
	local s = Check.number(slot, 1, 50)
	local r = Check.number(rotation, 0, 270)
	if not s or not r or r % 90 ~= 0 then
		return
	end
	-- then: does this player own slot s, is it free, are they close enough?
	print(player.UserId, s, r)
end)

return Check
```

## What a remote does to arguments

Tables are copied; metatables are lost; functions arrive as nil; non-string keys become strings; mixed numeric and string keys are not supported; nil gaps in arrays should be avoided; Instances the receiver cannot see (server-only, not streamed in) arrive as nil. `UnreliableRemoteEvent` drops payloads over 1,000 bytes and guarantees neither delivery nor order. All remotes of one kind share about 500 calls per second per client.

## Traps

- Type annotations on handler parameters check nothing at runtime: the typeof checks are the validation.
- A range check alone passes NaN through. Test n ~= n first.
- RemoteFunction:InvokeClient lets a client hang the server thread forever (no return) or throw into it: use FireClient.
- Accepting an Instance path or name from the client lets it point at anything: accept an id and look it up on the server.
- Relaying client messages to everyone with FireAllClients without validating them first.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every handler validates every argument before using it.
- [ ] No InvokeClient anywhere.
- [ ] Every handler is rate limited (P-05).

## Sources

- Client-server boundary security, Roblox Creator Docs: https://create.roblox.com/docs/scripting/security/client-server-boundary
- Remote events and callbacks, Roblox Creator Docs: https://create.roblox.com/docs/scripting/events/remote
- UnreliableRemoteEvent, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/UnreliableRemoteEvent

Back to [the index](_20-patterns-moc.md).
