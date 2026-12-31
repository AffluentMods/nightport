--!strict
-- SessionLock behind a data store. Server only. Type-checked against the engine's definitions, not run in Studio.
local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local SessionLock = require("../modules/SessionLock")

local SAVE_EVERY, EXPIRE, PATIENCE = 60, 180, 200
local store = DataStoreService:GetDataStore("Players")

export type Visit = { id: string, key: string, data: any, busy: boolean, over: boolean }
local visits: { [Player]: Visit } = {}
local SaveServer = {}

-- Asks up to `tries` times. "failed": the store never answered, and nobody knows whether a write landed. Asking again
-- is safe, because each try looks at the lock first.
local function update(player: Player, key: string, tries: number, change: (any) -> (any, string)): (any, string)
	for try = 1, tries do
		local why = "failed"
		local ok, value = pcall(function()
			return store:UpdateAsync(key, function(stored: any)
				local after, said = change(stored)
				why = said
				if after == nil then
					return nil
				end
				return after, { player.UserId } -- whose data it is, for requests to delete it
			end)
		end)
		if ok then
			return value, why
		end
		if try < tries then
			task.wait(math.min(2 ^ try, 8) * (0.5 + 0.5 * math.random()))
		end
	end
	return nil, "failed"
end

-- nil: this player has no data here. Say so on the screen, sell nothing and save nothing.
function SaveServer.open(player: Player, fresh: () -> any): (Visit?, string)
	local visit: Visit = {
		id = HttpService:GenerateGUID(false),
		key = `User_{player.UserId}`,
		data = nil,
		busy = false,
		over = false,
	}
	local started = os.clock()
	while player.Parent == Players and os.clock() - started < PATIENCE do
		local saved, why = update(player, visit.key, 4, function(stored)
			return SessionLock.open(stored, visit.id, os.time(), EXPIRE, fresh)
		end)
		if why == "ok" then
			visit.data = saved.data
			visits[player] = visit
			if player.Parent ~= Players then
				SaveServer.save(player, true) -- left while it loaded: PlayerRemoving is over already
				return nil, "left"
			end
			return visit, "ok"
		elseif why ~= "held" then
			return nil, why
		end
		task.wait(3)
	end
	return nil, "held"
end

function SaveServer.save(player: Player, last: boolean)
	local visit = visits[player]
	if not visit or visit.over then
		return
	end
	visit.over = last
	while visit.busy do
		task.wait() -- one write at a time, or an old one could land after a new one
	end
	if visit.over and not last then
		return -- the last save went ahead of this one
	end
	visit.busy = true
	local _, why = update(player, visit.key, if last then 5 else 2, function(stored)
		return SessionLock.save(stored, visit.id, os.time(), visit.data, last)
	end)
	visit.busy = false
	if last or why == "lost" then
		visit.over = true
		visits[player] = nil
	end
	if why == "lost" and player.Parent == Players then
		player:Kick("Your game was opened on another server.")
	end
end

function SaveServer.start()
	Players.PlayerRemoving:Connect(function(player)
		SaveServer.save(player, true)
	end)
	task.spawn(function()
		while true do
			task.wait(SAVE_EVERY)
			for player in table.clone(visits) do
				task.spawn(SaveServer.save, player, false)
			end
		end
	end)
	game:BindToClose(function()
		for player in table.clone(visits) do
			task.spawn(SaveServer.save, player, true)
		end
		while next(visits) do
			task.wait() -- the engine ends this after 30 seconds
		end
	end)
end

return SaveServer
