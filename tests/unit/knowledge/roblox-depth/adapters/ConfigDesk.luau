--!strict
-- Switches filled from experience configs. Server only: ConfigService can't be used on a client.
local ConfigService = game:GetService("ConfigService")
local Switches = require("../modules/Switches")

local snapshot: ConfigSnapshot? = nil
local waiting = false
local ConfigDesk = {}

local function fetch()
	local ok, answer = pcall(function()
		return ConfigService:GetConfigAsync()
	end)
	if ok then
		snapshot = answer
		answer.UpdateAvailable:Connect(function()
			waiting = true -- not now: the round that runs keeps its numbers
		end)
	else
		warn(`Configs: {answer}. The defaults are used.`)
	end
end

function ConfigDesk.start()
	task.spawn(fetch)
end

-- Call this between two rounds. Every value is there, whatever happened to the service.
function ConfigDesk.forRound(all: { [string]: Switches.Switch }): { [string]: any }
	local now = snapshot
	if not now then
		task.spawn(fetch)
	elseif waiting then
		waiting = false
		now:Refresh()
	end
	local values, problems = Switches.take(all, function(name)
		return if now then now:GetValue(name) else nil
	end)
	for _, problem in problems do
		warn(`Config {problem}`)
	end
	return values
end

return ConfigDesk
