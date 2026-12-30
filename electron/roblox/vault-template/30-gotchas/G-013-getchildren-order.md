---
id: G-013
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'GetChildren order is not guaranteed: sort explicitly.'
when_to_use: 'Checkpoints, waves, spawn points, menus built from folders.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-013 GetChildren has no order

**Gotcha.** GetChildren and GetDescendants return instances in no guaranteed order; code that relies on it works in Studio and breaks live.

## Do this instead

Sort by name or an attribute when order matters.

```luau
--!strict
local function inOrder(folder: Instance): { Instance }
	local list = folder:GetChildren()
	table.sort(list, function(a, b)
		return ((a:GetAttribute("Order") :: number?) or 0)
			< ((b:GetAttribute("Order") :: number?) or 0)
	end)
	return list
end
return inOrder
```

## Traps

- Checkpoints numbered by their position in the folder.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Anything ordered is sorted explicitly.

## Sources

- Instance:GetChildren, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Instance

Back to [the index](_30-gotchas-moc.md).
