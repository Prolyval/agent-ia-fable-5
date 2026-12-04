--!native
--!optimize 2
local Assets=game:GetService("AssetService")
local Run=game:GetService("RunService")
local Players=game:GetService("Players")
local Shading=require(script.Parent.ShaderRuntime)
local M={}
function M.sampler(folder,width,height,ox,oy,density,source)
	local chunks=folder:GetChildren()
	table.sort(chunks,function(a,b)return a.Name<b.Name end)
	local pieces=table.create(#chunks)
	for i,item in chunks do pieces[i]=item.Value end
	local encoder=game:GetService("EncodingService")
	local packed=encoder:Base64Decode(buffer.fromstring(table.concat(pieces)))
	local data=encoder:DecompressBuffer(packed,Enum.CompressionAlgorithm.Zstd)
	assert(buffer.len(data)==width*height*2,"Champ spatial tronqué")
	return function(x,y)
		local u,v=x*density-ox,y*density-oy
		local i,j=math.floor(u),math.floor(v)
		if i<0 or j<0 or i>=width-1 or j>=height-1 then return source(x,y) end
		local fx,fy=u-i,v-j
		local p=(j*width+i)*2
		local tl,tr=buffer.readi16(data,p),buffer.readi16(data,p+2)
		p+=width*2
		local bl,br=buffer.readi16(data,p),buffer.readi16(data,p+2)
		local top=tl+(tr-tl)*fx
		return (top+(bl+(br-bl)*fx-top)*fy)/16384
	end
end
local function group(parent,kind,name)
	local v=Instance.new(kind)
	v.Name=name
	v.Parent=parent
	return v
end
-- All GUI surfaces from the import share one image and one animation timestamp.
function M.new(folder,materials,read,keep,model,rim)
	if not folder:FindFirstChild("Frames") then return nil end
	local jobs,slots={},{}
	local atlasCount,pitch=0,0
	for i,mat in materials do
		if not mat.frame or mat.mapFrom then continue end
		local side=mat.side
		local j={id=i,side=side,atlas=mat.frameAtlas,add=mat.add,seed=mat.frameSeed or .5,pose=mat.framePose}
		if j.atlas then atlasCount+=1;pitch=math.max(pitch,side);j.cell=atlasCount-1 end
		table.insert(jobs,j);slots[i]=j
	end
	if #jobs==0 then return nil end
	local alive=true
	local controller=keep(Instance.new("Folder"))
	controller.Name="ThreeLiveMaterialPlayback"
	local workers={}
	local done=group(controller,"BindableEvent","Complete")
	local cols=math.max(1,math.min(math.floor(1024/math.max(1,pitch)),math.ceil(math.sqrt(atlasCount))))
	local rows=math.ceil(atlasCount/cols)
	local atlas,content,atlasBack
	if atlasCount>0 and rows*pitch<=1024 then
		atlas=keep(assert(Assets:CreateEditableImage({Size=Vector2.new(cols*pitch,rows*pitch)}),"Budget de l’atlas animé épuisé"))
		content=Content.fromObject(atlas)
		atlasBack=buffer.create(cols*rows*pitch*pitch*4)
	end
	for _,j in jobs do
		local x,y=0,0
		if atlas and j.atlas then
			x=(j.cell%cols)*pitch;y=math.floor(j.cell/cols)*pitch
			j.image,j.content,j.rect=atlas,content,{x=x,y=y,side=j.side}
		else
			j.image=keep(assert(Assets:CreateEditableImage({Size=Vector2.one*j.side}),"Budget de la matière animée épuisé"))
			j.content=Content.fromObject(j.image)
		end
		j.x,j.y=x,y
		j.image:WritePixelsBuffer(Vector2.new(x,y),Vector2.one*j.side,read(folder["M"..j.id]))
	end
	for i,mat in materials do if mat.mapFrom and slots[mat.mapFrom] then slots[i]=slots[mat.mapFrom] end end
	local config={}
	for _,j in jobs do table.insert(config,{id=j.id,side=j.side,add=j.add,seed=j.seed,pose=j.pose}) end
	local record=group(controller,"ObjectValue","Tier");record.Value=folder
	controller:SetAttribute("Jobs",game.HttpService:JSONEncode(config))
	controller:SetAttribute("Rim",rim)
	local poolSize=8
	local seq,finished,presented=0,0,0
	local pending,currentTime,publishedTime=false,0,0
	local poolActive=true
	local results={}
	local buffers={}
	for i,j in jobs do buffers[i]=buffer.create(j.side*j.side*4) end
	local function publish()
		for i,j in jobs do
			if j.rect then
				local rowBytes=j.side*4
				local offset=(j.y*cols*pitch+j.x)*4
				for y=0,j.side-1 do
					buffer.copy(atlasBack,offset,buffers[i],y*rowBytes,rowBytes)
					offset+=cols*pitch*4
				end
			else
				j.image:WritePixelsBuffer(Vector2.zero,Vector2.one*j.side,buffers[i])
			end
		end
		if atlas then atlas:WritePixelsBuffer(Vector2.zero,atlas.Size,atlasBack) end
		publishedTime=currentTime
		presented+=1
		model:SetAttribute("MaterialFrames",presented)
		model:SetAttribute("MaterialTime",currentTime)
		pending=false
	end
	local function receive(worker,frame,bytes)
		if not alive or not poolActive or not pending or frame~=seq or results[worker] then return end
		results[worker]=true
		local offset=0
		for i,j in jobs do
			local first=math.floor((worker-1)*j.side/poolSize)
			local last=math.floor(worker*j.side/poolSize)
			local size=(last-first)*j.side*4
			buffer.copy(buffers[i],first*j.side*4,bytes,offset,size)
			offset+=size
		end
		finished+=1
		if finished==poolSize then publish() end
	end
	done.Event:Connect(receive)
	local container=if Run:IsClient() and Run:IsRunning() then Players.LocalPlayer:FindFirstChildOfClass("PlayerScripts") else nil
	if container then
		controller.Parent=container
		for i=1,poolSize do
			local a=Instance.new("Actor");a.Name="MaterialBand"..i
			a:SetAttribute("Index",i);a:SetAttribute("Count",poolSize)
			local scriptCopy=script.MaterialWorker:Clone();scriptCopy.Parent=a;scriptCopy.Enabled=true
			a.Parent=controller;workers[i]=a
		end
	end
	local localBand=1
	local slices={}
	local fallbackFrames,poses
	local env=Shading.environment(rim)
	local function fallback(t,level)
		-- Studio Edit has no running LocalScripts. Use the same compiler and present complete frames.
		local index=localBand
		if not pending then pending=true;seq+=1;finished=0;table.clear(results);currentTime=t;env.level=level end
		env.t=currentTime
		if not fallbackFrames then fallbackFrames=require(folder.Frames);poses=require(folder.Shaders) end
		for i,j in jobs do
			local first=math.floor((index-1)*j.side/poolSize)
			local last=math.floor(index*j.side/poolSize)
			local kernel=fallbackFrames[j.id]
			local key=i*poolSize+index
			if not slices[key] then slices[key]={kernel.init(j.side,first,last)} end
			env.seed=j.seed;env.idx=0;env.life=.45
			if j.pose then env.life=select(8,poses[j.pose](env)) or .45 end
			kernel.draw(buffers[i],first*j.side*4,j.side*4,slices[key][1],j.side,first,last,env,j.add)
		end
		localBand=index%poolSize+1
		if index==poolSize then publish() end
	end
	local function update(t,level)
		if not alive then return end
		if not container or not poolActive then fallback(t,level);return end
		for _,w in workers do
			local issue=w:GetAttribute("Error")
			if issue then
				poolActive=false;pending=false;seq+=1
				for _,worker in workers do worker:Destroy() end
				model:SetAttribute("MaterialWorkerError",issue)
				warn("Three Live · calcul local de secours",issue)
				fallback(t,level);return
			end
			if not w:GetAttribute("Ready") then return end
		end
		if pending then return end
		seq+=1;finished=0;table.clear(results)
		pending=true;currentTime=t
		for _,w in workers do w:SendMessage("Draw",seq,t,level) end
	end
	controller.Destroying:Connect(function()alive=false end)
	return {slots=slots,update=update,sampleTime=function()return publishedTime end}
end
return M
