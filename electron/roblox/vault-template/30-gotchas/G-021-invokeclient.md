---
id: G-021
type: gotcha-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'InvokeClient can hang or crash server threads: use FireClient instead.'
when_to_use: 'Any server-to-client communication.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-021 Never InvokeClient

**Gotcha.** RemoteFunction:InvokeClient lets a client hang the server thread forever, throw into it, or disconnect mid call.

## Do this instead

Use RemoteEvent:FireClient and, if an answer is needed, a separate event back with a timeout on the server.

## Traps

- Using InvokeClient to "ask" the client for its camera or mouse: treat the answer as untrusted anyway.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No InvokeClient anywhere.

## Sources

- RemoteFunction, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/RemoteFunction

Back to [the index](_30-gotchas-moc.md).
