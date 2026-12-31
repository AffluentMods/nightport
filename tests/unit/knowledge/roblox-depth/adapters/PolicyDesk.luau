--!strict
-- Policy and price level of each player, asked once at join. Server only.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local PolicyService = game:GetService("PolicyService")
local OfferGate = require("../modules/OfferGate")

local sides: { [Player]: OfferGate.Side } = {}
local PolicyDesk = {}

local function ask(call: () -> any): any?
	for try = 1, 3 do
		local ok, answer = pcall(call)
		if ok then
			return answer
		end
		task.wait(2 ^ try)
	end
	return nil
end

local function join(player: Player)
	local side: OfferGate.Side = { policy = nil, level = nil }
	sides[player] = side -- until the answers are here, everything paid and random is off
	side.policy = ask(function()
		return PolicyService:GetPolicyInfoForPlayerAsync(player)
	end)
	local levels = ask(function()
		return MarketplaceService:GetUsersPriceLevelsAsync({ player.UserId })
	end)
	for _, info in levels or {} do
		if info.UserId == player.UserId then
			side.level = info.PriceLevel
		end
	end
	if player.Parent ~= Players then
		sides[player] = nil
	end
end

function PolicyDesk.start()
	Players.PlayerAdded:Connect(join)
	Players.PlayerRemoving:Connect(function(player)
		sides[player] = nil
	end)
	for _, player in Players:GetPlayers() do
		task.spawn(join, player)
	end
end

function PolicyDesk.side(player: Player): OfferGate.Side
	return sides[player] or { policy = nil, level = nil }
end

return PolicyDesk
