-- Optional framing and authored floor for the comparison place.
local Assets=game:GetService("AssetService")
local Encoding=game:GetService("EncodingService")
local Run=game:GetService("RunService")
local white=Color3.new(1,1,1)
local function image(folder)
	local chunks=folder:GetChildren()
	table.sort(chunks,function(a,b)return a.Name<b.Name end)
	local text={}
	for i,v in chunks do text[i]=v.Value end
	local bytes=Encoding:DecompressBuffer(Encoding:Base64Decode(buffer.fromstring(table.concat(text))),Enum.CompressionAlgorithm.Zstd)
	local side=math.sqrt(buffer.len(bytes)/4)
	local img=assert(Assets:CreateEditableImage({Size=Vector2.one*side}))
	img:WritePixelsBuffer(Vector2.zero,img.Size,bytes)
	return img
end
local function part(p)
	p.Anchored=true;p.CanCollide=false;p.CanTouch=false;p.CanQuery=false;p.CastShadow=false
	return p
end
return function(rig)
	local scene,floor,back,connection,current
	local old={}
	local library={}
	local cameraState
	local function override(obj,key,value)
		table.insert(old,{obj,key,obj[key]})
		obj[key]=value
	end
	local function restore()
		current=nil
		if connection then connection:Disconnect();connection=nil end
		if scene then scene.Parent=nil end
		for i=#old,1,-1 do local p=old[i];if p[1].Parent then p[1][p[2]]=p[3] end end
		table.clear(old)
		if cameraState then
			local cam=workspace.CurrentCamera
			cam.CameraType=cameraState[1];cam.FieldOfView=cameraState[2];cam.CFrame=cameraState[3];cam.Focus=cameraState[4]
			cameraState=nil
		end
	end
	local function makeStage()
		scene=Instance.new("Folder");scene.Name="Three Live · studio de comparaison"
		local color=image(script.Albedo);table.insert(library,color)
		local rough=image(script.Roughness);table.insert(library,rough)
		local em=assert(Assets:CreateEditableMesh())
		local v,uv={},{}
		for i,coords in {{-.5,-.5},{.5,-.5},{-.5,.5},{.5,.5}} do
			v[i]=em:AddVertex(Vector3.new(coords[1],0,coords[2]));uv[i]=em:AddUV(Vector2.new(coords[1]+.5,coords[2]+.5))
		end
		for _,t in {{1,3,2},{2,3,4}} do local f=em:AddTriangle(v[t[1]],v[t[2]],v[t[3]]);em:SetFaceUVs(f,{uv[t[1]],uv[t[2]],uv[t[3]]}) end
		local ok,content=Assets:CreateDataModelContentAsync(Content.fromObject(em));em:Destroy();assert(ok==Enum.CreateContentResult.Success)
		floor=part(Assets:CreateMeshPartAsync(content,{CollisionFidelity=Enum.CollisionFidelity.Box}))
		floor.Name="Sol Three.js";floor.Color=white;floor.Material=Enum.Material.SmoothPlastic
		local surface=Assets:CreateSurfaceAppearanceAsync({ColorMap=Content.fromObject(color),RoughnessMap=Content.fromObject(rough)})
		surface.Parent=floor;floor.Parent=scene
		back=part(Instance.new("Part"));back.Name="Fond";back.Material=Enum.Material.SmoothPlastic;back.Size=Vector3.new(125,110,1)
		back.Parent=scene
	end
	local function frame()
		if not current or not current.Parent then return end
		local cam=workspace.CurrentCamera
		local scale=current:GetAttribute("Scale")
		local basis=current.AuraOrigin.CFrame
		floor.Size=Vector3.new(48*scale,.001,48*scale)
		floor.CFrame=basis*CFrame.new(0,-.006,0)
		back.CFrame=basis*CFrame.new(0,0,-math.max(13,28*scale))
		cam.CameraType=Enum.CameraType.Scriptable
		local aspect=cam.ViewportSize.X/math.max(1,cam.ViewportSize.Y)
		cam.FieldOfView=math.deg(2*math.atan(math.tan(math.rad(20))*math.max(1,1.5/aspect)))
		local eye=basis:PointToWorldSpace(Vector3.new(0,5.6,22)*scale)
		local target=basis:PointToWorldSpace(Vector3.new(0,5,0)*scale)
		cam.CFrame=CFrame.lookAt(eye,target);cam.Focus=CFrame.new(target)
	end
	local function show(model)
		if not scene then makeStage() end
		if not cameraState then
			local cam=workspace.CurrentCamera;cameraState={cam.CameraType,cam.FieldOfView,cam.CFrame,cam.Focus}
			local player=game.Players.LocalPlayer
			if player and player.Character and player.Character~=rig then
				for _,p in player.Character:GetDescendants() do if p:IsA("BasePart") then override(p,"LocalTransparencyModifier",1) end end
			end
			local stage=rig.Parent
			if stage and stage.Name=="ThreeLiveR15Stage" then
				for _,obj in stage:GetChildren() do
					if obj~=rig then
						if obj:IsA("BasePart") then override(obj,"LocalTransparencyModifier",1) end
						for _,v in obj:GetDescendants() do
							if v:IsA("BasePart") then override(v,"LocalTransparencyModifier",1)
							elseif v:IsA("Light") or v:IsA("BillboardGui") or v:IsA("SurfaceGui") then override(v,"Enabled",false) end
						end
					end
				end
			end
		end
		current=model
		back.Color=Color3.fromHex(model:GetAttribute("SourceBackground") or "#05070f")
		scene.Parent=workspace
		frame()
		if not connection then connection=Run.RenderStepped:Connect(frame) end
	end
	return {show=show,clear=restore,destroy=function()
		restore();if scene then scene:Destroy() end;for _,o in library do o:Destroy() end
	end}
end