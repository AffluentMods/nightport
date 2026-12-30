---
id: P-08
type: pattern-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'UpdateAsync with pcall, exponential backoff and jitter; a non-yielding transform; BindToClose finishes within 30 seconds.'
when_to_use: 'Writing to a DataStore directly (global counters, guild data, anything not in a player profile).'
studio_verified: no
tags:
  - pattern/roblox
---

# P-08 A DataStore write that survives throttling

**Pattern.** Write with UpdateAsync when the new value depends on the old one or another server might write the same key. Wrap it in pcall, retry transient failures a few times with growing, jittered waits, and never yield inside the transform.

## Code

```luau
--!strict
local DataStoreService = game:GetService("DataStoreService")

local store = DataStoreService:GetDataStore("Guilds")

-- Returns true when the write landed. The transform must not yield; returning nil cancels the write.
local function update(key: string, transform: (any) -> any): boolean
	local delay = 1
	for attempt = 1, 5 do
		local ok, err = pcall(function()
			store:UpdateAsync(key, function(old: any)
				return transform(old)
			end)
		end)
		if ok then
			return true
		end
		warn(`UpdateAsync {key} attempt {attempt} failed: {err}`)
		task.wait(delay + math.random() * 0.5)
		delay = math.min(delay * 2, 16)
	end
	return false
end

return update
```

Shutdown: the server waits at most 30 seconds for `game:BindToClose` callbacks, which run in parallel. Save every player still unsaved there, each in its own thread, and wait for all of them before returning.

## Budgets worth knowing

| Per server, per minute | Standard store     | Ordered store      |
| ---------------------- | ------------------ | ------------------ |
| Get                    | 60 + 40 per player | 60 + 40 per player |
| Set, Update, Increment | 60 + 40 per player | 30 + 5 per player  |
| List, GetSortedAsync   | 5 + 2 per player   | 5 + 2 per player   |

Each request type has a queue of 30; past that, calls fail with errors 301 to 306. One key takes at most 4 MB per minute of writes across all servers.

## Traps

- Yielding (task.wait, another DataStore call) inside the transform errors.
- Retrying an invalid request (key too long, value too big) forever: only retry what can succeed.
- A failed call may still have written: the transform must be safe to run twice.
- GetAsync results are cached for 4 seconds per DataStore object: read back with DataStoreGetOptions.UseCache = false to verify a write.
- One data store per player is an anti-pattern: a small fixed set of stores, keys per player.

## Limits

- Keys, store names and scopes are at most 50 characters; values at most 4,194,304 characters of JSON.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every DataStore call is in pcall with bounded, jittered retries.
- [ ] No transform yields.
- [ ] BindToClose saves the remaining players in parallel and returns within 30 seconds.

## Sources

- Data stores best practices, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores/best-practices
- Error codes and limits, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits
- GlobalDataStore, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/GlobalDataStore
- DataModel.BindToClose, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/DataModel

Back to [the index](_20-patterns-moc.md).
