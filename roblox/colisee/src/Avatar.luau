--!optimize 2
local Assets=game:GetService("AssetService")
local Raster=require(script.Parent.Raster)
local library=setmetatable({},{__mode="k"})
local function makePrimitive(part)
	local positions,normals,faces={},{},{}
	local function face(a,b,c)
		local n=(b-a):Cross(c-a)
		if n.Magnitude<1e-8 then return end
		for _,p in {a,b,c} do table.insert(positions,p);table.insert(normals,n.Unit);table.insert(faces,#positions) end
	end
	local function quad(a,b,c,d) face(a,b,c);face(a,c,d) end
	if part:IsA("Part") and part.Shape==Enum.PartType.Cylinder then
		for i=0,23 do
			local a,b=i*math.pi/12,(i+1)*math.pi/12
			local v=Vector3.new(-.5,math.cos(a)*.5,math.sin(a)*.5)
			local w=Vector3.new(-.5,math.cos(b)*.5,math.sin(b)*.5)
			quad(v,w,w+Vector3.xAxis,v+Vector3.xAxis)
			face(Vector3.new(-.5,0,0),w,v);face(Vector3.new(.5,0,0),v+Vector3.xAxis,w+Vector3.xAxis)
		end
	elseif part:IsA("Part") and part.Shape==Enum.PartType.Ball then
		local function p(a,b)return Vector3.new(math.cos(a)*math.cos(b),math.sin(b),math.sin(a)*math.cos(b))*.5 end
		for i=0,19 do for j=0,11 do local a,b=i*math.pi/10,j*math.pi/12-math.pi/2
			quad(p(a,b),p(a,b+math.pi/12),p(a+math.pi/10,b+math.pi/12),p(a+math.pi/10,b))
		end end
	else
		for _,axis in {Vector3.xAxis,Vector3.yAxis,Vector3.zAxis} do
			local x=if axis==Vector3.xAxis then Vector3.yAxis else Vector3.xAxis
			for _,sign in {-1,1} do
				local n=axis*sign;local y=n:Cross(x)
				quad((n-x-y)*.5,(n+x-y)*.5,(n+x+y)*.5,(n-x+y)*.5)
			end
		end
	end
	return {positions=positions,normals=normals,faces=faces,dimensions=Vector3.one}
end
local function readMesh(part)
	if not part:IsA("MeshPart") then return makePrimitive(part) end
	local allowed,em=pcall(function()return Assets:CreateEditableMeshAsync(part.MeshContent,{FixedSize=true}) end)
	if not allowed or not em then return {collision=true,dimensions=part.Size} end
	local ok,result=pcall(function()
		local positions,normals,faces,lookup={},{},{},{}
		for j,id in em:GetFaces() do
			local v,n=em:GetFaceVertices(id),em:GetFaceNormals(id)
			local normal=(em:GetPosition(v[2])-em:GetPosition(v[1])):Cross(em:GetPosition(v[3])-em:GetPosition(v[1]))
			for k,vi in v do
				local ni=n[k]
				local key=tostring(vi).."/"..tostring(ni or id)
				if not lookup[key] then
					table.insert(positions,em:GetPosition(vi))
					local vn=if ni then em:GetNormal(ni) else normal
					table.insert(normals,if vn.Magnitude>1e-8 then vn.Unit else Vector3.yAxis)
					lookup[key]=#positions
				end
				table.insert(faces,lookup[key])
			end
			if j%800==0 then task.wait() end
		end
		return {positions=positions,normals=normals,faces=faces,dimensions=part.MeshSize}
	end)
	em:Destroy()
	if not ok then error(result) end
	return result
end
return function(rig,basis,scale)
	local body={}
	-- Snapshot all poses before the first mesh read can yield.
	for _,p in rig:GetDescendants() do
		if p:IsA("BasePart") and p.Name~="HumanoidRootPart" and p.Transparency<.95 and not p:FindFirstAncestorWhichIsA("Tool") then
			local parent=p:FindFirstAncestorOfClass("Model")
			if parent~=rig then continue end
			local cf=basis:ToObjectSpace(p.CFrame)
			table.insert(body,{part=p,frame=CFrame.new(cf.Position/scale)*cf.Rotation,size=p.Size/scale,unit=scale,color=Raster.linear(p.Color)})
		end
	end
	for _,item in body do
		local m=library[item.part]
		if not m then m=readMesh(item.part);library[item.part]=m end
		item.mesh=m;item.scale=item.size/m.dimensions
	end
	return body
end
