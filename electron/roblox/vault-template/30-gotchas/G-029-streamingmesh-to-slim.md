---
id: G-029
type: gotcha-card
domain: performance
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Use SLIM, not StreamingMesh, for distant static models.'
when_to_use: 'Big maps with landmarks visible from far away.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-029 StreamingMesh is legacy; SLIM keeps distant models visible

**Gotcha.** Enum.ModelLevelOfDetail.StreamingMesh is the legacy level of detail; distant models vanish when they stream out.

## Do this instead

Set Model.LevelOfDetail to SLIM for static scenery in a published place with streaming on (P-15).

## Traps

- SLIM skips models with a Humanoid, animated models and scale 0.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Large static scenery uses SLIM.

## Sources

- SLIM, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming/slim

Back to [the index](_30-gotchas-moc.md).
