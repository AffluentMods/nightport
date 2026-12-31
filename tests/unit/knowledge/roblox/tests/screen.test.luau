--!strict
-- ScreenPlan, FocusGraph, StyleAudit, PlaceLint, LocaleAudit and VoicePool.
local FocusGraph = require("../modules/FocusGraph")
local LocaleAudit = require("../modules/LocaleAudit")
local PlaceLint = require("../modules/PlaceLint")
local ScreenPlan = require("../modules/ScreenPlan")
local StyleAudit = require("../modules/StyleAudit")
local VoicePool = require("../modules/VoicePool")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

type Rect = ScreenPlan.Rect

local function screen(w: number, h: number, input: any, far: boolean, notch: number): ScreenPlan.Screen
	local safe = { x = notch, y = 0, w = w - 2 * notch, h = h }
	-- Roblox's own buttons, top left. Made-up sizes for the test: a game measures the real ones.
	local taken: { Rect } = { { x = notch, y = 0, w = 150, h = 52 } }
	if input == "Touch" then
		table.insert(taken, { x = notch, y = h - 180, w = 180, h = 180 })
		table.insert(taken, { x = w - notch - 130, y = h - 150, w = 130, h = 150 })
	end
	return { safe = safe, input = input, far = far, taken = taken, text = 1 }
end

local DEVICES: { [string]: ScreenPlan.Screen } = {
	["small phone"] = screen(667, 375, "Touch", false, 0),
	["phone with a notch"] = screen(844, 390, "Touch", false, 47),
	["phone upright"] = screen(390, 844, "Touch", false, 0),
	["tablet"] = screen(1180, 820, "Touch", false, 0),
	["laptop"] = screen(1366, 768, "KeyboardAndMouse", false, 0),
	["wide screen"] = screen(3440, 1440, "KeyboardAndMouse", false, 0),
	["TV"] = screen(1920, 1080, "Gamepad", true, 0),
	["small window"] = screen(800, 500, "KeyboardAndMouse", false, 0),
}

local HUD = {
	{ name = "Health", w = 180, h = 28, at = { "tc", "tr" } },
	{ name = "Goal", w = 200, h = 44, at = { "tr", "tl", "tc" } },
	{ name = "Tools", w = 220, h = 52, at = { "bc", "tc" } },
	{ name = "Coins", w = 110, h = 32, at = { "tl", "ml", "tr" } },
	{ name = "Tips", w = 260, h = 60, at = { "mc", "ml" } },
}

test("on eight screens and at larger text, no part covers another, a thumb or a notch", function()
	for name, s in DEVICES do
		for _, text in { 1, 1.3 } do
			s.text = text
			local plan = ScreenPlan.plan(s, HUD)
			local placed: { [string]: Rect } = {}
			for part, r in plan.rects :: { [string]: Rect } do
				assert(r.x >= s.safe.x and r.x + r.w <= s.safe.x + s.safe.w, `{part} is outside on {name}`)
				assert(r.y >= s.safe.y and r.y + r.h <= s.safe.y + s.safe.h, `{part} is outside on {name}`)
				for _, t in s.taken do
					assert(not ScreenPlan.overlap(r, t), `{part} is under a thumb on {name}`)
				end
				for other, o in placed do
					assert(not ScreenPlan.overlap(r, o), `{part} covers {other} on {name}`)
				end
				placed[part] = r
			end
			for _, must in { "Health", "Goal", "Tools" } do
				assert(plan.rects[must], `{must} has no room on {name} at {text}`)
			end
			if text == 1 then
				same(table.concat(plan.dropped, " "), "", `left out on {name}`)
			end
		end
		s.text = 1
	end
end)

test("each screen is known for what it is, with sizes to touch and to read", function()
	local kinds = {}
	for name, s in DEVICES do
		local plan = ScreenPlan.plan(s, {})
		kinds[name] = plan.kind
		assert(plan.button >= (if s.input == "Touch" then 48 else 36))
		assert(plan.body >= (if s.far then 28 else 16))
	end
	same(kinds["small phone"], "phone")
	same(kinds["phone upright"], "phone-tall")
	same(kinds["tablet"], "tablet")
	same(kinds["TV"], "tv")
	same(kinds["laptop"], "desk")
	same(kinds["small window"], "small")
end)

