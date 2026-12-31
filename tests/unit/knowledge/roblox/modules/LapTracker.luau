--!strict
-- Laps, places and finishes of a race from which gate each car passed. Gates count only in order, so a cut corner or a
-- car that turns round gives nothing. Server only: positions come from the server's copy of the car.
local LapTracker = {}

export type Car = { id: number, lap: number, gate: number, since: number, times: { number }, finished: number? }
export type Race = { gates: number, laps: number, started: number, shortest: number, cars: { [number]: Car } }

-- shortest: seconds nobody can beat between two gates. Faster is a teleport.
function LapTracker.new(gates: number, laps: number, shortest: number, now: number): Race
	assert(gates >= 3, "with fewer than 3 gates a car can't be told to go the right way round")
	return { gates = gates, laps = laps, started = now, shortest = shortest, cars = {} }
end

function LapTracker.add(r: Race, id: number)
	-- Gate 1 is the finish line, passed at the start: gate 2 is next.
	r.cars[id] = { id = id, lap = 1, gate = 1, since = r.started, times = {}, finished = nil }
end

function LapTracker.leave(r: Race, id: number)
	r.cars[id] = nil
end

-- "gate", "lap" or "finish" when it counted; else why not.
function LapTracker.pass(r: Race, id: number, gate: number, now: number): string
	local car = r.cars[id]
	if not car or car.finished then
		return "not racing"
	end
	if gate == car.gate then
		return "same gate"
	end
	if gate ~= car.gate % r.gates + 1 then
		return "wrong gate"
	end
	if now - car.since < r.shortest then
		return "too fast"
	end
	car.gate, car.since = gate, now
	if gate ~= 1 then
		return "gate"
	end
	local before = 0
	for _, t in car.times do
		before += t
	end
	table.insert(car.times, now - r.started - before)
	if car.lap == r.laps then
		car.finished = now
		return "finish"
	end
	car.lap += 1
	return "lap"
end

-- First to last. toNext: studs from each car to its next gate, measured by the server.
function LapTracker.order(r: Race, toNext: { [number]: number }): { number }
	local list: { Car } = {}
	for _, car in r.cars do
		table.insert(list, car)
	end
	table.sort(list, function(a, b)
		local fa, fb = a.finished or math.huge, b.finished or math.huge
		if fa ~= fb then
			return fa < fb
		elseif a.lap ~= b.lap then
			return a.lap > b.lap
		elseif a.gate ~= b.gate then
			return a.gate > b.gate
		end
		local da, db = toNext[a.id] or math.huge, toNext[b.id] or math.huge
		return if da == db then a.id < b.id else da < db
	end)
	local out = {}
	for _, car in list do
		table.insert(out, car.id)
	end
	return out
end

-- More speed for whoever is far behind, never for the leaders, and never enough to win by it.
function LapTracker.help(place: number, cars: number, secondsBehind: number): number
	if cars < 2 or place <= math.ceil(cars / 3) then
		return 1
	end
	return 1 + 0.06 * math.clamp((secondsBehind - 2) / 8, 0, 1)
end

return LapTracker
