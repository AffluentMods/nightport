-- Each of these runs without an error message, or fails only in the one round where it matters.
local LEVELS = { easy = 1, hard = 2, easy = 3 }

local function average(sum, count)
	local result = sum / count
	if result == 0 / 0 then
		return 0
	end
	return result
end

local function countdown(list)
	for i = #list, 1 do
		print(list[i])
	end
end

local function first(list, item)
	if not list == item then
		return item
	end
	return list[1]
end

local function reward(player)
	local coins = 10
	if player.vip then
	end
	return coinz
end

local function pay(player)
	local ok, why = pcall(reward, player)
	return ok
end

return { LEVELS, average, countdown, first, pay }
