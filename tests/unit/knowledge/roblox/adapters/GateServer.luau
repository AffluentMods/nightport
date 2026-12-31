--!strict
-- Puts RemoteGate in front of every RemoteEvent in a folder. Server only. Type-checked against the engine's
-- definitions, not run in Studio.
local Players = game:GetService("Players")
local RemoteGate = require("../modules/RemoteGate")

local GateServer = {}

-- handlers: one for each rule. It gets checked values, and still has to ask whether the player may do it now.
function GateServer.start(
	folder: Instance,
	rules: { [string]: RemoteGate.Rule },
	handlers: { [string]: (Player, ...any) -> () }
): RemoteGate.Gate
	local gate = RemoteGate.new(rules)
	for name in rules do
		local remote, handler = folder:FindFirstChild(name), handlers[name]
		assert(remote and remote:IsA("RemoteEvent") and handler, `{name} needs a RemoteEvent and a handler`)
		remote.OnServerEvent:Connect(function(player: Player, ...: any)
			if RemoteGate.ask(gate, player.UserId, name, os.clock(), table.pack(...)) == "ok" then
				handler(player, ...)
			end
		end)
	end
	Players.PlayerRemoving:Connect(function(player)
		RemoteGate.leave(gate, player.UserId)
	end)
	return gate
end

return GateServer
