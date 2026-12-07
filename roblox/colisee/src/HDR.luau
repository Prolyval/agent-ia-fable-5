--!native
--!optimize 2
-- Three.js BloomNode r185, followed by the imported renderOutput and grade.
-- RGB stays scene-linear in every pass until the final sRGB transform.
local M={}
local function texture(w,h)
	return {w=w,h=h,data=table.create(w*h,Vector3.zero)}
end
M.texture=texture
local function sample(tex,u,v)
	local x=math.clamp(u*tex.w-.5,0,tex.w-1)
	local y=math.clamp(v*tex.h-.5,0,tex.h-1)
	local i,j=math.floor(x),math.floor(y)
	local a=1+i+j*tex.w
	local b=math.min(i+1,tex.w-1)-i
	local c=(math.min(j+1,tex.h-1)-j)*tex.w
	local d=tex.data
	return d[a]:Lerp(d[a+b],x-i):Lerp(d[a+c]:Lerp(d[a+b+c],x-i),y-j)
end
local function smooth(a,b,v)
	local s=math.clamp((v-a)/(b-a),0,1)
	return s*s*(3-2*s)
end
local luminance=Vector3.new(.2126,.7152,.0722)
local function blur(src,w,h,r,horizontal)
	local dst=texture(w,h)
	local weights,total={},0
	local sigma=r/3
	for k=0,r-1 do
		local q=math.exp(-.5*k*k/(sigma*sigma))
		weights[k]=q
		total+=if k==0 then q else 2*q
	end
	for y=0,h-1 do
		for x=0,w-1 do
			local u,v=(x+.5)/w,(y+.5)/h
			local sum=sample(src,u,v)*weights[0]
			for k=1,r-1 do
				local dx=if horizontal then k/w else 0
				local dy=if horizontal then 0 else k/h
				sum+=(sample(src,u+dx,v+dy)+sample(src,u-dx,v-dy))*weights[k]
			end
			dst.data[1+y*w+x]=sum/total
		end
	end
	return dst
end
local function fit(x)return (x*(x+.0245786)-.000090537)/(x*(.983729*(x+.432951))+.238081) end
local function srgb(x)
	x=math.clamp(x,0,1)
	return if x<=.0031308 then 12.92*x else 1.055*x^(1/2.4)-.055
end
local function grade(c,u,v,p)
	local r,g,b=c.X*p.exposure/.6,c.Y*p.exposure/.6,c.Z*p.exposure/.6
	local x,y,z=fit(.59719*r+.35458*g+.04823*b),fit(.076*r+.90834*g+.01566*b),fit(.0284*r+.13383*g+.83777*b)
	local rgb=Vector3.new(srgb(1.60475*x-.53108*y-.07367*z),srgb(-.10208*x+1.10813*y-.00605*z),srgb(-.00327*x-.07276*y+1.07602*z))
	rgb=rgb*p.contrast+Vector3.one*(.5-.5*p.contrast)
	rgb=Vector3.one*rgb:Dot(luminance)*(1-p.saturation)+rgb*p.saturation
	rgb*=1-p.vignette*smooth(.12,.7,1.9*((u-.5)^2+(v-.5)^2))
	return rgb:Lerp(Vector3.one,p.flash*.6)
end
M.grade=grade
function M.resolve(scene,p)
	local w,h=math.max(1,math.floor(scene.w/2)),math.max(1,math.floor(scene.h/2))
	local high=texture(w,h)
	for y=0,h-1 do for x=0,w-1 do
		local c=sample(scene,(x+.5)/w,(y+.5)/h)
		high.data[1+y*w+x]=c*smooth(p.bloom[3],p.bloom[3]+.01,c:Dot(luminance))
	end end
	local levels={}
	for i,r in {6,10,14,18,22} do
		high=blur(blur(high,w,h,r,true),w,h,r,false)
		levels[i]=high
		w=math.max(1,math.floor(w/2));h=math.max(1,math.floor(h/2))
	end
	-- BloomNode writes this composite at mip zero before sampling it at full size.
	local composite=texture(levels[1].w,levels[1].h)
	for y=0,composite.h-1 do for x=0,composite.w-1 do
		local sum=Vector3.zero
		for i,level in levels do
			local factor=(6-i)*.2
			local weight=factor+(1.2-2*factor)*p.bloom[2]
			sum+=sample(level,(x+.5)/composite.w,(y+.5)/composite.h)*weight
		end
		composite.data[1+y*composite.w+x]=sum*p.bloom[1]
	end end
	local out=buffer.create(scene.w*scene.h*4)
	for y=0,scene.h-1 do for x=0,scene.w-1 do
		local u,v=(x+.5)/scene.w,(y+.5)/scene.h
		local i=y*scene.w+x
		local c=grade(scene.data[i+1]+sample(composite,u,v),u,v,p)
		local function byte(k)return math.round(math.clamp(k,0,1)*255) end
		buffer.writeu32(out,4*i,byte(c.X)+256*byte(c.Y)+65536*byte(c.Z)+4278190080)
	end end
	return out
end
return M
