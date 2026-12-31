--!strict
-- How far a jump goes, how much of that each stage asks for, and whether a stage was reached fairly. Pure numbers.
export type Body = { speed: number, gravity: number, height: number } -- studs a second, studs a second squared, studs
export type Jump = { stage: number, gap: number, rise: number } -- edge to edge, and how much higher the next one is
local JumpReach = {}

-- JumpPower is a speed upwards, JumpHeight a height. This turns the first into the second.
function JumpReach.heightOf(power: number, gravity: number): number
	return power * power / (2 * gravity)
end

-- The widest gap, edge to edge, for a landing `rise` studs higher (below 0: lower). nil: too high at any distance.
function JumpReach.gap(body: Body, rise: number): number?
	if rise > body.height then
		return nil
	end
	local up = math.sqrt(2 * body.gravity * body.height)
	return body.speed * (up + math.sqrt(up * up - 2 * body.gravity * rise)) / body.gravity
end

-- 0 to 1 is possible: the part of the reach that this jump needs. Above 1, or math.huge: nobody can make it.
function JumpReach.ask(body: Body, jump: Jump): number
	local reach = JumpReach.gap(body, jump.rise)
	return if reach then jump.gap / reach else math.huge
end

-- limit(stage): the most that a stage may ask for.
function JumpReach.tooHard(body: Body, jumps: { Jump }, limit: (number) -> number): { string }
	local out = {}
	for _, j in jumps do
		local ask = JumpReach.ask(body, j)
		if ask > limit(j.stage) then
			local much = if ask == math.huge then "can't be reached" else `{math.round(ask * 100)} percent`
			table.insert(out, `stage {j.stage}: gap {j.gap}, rise {j.rise}: {much}`)
		end
	end
	return out
end

-- A checkpoint was touched. Only the next one counts, and not before somebody could have run there.
function JumpReach.accept(saved: number, touched: number, seconds: number, distance: number, topSpeed: number): boolean
	return touched == saved + 1 and seconds >= distance / topSpeed * 0.9
end

return JumpReach
