--!optimize 2
local Assets=game:GetService("AssetService")
local Encoding=game:GetService("EncodingService")
local Http=game:GetService("HttpService")
local Run=game:GetService("RunService")
local Shading=require(script.ShaderRuntime)
local Motion=require(script.Motion)
local LiveMaterials=require(script.LiveMaterials)
local avatar=require(script.Avatar)
local Raster=require(script.Raster)
local white=Color3.new(1,1,1)
local halfTurn=CFrame.Angles(0,math.pi,0)
local minimum=Vector3.one*.001
local options={CollisionFidelity=Enum.CollisionFidelity.Box}
local bloomUsers=0
local post,cameraChanged
local function acquirePost()
	bloomUsers+=1
	if bloomUsers==1 then
		post=Instance.new("BloomEffect")
		post.Name="Three Live · bloom"
		-- The source thresholds scene-linear HDR. Roblox composites the converted
		-- surfaces at display range. These gains are calibrated on the reference scene.
		post.Intensity=script:GetAttribute("BloomStrength")*.4
		post.Threshold=script:GetAttribute("BloomThreshold")*.86
		post.Size=math.clamp(16+66*script:GetAttribute("BloomRadius"),0,56)
		post.Parent=workspace.CurrentCamera
		cameraChanged=workspace:GetPropertyChangedSignal("CurrentCamera"):Connect(function()post.Parent=workspace.CurrentCamera end)
	end
	return function()
		bloomUsers-=1
		if bloomUsers==0 then cameraChanged:Disconnect();post:Destroy();post=nil end
	end
