---
id: G-028
type: gotcha-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Reserved servers come from ReservedServerId with a GUID, not ReserveServer.'
when_to_use: 'Private matches, parties, instanced dungeons.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-028 ReserveServer is retired

**Gotcha.** TeleportService:ReserveServer, ReserveServerAsync and TeleportOptions.ShouldReserveServer are no longer supported.

## Do this instead

Set TeleportOptions.ReservedServerId to a GUID and teleport with TeleportAsync (P-14).

## Traps

- Old place-to-place tutorials still use access codes.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No ReserveServer calls.

## Sources

- TeleportService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TeleportService

Back to [the index](_30-gotchas-moc.md).
