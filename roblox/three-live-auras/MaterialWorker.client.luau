--!native
--!optimize 2
local actor=script:GetActor()
-- Studio also loads the template inside a locally installed plugin.
if not actor then return end
local controller=actor.Parent
local index,count=actor:GetAttribute("Index"),actor:GetAttribute("Count")
local function start()
	local tier=controller.Tier.Value
	local kernels=require(tier.Frames)
	local poses=require(tier.Shaders)
	local shading=require(tier.Parent.ShaderRuntime)
	local env=shading.environment(controller:GetAttribute("Rim"))
	local jobs=game.HttpService:JSONDecode(controller:GetAttribute("Jobs"))
	local complete=controller.Complete
	local total=0
	task.desynchronize()
	for _,j in jobs do
		j.first=math.floor((index-1)*j.side/count)
		j.last=math.floor(index*j.side/count)
		j.cache=kernels[j.id].init(j.side,j.first,j.last)
		j.draw=kernels[j.id].draw
		j.offset=total
		total+=(j.last-j.first)*j.side*4
	end
	local out=buffer.create(total)
	task.synchronize()
	local function draw(t,level)
		env.t,env.level=t,level
		local deadline=os.clock()+.004
		for _,j in jobs do
			env.seed,env.idx,env.life=j.seed,0,.45
			if j.pose then env.life=select(8,poses[j.pose](env)) or .45 end
			for row=j.first,j.last-1,4 do
				j.draw(out,j.offset+(row-j.first)*j.side*4,j.side*4,j.cache,j.side,row,math.min(row+4,j.last),env,j.add,j.first)
				if os.clock()>=deadline then task.wait();deadline=os.clock()+.004 end
			end
		end
	end
	actor:BindToMessageParallel("Draw",function(seq,t,level)
		local ok,why=xpcall(draw,debug.traceback,t,level)
		task.synchronize()
		if not ok then actor:SetAttribute("Error",tostring(why));return end
		if complete.Parent then complete:Fire(index,seq,out) end
	end)
	actor:SetAttribute("Ready",true)
end
local ok,why=xpcall(start,debug.traceback)
if not ok then task.synchronize();actor:SetAttribute("Error",tostring(why));warn("Three Live · matière",why) end
