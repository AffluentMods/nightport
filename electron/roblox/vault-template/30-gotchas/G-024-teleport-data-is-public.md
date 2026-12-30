---
id: G-024
type: gotcha-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Teleport data is readable and spoofable: never carry rewards in it.'
when_to_use: 'Passing state between places.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-024 Teleport data is not secret

**Gotcha.** Data set with TeleportOptions:SetTeleportData is visible to the client, unencrypted, and the client copy can be spoofed.

## Do this instead

Pass only harmless hints (a map choice); keep rewards and progress in data stores or MemoryStore keyed by UserId.

## Traps

- Granting rewards from GetLocalPlayerTeleportData.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Nothing sensitive in teleport data.

## Sources

- TeleportOptions, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TeleportOptions

Back to [the index](_30-gotchas-moc.md).
