--!native
--!optimize 2
local HDR=require(script.Parent.HDR)
local Motion=require(script.Parent.Motion)
local Shading=require(script.Parent.ShaderRuntime)
local R={}
local function lin(x)return if x<=.04045 then x/12.92 else ((x+.055)/1.055)^2.4 end
function R.linear(c) return Vector3.new(lin(c.R),lin(c.G),lin(c.B)) end
local function unit(v) return if v.Magnitude>1e-12 then v.Unit else Vector3.zero end
local function v3(p) return Vector3.new(p[1],p[2],p[3]) end
local function lightSurface(base,em,rough,metal,n,world,eye,lights)
	local direction=unit(eye-world)
	local sky=lights.sky
	local irradiance=lights.ground:Lerp(sky,n.Y*.5+.5)
	local diffuse=base*(1-metal)/math.pi
	local f0=Vector3.one*.04*(1-metal)+base*metal
	local total=em+diffuse*irradiance
	local av=math.max(.0525,rough)^4
	local nv=math.clamp(n:Dot(direction),0,1)
	for _,l in lights do
		if typeof(l)~="table" then continue end
		local ray=l.direction
		local color=l.color
		if not ray then
			local delta=l.pos-world;local distance=delta.Magnitude
			ray=unit(delta)
			local window=math.clamp(1-(distance/l.range)^4,0,1)
			color*=window^2/math.max(distance^l.decay,.01)
		end
		local nl=math.clamp(n:Dot(ray),0,1)
		if nl>0 then
			local half=unit(ray+direction)
			local nh=math.clamp(n:Dot(half),0,1)
			local vh=math.clamp(direction:Dot(half),0,1)
			local f=2^((-5.55473*vh-6.98316)*vh)
			local distribution=av/(math.pi*((nh^2*(av-1)+1)^2))
			local vis=.5/math.max(nl*math.sqrt(av+(1-av)*nv^2)+nv*math.sqrt(av+(1-av)*nl^2),1e-6)
			total+=color*nl*(diffuse+(f0*(1-f)+Vector3.one*f)*vis*distribution)
		end
	end
	return total
end
local keys={u=1,v=2,lx=3,ly=4,lz=5,px=6,py=7,pz=8,nx=9,ny=10,nz=11,aBright=12}
local function assignInputs(e,us,ls,wp,ns,bs)
	e.u,e.v=us.X,us.Y
	e.lx,e.ly,e.lz=ls.X,ls.Y,ls.Z
	e.px,e.py,e.pz=wp.X,wp.Y,wp.Z
	e.nx,e.ny,e.nz=ns.X,ns.Y,ns.Z;e.aBright=bs
end
local function lerpVertex(a,b,t)
	return {d=a.d+(b.d-a.d)*t,cam=a.cam:Lerp(b.cam,t),world=a.world:Lerp(b.world,t),lp=a.lp:Lerp(b.lp,t),
		uv=a.uv:Lerp(b.uv,t),n=a.n:Lerp(b.n,t),bright=a.bright+(b.bright-a.bright)*t}
