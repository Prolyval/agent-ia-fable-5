--!native
--!optimize 2
local M = {}
local white = Color3.new(1,1,1)
local cacheNames={"k0","k1","k2","k3","k4","k5","k6","k7"}
local function fit(x)
	return (x*(x+.0245786)-.000090537)/(x*(.983729*(x+.432951))+.238081)
end
local function gamma(x)
	return if x <= .0031308 then x*12.92 else 1.055*x^(1/2.4)-.055
end
function M.pixel(r,g,b,alpha,additive)
	local exposure = .92/.6
	local x = fit(math.max(0,(.59719*r+.35458*g+.04823*b)*exposure))
	local y = fit(math.max(0,(.076*r+.90834*g+.01566*b)*exposure))
	local z = fit(math.max(0,(.0284*r+.13383*g+.83777*b)*exposure))
	r=math.clamp(1.60475*x-.53108*y-.07367*z,0,1)
	g=math.clamp(-.10208*x+1.10813*y-.00605*z,0,1)
	b=math.clamp(-.00327*x-.07276*y+1.07602*z,0,1)
	local cover=if additive then math.max(r,g,b) else 1
	local inv=1/math.max(cover,1e-8)
	return gamma(r*inv),gamma(g*inv),gamma(b*inv),math.clamp(alpha*cover,0,1)
end
-- Indexed inverse sRGB thresholds preserve the original eight-bit rounding.
local levels,quantized=table.create(256),table.create(4097)
for i=0,254 do
	local y=(i+.5)/255
	levels[i+1]=if y<=.04045 then y/12.92 else ((y+.055)/1.055)^2.4
end
levels[256]=math.huge
for i=0,4096 do quantized[i+1]=math.round(255*gamma(i/4096)) end
local function gammaByte(x)
	x=math.clamp(x,0,1)
	local value=quantized[math.floor(x*4096)+1]
	return if x>=levels[value+1] then value+1 else value
end
function M.packedPixel(r,g,b,a,additive)
	if additive and (a<=0 or (r==0 and g==0 and b==0)) then return 0 end
	local exposure=.92/.6
	local x=fit(math.max(0,(.59719*r+.35458*g+.04823*b)*exposure))
	local y=fit(math.max(0,(.076*r+.90834*g+.01566*b)*exposure))
	local z=fit(math.max(0,(.0284*r+.13383*g+.83777*b)*exposure))
	r=math.clamp(1.60475*x-.53108*y-.07367*z,0,1)
	g=math.clamp(-.10208*x+1.10813*y-.00605*z,0,1)
	b=math.clamp(-.00327*x-.07276*y+1.07602*z,0,1)
	local cover=if additive then math.max(r,g,b) else 1
	local inv=1/math.max(cover,1e-8)
	return gammaByte(r*inv)+256*gammaByte(g*inv)+65536*gammaByte(b*inv)+16777216*math.round(255*math.clamp(a*cover,0,1))
end
function M.environment(rim)
	local c=Color3.fromHex(rim)
	local function linear(x) return if x<=.04045 then x/12.92 else ((x+.055)/1.055)^2.4 end
	return {level=1,rx=linear(c.R),ry=linear(c.G),rz=linear(c.B),u=.5,v=.5,t=0,du=1/256,dv=1/256,
		lx=0,ly=0,lz=0,px=0,py=0,pz=0,nx=0,ny=0,nz=1,cx=0,cy=5.6,cz=22,seed=.5,idx=0,life=.5,aBright=1}
end
local varying={"lx","ly","lz","px","py","pz","nx","ny","nz","aBright"}
function M.quad(e,uvOnly)
	local dx=if math.floor(e.u/e.du)%2==0 then e.du else -e.du
	local dy=if math.floor(e.v/e.dv)%2==0 then e.dv else -e.dv
	e.uQ1,e.uQ2,e.uQ3=e.u+dx,e.u,e.u+dx
	e.vQ1,e.vQ2,e.vQ3=e.v,e.v+dy,e.v+dy
	if uvOnly then return end
	for _,v in varying do local n=e[v];e[v.."Q1"],e[v.."Q2"],e[v.."Q3"]=n,n,n end
end
function M.exactFrame(shade)
	return {init=function()return nil end,draw=function(out,offset,stride,_cache,side,first,last,e,add)
		e.du,e.dv=1/side,1/side
		for y=first,last-1 do
			e.v=1-(y+.5)/side
			local p=offset+(y-first)*stride
			for x=0,side-1 do
				e.u=(x+.5)/side;M.quad(e,true)
				local r,g,b,a=shade(e)
				buffer.writeu32(out,p,M.packedPixel(r,g,b,a,add));p+=4
			end
		end
	end}
