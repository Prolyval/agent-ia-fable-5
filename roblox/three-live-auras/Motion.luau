--!native
--!optimize 2
local H={}
function H.truth(v) return v~=false and v~=nil and v~=0 and v~="" end
function H.imul(a,b)
	return bit32.band(bit32.band(a,65535)*b+bit32.lshift(bit32.band(bit32.rshift(a,16)*bit32.band(b,65535),65535),16),0xffffffff)
end
function H.zeros(n) return table.create(n,0) end
function H.push(t,...) for i=1,select("#",...) do table.insert(t,(select(i,...))) end return #t end
function H.fill(t,v) for i=1,#t do t[i]=v end return t end
function H.attribute(a) return {array=a,setUsage=function(self)return self end} end
local V={}
V.__index=V
function H.vec(x,y,z) return setmetatable({x=x or 0,y=y or 0,z=z or 0},V) end
function H.set(v,x,y,z)
	if getmetatable(v)==V then v.x=x;v.y=y;v.z=z;return v end
	table.move(x,1,#x,(y or 0)+1,v)
	return v
end
function V:setScalar(k) return H.set(self,k,k,k) end
function V:copy(v) return H.set(self,v.x,v.y,v.z) end
function V:clone() return H.vec(self.x,self.y,self.z) end
function V:add(v) return H.set(self,self.x+v.x,self.y+v.y,self.z+v.z) end
function V:lengthSq() return self.x^2+self.y^2+self.z^2 end
function V:distanceTo(v) return math.sqrt((self.x-v.x)^2+(self.y-v.y)^2+(self.z-v.z)^2) end
function V:normalize() local k=math.sqrt(self:lengthSq());if k==0 then return self end;return H.set(self,self.x/k,self.y/k,self.z/k) end
function V:subVectors(a,b) return H.set(self,a.x-b.x,a.y-b.y,a.z-b.z) end
function V:crossVectors(a,b) return H.set(self,a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x) end
function V:addScaledVector(v,k) return H.set(self,self.x+v.x*k,self.y+v.y*k,self.z+v.z*k) end
function V:lerp(v,k) return H.set(self,self.x+(v.x-self.x)*k,self.y+(v.y-self.y)*k,self.z+(v.z-self.z)*k) end
local M={}
M.__index=M
function H.matrix() return setmetatable({p=Vector3.zero,x=Vector3.xAxis,y=Vector3.yAxis,z=Vector3.zAxis},M) end
function M:copy(a) self.p,self.x,self.y,self.z=a.p,a.x,a.y,a.z;return self end
function M:direction(p) return self.x*p.X+self.y*p.Y+self.z*p.Z end
function M:point(p) return self.p+self:direction(p) end
function M:invert()
	local x,y,z=self.x,self.y,self.z
	local a,b,c=y:Cross(z),z:Cross(x),x:Cross(y)
	local det=x:Dot(a)
	assert(math.abs(det)>1e-12,"Matrice de mouvement singulière")
	self.x=Vector3.new(a.X,b.X,c.X)/det;self.y=Vector3.new(a.Y,b.Y,c.Y)/det;self.z=Vector3.new(a.Z,b.Z,c.Z)/det
	self.p=-self:direction(self.p)
	return self
end
function V:setFromMatrixPosition(m) return H.set(self,m.p.X,m.p.Y,m.p.Z) end
function V:applyMatrix4(m) local p=m:point(Vector3.new(self.x,self.y,self.z));return H.set(self,p.X,p.Y,p.Z) end
local O={}
O.__index=O
function H.node(parent,x,y,z,rx,ry,rz,sx,sy,sz)
	return setmetatable({parentId=parent,position=H.vec(x,y,z),rotation=H.vec(rx,ry,rz),scale=H.vec(sx,sy,sz),children={},matrixWorld=H.matrix()},O)
end
local function sync(o)
	local p,r,s=o.position,o.rotation,o.scale
	local a,b=math.cos(r.x),math.sin(r.x)
	local c,d=math.cos(r.y),math.sin(r.y)
	local e,f=math.cos(r.z),math.sin(r.z)
	local x=Vector3.new(c*e,a*f+b*e*d,b*f-a*e*d)*s.x
	local y=Vector3.new(-c*f,a*e-b*f*d,b*e+a*f*d)*s.y
	local z=Vector3.new(d,-b*c,a*c)*s.z
	local v=Vector3.new(p.x,p.y,p.z)
	local m=o.matrixWorld
	if o.parent then
		local parent=o.parent.matrixWorld
		m.p=parent:point(v);m.x=parent:direction(x);m.y=parent:direction(y);m.z=parent:direction(z)
	else m.p,m.x,m.y,m.z=v,x,y,z end
end
function O:updateWorldMatrix(ancestors)
	if ancestors and self.parent then self.parent:updateWorldMatrix(true) end
	sync(self)
end
O.updateMatrixWorld=O.updateWorldMatrix
function H.camera() return H.node(0,0,5.6,22,0,0,0,1,1,1) end
function H.player(nodes,slots,cam,update)
	local objects=table.create(#slots)
	for _,n in nodes do n.parent=nodes[n.parentId] end
	for i,idx in slots do objects[i]=nodes[idx] end
	local function step(t,eye)
		H.set(cam.position,eye.X,eye.Y,eye.Z)
		update(t)
		for _,n in nodes do sync(n) end
	end
	return {step=step,objects=objects,nodes=nodes}
end
function H.pose(m)
	local x,y,z=m.x,m.y,m.z
	local sx,sy,sz=x.Magnitude,y.Magnitude,z.Magnitude
	if x:Dot(y:Cross(z))<0 then sx=-sx end
	local s=Vector3.new(sx,sy,sz)
	x=x/sx;y=y/sy;z=z/sz
	-- Three decomposes the three normalized columns via Quaternion.setFromRotationMatrix.
	local trace=x.X+y.Y+z.Z
	local qx,qy,qz,qw
	if trace>0 then
		local f=.5/math.sqrt(1+trace);qw=.25/f;qx=(y.Z-z.Y)*f;qy=(z.X-x.Z)*f;qz=(x.Y-y.X)*f
	elseif x.X>y.Y and x.X>z.Z then
		local f=2*math.sqrt(1+x.X-y.Y-z.Z);qw=(y.Z-z.Y)/f;qx=.25*f;qy=(y.X+x.Y)/f;qz=(z.X+x.Z)/f
	elseif y.Y>z.Z then
		local f=2*math.sqrt(1+y.Y-x.X-z.Z);qw=(z.X-x.Z)/f;qx=(y.X+x.Y)/f;qy=.25*f;qz=(z.Y+y.Z)/f
	else
		local f=2*math.sqrt(1+z.Z-x.X-y.Y);qw=(x.Y-y.X)/f;qx=(z.X+x.Z)/f;qy=(z.Y+y.Z)/f;qz=.25*f
	end
	return CFrame.new(m.p.X,m.p.Y,m.p.Z,qx,qy,qz,qw),s
end
return H
