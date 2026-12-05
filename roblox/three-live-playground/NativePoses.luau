-- Once per client, freeze the dense layers as native 3D poses.
-- All casts share the immutable meshes. Editable memory stays available for the other layers.
local asset = game:GetService("AssetService")
local cache, inProgress
local function position(data, byte)
	return Vector3.new(buffer.readi16(data, byte), buffer.readi16(data, byte + 2), buffer.readi16(data, byte + 4)) / 512
end
local function makeTopology(mesh, block, size, first, count)
	local vertices, uvIds = {}, {}
	local normal = mesh:AddNormal(Vector3.yAxis)
	local normals = {normal, normal, normal}
	local rect = block.rect
	local sourceUV, byU = {}, {}
	for j = 1, block.vertices do
		local u,v=block.uv[j*2-1],block.uv[j*2]
		if not byU[u] then byU[u]={} end
		local first=byU[u][v] or j
		byU[u][v]=first;sourceUV[j]=first
	end
	for instance = first, first + count - 1 do
		local x = rect[1] + instance % block.cols * rect[3]
		local y = rect[2] + math.floor(instance / block.cols) * rect[4]
		local offset = (instance-first) * block.vertices
		for j = 1, block.vertices do
			local u, v = block.uv[j*2-1], block.uv[j*2]
			vertices[offset+j] = mesh:AddVertex(Vector3.zero)
			uvIds[offset+j] = uvIds[offset+sourceUV[j]] or mesh:AddUV(Vector2.new((x+.5+u*(rect[3]-1))/size, (y+.5+(1-v)*(rect[4]-1))/size))
		end
		for j = 1, #block.faces, 3 do
			local a, b, c = offset+block.faces[j]+1, offset+block.faces[j+1]+1, offset+block.faces[j+2]+1
			local face = mesh:AddTriangle(vertices[a], vertices[b], vertices[c])
			mesh:SetFaceUVs(face, {uvIds[a], uvIds[b], uvIds[c]})
			mesh:SetFaceNormals(face, normals)
		end
		if instance % 400 == 399 then mesh:RemoveUnused(); task.wait() end
	end
	return vertices
end
local function generate(folder, info, decode, bounds, onProgress)
	local built, batch, temporary = {}, {}, nil
	local ok, err = xpcall(function()
		local frames = table.create(info.frames)
		for i = 0, info.frames-1 do
			frames[i+1] = decode(folder[string.format("F%03d",i)])
			if i % 12 == 11 then task.wait() end
		end
		local totalVertices, completed = 0, 0
		for _, block in info.blocks do
			if block.dense then
				totalVertices += block.instances*block.vertices
			end
		end
		for k, block in info.blocks do
			if not block.dense then continue end
			local groups = {}
			built[k] = groups
			local step = math.max(1,math.min(math.floor(18500/block.vertices), math.floor(15000/(#block.faces/3))))
			for first = 0, block.instances-1, step do
				local poses = {}
				table.insert(groups,poses)
				temporary = assert(asset:CreateEditableMesh(), "Mémoire insuffisante pour préparer "..block.name)
				local ids = makeTopology(temporary, block, info.size, first, math.min(step,block.instances-first))
				bounds(temporary, 16)
				temporary:RemoveUnused()
				local values = table.create(#ids)
				local previous, template
				for i, frame in frames do
					local start = (block.streamOffset+first*block.vertices)*6
					local xyz = buffer.readstring(frame, start, #ids*6)
					if xyz ~= previous then
						template = nil
						if xyz:find("[^%z]") then
							for j = 1, #ids do values[j] = position(frame, start+(j-1)*6) end
							temporary:BatchSetValues(ids,values)
							local result, content = asset:CreateDataModelContentAsync(Content.fromObject(temporary))
							assert(result == Enum.CreateContentResult.Success, block.name.." "..tostring(result))
							template = asset:CreateMeshPartAsync(content, {CollisionFidelity=Enum.CollisionFidelity.Box})
							template.Name = block.name
							template.DoubleSided = true
							table.insert(batch, template)
						end
						previous = xyz
					end
					poses[i] = template
					if i % 8 == 7 then
						if onProgress then onProgress((completed + #ids*i/#frames)/totalVertices) end
						task.wait()
					end
				end
				completed += #ids
				temporary:Destroy()
				temporary = nil
			end
		end
	end, debug.traceback)
	if temporary then temporary:Destroy() end
	if not ok then
		for _, part in batch do part:Destroy() end
		error(err,0)
	end
	return built
end
return function(folder, info, decode, bounds, onProgress)
	while inProgress do task.wait() end
	if cache then return cache end
	inProgress = true
	local ok, value = pcall(generate, folder, info, decode, bounds, onProgress)
	inProgress = false
	if not ok then error(value,2) end
	cache = value
	return cache
end
