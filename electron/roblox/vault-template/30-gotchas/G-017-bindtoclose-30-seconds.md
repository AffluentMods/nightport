---
id: G-017
type: gotcha-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'BindToClose has 30 seconds: save in parallel and wait for every save.'
when_to_use: 'Writing shutdown or save-on-leave code.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-017 Shutdown gives you 30 seconds

**Gotcha.** The server waits at most 30 seconds for BindToClose callbacks, then shuts down whatever is unfinished.

## Do this instead

Save remaining players in parallel threads and wait for all of them; let ProfileStore handle its own shutdown (P-07).

## Traps

- Saving players one after another at shutdown in a full server runs out of time and into the 30-request queue limit.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Shutdown saves run in parallel and finish inside 30 seconds.

## Sources

- DataModel:BindToClose, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/DataModel

Back to [the index](_30-gotchas-moc.md).
