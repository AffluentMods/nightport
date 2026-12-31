--!strict
-- Two things that make movement feel right on any frame rate: a dash that always covers the same ground, and a jump
-- that forgives a press a moment too early or too late.
local MoveFeel = {}

export type Dash = { studs: number, seconds: number, cooldown: number }

-- How far a dash has come: fast at first, slowing down to a stop. From 0 to d.studs.
function MoveFeel.dashed(d: Dash, since: number): number
	local k = math.clamp(since / d.seconds, 0, 1)
	return d.studs * (1 - (1 - k) ^ 2)
end

-- The speed that covers this step's share exactly. Speed times dt adds up to d.studs whatever the steps are.
function MoveFeel.dashSpeed(d: Dash, since: number, dt: number): number
	return if dt <= 0 then 0 else (MoveFeel.dashed(d, since + dt) - MoveFeel.dashed(d, since)) / dt
end

function MoveFeel.mayDash(d: Dash, last: number?, now: number): boolean
	return last == nil or now - last >= d.seconds + d.cooldown
end

export type Jump = { grounded: number, pressed: number, jumped: number }

local LATE = 0.1 -- after walking off an edge
local EARLY = 0.12 -- before touching the ground

function MoveFeel.jump(): Jump
	return { grounded = -math.huge, pressed = -math.huge, jumped = -math.huge }
end

function MoveFeel.press(j: Jump, now: number)
	j.pressed = now
end

-- Call once a step. True exactly once for a press that should become a jump.
function MoveFeel.jumps(j: Jump, onGround: boolean, now: number): boolean
	-- The feet still touch for a frame or two after a jump: that ground is no second one.
	if onGround and now - j.jumped > LATE then
		j.grounded = now
	end
	if now - j.pressed > EARLY or now - j.grounded > LATE then
		return false
	end
	j.jumped, j.pressed, j.grounded = now, -math.huge, -math.huge
	return true
end

return MoveFeel
