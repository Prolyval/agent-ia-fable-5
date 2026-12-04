// The source renderer uses Three.js ACESFilmicToneMapping at exposure 0.92.
const fit = x => (x * (x + .0245786) - .000090537) / (x * (.983729*(x + .432951)) + .238081);
const clamp = x => Math.min(1, Math.max(0,x));
const srgb = x => x<=.0031308 ? 12.92*x : 1.055*Math.pow(x,1/2.4)-.055;
export function pixel(r,g,b,alpha=1,additive=false) {
  const scale=.92/.6;
  const x=fit(Math.max(0,(.59719*r+.35458*g+.04823*b)*scale));
  const y=fit(Math.max(0,(.076*r+.90834*g+.01566*b)*scale));
  const z=fit(Math.max(0,(.0284*r+.13383*g+.83777*b)*scale));
  r=clamp(1.60475*x-.53108*y-.07367*z);g=clamp(-.10208*x+1.10813*y-.00605*z);b=clamp(-.00327*x-.07276*y+1.07602*z);
  // A black additive fragment transmits everything in Roblox's alpha compositor.
  const a=additive?Math.max(r,g,b):1;
  return [r,g,b].map(c=>Math.round(255*srgb(clamp(c/Math.max(a,1e-8))))).concat(Math.round(255*clamp(a*alpha)));
}
export function smooth(a,b,v) {const s=Math.min(1,Math.max(0,(v-a)/(b-a)));return s*s*(3-2*s)}
