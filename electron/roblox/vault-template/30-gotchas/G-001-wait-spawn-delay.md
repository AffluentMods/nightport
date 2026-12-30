---
id: G-001
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'wait, spawn and delay are superseded and throttled: use the task library.'
when_to_use: 'Any timer, delay, loop or new thread.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-001 wait, spawn and delay are superseded

**Gotcha.** The globals wait(), spawn() and delay() are superseded and throttled; they resume late and unpredictably.

## Do this instead

Use task.wait, task.spawn, task.defer and task.delay (P-02). task.wait returns the real time waited.

```luau
--!strict
local elapsed = task.wait(0.5)
print(elapsed)
local thread = task.delay(3, function()
	print("later")
end)
task.cancel(thread)
```

## Traps

- A loop timed with wait() drifts on a busy server.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No wait(, spawn( or delay( in the code.

## Sources

- Roblox globals, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/globals/RobloxGlobals
- task library, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/libraries/task

Back to [the index](_30-gotchas-moc.md).
