// Print finish: gamma, monochrome grain, row-shift glitch, fade.
// No bloom, no tone mapping, no aberration, no vignette.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.03 },
    uGlitch: { value: 0 },
    uFade: { value: 0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime, uGrain, uGlitch, uFade;
  varying vec2 vUv;
  float hash(vec2 p){ p = fract(p*vec2(443.897, 441.423)); p += dot(p, p.yx+19.19); return fract((p.x+p.y)*p.x); }
  void main(){
    vec2 uv = vUv;
    float tf = floor(uTime*24.);
    if (uGlitch > 0.) {
      float band = floor(uv.y*32.);
      if (hash(vec2(band, tf)) < uGlitch*.4) uv.x += (floor(hash(vec2(tf, band))*6.) - 3.) * .02 * uGlitch;
    }
    vec3 col = pow(clamp(texture2D(tDiffuse, uv).rgb, 0., 1.), vec3(1./2.2));
    col += (hash(vUv*vec2(1080., 1920.) + tf) - .5) * uGrain;
    col = mix(col, vec3(.071), uFade);
    gl_FragColor = vec4(col, 1.);
  }`,
};

export function createComposer(renderer, scene, camera, w, h) {
  const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const final = new ShaderPass(FinalShader);
  composer.addPass(final);
  return { composer, final };
}
