-- SPDX-License-Identifier: GPL-2.0-or-later
-- Runs inside OBS for tests/e2e_sources.mjs. It reads commands from a file in VERSEFLOO_TEST_DIR and writes
-- each result to another file there, so it needs no network port. Without that variable it does nothing.
--
-- command.txt: a number that goes up each time, the command, then its arguments, each on its own line
-- result.txt:  the same number, "ok" or "error", then the result
local obs = obslua
local dir = os.getenv("VERSEFLOO_TEST_DIR")
local last = 0
local types = { "versefloo_scripture", "versefloo_lyrics", "versefloo_presentation" }

function script_description()
	return "Used only by VerseFloo's automatic tests."
end

--- Calls `action` with the named source, then releases it.
local function with_source(name, action)
	local source = obs.obs_get_source_by_name(name)
	if source == nil then
		error("no source called " .. name)
	end
	local ok, result = pcall(action, source)
	obs.obs_source_release(source)
	if not ok then
		error(result)
	end
	return result
end

--- Creates a source in a scene, then calls `action` with it, if given. OBS changes the name if it is
--- already used, even by a source that is still being deleted, so `action` must use this source itself
--- and never look it up by name.
local function create_in(scene_name, id, name, json, action)
	return with_source(scene_name, function(scene_source)
		local settings = obs.obs_data_create_from_json(json or "{}")
		local source = obs.obs_source_create(id, name, settings, nil)
		obs.obs_data_release(settings)
		if source == nil then
			error("could not create " .. id)
		end
		obs.obs_scene_add(obs.obs_scene_from_source(scene_source), source)
		local ok, problem = true, nil
		if action ~= nil then
			ok, problem = pcall(action, source)
		end
		obs.obs_source_release(source)
		if not ok then
			error(problem)
		end
		return name
	end)
end

local function update(source, json)
	local settings = obs.obs_data_create_from_json(json)
	obs.obs_source_update(source, settings)
	obs.obs_data_release(settings)
end

local commands = {}

--- Makes a scene if it does not exist, and switches to it.
function commands.scene(name)
	local source = obs.obs_get_source_by_name(name)
	if source == nil then
		local scene = obs.obs_scene_create(name)
		source = obs.obs_source_get_ref(obs.obs_scene_get_source(scene))
		obs.obs_scene_release(scene)
	end
	obs.obs_frontend_set_current_scene(source)
	obs.obs_source_release(source)
	return name
end

function commands.add(scene, id, name, json)
	return create_in(scene, id, name, json)
end

--- Deletes a source, the way the user deleting it in OBS would.
function commands.remove(name)
	return with_source(name, function(source)
		obs.obs_source_remove(source)
		return tostring(obs.obs_source_removed(source))
	end)
end

function commands.set(name, json)
	return with_source(name, function(source)
		update(source, json)
		return name
	end)
end

function commands.settings(name)
	return with_source(name, function(source)
		local settings = obs.obs_source_get_settings(source)
		local json = obs.obs_data_get_json(settings)
		obs.obs_data_release(settings)
		return json
	end)
end

function commands.size(name)
	return with_source(name, function(source)
		return obs.obs_source_get_width(source) .. "x" .. obs.obs_source_get_height(source)
	end)
end

--- Opens the source's properties the way OBS does, and presses its Refresh button.
function commands.refresh(name)
	return with_source(name, function(source)
		local props = obs.obs_source_properties(source)
		local button = obs.obs_properties_get(props, "refresh")
		local found = button ~= nil
		if found then
			obs.obs_property_button_clicked(button, source)
		end
		obs.obs_properties_destroy(props)
		return tostring(found)
	end)
end

--- Opens a source's settings window.
function commands.properties(name)
	return with_source(name, function(source)
		obs.obs_frontend_open_source_properties(source)
		return name
	end)
end

--- Saves a picture of one source in VERSEFLOO_TEST_DIR. OBS saves it shortly after this returns.
function commands.shot(name)
	return with_source(name, function(source)
		obs.obs_frontend_take_source_screenshot(source)
		return name
	end)
end

local stressed = 0

--- Creates and deletes many sources of every type while they are in a scene, and changes half of them
--- first. Returns how many were deleted.
function commands.stress(scene, count)
	local deleted = 0
	for i = 1, tonumber(count) do
		stressed = stressed + 1
		create_in(scene, types[i % 3 + 1], "stress " .. stressed, '{"width":640,"height":360}', function(source)
			if i % 2 == 0 then
				update(source, '{"width":320,"height":' .. (180 + i % 50) .. '}')
			end
			obs.obs_source_remove(source)
			if obs.obs_source_removed(source) then
				deleted = deleted + 1
			end
		end)
	end
	return deleted
end

--- Frame times: the average in milliseconds, then late frames and all frames since OBS started.
function commands.frames()
	return string.format("%.3f %d %d", obs.obs_get_average_frame_time_ns() / 1000000, obs.obs_get_lagged_frames(), obs.obs_get_total_frames())
end

local function read_command()
	local file = io.open(dir .. "/command.txt", "r")
	if file == nil then
		return nil
	end
	local lines = {}
	for line in file:lines() do
		lines[#lines + 1] = line
	end
	file:close()
	return tonumber(lines[1]), lines
end

local function poll()
	local number, lines = read_command()
	if number == nil or number <= last then
		return
	end
	last = number
	local command = commands[lines[2]]
	local ok, result
	if command == nil then
		ok, result = false, "no such command"
	else
		ok, result = pcall(command, unpack(lines, 3))
	end
	local file = assert(io.open(dir .. "/result.tmp", "w"))
	file:write(number, "\n", ok and "ok" or "error", "\n", tostring(result), "\n")
	file:close()
	os.remove(dir .. "/result.txt")
	os.rename(dir .. "/result.tmp", dir .. "/result.txt")
end

function script_load()
	if dir == nil then
		return
	end
	-- otherwise OBS would save pictures in the user's own Videos folder
	local config = obs.obs_frontend_get_profile_config()
	obs.config_set_string(config, "SimpleOutput", "FilePath", dir)
	obs.config_set_string(config, "AdvOut", "RecFilePath", dir)
	os.remove(dir .. "/command.txt")
	os.remove(dir .. "/result.txt")
	obs.timer_add(poll, 50)
end