end
local function decode(s) return Encoding:Base64Decode(buffer.fromstring(s)) end
local function read(folder)
	local pieces=folder:GetChildren()
	table.sort(pieces,function(a,b)return a.Name<b.Name end)
	local strings=table.create(#pieces)
	for i,v in pieces do strings[i]=v.Value end
	return Encoding:DecompressBuffer(decode(table.concat(strings)),Enum.CompressionAlgorithm.Zstd)
end
local function partSettings(p)
	p.Anchored=true
	p.CanCollide=false
	p.CanTouch=false
	p.CanQuery=false
	p.CastShadow=false
	if p:IsA("MeshPart") then p.DoubleSided=true end
	return p
end
local function rectangle(q,content,side,region)
	local p=partSettings(Instance.new("Part"))
	p.Transparency=1
	p:SetAttribute("ThreeRectangle",true)
	for _,face in {Enum.NormalId.Back,Enum.NormalId.Front} do
		local gui=Instance.new("SurfaceGui")
		gui.Name="ThreeSurface"
		gui.Face=face
		gui.SizingMode=Enum.SurfaceGuiSizingMode.FixedSize
		gui.CanvasSize=Vector2.one*side
		gui.LightInfluence=0
		gui.Brightness=1
		gui.AlwaysOnTop=false
		gui.Parent=p
		local image=Instance.new("ImageLabel")
		image.Size=UDim2.fromScale(1,1)
		image.BackgroundTransparency=1
		image.ImageContent=content
		if region then
			image.ImageRectOffset=Vector2.new(region.x,region.y)
			image.ImageRectSize=Vector2.one*region.side
		end
		if face==Enum.NormalId.Front then
			image.ImageRectOffset=if region then Vector2.new(region.x+region.side,region.y) else Vector2.new(side,0)
			image.ImageRectSize=Vector2.new(-side,side)
		end
		image.Parent=gui
	end
	return {p=p,center=Vector3.new(unpack(q.center)),u=Vector3.new(unpack(q.u)),v=Vector3.new(unpack(q.v))}
end
local function geometry(g,node,atlas,retain,yieldBuild)
	local em=retain(assert(Assets:CreateEditableMesh(),"Budget EditableMesh épuisé"))
	local ids,uv,normals,colorIds={},{},{},{}
	local positions,normalCache,uvCache={},{},{}
	local lo=Vector3.one*1e7
	local hi=-lo
	if g.bounds then
		lo=Vector3.new(unpack(g.bounds[1]))
		hi=Vector3.new(unpack(g.bounds[2]))
	else
		for _,v in g.v do
			local p=Vector3.new(unpack(v))
			lo=lo:Min(p); hi=hi:Max(p)
		end
	end
	local sign=Vector3.new(if node.mirror then -1 else 1,1,1)
	local pivot=(hi+lo)*.5
	if g.bounds then
		-- Stable bounds keep a rewritten lightning mesh registered to its source origin.
		local low=em:AddVertex((lo-pivot)*sign)
		local high=em:AddVertex((hi-pivot)*sign)
		local middle=em:AddVertex(Vector3.zero)
		em:AddTriangle(low,high,middle)
	end
	for i,coords in g.v do
		local pos=(Vector3.new(unpack(coords))-pivot)*sign
		local id=if not g.dynamic then positions[pos] else nil
		if not id then id=em:AddVertex(pos);positions[pos]=id end
		ids[i]=id
		local t=g.uv[i]
		if node.firstFace==nil then
			local v=Vector2.new(t[1],1-t[2])
			if not uvCache[v] then uvCache[v]=em:AddUV(v) end
			uv[i]=uvCache[v]
		end
		local n=Vector3.new(unpack(g.n[i]))*sign
		if n.Magnitude>.01 then
			if not normalCache[n] then normalCache[n]=em:AddNormal(n.Unit) end
			normals[i]=normalCache[n]
		end
		if g.dynamic then
			colorIds[i]=em:AddColor(white,1)
		end
		if i%1500==0 then yieldBuild() end
	end
	for f=1,#g.f,3 do
		local i,j,k=g.f[f],g.f[f+1],g.f[f+2]
		-- Source polyhedra sometimes repeat a pole twice in a triangle.
		if ids[i]==ids[j] or ids[j]==ids[k] or ids[k]==ids[i] then continue end
		local a,b,c
		if node.firstFace~=nil then
			local index=node.firstFace+(f-1)/3
			local x=(index%atlas.cols)*atlas.cell
			local y=math.floor(index/atlas.cols)*atlas.cell
			local near,far=1.5,atlas.cell-1.5
			a=em:AddUV(Vector2.new(x+near,y+near)/atlas.side)
			b=em:AddUV(Vector2.new(x+far,y+near)/atlas.side)
			c=em:AddUV(Vector2.new(x+near,y+far)/atlas.side)
		else
			a,b,c=uv[i],uv[j],uv[k]
		end
		if node.mirror then j,k=k,j;b,c=c,b end
		local face=em:AddTriangle(ids[i],ids[j],ids[k])
		em:SetFaceUVs(face,{a,b,c})
		if normals[i] and normals[j] and normals[k] then em:SetFaceNormals(face,{normals[i],normals[j],normals[k]}) end
		if g.dynamic then em:SetFaceColors(face,{colorIds[i],colorIds[j],colorIds[k]}) end
		if f%4500==1 and f>1 then yieldBuild() end
	end
	local content=Content.fromObject(em)
	if not g.dynamic then
		local result,immutable=Assets:CreateDataModelContentAsync(content)
		assert(result==Enum.CreateContentResult.Success,"Création du maillage "..tostring(result))
		content=immutable
		em:Destroy()
	end
	local part=retain(partSettings(Assets:CreateMeshPartAsync(content,options)))
	return {template=part,pivot=pivot,size=(hi-lo):Max(minimum),em=em,ids=ids,colors=colorIds,sign=sign}
end
local bodyNames={}
-- The geometry and decoded topology of a rank are immutable. Each wearer
-- still owns its authored motion, deformers, lighting and material playback.
local rankPools={}
local function releaseObjects(objects)
	for i=#objects,1,-1 do objects[i]:Destroy() end
	table.clear(objects)
end
local function acquireRank(folder)
	local pool=rankPools[folder]
	if not pool then
		pool={data=Http:JSONDecode(buffer.tostring(read(folder.Data))),users=0,geometry={}}
		rankPools[folder]=pool
	end
	pool.users+=1
	return pool,{Destroy=function()
		pool.users-=1
		if pool.users==0 then
			rankPools[folder]=nil
			for _,entry in pool.geometry do releaseObjects(entry.owned) end
		end
	end}
end
local function staticGeometry(pool,key,src,node,atlas,yieldBuild)
	while true do
		local entry=pool.geometry[key]
		if not entry then
			entry={owned={}}
			pool.geometry[key]=entry
			local function keep(object)
				table.insert(entry.owned,object)
				return object
			end
			local ok,result=pcall(geometry,src,node,atlas,keep,yieldBuild)
			if not ok then
				pool.geometry[key]=nil
				releaseObjects(entry.owned)
				error(result,0)
			end
			entry.result=result
			return result,false
		end
		if entry.result then return entry.result,true end
		yieldBuild()
	end
end
for _,v in Enum.BodyPartR15:GetEnumItems() do if v.Name~="RootPart" and v.Name~="Unknown" then bodyNames[v.Name]=true end end
local function measure(rig,root)
	local low,high=math.huge,-math.huge
	for _,p in rig:GetChildren() do
		if p:IsA("BasePart") and bodyNames[p.Name] then
			local cf=root.CFrame:ToObjectSpace(p.CFrame)
			local half=p.Size*.5
			local extent=math.abs(cf.RightVector.Y)*half.X+math.abs(cf.UpVector.Y)*half.Y+math.abs(cf.LookVector.Y)*half.Z
			low=math.min(low,cf.Y-extent)
			high=math.max(high,cf.Y+extent)
		end
	end
	assert(high>low,"Corps R15 incomplet")
	return (high-low)/6.825,-low
end
local function makeLights(model,base,data,scale)
	local lights={}
	for i,src in data do
		local anchor=Instance.new("Attachment")
		anchor.Name=if i==1 then "FrontLightOrigin" else "BackLightOrigin"
		anchor.Position=Vector3.new(unpack(src.p))*scale
		anchor.Parent=base
		local l=Instance.new("PointLight")
		l.Name=if i==1 then "AuraLight" else "BackLight"
		l.Color=Color3.fromHex(src.color)
		local near,far=src.distance*.14,src.distance*.40
		local function attenuation(d) return (1-(d/src.distance)^4)^2/d^src.decay end
		local ratio=math.sqrt(attenuation(far)/attenuation(near))
		local range=(far-ratio*near)/(1-ratio)
		l.Range=math.min(60,range*scale)
		l.Brightness=src.intensity*attenuation(near)/(1-near/range)^2
		l.Shadows=false
		l:SetAttribute("ThreeIntensity",src.intensity)
		l:SetAttribute("ThreeDecay",src.decay)
		l.Parent=anchor
		table.insert(lights,{l,l.Brightness})
	end
	return lights
end
return function(rig,placement)
	placement=placement or {}
	local root=placement.root or rig:FindFirstChild("HumanoidRootPart")
	assert(root and root:IsA("BasePart") and root:IsDescendantOf(rig),"Le porteur doit contenir sa pièce d’ancrage")
	local scaleOverride,footOverride=placement.scale,placement.footOffset
	if scaleOverride~=nil or footOverride~=nil then
		assert(type(scaleOverride)=="number" and scaleOverride>0 and scaleOverride<math.huge
			and type(footOverride)=="number" and math.abs(footOverride)<math.huge,"Indiquer scale et footOffset en studs")
	end
	local serial=0
	local active,connection,renderConnection,resetClock,releasePost,renderReference,fade
	local request=0
	local epoch=os.clock()
	local serverEpoch
	local function effectTime()
		if serverEpoch then return math.max(0,workspace:GetServerTimeNow()-serverEpoch) end
		return os.clock()-epoch
	end
	local retained={}
	local function dispose(bag)
		for j=#bag,1,-1 do bag[j]:Destroy() end
		table.clear(bag)
	end
	local function clear()
		serial+=1
		resetClock=nil;renderReference=nil;fade=nil
		if releasePost then releasePost();releasePost=nil end
		if renderConnection then renderConnection:Disconnect();renderConnection=nil end
		if connection then connection:Disconnect();connection=nil end
		if active then active:Destroy();active=nil end
		dispose(retained)
	end
	local function equip(n,startedAt)
		assert(startedAt==nil or (type(startedAt)=="number" and math.abs(startedAt)<math.huge),"startedAt doit être une heure serveur")
		request+=1
		local token=request
		if fade and n~=0 then local previous=fade;local duration=previous();if duration>0 then task.wait(duration) end;if token~=request then return end end
		clear()
		if n==0 then return end
		assert(type(n)=="number" and n%1==0,"Indice d'aura invalide")
		local folder=assert(script:FindFirstChild("T"..n),"Aura absente")
		local version=serial
		serverEpoch=startedAt
		local shaders=require(folder.Shaders)
		local motionFactory=require(folder.Motion)
		local playback=motionFactory(Motion)
		local bag={}
		local function keep(o)table.insert(bag,o);return o end
		local function yieldBuild()
			task.wait()
			if version~=serial or not root.Parent then error("Conversion annulée") end
		end
		local model=Instance.new("Model")
		model.Archivable=false
		model:SetAttribute("ThreeLiveVersion",3)
		local function build()
			local pool,lease=acquireRank(folder)
			keep(lease)
			local d=pool.data
			assert(d.schema==3,"Version de conversion inconnue")
			model.Name=d.name
			local scale,foot=scaleOverride,footOverride
			if scale==nil then scale,foot=measure(rig,root) end
			local base=partSettings(Instance.new("Part"))
			base.Name="AuraOrigin";base.Transparency=1;base.Size=Vector3.one*.01;base.Parent=model
			local lights=makeLights(model,base,d.lights,scale)
			local surface,image,jobs,textures={},{},{},{}
			local env=Shading.environment(d.look.rim)
			local live=LiveMaterials.new(folder,d.mats,read,keep,model,d.look.rim)
			local faceImage,faceMaterial
			if d.faceAtlas then
				local side=d.faceAtlas.side
				faceImage=keep(assert(Assets:CreateEditableImage({Size=Vector2.one*side}),"Budget d'image des facettes épuisé"))
				faceImage:WritePixelsBuffer(Vector2.zero,faceImage.Size,read(folder.Faces))
				local content=Content.fromObject(faceImage)
				faceMaterial=keep(Assets:CreateSurfaceAppearanceAsync({ColorMap=content,EmissiveMask=content}))
				faceMaterial.EmissiveStrength=.70
			end
			for i,mat in d.mats do
				if mat.side then
					local previous=mat.mapFrom
					if previous then
						surface[i],image[i]=surface[previous],image[previous]
						continue
					end
					local animated=live and live.slots[i]
					local im=if animated then animated.image else keep(assert(Assets:CreateEditableImage({Size=Vector2.one*mat.side}),"Budget EditableImage épuisé"))
					if not animated then
						local data=read(folder["M"..i])
						assert(buffer.len(data)==4*mat.side^2,"Texture tronquée")
						im:WritePixelsBuffer(Vector2.zero,im.Size,data)
					end
					local content=if animated then animated.content else Content.fromObject(im)
					image[i]=content
					if mat.kind~="field" and not (animated and animated.rect) then
						local sa=keep(Assets:CreateSurfaceAppearanceAsync({ColorMap=content,EmissiveMask=content}))
						sa.AlphaMode=if mat.add or mat.opacity<1 then Enum.AlphaMode.Transparency else Enum.AlphaMode.Overlay
						sa.EmissiveStrength=if mat.add then .42 else .38
						surface[i]=sa
					end
					if mat.moving and not mat.shared and not animated then
						local cache=if mat.cache then read(folder["C"..i]) else nil
						table.insert(textures,{image=im,shader=shaders[mat.compute or mat.shader],add=mat.add,side=mat.side,
							cache=cache,columns=mat.cache or 0,block=32,x=0,y=0,seed=.5,work=buffer.create(mat.side*mat.side*4)})
					end
				end
				if i%4==0 then yieldBuild() end
			end
			local meshCache,instances,particles,kinetic={},{},{},{}
			local angular={}
			local built,reused=0,0
			local count=#d.nodes
			local totalParticles=0
			for i,node in d.nodes do
				if node.batchOf then continue end
				local mat=d.mats[node.mat]
				if node.field then
					local field=d.fields[node.field]
					totalParticles+=#field.seeds
					particles[i]=Shading.particles(model,base,field,mat,image[node.mat],shaders,live and live.slots[node.mat] and live.slots[node.mat].rect)
				else
					local src=d.geos[node.geo]
					if src.quad and mat.kind=="surface" then
						local rect=rectangle(src.quad,image[node.mat],mat.side,live and live.slots[node.mat] and live.slots[node.mat].rect)
						rect.p.Name=if node.environment then "GroundEmission" else "Mesh"..i
						rect.p:SetAttribute("ThreeMaterial",node.mat)
						if node.mirror then rect.p:SetAttribute("ReflectedX",true) end
						rect.p.Parent=model
						if node.angularMotion and live and live.slots[node.mat] then
							rect.speed=node.angularMotion.speed
							rect.p:SetAttribute("ImportedAngularVelocity",rect.speed)
							table.insert(angular,rect)
						end
						instances[i]=rect
						continue
					end
					local key=tostring(node.geo).."/"..tostring(node.mirror)
					local geo=if node.firstFace~=nil then nil else meshCache[key]
					if not geo then
						if src.dynamic then
							geo=geometry(src,node,d.faceAtlas,keep,yieldBuild)
						else
							local shared
							geo,shared=staticGeometry(pool,key.."/"..tostring(node.firstFace),src,node,d.faceAtlas,yieldBuild)
							if shared then reused+=1 else built+=1 end
						end
						if node.firstFace==nil then meshCache[key]=geo end
						if src.dynamic then
							table.insert(kinetic,{g=geo,source=src})
						end
					end
					local p=geo.template:Clone()
					p.Name=if node.environment then "GroundEmission" else "Mesh"..i
					p.Color=white
					p.Material=Enum.Material.SmoothPlastic
					if surface[node.mat] then
						surface[node.mat]:Clone().Parent=p
						p.Transparency=if mat.add or mat.opacity<1 then .012 else 0
					elseif node.firstFace~=nil then
						local sa=faceMaterial:Clone()
						sa.EmissiveStrength=if mat.lit then .14 else .70
						sa.Parent=p
						p.Transparency=1-mat.opacity
					else error("Matière sans adaptateur") end
					p:SetAttribute("ThreeMaterial",node.mat)
					if node.mirror then p:SetAttribute("ReflectedX",true) end
					p.Parent=model
					instances[i]={p=p,geo=geo}
					if node.firstFace~=nil then
						table.insert(jobs,{slot=i,source=src,shader=shaders[mat.shader],atlas=d.faceAtlas,
							image=faceImage,first=node.firstFace,index=1,bytes=buffer.create(d.faceAtlas.cell^2*4)})
					end
				end
				if i%6==0 then yieldBuild() end
			end
			local cframes,scales={},{}
			local jidx,tidx=1,1
			local graphics={};for _,o in model:GetDescendants() do if o:IsA("BasePart") or o:IsA("LayerCollector") then table.insert(graphics,o) end end
			local visible=true
			local fadeEpoch=os.clock()
			local fadeFrom=0
			local fading=false
			local function updateAngles(t,basis)
				if #angular==0 then return end
				local elapsed=t-live.sampleTime()
				for _,rect in angular do
					if rect.relative then rect.p.CFrame=basis*rect.relative*CFrame.Angles(0,0,(rect.speed*elapsed)%(2*math.pi)) end
				end
			end
			local function tick(t,age)
				local phase=math.clamp(if fading then fadeFrom-age/d.post.fadeOut else age/d.post.fadeIn,0,1)
				env.level=phase*phase*(3-2*phase)
				for _,v in lights do v[1].Brightness=v[2]*env.level end
				local show=env.level>.001
				if show~=visible then
					for _,o in graphics do if o:IsA("BasePart") then o.LocalTransparencyModifier=if show then 0 else 1 else o.Enabled=show end end
					visible=show
				end
				local basis=root.CFrame*CFrame.new(0,-foot,0)*halfTurn
				base.CFrame=basis
				local cam=workspace.CurrentCamera
				if cam then
					local v=basis:PointToObjectSpace(cam.CFrame.Position)/scale
					env.cx,env.cy,env.cz=v.X,v.Y,v.Z
				end
				env.t=t
				playback.step(t,Vector3.new(env.cx,env.cy,env.cz))
				for i=1,count do
					if d.nodes[i].batchOf then continue end
					local cf,stretch=Motion.pose(playback.objects[i].matrixWorld)
					cframes[i],scales[i]=cf,stretch
					if particles[i] then particles[i](env,cf,stretch,scale) else
						local entry=instances[i]
						if entry.center then
							local pos=cf:PointToWorldSpace(entry.center*stretch)*scale
							local u=cf:VectorToWorldSpace(entry.u*stretch)
							local v=cf:VectorToWorldSpace(entry.v*stretch)
							entry.p.Size=Vector3.new(math.max(.001,u.Magnitude*scale),math.max(.001,v.Magnitude*scale),.001)
							if u.Magnitude>1e-5 and v.Magnitude>1e-5 then
								local relative=CFrame.fromMatrix(pos,u.Unit,v.Unit,u:Cross(v).Unit)
								if entry.speed then entry.relative=relative else entry.p.CFrame=basis*relative end
							end
						else
							local pos=cf:PointToWorldSpace(entry.geo.pivot*stretch)*scale
							entry.p.Size=(entry.geo.size*stretch:Abs()*scale):Max(minimum)
							entry.p.CFrame=basis*CFrame.new(pos)*cf.Rotation
						end
					end
				end
				for _,k in kinetic do
					local g,offset=k.g,0
					local primary=playback.objects[k.source.dynamicSlots[1]].matrixWorld
					local inverse=if #k.source.dynamicSlots>1 then Motion.matrix():copy(primary):invert() else nil
					for j,slot in k.source.dynamicSlots do
						local attrs=playback.objects[slot].geometry.attributes
						local coords=attrs.position.array
						local bright=attrs.aBright and attrs.aBright.array
						for v=1,k.source.dynamicCounts[j] do
							local off=(v-1)*3
							local p=Vector3.new(coords[off+1],coords[off+2],coords[off+3])
							if j>1 then p=inverse:point(playback.objects[slot].matrixWorld:point(p)) end
							g.em:SetPosition(g.ids[offset+v],(p-g.pivot)*g.sign)
							if bright then local b=math.clamp(bright[v],0,1);g.em:SetColor(g.colors[offset+v],Color3.new(b,b,b)) end
						end
						offset+=k.source.dynamicCounts[j]
					end
				end
				if live then live.update(t,env.level);updateAngles(t,basis) end
				local now=os.clock
				local deadline=now()+.0015
				while #jobs>0 and now()<deadline do
					local job=jobs[jidx]
					env.du,env.dv=1/256,1/256
					Shading.face(job,env,cframes[job.slot],scales[job.slot])
					job.index+=3
					if job.index>#job.source.f then job.index=1 end
					jidx=jidx%#jobs+1
				end
				if #textures>0 then
					local tile=textures[tidx]
					local endShade=now()+.002
					repeat Shading.texture(tile,env) until now()>=endShade
					tidx=tidx%#textures+1
				end
			end
			model:SetAttribute("SourceMeshes",count-1)
			model:SetAttribute("Particles",totalParticles)
			model:SetAttribute("Deformers",d.deformers)
			model:SetAttribute("DeformationBuffers",#kinetic)
			model:SetAttribute("Scale",scale)
			model:SetAttribute("StaticMeshesBuilt",built)
			model:SetAttribute("StaticMeshesReused",reused)
			model:SetAttribute("SourceBackground",d.look.bg or "#05070f")
			if version~=serial then return end
			tick(effectTime(),0)
			model.Parent=rig
			active=model
			releasePost=acquirePost()
			retained=bag
			fade=function()
				local now=os.clock();fadeFrom=if fading then math.clamp(fadeFrom-(now-fadeEpoch)/d.post.fadeOut,0,1) else math.clamp((now-fadeEpoch)/d.post.fadeIn,0,1)
				fadeEpoch=now;fading=true;return fadeFrom*d.post.fadeOut
			end
			renderReference=function(options)
				local opts=table.clone(options or {})
				if opts.time==nil then opts.time=effectTime() end
				if opts.age==nil and (not options or options.time==nil) then opts.age=os.clock()-fadeEpoch end
				if opts.level==nil and (not options or options.time==nil) then opts.level=env.level end
				local basis=root.CFrame*CFrame.new(0,-foot,0)*halfTurn
				if opts.liveCamera and workspace.CurrentCamera then
					local camera=workspace.CurrentCamera
					local cf=basis:ToObjectSpace(camera.CFrame)
					opts.camera=CFrame.new(cf.Position/scale)*cf.Rotation;opts.fov=camera.FieldOfView
				end
				if opts.avatar then opts.body=avatar(rig,basis,scale) end
				opts.cancel=function()return version~=serial end
				return Raster.render(d,shaders,motionFactory,opts)
			end
			resetClock=function(t)
				serverEpoch=nil
				epoch=os.clock()-t;fadeEpoch=os.clock()-t;fading=false
				tick(t,t)
			end
			if #angular>0 and Run:IsRunning() and Run:IsClient() then
				renderConnection=Run.PreRender:Connect(function()
					if root.Parent and model.Parent then updateAngles(effectTime(),root.CFrame*CFrame.new(0,-foot,0)*halfTurn) end
				end)
			end
			connection=Run.Heartbeat:Connect(function()
				if not root.Parent or not model.Parent then clear();return end
				tick(effectTime(),os.clock()-fadeEpoch)
			end)
		end
		local ok,err=xpcall(build,debug.traceback)
		if version~=serial or not ok then
			model:Destroy()
			dispose(bag)
			if version==serial and not ok then error(err) end
			return
		end
		return model.Name
	end
	return {equip=equip,clear=function()request+=1;clear() end,render=function(options)assert(renderReference,"Équipe une aura");return renderReference(options) end,seek=function(t)
		if resetClock then resetClock(math.max(0,t)) end
	end}
end
