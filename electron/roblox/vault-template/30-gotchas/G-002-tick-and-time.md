---
id: G-002
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'tick() is not synced and depends on time zone: use os.clock, GetServerTimeNow or DateTime.'
when_to_use: 'Timers, cooldowns, timestamps saved to data, daily rewards.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-002 tick() is the wrong clock

**Gotcha.** tick() depends on the machine's time zone and is not synced between server and clients.

## Do this instead

os.clock() to measure durations, workspace:GetServerTimeNow() for a time server and clients agree on, os.time() or DateTime for calendar time, time() inside Server Authority simulation.

```luau
--!strict
local started = os.clock()
local shared = workspace:GetServerTimeNow()
print(os.clock() - started, shared, DateTime.now():ToIsoDate())
```

## Traps

- Cooldowns stored as tick() values break across servers and clients.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No tick() in the code.

## Sources

- Roblox globals, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/globals/RobloxGlobals
- Workspace:GetServerTimeNow, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Workspace

Back to [the index](_30-gotchas-moc.md).
