---
id: G-022
type: gotcha-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Unreliable remotes may drop or reorder and cap payloads at 1,000 bytes.'
when_to_use: 'High-frequency updates: aim, cursors, effects.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-022 UnreliableRemoteEvent drops and reorders

**Gotcha.** UnreliableRemoteEvent guarantees neither delivery nor order and drops payloads over 1,000 bytes.

## Do this instead

Use it only for frequent, replaceable updates (cursor position, effects); add a sequence number; use RemoteEvent for anything that must arrive.

## Traps

- Sending a purchase or a state change on it.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Only replaceable data goes over unreliable remotes.

## Sources

- UnreliableRemoteEvent, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/UnreliableRemoteEvent

Back to [the index](_30-gotchas-moc.md).
