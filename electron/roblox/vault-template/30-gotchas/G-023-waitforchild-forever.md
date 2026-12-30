---
id: G-023
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Give WaitForChild a timeout on the client and handle nil.'
when_to_use: 'Client scripts reading Workspace or PlayerGui.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-023 WaitForChild without a timeout can wait forever

**Gotcha.** With streaming, a missing part, or a typo, WaitForChild yields forever and the script silently stops.

## Do this instead

Pass a timeout on the client and handle nil; on the server, prefer FindFirstChild for things that must already exist.

```luau
--!strict
local thing = workspace:WaitForChild("Lobby", 10)
if not thing then
	warn("Lobby missing")
end
```

## Traps

- "Infinite yield possible" in the output is this bug.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Client WaitForChild calls have timeouts.

## Sources

- Streaming techniques, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming/techniques

Back to [the index](_30-gotchas-moc.md).
