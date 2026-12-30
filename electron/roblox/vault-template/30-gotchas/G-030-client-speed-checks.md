---
id: G-030
type: gotcha-card
domain: security
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Movement cheats are stopped by Server Authority; server speed checks are only heuristics.'
when_to_use: 'Anti-cheat for movement, combat or racing games.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-030 Server-side speed checks are a patch, not a fix

**Gotcha.** Without Server Authority the client owns its character: it can set its speed, fly and teleport, and position checks on the server are heuristics with false positives.

## Do this instead

For competitive games use Server Authority (P-20). Otherwise check average movement over time on the server with allowances for real teleports, and log before you kick.

## Traps

- Kicking on one fast frame punishes lag.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Competitive games run with AuthorityMode Server.

## Sources

- Network ownership, Roblox Creator Docs: https://create.roblox.com/docs/physics/network-ownership
- Server authority, Roblox Creator Docs: https://create.roblox.com/docs/projects/server-authority

Back to [the index](_30-gotchas-moc.md).
