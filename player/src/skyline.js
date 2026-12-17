// The year as a printed city: one solid block per day (rows = months, columns = day of month),
// height = prompts that day. Tops print solid, sides print as a halftone screen, like a two-colour poster.
import * as THREE from "three";
import { WIPE_GLSL } from "./background.js";

const DAY_PITCH = 0.36;
const MONTH_PITCH = 0.62;
const CELL_W = 0.29;
const CELL_D = 0.5;
const MAX_H = 3.0;
const GROW_TIME = 0.9;

const vertexShader = /* glsl */ `
attribute vec2 aOffset;
attribute float aHeight, aDelay, aAccent;
uniform float uGrow;
varying vec3 vNormal;
varying float vAccent, vEmpty;
void main(){
  float g = clamp((uGrow - aDelay) / ${GROW_TIME.toFixed(2)}, 0., 1.);
  g = 1. - pow(1. - g, 3.);
  vec3 p = position;
  p.x *= ${CELL_W.toFixed(3)};
  p.z *= ${CELL_D.toFixed(3)};
  p.y *= max(aHeight * g, .02);
  p.xz += aOffset;
  vNormal = normal;
  vAccent = aAccent;
  vEmpty = step(aHeight, .05);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uGroundA, uGroundB, uInkA, uInkB, uAccentA, uAccentB;
uniform float uDot;
${WIPE_GLSL}
varying vec3 vNormal;
varying float vAccent, vEmpty;
float screen(vec2 fc, float tone){
  vec2 r = mat2(.7071, -.7071, .7071, .7071) * fc / uDot;
  float d = length(fract(r) - .5);
  float rad = sqrt(tone) * .62;
  float aa = .9 / uDot;
  return 1. - smoothstep(rad - aa, rad + aa, d);
}
void main(){
  float side = wipeSide(gl_FragCoord.xy);
  vec3 ground = mix(uGroundA, uGroundB, side);
  vec3 tint = mix(mix(uInkA, uInkB, side), mix(uAccentA, uAccentB, side), vAccent);
  bool top = vNormal.y > .5;
  float tone = top ? 1. : (abs(vNormal.z) > .5 ? .5 : .2);
  if (vEmpty > .5) tone = top ? .22 : .08;
  float cover = tone > .99 ? 1. : screen(gl_FragCoord.xy, tone);
  gl_FragColor = vec4(mix(ground, tint, cover), 1.);
}`;

export function createSkyline(stats, palette, renderHeight) {
  const daily = stats.daily;
  const max = Math.max(1, ...daily);
  const busiest = daily.indexOf(max);
  const n = daily.length;
  const offset = new Float32Array(n * 2), height = new Float32Array(n), delay = new Float32Array(n), accent = new Float32Array(n);
  for (let d = 0; d < n; d++) {
    const date = new Date(Date.UTC(stats.year, 0, 1 + d));
    const month = date.getUTCMonth(), dom = date.getUTCDate() - 1;
    offset[d * 2] = (dom - 15) * DAY_PITCH;
    offset[d * 2 + 1] = (month - 5.5) * MONTH_PITCH;
    height[d] = daily[d] > 0 ? 0.12 + MAX_H * Math.pow(daily[d] / max, 0.6) : 0;
    delay[d] = month * 0.11 + dom * 0.012;
    accent[d] = d === busiest ? 1 : 0;
  }

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = box.index;
  geo.setAttribute("position", box.attributes.position);
  geo.setAttribute("normal", box.attributes.normal);
  geo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(offset, 2));
  geo.setAttribute("aHeight", new THREE.InstancedBufferAttribute(height, 1));
  geo.setAttribute("aDelay", new THREE.InstancedBufferAttribute(delay, 1));
  geo.setAttribute("aAccent", new THREE.InstancedBufferAttribute(accent, 1));
  geo.instanceCount = n;

  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader,
    uniforms: { ...palette, uGrow: { value: 0 }, uDot: { value: 7 * (renderHeight / 1920) } },
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
