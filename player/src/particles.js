import * as THREE from "three";
import { SIDE, N, POINT_SIZE } from "./formations.js";
import { WIPE_GLSL } from "./background.js";

export const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
vec3 snoise3(vec3 p){return vec3(snoise(p),snoise(p+vec3(31.4,17.2,-9.1)),snoise(p+vec3(-23.7,41.9,13.3)));}
vec3 curl(vec3 p){
  const float e=.1;
  vec3 dx=vec3(e,0,0),dy=vec3(0,e,0),dz=vec3(0,0,e);
  vec3 px0=snoise3(p-dx),px1=snoise3(p+dx),py0=snoise3(p-dy),py1=snoise3(p+dy),pz0=snoise3(p-dz),pz1=snoise3(p+dz);
  return normalize(vec3(py1.z-py0.z-pz1.y+pz0.y, pz1.x-pz0.x-px1.z+px0.z, px1.y-px0.y-py1.x+py0.x)+1e-5);
}
float hash11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
`;

const vertexShader = /* glsl */ `
uniform sampler2D uPosA, uPosB, uColA, uColB;
uniform float uMix, uTime, uSize, uScale, uShake, uBeat, uTurb, uSpin, uSpinY, uBright;
attribute vec2 aRef;
attribute float aSeed;
varying vec2 vRole;
varying float vSize, vAlpha;
${NOISE_GLSL}
vec3 spin(vec3 p){
  float c = cos(uSpin), s = sin(uSpin);
  vec3 q = p - vec3(0., uSpinY, 0.);
  q = vec3(c*q.x + s*q.z, q.y, -s*q.x + c*q.z);
  return q + vec3(0., uSpinY, 0.);
}
void main(){
  vec4 pa = texture2D(uPosA, aRef), pb = texture2D(uPosB, aRef);
  vec4 ca = texture2D(uColA, aRef), cb = texture2D(uColB, aRef);
  float d = aSeed * 0.45;
  float m = smoothstep(d, d + 0.55, uMix);
  float e = m < .5 ? 4.*m*m*m : 1. - pow(-2.*m + 2., 3.) / 2.;
  vec3 pos = mix(pa.xyz, pb.xyz, e);
  float transit = sin(3.14159 * m);
  pos += curl(pos * .12 + vec3(aSeed * 7., 0., uTime * .07)) * transit * uTurb * (0.6 + aSeed);
  float st = floor(uTime * 24.);
  pos += (vec3(hash11(aSeed * 113. + st), hash11(aSeed * 71. + st + 3.), hash11(aSeed * 37. + st + 7.)) - .5) * uShake;
  pos = spin(pos);
  vec4 mv = modelViewMatrix * vec4(pos, 1.);
  float s = mix(pa.w, pb.w, e);
  vSize = clamp(uSize * s * uScale * (1. + uBeat * .12) / -mv.z, 1., 48.);
  gl_PointSize = vSize;
  gl_Position = projectionMatrix * mv;
  vRole = mix(ca.rg, cb.rg, e);
  vAlpha = uBright * smoothstep(2., 8., -mv.z);
}`;

// Crisp printed dots: hard disc, one pixel of anti-aliasing, colour picked from the scene palette.
const fragmentShader = /* glsl */ `
uniform vec3 uGroundA, uGroundB, uInkA, uInkB, uAccentA, uAccentB;
${WIPE_GLSL}
varying vec2 vRole;
varying float vSize, vAlpha;
void main(){
  float r = length(gl_PointCoord - .5) * 2.;
  float a = clamp((1. - r) * vSize * .5, 0., 1.) * vAlpha;
  if (a <= 0.) discard;
  float side = wipeSide(gl_FragCoord.xy);
  vec3 ground = mix(uGroundA, uGroundB, side);
  vec3 ink = mix(uInkA, uInkB, side);
  vec3 accent = mix(uAccentA, uAccentB, side);
  gl_FragColor = vec4(mix(mix(ground, ink, vRole.y), accent, vRole.x), a);
}`;

export function createParticles(formations, palette) {
  const geo = new THREE.BufferGeometry();
  const ref = new Float32Array(N * 2);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    ref[i * 2] = ((i % SIDE) + 0.5) / SIDE;
    ref[i * 2 + 1] = (Math.floor(i / SIDE) + 0.5) / SIDE;
    seed[i] = ((i * 2654435761) % 4294967296) / 4294967296;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  geo.setAttribute("aRef", new THREE.BufferAttribute(ref, 2));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const first = Object.values(formations)[0];
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uPosA: { value: first.pos }, uPosB: { value: first.pos },
      uColA: { value: first.col }, uColB: { value: first.col },
      ...palette,
      uMix: { value: 0 }, uTime: { value: 0 }, uSize: { value: POINT_SIZE }, uScale: { value: 1 },
      uShake: { value: 0 }, uBeat: { value: 0 }, uTurb: { value: 1 },
      uSpin: { value: 0 }, uSpinY: { value: 0 }, uBright: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return points;
}
