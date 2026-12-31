--!strict
-- Secret roles: who gets one, who may know what, and when the round is over. Pure: roll(n) gives a number from 0 to n.
export type Role = "killer" | "guard" | "guest"
export type Waited = { [string]: number } -- by player id: rounds since the last special role
local RoleDeal = {}
local SPECIAL: { Role } = { "killer", "guard" }

-- Everybody's chance grows with each round without a special role, and nobody gets the same one twice in a row unless
-- there is no one else.
function RoleDeal.deal(ids: { string }, waited: Waited, last: { [string]: Role }, roll: (number) -> number)
	assert(#ids >= 3, "a killer, a guard and a guest need 3 players")
	local roles: { [string]: Role } = {}
	for _, id in ids do
		roles[id] = "guest"
	end
	for _, role: Role in SPECIAL do
		local free, total = {}, 0
		for pass = 1, 2 do
			for _, id in ids do
				if roles[id] == "guest" and (pass == 2 or last[id] ~= role) then
					table.insert(free, id)
					total += (waited[id] or 0) + 1
				end
			end
			if #free > 0 then
				break
			end
		end
		local at, chosen = roll(total), free[#free]
		for _, id in free do
			at -= (waited[id] or 0) + 1
			if at < 0 then
				chosen = id
				break
			end
		end
		roles[chosen] = role
	end
	local after: Waited = {}
	for _, id in ids do
		after[id] = if roles[id] == "guest" then (waited[id] or 0) + 1 else 0
	end
	return roles, after
end

-- What is sent to one player: their own role and, once the round is over, everybody's. Nothing else leaves the server.
function RoleDeal.view(roles: { [string]: Role }, viewer: string, over: boolean): { [string]: Role }
	return if over then table.clone(roles) else { [viewer] = roles[viewer] }
end

-- gone: dead or left. A killer who leaves ends the round, it doesn't hang.
function RoleDeal.over(roles: { [string]: Role }, gone: { [string]: boolean }, left: number): string?
	local killer, others = false, 0
	for id, role in roles do
		if not gone[id] then
			killer = killer or role == "killer"
			others += if role == "killer" then 0 else 1
		end
	end
	if not killer then
		return "guests"
	elseif others == 0 then
		return "killer"
	end
	return if left <= 0 then "guests" else nil
end

return RoleDeal
