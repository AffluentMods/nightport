--!strict
-- HitRewind behind a RemoteEvent. Type-checked against the engine's definitions, not run in Studio.
-- The client fires (target, the server time at which it saw the hit). Everything else is the server's own knowledge.
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local HitRewind = require("../modules/HitRewind")

local HitServer = {}

type Struck = { swing: string, who: { [Player]: boolean } }

-- openSwing: the id of the swing this player may land right now, from the server's own Combo. nil: none.
function HitServer.start(
	claim: RemoteEvent,
	rules: HitRewind.Rules,
	openSwing: (Player) -> string?,
	land: (attacker: Player, target: Player) -> ()
): () -> ()
	local histories: { [Player]: HitRewind.History } = {}
	local struck: { [Player]: Struck } = {}
	local spawns: { [Player]: RBXScriptConnection } = {}
	local links: { RBXScriptConnection } = {}

	local function root(player: Player): BasePart?
		local character = player.Character
		local part = character and character:FindFirstChild("HumanoidRootPart")
		return if part and part:IsA("BasePart") then part else nil
	end

	local function watch(player: Player)
		histories[player] = HitRewind.history(rules.maxRewind + 0.1)
		-- A respawn is no movement.
		spawns[player] = player.CharacterAdded:Connect(function()
			local h = histories[player]
			if h then
				HitRewind.cut(h)
			end
		end)
	end

	for _, player in Players:GetPlayers() do
		watch(player)
	end
	table.insert(links, Players.PlayerAdded:Connect(watch))
	table.insert(
		links,
		Players.PlayerRemoving:Connect(function(player)
			histories[player], struck[player] = nil, nil
			if spawns[player] then
				spawns[player]:Disconnect()
				spawns[player] = nil
			end
		end)
	)
	table.insert(
		links,
		RunService.Heartbeat:Connect(function()
			local now = workspace:GetServerTimeNow()
			for player, h in histories do
				local part = root(player)
				if part then
					local p = part.Position
					HitRewind.record(h, now, p.X, p.Y, p.Z)
				end
			end
		end)
	)
	table.insert(
		links,
		claim.OnServerEvent:Connect(function(attacker: Player, target: any, seenAt: any)
			if typeof(target) ~= "Instance" or not target:IsA("Player") or type(seenAt) ~= "number" then
				return
			end
			local swing, from, h = openSwing(attacker), root(attacker), histories[target]
			if target == attacker or not swing or not from or not h then
				return
			end
			local last = struck[attacker]
			local done: Struck = if last and last.swing == swing then last else { swing = swing, who = {} }
			struck[attacker] = done
			if done.who[target] then
				return -- one swing hits each target once
			end
			local now = workspace:GetServerTimeNow()
			local p, look = from.Position, from.CFrame.LookVector
			local pose = { t = now, x = p.X, y = p.Y, z = p.Z }
			if HitRewind.judge(h, pose, { x = look.X, z = look.Z }, seenAt, now, rules) then
				done.who[target] = true
				land(attacker, target)
			end
		end)
	)

	return function()
		for _, link in links do
			link:Disconnect()
		end
		for _, link in spawns do
			link:Disconnect()
		end
	end
end

return HitServer
