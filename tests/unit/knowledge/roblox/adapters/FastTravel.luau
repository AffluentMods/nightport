--!strict
-- Moves a player far away in a streamed world only when there is ground to stand on. Server only. Type-checked
-- against the engine's definitions, not run in Studio.
local FastTravel = {}

local busy: { [Player]: boolean } = {}

-- "ok" or why not. The caller has checked already that this player may go there.
function FastTravel.go(player: Player, to: Vector3): string
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	if busy[player] or not character or not root or not root:IsA("BasePart") then
		return "not now"
	end
	busy[player] = true
	-- Asks for the region first. It may time out or fail; the ground check decides, not this call.
	pcall(function()
		player:RequestStreamAroundAsync(to, 5)
	end)
	local rules = RaycastParams.new()
	rules.FilterType = Enum.RaycastFilterType.Exclude
	rules.FilterDescendantsInstances = { character }
	local ground = workspace:Raycast(to + Vector3.new(0, 20, 0), Vector3.new(0, -60, 0), rules)
	local answer = "no ground there"
	if player.Character ~= character or not root:IsDescendantOf(workspace) then
		answer = "not now" -- died or left while waiting
	elseif ground then
		character:PivotTo(CFrame.new(ground.Position + Vector3.new(0, 4, 0)))
		root.AssemblyLinearVelocity = Vector3.zero
		answer = "ok"
	end
	busy[player] = nil
	return answer
end

return FastTravel
