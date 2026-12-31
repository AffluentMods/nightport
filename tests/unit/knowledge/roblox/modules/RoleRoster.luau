--!strict
-- Jobs in a town: how many of each there may be, who waits for one, and a place kept for somebody whose connection
-- dropped. Keys are user ids.
local RoleRoster = {}

export type Role = { cap: number?, share: number? } -- cap: at most this many; share: at most this part of the players
export type State = {
	roles: { [string]: Role },
	home: string, -- the role without a limit that everybody can always have
	of: { [number]: string },
	waiting: { [string]: { number } },
	kept: { [number]: { role: string, till: number } },
}

function RoleRoster.new(roles: { [string]: Role }, home: string): State
	local r = roles[home]
	assert(r and not r.cap and not r.share, "the home role can have no limit")
	return { roles = roles, home = home, of = {}, waiting = {}, kept = {} }
end

function RoleRoster.players(s: State): number
	local n = 0
	for _ in s.of do
		n += 1
	end
	return n
end

function RoleRoster.room(s: State, role: string, now: number): number
	local r = s.roles[role]
	local most = r.cap or math.huge
	if r.share then
		-- One is always allowed, or a small server has no doctor.
		most = math.min(most, math.max(1, math.floor(r.share * RoleRoster.players(s))))
	end
	local taken = 0
	for _, have in s.of do
		if have == role then
			taken += 1
		end
	end
	for _, k in s.kept do
		if k.role == role and k.till > now then
			taken += 1
		end
	end
	return most - taken
end

function RoleRoster.unwait(s: State, user: number)
	for _, list in s.waiting do
		local i = table.find(list, user)
		if i then
			table.remove(list, i)
		end
	end
end

function RoleRoster.join(s: State, user: number, now: number): string
	local kept = s.kept[user]
	s.kept[user] = nil
	s.of[user] = if kept and kept.till > now then kept.role else s.home
	return s.of[user]
end

-- "ok", "waiting" with the place in line, or "no" for a role that isn't there.
function RoleRoster.ask(s: State, user: number, role: string, now: number): (string, number)
	if s.roles[role] == nil or s.of[user] == nil then
		return "no", 0
	end
	if s.of[user] == role then
		return "ok", 0
	end
	RoleRoster.unwait(s, user)
	local list = s.waiting[role] or {}
	s.waiting[role] = list
	-- Whoever waits already goes first.
	if #list == 0 and RoleRoster.room(s, role, now) > 0 then
		s.of[user] = role
		return "ok", 0
	end
	table.insert(list, user)
	return "waiting", #list
end

-- Gives free places to those who wait. Call it after anybody left or changed, and every few seconds.
function RoleRoster.fill(s: State, now: number): { { user: number, role: string } }
	for user, k in s.kept do
		if k.till <= now then
			s.kept[user] = nil
		end
	end
	local out = {}
	local names = {}
	for role in s.waiting do
		table.insert(names, role)
	end
	table.sort(names)
	for _, role in names do
		local list = s.waiting[role]
		while #list > 0 and RoleRoster.room(s, role, now) > 0 do
			local user = table.remove(list, 1) :: number
			s.of[user] = role
			table.insert(out, { user = user, role = role })
		end
	end
	return out
end

function RoleRoster.leave(s: State, user: number, now: number, keep: number)
	local role = s.of[user]
	RoleRoster.unwait(s, user)
	s.of[user] = nil
	if role and role ~= s.home and keep > 0 then
		s.kept[user] = { role = role, till = now + keep }
	end
end

return RoleRoster