end
function M.particles(model,base,field,mat,content,functions,region)
	local records={}
	for i,seed in field.seeds do
		local attachment=Instance.new("Attachment")
		attachment.Name="P"..i
		attachment.Parent=base
		local gui=Instance.new("BillboardGui")
		gui.Name="Particle"..i
		gui.AlwaysOnTop=false
		gui.LightInfluence=0
		gui.Brightness=1
		gui.ClipsDescendants=false
		gui.Adornee=attachment
		gui.Parent=model
		local image=Instance.new("ImageLabel")
		image.Name="Surface"
		image.BackgroundTransparency=1
		image.AnchorPoint=Vector2.one*.5
		image.Position=UDim2.fromScale(.5,.5)
		image.ImageContent=content
		if region then image.ImageRectOffset=Vector2.new(region.x,region.y);image.ImageRectSize=Vector2.one*region.side end
		image.Parent=gui
		records[i]={seed,attachment,gui,image}
	end
	local pose,shade=functions[field.pose],functions[field.shade]
	local uvOnly=true
	for _,key in mat.quadKeys or {} do if not key:match("^[uv]Q") then uvOnly=false end end
	return function(e,cf,stretch,scale)
		local u,v=mat.anchor[1],mat.anchor[2]
		for i,record in records do
			e.seed,e.idx,e.u,e.v=record[1],i-1,u,v
			local x,y,z,size,sx,sy,rot,life=pose(e)
			local width,height=math.abs(sx*size*scale),math.abs(sy*size*scale)
			local box=math.max(width,height,.0001)*1.415
			record[2].Position=cf:PointToWorldSpace(Vector3.new(x,y,z)*stretch)*scale
			record[3].Size=UDim2.fromScale(box,box)
			local label=record[4]
			label.Size=UDim2.fromScale(width/box,height/box)
			label.Rotation=-math.deg(rot)
			e.life=life
			if field.shared then
				M.quad(e,uvOnly)
				local r,g,b,a=shade(e)
				local rr,gg,bb,aa=M.pixel(r,g,b,a,mat.add)
				label.ImageColor3=Color3.new(rr,gg,bb)
				label.ImageTransparency=1-aa
			end
		end
	end
end
-- Mesh colours use the original normal, UV, local position and the actual camera.
local function vertex(job,e,cf,stretch,i)
	local p,n,uv=job.source.v[i],job.source.n[i],job.source.uv[i]
	local v=cf:PointToWorldSpace(Vector3.new(p[1],p[2],p[3])*stretch)
	local normal=cf:VectorToWorldSpace(Vector3.new(n[1],n[2],n[3])/stretch)
	if normal.Magnitude>1e-7 then normal=normal.Unit end
	e.lx,e.ly,e.lz=p[1],p[2],p[3]
	e.px,e.py,e.pz=v.X,v.Y,v.Z
	e.nx,e.ny,e.nz=normal.X,normal.Y,normal.Z
	e.u,e.v=uv[1],uv[2]
	M.quad(e)
	local r,g,b,a=job.shader(e)
	local rr,gg,bb=M.pixel(r,g,b,a,false)
	return Vector3.new(rr,gg,bb)*255
end
function M.face(job,e,cf,stretch)
	local indices=job.source.f
	local i,k=job.index,job.atlas.cell
	local a=vertex(job,e,cf,stretch,indices[i])
	local b=vertex(job,e,cf,stretch,indices[i+1])-a
	local c=vertex(job,e,cf,stretch,indices[i+2])-a
	for y=0,k-1 do
		for x=0,k-1 do
			local u,v=math.max(0,(x-1)/(k-3)),math.max(0,(y-1)/(k-3))
			local den=math.max(1,u+v)
			local color=a+b*(u/den)+c*(v/den)
			buffer.writeu32(job.bytes,(y*k+x)*4,math.round(color.X)+256*math.round(color.Y)+65536*math.round(color.Z)+4278190080)
		end
	end
	local index=job.first+(i-1)/3
	job.image:WritePixelsBuffer(Vector2.new(index%job.atlas.cols,math.floor(index/job.atlas.cols))*k,Vector2.one*k,job.bytes)
end
-- Compute into a second buffer at one timestamp. Only present a complete surface.
function M.texture(job,e)
	local side=job.side
	local n=math.min(job.block,side-job.x)
	if job.x==0 and job.y==0 then job.time=e.t;job.level=e.level end
	local time,level=e.t,e.level
	e.t,e.level=job.time,job.level
	e.du,e.dv=1/side,1/side
	e.v=1-(job.y+.5)/side
	e.seed,e.life=job.seed,.45
	for i=0,n-1 do
		e.u=(job.x+i+.5)/side
		local pos=job.y*side+job.x+i
		if job.cache then
			local offset=pos*job.columns*4
			for j=0,job.columns-1 do e[cacheNames[j+1]]=buffer.readf32(job.cache,offset+j*4) end
		end
		M.quad(e)
		local r,g,b,a=job.shader(e)
		local rr,gg,bb,aa=M.pixel(r,g,b,a,job.add)
		buffer.writeu32(job.work,4*pos,math.round(rr*255)+256*math.round(gg*255)+65536*math.round(bb*255)+16777216*math.round(aa*255))
	end
	e.t,e.level=time,level
	job.x+=n
	if job.x==side then
		job.x=0
		job.y=(job.y+1)%side
		if job.y==0 then job.image:WritePixelsBuffer(Vector2.zero,Vector2.one*side,job.work) end
	end
end
return M
