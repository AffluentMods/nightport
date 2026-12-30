---
id: P-13
type: pattern-card
domain: safety
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Player-typed text shown to others (signs, pet names, notes) goes through TextService on the server, and again when loaded.'
when_to_use: 'Any feature where a player types text that someone else sees: names, signs, messages, notes, titles.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-13 Filter every piece of player text

**Pattern.** The client sends the raw text; the server filters it with TextService:FilterStringAsync and shows the broadcast version to everyone (or the per-viewer version to one person). Stored text is filtered again every time it is loaded. Chat itself goes through TextChatService, which filters on its own.

## Code

```luau
--!strict
local TextService = game:GetService("TextService")

-- Returns filtered text for everyone to see, or nil when it can't be filtered (show nothing then).
local function filterForEveryone(text: string, fromUserId: number): string?
	local ok, result = pcall(function()
		local filtered = TextService:FilterStringAsync(text, fromUserId)
		return filtered:GetNonChatStringForBroadcastAsync()
	end)
	return if ok then result else nil
end

-- A pet name shown to one viewer is filtered for that viewer's age.
local function filterForViewer(text: string, fromUserId: number, viewerId: number): string?
	local ok, result = pcall(function()
		local filtered = TextService:FilterStringAsync(text, fromUserId)
		return filtered:GetNonChatStringForUserAsync(viewerId)
	end)
	return if ok then result else nil
end

return { forEveryone = filterForEveryone, forViewer = filterForViewer }
```

## Traps

- Filtering on the client: exploiters skip it. Filter on the server.
- Filtering once when saved and showing the stored text later: filter again on load, rules change.
- FilterStringAsync errors if the author is not in this server: filter while they are here, or show nothing.
- Retrying a failed filter yourself: it retries inside. On failure show nothing.
- GetChatForUserAsync is deprecated and returns an empty string: chat goes through TextChatService.

## Limits

- Experiences that show unfiltered player text are removed until fixed.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every player-written string shown to others is filtered on the server.
- [ ] Stored text is filtered again when loaded.
- [ ] A failed filter shows nothing, never the raw text.

## Sources

- Text filtering, Roblox Creator Docs: https://create.roblox.com/docs/ui/text-filtering
- TextService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TextService
- TextFilterResult, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/TextFilterResult

Back to [the index](_20-patterns-moc.md).
