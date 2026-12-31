--!strict
-- Where each part of the HUD goes on a given screen, in pixels: clear of the notch, of Roblox's own buttons and of the
-- thumbs. Takes measured numbers, so every device can be checked without a device.
local ScreenPlan = {}

export type Rect = { x: number, y: number, w: number, h: number }
export type Screen = {
	safe: Rect, -- what the core UI safe insets leave
	input: "Touch" | "Gamepad" | "KeyboardAndMouse",
	far: boolean, -- a TV across the room
	taken: { Rect }, -- thumbstick, jump button and whatever else is measured to be there
	text: number, -- the player's text size, 1 is normal
}
export type Want = { name: string, w: number, h: number, at: { string } } -- at: "tl" is top left, "bc" bottom center
export type Plan = { kind: string, button: number, body: number, rects: { [string]: Rect }, dropped: { string } }

function ScreenPlan.overlap(a: Rect, b: Rect): boolean
	return a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h
end

function ScreenPlan.kind(s: Screen): string
	local short = math.min(s.safe.w, s.safe.h)
	if s.far then
		return "tv"
	elseif s.input == "Touch" then
		return if short >= 600 then "tablet" elseif s.safe.h > s.safe.w then "phone-tall" else "phone"
	end
	return if short < 600 then "small" else "desk"
end

local function corner(area: Rect, at: string, w: number, h: number, gap: number): (number, number)
	local row, col = string.sub(at, 1, 1), string.sub(at, 2, 2)
	local x = if col == "l"
		then area.x + gap
		elseif col == "r" then area.x + area.w - w - gap
		else area.x + (area.w - w) / 2
	local y = if row == "t"
		then area.y + gap
		elseif row == "b" then area.y + area.h - h - gap
		else area.y + (area.h - h) / 2
	return x, y
end

-- wants: most important first, sizes for text at 1, each with the places it may go in order of liking.
function ScreenPlan.plan(s: Screen, wants: { Want }): Plan
	local kind = ScreenPlan.kind(s)
	local gap = if kind == "tv" then 32 else 8
	local out: Plan = {
		kind = kind,
		button = if s.input == "Touch" then 48 elseif kind == "tv" then 64 else 36,
		body = math.ceil((if kind == "tv" then 28 else 16) * s.text),
		rects = {},
		dropped = {},
	}
	local scale = (if kind == "tv" then 1.6 else 1) * math.max(1, s.text)
	local area = s.safe
	local blocked = table.clone(s.taken)
	for _, want in wants do
		local w = math.min(want.w * scale, area.w - 2 * gap)
		local h = math.min(want.h * scale, area.h - 2 * gap)
		local placed: Rect? = nil
		for _, at in want.at do
			local x, y = corner(area, at, w, h, gap)
			-- Moves up or down in small steps until it is clear, a third of the screen at most.
			local step = if string.sub(at, 1, 1) == "b" then -4 else 4
			for n = 0, math.floor(area.h / 12) do
				local r = { x = x, y = y + n * step, w = w, h = h }
				local free = r.y >= area.y and r.y + h <= area.y + area.h
				for _, b in blocked do
					free = free and not ScreenPlan.overlap(r, b)
				end
				if free then
					placed = r
					break
				end
			end
			if placed then
				break
			end
		end
		if placed then
			out.rects[want.name] = placed
			-- The next one keeps its distance too.
			local wide = { x = placed.x - gap, y = placed.y - gap, w = w + 2 * gap, h = h + 2 * gap }
			table.insert(blocked, wide)
		else
			table.insert(out.dropped, want.name)
		end
	end
	return out
end

return ScreenPlan
