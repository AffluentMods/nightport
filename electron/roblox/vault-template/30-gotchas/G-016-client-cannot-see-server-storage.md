---
id: G-016
type: gotcha-card
domain: architecture
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Server logic and secrets live in ServerScriptService and ServerStorage only.'
when_to_use: 'Placing any script, module or asset.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-016 The client cannot see ServerStorage or ServerScriptService

**Gotcha.** Anything in ServerStorage or ServerScriptService does not exist on the client; anything in ReplicatedStorage or Workspace is visible to exploiters.

## Do this instead

Keep secrets and server logic in ServerScriptService and ServerStorage; put only shared, harmless modules and assets in ReplicatedStorage.

## Traps

- Shop prices or loot tables in ReplicatedStorage are readable (fine), but the server must not read them back from the client.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No server logic or secrets in ReplicatedStorage or Workspace.

## Sources

- Client-server runtime, Roblox Creator Docs: https://create.roblox.com/docs/projects/client-server

Back to [the index](_30-gotchas-moc.md).