end
local function clip(poly,z,near)
	local prev=poly[#poly];local output={}
	for _,cur in poly do
		local a,b=if near then prev.d>=z else prev.d<=z,if near then cur.d>=z else cur.d<=z
		if a~=b then table.insert(output,lerpVertex(prev,cur,(z-prev.d)/(cur.d-prev.d))) end
		if b then table.insert(output,cur) end
		prev=cur
	end
	return output
end
local function topLeft(a,b)
	return b.y<a.y or (a.y==b.y and b.x>a.x)
end
local function raster(tri,mat,env,scene)
	local a,b,c=tri[1],tri[2],tri[3]
	local ar=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
	if math.abs(ar)<1e-9 then return end
	local front=(ar<0)~=mat.mirror
	if (mat.side==0 and not front) or (mat.side==1 and front) then return end
	if ar<0 then b,c=c,b;ar=-ar end
	local w,h=scene.w,scene.h
	local lower,upper=if scene.msaa then .125 else .5,if scene.msaa then .875 else .5
	local x0=math.max(0,math.ceil(math.min(a.x,b.x,c.x)-upper))
	local x1=math.min(w-1,math.floor(math.max(a.x,b.x,c.x)-lower))
	local y0=math.max(0,math.ceil(math.min(a.y,b.y,c.y)-upper))
	local y1=math.min(h-1,math.floor(math.max(a.y,b.y,c.y)-lower))
	local ab,bc,ca=topLeft(a,b),topLeft(b,c),topLeft(c,a)
	local function weights(x,y)
		local x0=((b.x-x)*(c.y-y)-(b.y-y)*(c.x-x))/ar
		local x1=((c.x-x)*(a.y-y)-(c.y-y)*(a.x-x))/ar
		return x0,x1,1-x0-x1
	end
	local function interp(k,l,m)
		k/=a.d;l/=b.d;m/=c.d
		local d=1/(k+l+m);k*=d;l*=d;m*=d
		return a.uv*k+b.uv*l+c.uv*m,a.lp*k+b.lp*l+c.lp*m,a.world*k+b.world*l+c.world*m,
			unit(a.n*k+b.n*l+c.n*m),a.bright*k+b.bright*l+c.bright*m,d
	end
	local function inside(k,l,m)
		return k>=-1e-8 and l>=-1e-8 and m>=-1e-8 and (k>1e-8 or bc) and (l>1e-8 or ca) and (m>1e-8 or ab)
	end
	for y=y0,y1 do
		for x=x0,x1 do
			local k,l,m=weights(x+.5,y+.5)
			local i=y*w+x+1
			local z=1/(k/a.d+l/b.d+m/c.d)
			local mask=0
			if scene.msaa then
				for j,offset in scene.pattern do
					local p,q,r=weights(x+offset.X,y+offset.Y)
					if not inside(p,q,r) then continue end
					local d=1/(p/a.d+q/b.d+r/c.d)
					local slot=(i-1)*4+j
					if not mat.test or d<=scene.depth[slot]+1e-6 then
						mask=bit32.bor(mask,bit32.lshift(1,j-1))
						if mat.write then scene.depth[slot]=d end
					end
				end
				if mask==0 then continue end
			else
				if not inside(k,l,m) or (mat.test and z>scene.depth[i]+1e-6) then continue end
				if mat.write then scene.depth[i]=z end
			end
			local uv,localPos,world,n,bright=interp(k,l,m)
			assignInputs(env,uv,localPos,world,n,bright)
			for q,needed in mat.peers do
				local dx=if bit32.band(q,1)==0 then 0 elseif x%2==0 then 1 else -1
				local dy=if bit32.band(q,2)==0 then 0 elseif y%2==0 then 1 else -1
				local u,p,wp,norm,br=interp(weights(x+.5+dx,y+.5+dy))
				local vals={u.X,u.Y,p.X,p.Y,p.Z,wp.X,wp.Y,wp.Z,norm.X,norm.Y,norm.Z,br}
				for _,key in needed do env[key[1]]=vals[key[2]] end
			end
			local rgb,alpha
			if mat.physical then
				local r,g,b,er,eg,eb,rough,metal=mat.physical(env)
				rgb=lightSurface(Vector3.new(r,g,b),Vector3.new(er,eg,eb),rough,metal,n,world,scene.eye,scene.lights)
				alpha=mat.opacity
				if mat.fog then local t=math.clamp((z-scene.fog[1])/(scene.fog[2]-scene.fog[1]),0,1);rgb=rgb:Lerp(scene.background,t*t*(3-2*t)) end
			else
				local r,g,b,v=mat.shader(env)
				rgb=Vector3.new(r,g,b);alpha=v
			end
			local function blend(data,slot)
				if mat.add then data[slot]+=rgb*alpha
				elseif mat.transparent then data[slot]=data[slot]:Lerp(rgb,alpha)
				else data[slot]=rgb end
			end
			if scene.msaa then
				for j=1,4 do if bit32.btest(mask,bit32.lshift(1,j-1)) then blend(scene.colors,(i-1)*4+j) end end
			else blend(scene.tex.data,i) end
		end
	end
end
local function style(m,shaders,mirror)
	local peers={}
	for _,key in m.quadKeys or {} do
		local field,q=key:match("^(.-)Q([123])$");local lane=tonumber(q)
		peers[lane]=peers[lane] or {};table.insert(peers[lane],{key,assert(keys[field])})
	end
	return {add=m.add,side=m.faceSide or 2,mirror=mirror==true,write=m.depthWrite==true,test=m.depthTest~=false,
		transparent=m.transparent or m.kind=="field",shader=shaders[m.shader],physical=if m.physical then shaders[m.physical] else nil,
		peers=peers,fog=m.lit,opacity=m.opacity or 1}
end
local function emitTriangle(a,b,c,mat,env,s)
	local near,far=.1,300
	local poly={a,b,c}
	if a.d<near or b.d<near or c.d<near then poly=clip(poly,near,true);if #poly<3 then return end end
	if a.d>far or b.d>far or c.d>far then poly=clip(poly,far,false);if #poly<3 then return end end
	for _,p in poly do
		if not p.x then p.x=s.w*.5+p.cam.X*s.focal/p.d;p.y=s.h*.5-p.cam.Y*s.focal/p.d end
	end
	for i=2,#poly-1 do raster({poly[1],poly[i],poly[i+1]},mat,env,s) end
end
-- When mesh editing is unavailable, query the existing Roblox collision surface.
-- Transform rays back into the captured pose so an animated rig does not smear.
local function collisionBody(body,camera,s)
	local nearX,nearY,farX,farY=s.w,s.h,0,0
	for _,x in {-1,1} do for _,y in {-1,1} do for _,z in {-1,1} do
		local c=camera:PointToObjectSpace(body.frame:PointToWorldSpace(body.size*Vector3.new(x,y,z)*.5))
		if -c.Z<.1 then nearX,nearY,farX,farY=0,0,s.w-1,s.h-1 else
			local px,py=s.w*.5+c.X*s.focal/-c.Z,s.h*.5-c.Y*s.focal/-c.Z
			nearX=math.min(nearX,math.floor(px));farX=math.max(farX,math.ceil(px))
			nearY=math.min(nearY,math.floor(py));farY=math.max(farY,math.ceil(py))
		end
	end end end
	local params=RaycastParams.new();params.FilterType=Enum.RaycastFilterType.Include;params.FilterDescendantsInstances={body.part}
	local localEye=body.frame:PointToObjectSpace(s.eye)*body.unit
	local cf=body.part.CFrame
	local origin=cf:PointToWorldSpace(localEye)
	local pattern=if s.msaa then s.pattern else {Vector2.new(.5,.5)}
	for y=math.max(0,nearY),math.min(s.h-1,farY) do for x=math.max(0,nearX),math.min(s.w-1,farX) do
		for j,delta in pattern do
			local ray=camera:VectorToWorldSpace(Vector3.new((x+delta.X-s.w*.5)/s.focal,(s.h*.5-y-delta.Y)/s.focal,-1))
			local dir=cf:VectorToWorldSpace(body.frame:VectorToObjectSpace(ray))*body.unit
			local hit=workspace:Raycast(origin,dir*300,params)
			if not hit then continue end
			local world=body.frame:PointToWorldSpace(cf:PointToObjectSpace(hit.Position)/body.unit)
			local d=-camera:PointToObjectSpace(world).Z
			local i=(y*s.w+x)*#pattern+j
			if d<.1 or d>=s.depth[i] then continue end
			local n=body.frame:VectorToWorldSpace(cf:VectorToObjectSpace(hit.Normal))
			local rgb=lightSurface(body.color,Vector3.zero,.8,0,n,world,s.eye,s.lights)
			local colors=if s.msaa then s.colors else s.tex.data
			colors[i]=rgb
			s.depth[i]=d
		end
	end end
end
function R.render(d,shaders,motionFactory,opts)
	opts=opts or {}
	local w=math.clamp(math.floor(opts.width or 192),32,1024)
	local h=math.clamp(math.floor(opts.height or 128),32,1024)
	local time=opts.time or 0
	local env=Shading.environment(d.look.rim);env.t=time
	local phase=math.clamp((opts.age or time)/d.post.fadeIn,0,1)
	env.level=opts.level or phase^2*(3-2*phase)
	local camera=opts.camera or CFrame.lookAt(Vector3.new(0,5.6,22),Vector3.new(0,5,0))
	local eye=camera.Position;env.cx,env.cy,env.cz=eye.X,eye.Y,eye.Z
	local player=motionFactory(Motion);player.step(time,eye)
	local background=R.linear(Color3.fromHex(d.look.bg or "#05070f"))
	local setting=d.illumination
	local lights={sky=R.linear(Color3.fromHex(setting.sky))*setting.hemisphereIntensity,ground=R.linear(Color3.fromHex(setting.ground))*setting.hemisphereIntensity}
	table.insert(lights,{direction=v3(setting.direction),color=R.linear(Color3.fromHex(setting.key))*setting.keyIntensity})
	for _,src in d.lights do table.insert(lights,{pos=v3(src.p),range=src.distance,decay=src.decay,
		color=R.linear(Color3.fromHex(src.color))*src.intensity*env.level}) end
	local s={w=w,h=h,fog=setting.fog,eye=eye,lights=lights,background=background,tex=HDR.texture(w,h),depth=table.create(w*h,math.huge),
		focal=h*.5/math.tan(math.rad(opts.fov or 40)*.5)}
	s.msaa=opts.samples~=1
	if s.msaa then
		s.pattern={Vector2.new(.375,.875),Vector2.new(.875,.625),Vector2.new(.125,.375),Vector2.new(.625,.125)}
		s.depth=table.create(w*h*4,math.huge);s.colors=table.create(w*h*4,background)
	else table.move(table.create(w*h,background),1,w*h,1,s.tex.data) end
	local function point(world,lp,n,uv,bright)
		local cp=camera:PointToObjectSpace(world)
		return {cam=cp,d=-cp.Z,world=world,lp=lp,n=n,uv=uv,bright=bright or 1}
	end
	local last=os.clock()
	local function yieldWork()
		if os.clock()-last>.018 then task.wait();last=os.clock();if opts.cancel and opts.cancel() then error("Rendu annulé",0) end end
	end
	if opts.floor then
		local f=style(d.stageFloor,shaders,false);f.write=true;f.test=true;f.fog=true
		local vertices={}
		for i,p in {{-80,-80},{80,-80},{-80,80},{80,80}} do
			local wp=Vector3.new(p[1],0,p[2])
			vertices[i]=point(wp,wp,Vector3.yAxis,Vector2.new(.5+p[1]/160,.5-p[2]/160))
		end
		emitTriangle(vertices[1],vertices[3],vertices[2],f,env,s);yieldWork()
		emitTriangle(vertices[2],vertices[3],vertices[4],f,env,s);yieldWork()
	end
	for _,body in opts.body or {} do
		if body.mesh.collision then collisionBody(body,camera,s);yieldWork();continue end
		local color=body.color
		local material={side=2,test=true,write=true,opacity=1,peers={},physical=function()
			return color.X,color.Y,color.Z,0,0,0,.8,0
		end}
		local vertices={}
		for i,p in body.mesh.positions do
			local wp=body.frame:PointToWorldSpace(p*body.scale)
			vertices[i]=point(wp,p,body.frame:VectorToWorldSpace(body.mesh.normals[i]/body.scale).Unit,Vector2.zero)
		end
		for j=1,#body.mesh.faces,3 do local f=body.mesh.faces
			emitTriangle(vertices[f[j]],vertices[f[j+1]],vertices[f[j+2]],material,env,s)
			if j%120==1 then yieldWork() end
		end
	end
	local queue={}
	for i,node in d.nodes do
		if env.level<=.001 then break end
		if node.batchOf or node.environment then continue end
		local m=d.mats[node.mat];local mat=style(m,shaders,node.mirror)
		local matrix=player.objects[i].matrixWorld
		table.insert(queue,{index=i,node=node,mat=mat,order=node.order,depth=-camera:PointToObjectSpace(matrix.p).Z})
	end
	table.sort(queue,function(a,b)
		if (a.mat.transparent==true)~=(b.mat.transparent==true) then return b.mat.transparent==true end
		if a.order~=b.order then return a.order<b.order end
		if a.depth~=b.depth then return if a.mat.transparent then a.depth>b.depth else a.depth<b.depth end
		return a.index<b.index
	end)
	for _,entry in queue do
		local i,node,mat=entry.index,entry.node,entry.mat
		local matrix=player.objects[i].matrixWorld
		if node.field then
			local field=d.fields[node.field]
			for idx,seed in field.seeds do
				env.seed,env.idx=seed,idx-1
				local x,y,z,size,sx,sy,r,life=shaders[field.pose](env)
				env.life=life
				local mid=matrix:point(Vector3.new(x,y,z))
				local points={}
				for j,q in {{-.5,-.5},{.5,-.5},{-.5,.5},{.5,.5}} do
					local x0,y0=q[1]*size*sx,q[2]*size*sy
					local wp=mid+camera.RightVector*(x0*math.cos(r)-y0*math.sin(r))+camera.UpVector*(x0*math.sin(r)+y0*math.cos(r))
					points[j]=point(wp,Vector3.zero,Vector3.zAxis,Vector2.new(q[1]+.5,q[2]+.5))
				end
				emitTriangle(points[1],points[2],points[3],mat,env,s)
				emitTriangle(points[3],points[2],points[4],mat,env,s)
				yieldWork()
			end
		else
			local geo=d.geos[node.geo]
			local vertices={}
			local a,b,c=matrix.y:Cross(matrix.z),matrix.z:Cross(matrix.x),matrix.x:Cross(matrix.y)
			local sign=if matrix.x:Dot(a)<0 then -1 else 1
			local function vert(j,lp,bright)
				local n,t=geo.n[j],geo.uv[j]
				vertices[j]=point(matrix:point(lp),lp,unit(a*n[1]+b*n[2]+c*n[3])*sign,Vector2.new(t[1],t[2]),bright)
			end
			if geo.dynamic then
				local offset=0
				local inverse=if #geo.dynamicSlots>1 then Motion.matrix():copy(matrix):invert() else nil
				for z,slot in geo.dynamicSlots do
					local attrs=player.objects[slot].geometry.attributes
					local coords=attrs.position.array;local br=attrs.aBright and attrs.aBright.array
					for j=1,geo.dynamicCounts[z] do
						local k=(j-1)*3;local p=Vector3.new(coords[k+1],coords[k+2],coords[k+3]);if z>1 then p=inverse:point(player.objects[slot].matrixWorld:point(p)) end
						vert(offset+j,p,br and br[j] or 1)
					end
					offset+=geo.dynamicCounts[z]
				end
			else for j,p in geo.v do vert(j,v3(p),1) end end
			for j=1,#geo.f,3 do local f=geo.f
				emitTriangle(vertices[f[j]],vertices[f[j+1]],vertices[f[j+2]],mat,env,s)
				if j%120==1 then yieldWork() end
			end
		end
		yieldWork()
	end
	if s.msaa then for i=1,w*h do local j=(i-1)*4;s.tex.data[i]=(s.colors[j+1]+s.colors[j+2]+s.colors[j+3]+s.colors[j+4])*.25 end end
	return HDR.resolve(s.tex,d.post),Vector2.new(w,h)
end
return R
