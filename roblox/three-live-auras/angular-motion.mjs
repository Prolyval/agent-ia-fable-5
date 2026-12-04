import {atan,uv,angularCandidates} from './expressions.mjs';

// A radial plane can carry a coherent angular phase between exact material renders.
// Determine the velocity from authored expressions, then test the whole shader to reject false matches.
export function angularMotion(shader,radius,environment){
  const p=uv().sub(.5).mul(radius*2),rates=angularCandidates(shader.components,atan(p.y,p.x));
  if(!rates.phases.length&&!rates.rates.length)return null;
  const times=[.71,2.4,6.11,14.2],steps=[.035,.10,.18];
  const probes=[];
  const e={...environment,level:1,du:1/256,dv:1/256};
  const shade=(x,y,t)=>{e.u=x+.5;e.v=y+.5;e.t=t;return shader.eval(e).slice(0,3)};
  for(let i=0;i<293;i++){
    const r=Math.sqrt((i+.5)/293)*.495,a=i*2.399963229728653;
    const x=r*Math.cos(a),y=r*Math.sin(a),t=times[i%times.length],dt=steps[i%steps.length];
    probes.push({x,y,t,dt,target:shade(x,y,t+dt)});
  }
  function error(rate){
    let sum=0;
    for(const {x,y,t,dt,target} of probes){
      const c=Math.cos(rate*dt),s=Math.sin(rate*dt),v=shade(c*x+s*y,c*y-s*x,t);
      for(let j=0;j<3;j++)sum+=(v[j]-target[j])**2;
    }
    return sum;
  }
  const stationary=error(0);if(stationary<1e-8)return null;
  let best=stationary,speed=0;
  for(const candidates of [rates.phases,rates.rates]){
    for(const candidate of candidates){const loss=error(candidate);if(loss<best){best=loss;speed=candidate}}
    if(best<stationary*.58)return {speed,rmsRatio:Math.sqrt(best/stationary)};
  }
  return null;
}
