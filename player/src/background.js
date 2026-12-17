// Flat printed grounds. Scene changes are a hard diagonal wipe, shared with the particles
// so ink dots switch palette exactly where the ground does.
import * as THREE from "three";

export const PAPER = "#ECE7DC";
export const INK = "#121212";
export const SIGNAL = "#FF4A1C";

export const WIPE_GLSL = /* glsl */ `
uniform vec2 uRes;
uniform float uWipe;
float wipeSide(vec2 fc){
  float span = uRes.x + uRes.y * .35;
  float k = (fc.x + (uRes.y - fc.y) * .35) / span;
  float e = 1.2 / span;
  return 1. - smoothstep(uWipe - e, uWipe + e, k);
}`;

export function createPalette() {
  const c = () => ({ value: new THREE.Color() });
  return {
    uGroundA: c(), uGroundB: c(), uInkA: c(), uInkB: c(), uAccentA: c(), uAccentB: c(),
    uWipe: { value: 1.1 },
    uRes: { value: new THREE.Vector2(1080, 1920) },
  };
}

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uGroundA, uGroundB;
${WIPE_GLSL}
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 fc = gl_FragCoord.xy;
  vec3 col = mix(uGroundA, uGroundB, wipeSide(fc));
  vec2 s = fc * 1080. / uRes.x;
  float fibre = noise(s * vec2(.012, .09)) * .6 + noise(s * .35) * .4;
  col *= 1. + (fibre - .5) * .05;
  gl_FragColor = vec4(col, 1.);
}`;

export function createBackground(palette) {
  const material = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.9999, 1.); }`,
    fragmentShader,
    uniforms: palette,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}
