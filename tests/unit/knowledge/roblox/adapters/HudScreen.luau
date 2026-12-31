--!strict
-- Measures the real screen for ScreenPlan. Client only. Type-checked against the engine's definitions, not run in
-- Studio. Place the rectangles in a ScreenGui with ScreenInsets = None, whose corner is the screen's corner.
local GuiService = game:GetService("GuiService")
local Players = game:GetService("Players")
local UserInputService = game:GetService("UserInputService")
local ScreenPlan = require("../modules/ScreenPlan")

local HudScreen = {}

local TEXT: { [Enum.PreferredTextSize]: number } = {
	[Enum.PreferredTextSize.Medium] = 1,
	[Enum.PreferredTextSize.Large] = 1.15,
	[Enum.PreferredTextSize.Larger] = 1.3,
	[Enum.PreferredTextSize.Largest] = 1.5,
}

local function box(r: Rect): ScreenPlan.Rect
	return { x = r.Min.X, y = r.Min.Y, w = r.Width, h = r.Height }
end

function HudScreen.measure(): ScreenPlan.Screen
	local safe = box(GuiService:GetInsetArea(Enum.ScreenInsets.DeviceSafeInsets))
	local taken: { ScreenPlan.Rect } = {}
	-- What the top bar leaves free is TopbarInset: its left part and right part are taken.
	local bar = box(GuiService.TopbarInset)
	if bar.h > 0 then
		table.insert(taken, { x = safe.x, y = safe.y, w = math.max(0, bar.x - safe.x), h = bar.h })
		local right = bar.x + bar.w
		table.insert(taken, { x = right, y = safe.y, w = math.max(0, safe.x + safe.w - right), h = bar.h })
	end
	local input = UserInputService.PreferredInput
	local touch = input == Enum.PreferredInput.Touch
	local gui = Players.LocalPlayer:FindFirstChildOfClass("PlayerGui")
	local controls = gui and gui:FindFirstChild("TouchGui")
	if touch and controls then
		for _, name in { "JumpButton", "ThumbstickFrame", "DynamicThumbstickFrame" } do
			local part = controls:FindFirstChild(name, true)
			if part and part:IsA("GuiObject") and part.Visible then
				local at, size = part.AbsolutePosition + GuiService:GetGuiInset(), part.AbsoluteSize
				-- The movable stick's area is a big part of the screen: its lower corner is where thumbs rest.
				local h = math.min(size.Y, 180)
				table.insert(taken, { x = at.X, y = at.Y + size.Y - h, w = math.min(size.X, 180), h = h })
			end
		end
	end
	return {
		safe = safe,
		input = if touch
			then "Touch"
			elseif input == Enum.PreferredInput.KeyboardAndMouse then "KeyboardAndMouse"
			else "Gamepad",
		far = GuiService.ViewportDisplaySize == Enum.DisplaySize.Large,
		taken = taken,
		text = TEXT[GuiService.PreferredTextSize] or 1,
	}
end

return HudScreen
