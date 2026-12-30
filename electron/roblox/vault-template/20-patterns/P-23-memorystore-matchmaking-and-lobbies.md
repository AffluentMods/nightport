---
id: P-23
type: pattern-card
domain: patterns
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Cross-server matchmaking and lobby queueing with MemoryStoreService SortedMaps, TTL expiry, and retry-safe TeleportService.'
when_to_use: 'Building multi-place lobbies, squad matchmaking, ranked queues, or cross-server parties in Tier 2 or Tier 3 games.'
tags:
  - playbook/roblox
  - patterns/luau
  - matchmaking
---

# P-23 MemoryStore matchmaking and lobbies

**Pattern.** Use `MemoryStoreService:GetSortedMap("MatchQueue_v1")` with short TTLs (`60` to `120` s) to pair players across servers without leaking stale entries when a server crashes. Keep the queue key deterministic (`partyId` or `userId`), elect one server to pop a full squad, and teleport everyone together with `TeleportService:TeleportAsync` (`P-14`).

## Key rules

- **Always set a TTL:** Every `SetAsync` / `UpdateAsync` call must pass a short expiration (e.g. `90` seconds) and refresh while the player stays in queue.
- **Party atomic join:** Store the whole squad (`{ leaderId, memberIds, region, mmr }`) as one queue entry so friends never get split across different match servers.
- **Fallback to local fill:** If `MemoryStoreService` throttles or errors, fall back gracefully to in-server elevator/pad matchmaking so players can still play immediately.
- **Private match place:** Pass match config via `TeleportOptions:SetTeleportData` ONLY as non-trusted hints (map name, squad size); verify authoritative ownership/stats from DataStore on arrival (`G-024`).

```luau
--!strict
local function canJoin(players: number, reserved: number, capacity: number): boolean
	return players + reserved < capacity
end

return canJoin
```

## Traps

- Polling `GetRangeAsync` in a tight `0.1` s loop and burning the experience's MemoryStore request quota (`1000 + 100 * CCU` requests/min). Poll every `2` to `3` seconds per server.
- Trusting `TeleportData` for player coins, weapons, or VIP status (`G-024`).
- Using retired `ReserveServer` or `ShouldReserveServer` patterns (`G-028`, `P-14`) instead of `TeleportOptions.ReservedServerId` with a fresh GUID.

## Limits

- MemoryStore is volatile by design: never store persistent inventory or purchase receipts there (use ProfileStore / DataStore per `P-07`, `P-09`).
- Not yet run in Roblox Studio (`studio_verified: no`): static/doc-checked only; test in an isolated throwaway place first.

## Review checklist

- [ ] Queue entries have a TTL `<= 120` s and are removed on `PlayerRemoving`.
- [ ] All MemoryStore calls are wrapped in `pcall` with a local-server fallback.
- [ ] Match server never trusts currency or unlocks from `TeleportData`.

## Sources

- Roblox Creator Hub, MemoryStoreService: https://create.roblox.com/docs/reference/engine/classes/MemoryStoreService

Back to [the index](_20-patterns-moc.md).
