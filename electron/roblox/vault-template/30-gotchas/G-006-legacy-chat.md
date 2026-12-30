---
id: G-006
type: gotcha-card
domain: social
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Chat goes through TextChatService; the legacy Chat service is retired.'
when_to_use: 'Chat commands, system messages, chat tags.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-006 Legacy Chat is retired

**Gotcha.** The legacy Chat service is retired in favor of TextChatService; custom systems outside it get text features limited.

## Do this instead

Use TextChatService (it filters automatically). Send system messages through a TextChannel.

```luau
--!strict
local TextChatService = game:GetService("TextChatService")
local channels = TextChatService:WaitForChild("TextChannels")
local general = channels:WaitForChild("RBXGeneral") :: TextChannel
print(general.Name)
```

## Traps

- Hooking the old Chat service events: they no longer run.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Chat goes through TextChatService only.

## Sources

- In-experience text chat, Roblox Creator Docs: https://create.roblox.com/docs/chat/in-experience-text-chat

Back to [the index](_30-gotchas-moc.md).