test("a part with no room is left out and named, the least important first", function()
	local tiny = screen(568, 320, "Touch", false, 0)
	tiny.text = 1.5
	local plan = ScreenPlan.plan(tiny, HUD)
	print("  left out: " .. table.concat(plan.dropped, ", "))
	assert(#plan.dropped > 0)
	assert(plan.rects.Health and not table.find(plan.dropped, "Health"))
end)

test("a shop with tabs, a grid and a close button is reached whole with a stick", function()
	local boxes = { Close = { x = 740, y = 10, w = 40, h = 40 }, Buy = { x = 560, y = 420, w = 200, h = 48 } }
	for i = 0, 3 do
		boxes[`Tab{i}`] = { x = 20 + i * 130, y = 60, w = 120, h = 40 }
	end
	for i = 0, 11 do
		boxes[`Item{i}`] = { x = 20 + (i % 4) * 130, y = 120 + (i // 4) * 130, w = 120, h = 120 }
	end
	local graph = FocusGraph.build(boxes)
	for name in boxes do
		same(table.concat(FocusGraph.lost(graph, name), " "), "", `from {name}`)
	end
	same(graph.Item0.Right, "Item1")
	same(graph.Item1.Down, "Item5")
	same(graph.Item5.Left, "Item4")
	same(graph.Tab0.Left, nil)
end)

test("a button nobody can reach is named", function()
	local graph: FocusGraph.Graph = { A = { Right = "B" }, B = { Left = "A" }, Alone = { Up = "A" } }
	same(table.concat(FocusGraph.lost(graph, "A"), " "), "Alone")
end)

local function rgb(r: number, g: number, b: number): StyleAudit.Color
	return { r = r, g = g, b = b }
end

test("contrast and lightness give the published numbers", function()
	near(StyleAudit.contrast(rgb(0, 0, 0), rgb(255, 255, 255)), 21, 1e-9)
	near(StyleAudit.contrast(rgb(119, 119, 119), rgb(255, 255, 255)), 4.48, 0.01)
	near(StyleAudit.lab(rgb(255, 255, 255)).L, 1, 1e-4)
	near(StyleAudit.lab(rgb(0, 0, 0)).L, 0, 1e-9)
	local red = StyleAudit.lab(rgb(255, 0, 0))
	near(red.L, 0.628, 0.001)
	near(red.a, 0.2249, 0.001)
	near(red.b, 0.1258, 0.001)
end)

test("color families are counted around the circle, and greys are none", function()
	same(StyleAudit.families({ rgb(90, 90, 90), rgb(200, 200, 200) }), 0)
	same(StyleAudit.families({ rgb(255, 0, 0), rgb(230, 30, 20) }), 1)
	same(StyleAudit.families({ rgb(255, 0, 0), rgb(0, 200, 0), rgb(0, 60, 255) }), 3)
end)

test("a danger the color of its ground is found, and a good palette passes", function()
	local grass = { name = "Grass", color = rgb(96, 140, 72), role = "ground" :: any, share = 60 }
	local sand = { name = "Sand", color = rgb(214, 190, 140), role = "ground" :: any, share = 30 }
	local function check(spike: StyleAudit.Color, share: number): { string }
		return StyleAudit.problems(
			{ grass, sand, { name = "Spike", color = spike, role = "danger" :: any, share = share } },
			3,
			0.15
		)
	end
	same(table.concat(check(rgb(70, 20, 30), 5), ";"), "")
	-- Another hue but as light as the grass: easy to miss, and gone for a color-blind player.
	local lost = check(rgb(200, 90, 80), 5)
	same(#lost, 1)
	assert(string.find(lost[1], "Spike is lost on Grass", 1, true), lost[1])
	assert(string.find(check(rgb(70, 20, 30), 60)[1], "asks for attention", 1, true))
end)

test("an unfinished place is found out, and a finished one passes", function()
	local raw = {
		{ path = "Workspace.Baseplate", class = "Part", name = "Baseplate", size = { 512, 16, 512 }, anchored = true },
		{ path = "Workspace.Part", class = "Part", name = "Part", material = "Plastic", color = "a3a2a5" },
		{ path = "Workspace.Hall", class = "Part", name = "Hall", size = { 40, 20, 40 }, anchored = false },
		{ path = "Gui.Shop.Buy", class = "TextButton", name = "Buy", text = "Button", hasAction = false },
		{
			path = "Gui.Shop.Close",
			class = "TextButton",
			name = "Close",
			text = "X",
			hasAction = true,
			hasSound = false,
		},
		{ path = "Gui.Tip", class = "TextLabel", name = "Tip", text = "TODO: write this" },
	} :: { PlaceLint.Thing }
	local found = PlaceLint.check(raw)
	local rules = {}
	for _, f in found do
		table.insert(rules, f.rule)
	end
	same(
		table.concat(rules, " "),
		"baseplate dead-button filler-text filler-text loose-scenery default-look default-name silent-button"
	)
	same(PlaceLint.verdict(found, #raw), "not ready")
	local done = {
		{ path = "Workspace.Ground", class = "MeshPart", name = "Ground", size = { 512, 16, 512 }, anchored = true },
		{ path = "Gui.Shop.Buy", class = "TextButton", name = "Buy", text = "Buy", hasAction = true, hasSound = true },
		{ path = "Gui.Hero", class = "TextLabel", name = "Hero", text = "Todor's label maker" },
		{ path = "Workspace.Barrel", class = "Part", name = "Barrel", size = { 3, 4, 3 }, anchored = false },
	} :: { PlaceLint.Thing }
	same(#PlaceLint.check(done), 0)
	same(PlaceLint.verdict({}, #done), "clean")
end)

test("translations: what is missing, what has other values, what is there twice", function()
	local rows = {
		{ key = "Shop.Buy", source = "Buy for {Price:int}", to = { es = "Comprar por {Price:int}", de = "Kaufen" } },
		{
			key = "Hud.Wave",
			source = "Wave {1:int} of {2:int}",
			to = { es = "{2:int} oleadas, ahora {1:int}", de = "" },
		},
		{ key = "Shop.Buy", source = "Buy", to = { es = "Comprar", de = "Kaufen" } },
	}
	local found = LocaleAudit.problems(rows, { "es", "de" })
	same(table.concat(found, "; "), "Shop.Buy: other values in de; Hud.Wave: nothing in de; Shop.Buy: there twice")
end)

test("the stretched language is longer, keeps its values and shows both ends", function()
	local text = LocaleAudit.stretch("Buy for {Price:int}", 0.4)
	same(text, "[Búy fór {Price:int}~~~~]")
	same(LocaleAudit.stretch("", 0.4), "[]")
	same(LocaleAudit.stretch("Año", 0), "[Áñó]", "letters that are no ASCII stay whole")
end)

local SOUNDS: { [string]: VoicePool.Kind } = {
	Coin = { takes = 4, max = 3, rank = 1, seconds = 0.5, gap = 0.03 },
	Step = { takes = 5, max = 4, rank = 0, seconds = 0.3, gap = 0.05 },
	Alarm = { takes = 1, max = 1, rank = 5, seconds = 2, gap = 0 },
}

test("twenty coins at once are three soft ones, and no take plays twice in a row", function()
	local s, pick = VoicePool.new(6), lib.pick(2)
	local played, power = 0, 0
	for i = 1, 20 do
		local v = VoicePool.ask(s, SOUNDS, "Coin", i * 0.02, pick)
		if v then
			played += 1
			power += v.volume ^ 2
		end
	end
	same(played, 3)
	assert(power < 2, `{power} times the power of one`)
	local last = 0
	for i = 1, 200 do
		local v = VoicePool.ask(s, SOUNDS, "Step", 10 + i * 0.35, pick)
		assert(v and v.take ~= last and v.take >= 1 and v.take <= 5)
		assert(v.pitch >= 0.94 and v.pitch <= 1.06)
		last = v.take
	end
end)

test("an alarm gets through a full mix, and a footstep doesn't push anything out", function()
	local s, pick = VoicePool.new(4), lib.pick(2)
	local first = VoicePool.ask(s, SOUNDS, "Step", 0, pick)
	VoicePool.ask(s, SOUNDS, "Coin", 0.01, pick)
	VoicePool.ask(s, SOUNDS, "Coin", 0.05, pick)
	VoicePool.ask(s, SOUNDS, "Coin", 0.09, pick)
	same(VoicePool.ask(s, SOUNDS, "Step", 0.1, pick), nil)
	local alarm = VoicePool.ask(s, SOUNDS, "Alarm", 0.11, pick)
	assert(alarm and first)
	same(alarm.cut, first.id, "the footstep makes room")
	same(#s.voices, 4)
	same(VoicePool.ask(s, SOUNDS, "Alarm", 0.2, pick), nil, "one alarm is enough")
end)

lib.done("screen")
