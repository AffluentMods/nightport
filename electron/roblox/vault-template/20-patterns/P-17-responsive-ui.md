---
id: P-17
type: pattern-card
domain: ui
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Scale sizes, flex layouts, min and max sizes, safe insets, and one style sheet with tokens instead of per-button colors.'
when_to_use: 'Building any screen: HUD, shop, menus, prompts, inventories.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-17 UI that fits a phone, a laptop and a TV

**Pattern.** Size with Scale and cap it with UISizeConstraint, lay lists out with UIListLayout flex, keep interactive UI inside the core UI safe area, and style everything from one StyleSheet whose tokens (attributes) hold the colors and corner radius.

## Code

```luau
--!strict
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local gui = Instance.new("ScreenGui")
gui.Name = "HUD"
gui.ScreenInsets = Enum.ScreenInsets.CoreUISafeInsets -- clear of notches and the top bar
gui.ResetOnSpawn = false

-- One style sheet for the whole game, with tokens as attributes.
local sheet = Instance.new("StyleSheet")
sheet:SetAttribute("Accent", Color3.fromHex("FFB020"))
sheet.Parent = ReplicatedStorage
local link = Instance.new("StyleLink")
link.StyleSheet = sheet
link.Parent = gui

local primary = Instance.new("StyleRule")
primary.Selector = "TextButton.Primary"
primary:SetProperties({ BackgroundColor3 = "$Accent", BorderSizePixel = 0 })
primary.Parent = sheet
local rounded = Instance.new("StyleRule")
rounded.Selector = "TextButton::UICorner"
rounded:SetProperty("CornerRadius", UDim.new(0, 10))
rounded.Parent = sheet

-- A bottom bar that holds its buttons in a row and never grows past 600 px.
local bar = Instance.new("Frame")
bar.AnchorPoint = Vector2.new(0.5, 1)
bar.Position = UDim2.fromScale(0.5, 0.98)
bar.Size = UDim2.fromScale(0.9, 0.12)
bar.BackgroundTransparency = 1
bar.Parent = gui
local cap = Instance.new("UISizeConstraint")
cap.MaxSize = Vector2.new(600, 90)
cap.Parent = bar
local list = Instance.new("UIListLayout")
list.FillDirection = Enum.FillDirection.Horizontal
list.HorizontalFlex = Enum.UIFlexAlignment.SpaceEvenly
list.Parent = bar

for _, label in { "Shop", "Pets", "Rebirth" } do
	local button = Instance.new("TextButton")
	button.Text = label
	button.Size = UDim2.fromScale(0.3, 1)
	button:AddTag("Primary")
	button.Parent = bar
	local square = Instance.new("UIAspectRatioConstraint")
	square.AspectRatio = 2
	square.Parent = button
end

gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
```

## Traps

- Offset sizes look right in Studio at 1080p and overflow a phone.
- ScreenInsets None for buttons: they end up under the notch or the top bar. None is for backgrounds only.
- SafeAreaCompatibility FullscreenExtension is legacy: use ScreenInsets.
- Colors set per button drift: one style sheet, tokens in attributes.
- Text below 9 px is unreadable on a phone: UITextSizeConstraint with MinTextSize.

## Limits

- Flex layouts have a small cost: use them where content changes size, not everywhere.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every screen checked in the Device Simulator at phone, tablet and 1920 wide.
- [ ] Interactive UI uses CoreUISafeInsets.
- [ ] Colors and radii come from the style sheet.
- [ ] Touch targets at least 44 px.

## Sources

- Position and size, Roblox Creator Docs: https://create.roblox.com/docs/ui/position-and-size
- List and flex layouts, Roblox Creator Docs: https://create.roblox.com/docs/ui/list-flex-layouts
- On-screen containers and safe areas, Roblox Creator Docs: https://create.roblox.com/docs/ui/on-screen-containers
- UI styling, Roblox Creator Docs: https://create.roblox.com/docs/ui/styling

Back to [the index](_20-patterns-moc.md).
