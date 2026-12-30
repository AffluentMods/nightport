---
id: G-019
type: gotcha-card
domain: networking
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Remote tables lose metatables, functions and mixed keys: send plain data and ids.'
when_to_use: 'Designing any remote payload.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-019 Remote arguments are copied and stripped

**Gotcha.** Tables over a remote are copied: metatables and functions are lost, non-string keys become strings, mixed keys and nil gaps are unsafe, and unseen Instances arrive as nil.

## Do this instead

Send plain arrays or string-keyed tables of plain values and ids; rebuild objects on the other side (P-12).

## Traps

- Sending a class instance with methods: the receiver gets a plain table.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Remote payloads are plain data.

## Sources

- Remote events and callbacks, Roblox Creator Docs: https://create.roblox.com/docs/scripting/events/remote

Back to [the index](_30-gotchas-moc.md).
