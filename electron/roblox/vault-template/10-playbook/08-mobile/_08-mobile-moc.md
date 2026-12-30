---
id: MOC-08
type: moc
domain: mobile
status: active
last_verified: 2026-12-12
review_cycle_days: 90
description: 'Index of chapter 08, mobile: one line per rule.'
when_to_use: 'Open first for any task about mobile, then open only the cards it needs.'
tags:
  - playbook/roblox
  - moc
---

# 08 Mobile

Device-tier memory budgets (2 GB and 3-4 GB phones) and live console profiling. One line per rule; open a card only when the task needs it.

- [R-08.01](R-08.01-two-gb-phone-memory.md) Use device-tier client RAM budgets (~700-800 MB on 2 GB phones, ~1.1-1.3 GB on 3-4 GB phones) measured on real devices.
- [R-08.02](R-08.02-live-console-profiling.md) Audit LuaHeap, InstanceCount and PlaceScriptMemory live; disconnect and Destroy() to stop leaks.
