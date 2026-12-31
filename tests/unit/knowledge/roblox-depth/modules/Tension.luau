--!strict
-- Decides when a scare may come. Quiet, build, peak, relief: nobody is afraid all the time. Pure: time comes in.
export type Phase = "quiet" | "build" | "peak" | "relief"
export type State = { phase: Phase, level: number, since: number }
export type Rules = { quiet: number, build: number, peakMost: number, relief: number }
-- threat: 0 far away to 1 next to you. seen: the monster is in view. safe: a locked room, a menu, a cutscene.
export type Signals = { threat: number, seen: boolean, safe: boolean }
local Tension = {}

function Tension.new(): State
	return { phase = "quiet", level = 0, since = 0 }
end

function Tension.step(s: State, dt: number, sig: Signals, rules: Rules): State
	local phase: Phase, level, since = s.phase, s.level, s.since + dt
	-- Relief goes down whatever the monster does: one that stands around would keep it from ever ending.
	local rise = if sig.safe or phase == "relief" then -0.5 else sig.threat * (if sig.seen then 1 else 0.5) - 0.12
	level = math.clamp(level + rise * dt / 4, 0, 1)
	if phase == "quiet" and since >= rules.quiet and not sig.safe then
		phase = "build"
	elseif phase == "build" and not sig.safe and since >= rules.build * (if level >= 0.8 then 1 / 3 else 1) then
		phase = "peak"
	elseif phase == "peak" and (since >= rules.peakMost or sig.safe) then
		phase = "relief"
	elseif phase == "relief" and since >= rules.relief and level <= 0.35 then
		phase = "quiet"
	end
	return { phase = phase, level = level, since = if phase == s.phase then since else 0 }
end

-- What each phase may do. chase: the monster may run at a player. hint: footsteps, a light that goes out. leave: it has
-- to walk away, out of sight. music: 0 to 1
function Tension.may(s: State): { chase: boolean, hint: boolean, leave: boolean, music: number }
	return {
		chase = s.phase == "peak",
		hint = s.phase == "build",
		leave = s.phase == "relief" or s.phase == "quiet",
		music = if s.phase == "relief" then s.level * 0.3 else s.level,
	}
end

return Tension
