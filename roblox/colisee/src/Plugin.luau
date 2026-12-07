return function(plugin,embedded)
	local run=game:GetService("RunService")
	if run:IsRunning() then return end
	local store=game:GetService("ReplicatedStorage")
	local toolbar=plugin:CreateToolbar("Three Live · Auras v3")
	local activeReader,activeRig,activeModule
	local function stop()
		if activeReader then activeReader.clear() end
		activeReader,activeRig,activeModule=nil,nil,nil
	end
	local function selectedRig()
		local obj=game.Selection:Get()[1]
		while obj and not (obj:IsA("Model") and obj:FindFirstChildOfClass("Humanoid")) do obj=obj.Parent end
		local stage=workspace:FindFirstChild("ThreeLiveR15Stage")
		local rig=obj or (stage and stage:FindFirstChild("R15 Invocateur"))
		if rig then assert(rig.Humanoid.RigType==Enum.HumanoidRigType.R15,"Le personnage sélectionné doit être un R15") end
		return rig
	end
	local function install(source,rig)
		local dest=store:FindFirstChild("ThreeLiveAuras")
		local scripts=game.StarterPlayer.StarterPlayerScripts
		local client=scripts:FindFirstChild("ThreeLiveAuraPlayer")
		if client then
			assert(client:IsA("LocalScript") and string.find(client.Source,"ChoisirAura",1,true),"ThreeLiveAuraPlayer contient un script différent")
		end
		if not dest or dest:GetAttribute("ThreeLiveBuild")~=source:GetAttribute("ThreeLiveBuild") then
			if dest then assert(dest:IsA("ModuleScript") and dest:FindFirstChild("ClientTemplate") and dest:FindFirstChild("T1"),"Le nom ThreeLiveAuras est déjà utilisé") end
			local package=source:Clone()
			if dest then
				package:SetAttribute("DefaultAura",dest:GetAttribute("DefaultAura"))
				package:SetAttribute("UsePlayerCharacter",dest:GetAttribute("UsePlayerCharacter"))
				local oldTarget=dest:FindFirstChild("TargetRig")
				if not rig and oldTarget and not package:FindFirstChild("TargetRig") then oldTarget:Clone().Parent=package end
			end
			stop()
			if dest then
				local storage=game:GetService("ServerStorage")
				local backups=storage:FindFirstChild("ThreeLiveVersionsPrecedentes")
				assert(not backups or backups:IsA("Folder"),"Le dossier de sauvegarde est indisponible")
				if not backups then backups=Instance.new("Folder");backups.Name="ThreeLiveVersionsPrecedentes";backups.Parent=storage end
				dest.Parent=backups
			end
			package.Name="ThreeLiveAuras"; package.Parent=store
			dest=package
		end
		if rig then
			dest:SetAttribute("UsePlayerCharacter",false)
			local target=dest:FindFirstChild("TargetRig") or Instance.new("ObjectValue")
			target.Name="TargetRig";target.Value=rig;target.Parent=dest
		elseif not (dest:FindFirstChild("TargetRig") and dest.TargetRig.Value) then
			dest:SetAttribute("UsePlayerCharacter",true)
		end
		if not client then client=Instance.new("LocalScript");client.Name="ThreeLiveAuraPlayer" end
		if client.Source~=dest.ClientTemplate.Source then client.Source=dest.ClientTemplate.Source end
		client.Parent=scripts
		return dest
	end
	local catalog=embedded
	local buttons={}
	local function apply(id)
		local current=store:FindFirstChild("ThreeLiveAuras")
		if current and current:IsA("ModuleScript") and current:GetAttribute("LocalSourceImport") and current:GetAttribute("ThreeLiveSchema")==embedded:GetAttribute("ThreeLiveSchema") then catalog=current end
		local rig=selectedRig()
		local module=install(catalog,rig)
		module:SetAttribute("DefaultAura",id)
		if not rig then return module["T"..id]:GetAttribute("AuraName") end
		if rig~=activeRig or module~=activeModule then
			stop();activeReader=require(module)(rig);activeRig=rig;activeModule=module
		end
		return activeReader.equip(id)
	end
	local function refresh(source)
		for _,button in buttons do button.Enabled=false end
		catalog=source
		local folders={}
		for _,f in source:GetChildren() do if f:GetAttribute("AuraId") then table.insert(folders,f) end end
		table.sort(folders,function(a,b)return a:GetAttribute("AuraId")<b:GetAttribute("AuraId")end)
		for _,f in folders do
			local id,name=f:GetAttribute("AuraId"),f:GetAttribute("AuraName")
			if buttons[id] then buttons[id].Enabled=true;continue end
			local button=toolbar:CreateButton("ThreeLiveV3Aura"..id,name.." sur le R15 sélectionné","",name)
			buttons[id]=button
			button.Click:Connect(function()apply(id) end)
		end
	end
	local previous=store:FindFirstChild("ThreeLiveAuras")
	if previous and previous:GetAttribute("LocalSourceImport") and previous:GetAttribute("ThreeLiveSchema")==3 then
		catalog=previous
	end
	refresh(catalog)
	local busy=false
	local convert=toolbar:CreateButton("ThreeLiveReimport","Recompiler les sources du convertisseur local","", "Reconvertir les sources")
	local function reimport()
		if busy then return end
		busy=true
		local ok,err=pcall(function()
			local rig=selectedRig()
			local http=game:GetService("HttpService")
			local url="http://127.0.0.1:49331"
			local job=http:JSONDecode(http:PostAsync(url.."/build","{}",Enum.HttpContentType.ApplicationJson))
			local data
			for i=1,240 do
				task.wait(1)
				data=http:JSONDecode(http:GetAsync(url.."/status/"..job.job,true))
				if data.error then error(data.error) end
				if data.ready then break end
			end
			assert(data and data.ready,"Le convertisseur local n'a pas terminé")
			local chunks=table.create(data.parts)
			for i=1,data.parts do chunks[i]=http:GetAsync(url.."/pack/"..job.job.."/"..(i-1),true) end
			local blob=game.EncodingService:Base64Decode(buffer.fromstring(table.concat(chunks)))
			local objects=game.SerializationService:DeserializeInstancesAsync(blob)
			local package=objects[1]
			assert(#objects==1 and package:IsA("ModuleScript") and package.Name=="ThreeLiveAuras" and package:GetAttribute("ThreeLiveSchema")==3,"Paquet non reconnu")
			local module=install(package,rig)
			module:SetAttribute("LocalSourceImport",true)
			package:Destroy()
			refresh(module)
			print("Three Live · conversion installée",module:GetAttribute("ThreeLiveBuild"))
			return module:GetAttribute("ThreeLiveBuild")
		end)
		busy=false
		if not ok then error("Three Live · "..tostring(err)) end
		return err
	end
	convert.Click:Connect(function()
		local ok,err=pcall(reimport)
		if not ok then warn(err) end
	end)
	local photo=toolbar:CreateButton("ThreeLiveV3Reference","Calculer une image HDR de l’aura et du R15","","Rendu HDR")
	local widget,canvas,frame
	local rendering=false
	photo.Click:Connect(function()
		if rendering then return end
		rendering=true
		local ok,err=pcall(function()
			if not activeReader then apply(1) end
			local bytes,size=activeReader.render({width=288,height=192,avatar=true,floor=true})
			if not widget then
				widget=plugin:CreateDockWidgetPluginGuiAsync("ThreeLiveV3HDR",DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Float,false,false,576,384,192,128))
				widget.Title="Three Live · Rendu HDR"
				canvas=Instance.new("ImageLabel");canvas.Size=UDim2.fromScale(1,1);canvas.BorderSizePixel=0;canvas.BackgroundColor3=Color3.new();canvas.ScaleType=Enum.ScaleType.Fit;canvas.Parent=widget
				frame=assert(game.AssetService:CreateEditableImage({Size=size}));canvas.ImageContent=Content.fromObject(frame)
			end
			frame:WritePixelsBuffer(Vector2.zero,size,bytes);widget.Enabled=true
		end)
		rendering=false;if not ok then warn("Three Live HDR · "..tostring(err)) end
	end)
	plugin.Unloading:Connect(function()stop();if frame then frame:Destroy() end;if widget then widget:Destroy() end end)
	return {apply=apply,reimport=reimport,clear=stop}
end
