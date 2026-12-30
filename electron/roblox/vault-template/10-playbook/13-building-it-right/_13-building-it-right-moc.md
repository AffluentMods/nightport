---
id: MOC-13
type: moc
domain: building-it-right
status: active
last_verified: 2026-12-12
review_cycle_days: 90
description: 'Index of chapter 13, building it right: one line per rule.'
when_to_use: 'Open first for any task about building it right, then open only the cards it needs.'
tags:
  - playbook/roblox
  - moc
---

# 13 Building it right

Rojo tier, toolchain and CI, data safety, remotes, and the Studio MCP loop. One line per rule; open a card only when the task needs it.

- [R-13.01](R-13.01-rojo-workflow-tier.md) Match the Git workflow to the team: Script Sync, partially managed Rojo, or fully managed Rojo.
- [R-13.02](R-13.02-toolchain-and-ci.md) Pin tools with Rokit; packages via Wally, Pesde or Crater; gate on stylua, selene and luau-lsp; automate with Lune.
- [R-13.03](R-13.03-studio-mcp-safety-loop.md) Discover `list_roblox_studios`, target the explicit `studio_id`, verify place plus marker `GameId`, stop on ambiguity/mismatch, reselect after reconnect, take local-first checkpoints, and separate source review from live Studio evidence.
- [R-13.04](R-13.04-data-and-remotes.md) Session-locked profiles (ProfileStore); validate every remote on the server.
