--!strict
-- MoveFeel, MarkerClock and Gait.
local Gait = require("../modules/Gait")
local MarkerClock = require("../modules/MarkerClock")
local MoveFeel = require("../modules/MoveFeel")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

local DASH = { studs = 18, seconds = 0.22, cooldown = 0.6 }

test("a dash covers the same ground at 20, 30, 60 and 240 steps, and with uneven ones", function()
	for _, rate in { 20, 30, 60, 240 } do
		local x, since = 0, 0
		while since < DASH.seconds do
			local dt = 1 / rate
			x += MoveFeel.dashSpeed(DASH, since, dt) * dt
			since += dt
		end
		near(x, DASH.studs, 1e-9, `at {rate}`)
	end
	local pick = lib.pick(3)
	local x, since = 0, 0
	while since < DASH.seconds do
		local dt = pick(1, 50) / 1000
		x += MoveFeel.dashSpeed(DASH, since, dt) * dt
		since += dt
	end
	near(x, DASH.studs, 1e-9, "uneven")
end)

test("the usual way, a fixed speed until the time is up, is off by more than 5 percent at 30", function()
	local function naive(rate: number): number
		local x, since = 0, 0
		while since < DASH.seconds do
			x += DASH.studs / DASH.seconds / rate
			since += 1 / rate
		end
		return x
	end
	assert(math.abs(naive(20) - DASH.studs) / DASH.studs > 0.05, `{naive(20)}`)
end)

test("a dash waits for its cooldown", function()
	assert(MoveFeel.mayDash(DASH, nil, 0))
	assert(not MoveFeel.mayDash(DASH, 10, 10.8))
	assert(MoveFeel.mayDash(DASH, 10, 10.82))
end)

-- Runs off an edge at `edge`, lands at `land`, presses at `press`. Gives how often it jumped.
local function jumps(rate: number, edge: number, land: number, presses: { number }): number
	local j = MoveFeel.jump()
	local count, i = 0, 1
	for n = 0, math.ceil(2 * rate) do
		local now = n / rate
		while presses[i] and presses[i] <= now do
			MoveFeel.press(j, presses[i])
			i += 1
		end
		if MoveFeel.jumps(j, now <= edge or now >= land, now) then
			count += 1
		end
	end
	return count
end

test("a press a little late or early jumps once, a press in mid air doesn't", function()
	for _, rate in { 30, 60, 240 } do
		same(jumps(rate, 0.5, 9, { 0.55 }), 1, `just after the edge at {rate}`)
		same(jumps(rate, 0.5, 9, { 0.7 }), 0, `long after the edge at {rate}`)
		same(jumps(rate, 0.5, 1, { 0.92 }), 1, `just before landing at {rate}`)
		same(jumps(rate, 0.5, 1, { 0.8 }), 0, `long before landing at {rate}`)
	end
end)

test("mashing on the ground doesn't jump again while the feet still touch", function()
	same(jumps(60, 0.5, 9, { 0.4, 0.42, 0.44, 0.46 }), 1)
end)

local SWING = MarkerClock.clip(0.8, false, { { name = "Close", at = 0.4 }, { name = "Open", at = 0.25 } })

test("a hundred swings give a hundred hits, whatever the frames do", function()
	for _, frame in { 1 / 240, 1 / 60, 0.3, 1.5 } do
		local opens, closes = 0, 0
		for _ = 1, 100 do
			local p = MarkerClock.play(SWING, 1.25)
			local last = ""
			while not p.over do
				for _, name in MarkerClock.step(p, frame) do
					opens += if name == "Open" then 1 else 0
					closes += if name == "Close" then 1 else 0
					assert(name ~= "Close" or last == "Open", "in order")
					last = name
				end
			end
			same(#MarkerClock.step(p, 1), 0, "after the end")
		end
		same(opens, 100, `opens at {frame}`)
		same(closes, 100, `closes at {frame}`)
	end
end)

test("a loop tells each step once for each round, also over the seam", function()
	local walk = MarkerClock.clip(1, true, { { name = "Left", at = 0 }, { name = "Right", at = 0.5 } })
	for _, frame in { 1 / 64, 0.25, 0.375, 2.5 } do
		local p = MarkerClock.play(walk, 1)
		local left, right = 0, 0
		for _ = 1, math.floor(7.5 / frame) do
			for _, name in MarkerClock.step(p, frame) do
				left += if name == "Left" then 1 else 0
				right += if name == "Right" then 1 else 0
			end
		end
		same(left, 8, `left at {frame}`)
		same(right, 8, `right at {frame}`)
	end
end)

test("a stopped clip tells nothing more, and a mark outside the clip is refused", function()
	local p = MarkerClock.play(SWING, 1)
	MarkerClock.step(p, 0.1)
	MarkerClock.stop(p)
	same(#MarkerClock.step(p, 5), 0)
	same(pcall(MarkerClock.clip, 1, true, { { name = "End", at = 1 } }), false)
end)

local CYCLES = { { name = "Idle", speed = 0 }, { name = "Walk", speed = 8 }, { name = "Run", speed = 20 } }

test("the parts add up to one, change smoothly, and never more than two play", function()
	local last: Gait.Blend? = nil
	for i = 0, 300 do
		local speed = i / 10
		local b = Gait.blend(CYCLES, speed)
		local sum, playing = 0, 0
		for name, w in b do
			sum += w
			playing += if w > 0 then 1 else 0
			if last then
				assert(math.abs(w - last[name]) < 0.02, `{name} jumps at {speed}`)
			end
		end
		near(sum, 1, 1e-9)
		assert(playing <= 2)
		last = b
	end
end)

test("feet stay planted from a slow walk to faster than the run, and slide only past that", function()
	for i = 0, 280 do
		local speed = i / 10
		local b = Gait.blend(CYCLES, speed)
		near(Gait.slide(CYCLES, b, speed), 0, 1e-6, `slide at {speed}`)
	end
	local b = Gait.blend(CYCLES, 40)
	near(Gait.slide(CYCLES, b, 40), 12, 1e-9, "a speed boost needs a sprint cycle")
	same(select(2, Gait.rate(CYCLES, b, 40)), false)
end)

lib.done("motion")
