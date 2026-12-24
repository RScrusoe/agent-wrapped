import * as THREE from "three";
import { buildFormations, FOV, CAM_Z, STAGE_W, STAGE_H } from "./formations.js";
import { createParticles } from "./particles.js";
import { createBackground, createPalette } from "./background.js";
import { createComposer } from "./post.js";
import { createSkyline } from "./skyline.js";
import { buildCards } from "./cards.js";
import { Overlay } from "./overlay.js";
import { computeLayout, buildTimeline } from "./timeline.js";
import { buildEvents, createMusic, renderWav } from "./audio.js";
import { createVideoEncoder } from "./video.js";
import { clamp, smooth, lerp, easeInOutCubic } from "./format.js";

const params = new URLSearchParams(location.search);
const CAPTURE = params.has("capture");
const SCENE_BLEND = 1.4;
const WIPE = 0.45;

async function boot() {
  const stats = JSON.parse(document.getElementById("stats").textContent);
  if (CAPTURE) document.body.classList.add("capture");
  await Promise.all([
    document.fonts.load("900 extra-condensed 100px 'Archivo'"),
    document.fonts.load("800 condensed 100px 'Archivo'"),
    document.fonts.load("500 100px 'Archivo'"),
    document.fonts.load("400 100px 'IBM Plex Mono'"),
    document.fonts.load("500 100px 'IBM Plex Mono'"),
  ]).catch(() => {});

  const layout = computeLayout(stats);
  const { scenes, duration } = buildTimeline(stats, layout);
  const formations = buildFormations(stats, layout);
  const keys = scenes.flatMap((s) => s.keys.map((k) => ({ ...k, t: s.start + k.at })));

  const stage = document.getElementById("stage");
  const canvas = document.getElementById("gl");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  const quality = CAPTURE ? 1 : clamp((Math.min(innerHeight, (innerWidth * 16) / 9) * devicePixelRatio) / STAGE_H, 0.5, 1);
  const rw = Math.round(STAGE_W * quality), rh = Math.round(STAGE_H * quality);
  renderer.setSize(rw, rh, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, STAGE_W / STAGE_H, 0.1, 300);
  camera.position.set(0, 0, CAM_Z);
  const palette = createPalette();
  palette.uRes.value.set(rw, rh);
  const bg = createBackground(palette);
  const particles = createParticles(formations, palette);
  const skyline = createSkyline(stats, palette, rh);
  scene.add(bg, particles, skyline);
  const pu = particles.material.uniforms;
  pu.uScale.value = rh / (2 * Math.tan((FOV / 2) * (Math.PI / 180)));
  const { composer, final } = createComposer(renderer, scene, camera, rw, rh);
  const fu = final.uniforms;

  const overlay = new Overlay(document.getElementById("overlay"));
  for (const s of scenes) for (const d of s.texts) overlay.add(s.start, s.start + s.dur, d);

  const sceneIndexAt = (t) => {
    for (let i = scenes.length - 1; i >= 0; i--) if (t >= scenes[i].start) return i;
    return 0;
  };
  const camOf = (s, lt) => s.camera(Math.max(0, lt), s.dur);
  const fxOf = (s, lt) => (s.fx ? s.fx(lt) : {});
  const musicOf = (s, lt) => (typeof s.music === "function" ? s.music(lt) : s.music);
  const look = new THREE.Vector3();
  // An invert punch prints the scene as a negative: ground and ink swap for a couple of frames.
  let paletteKey = "";
  function applyPalette(i, invert) {
    if (paletteKey === `${i}:${invert}`) return;
    paletteKey = `${i}:${invert}`;
    const prev = scenes[Math.max(0, i - 1)].palette, cur = scenes[i].palette;
    const s = invert ? { ...cur, ground: cur.ink, ink: cur.ground } : cur;
    palette.uGroundA.value.set(prev.ground);
    palette.uInkA.value.set(prev.ink);
    palette.uAccentA.value.set(prev.accent);
    palette.uGroundB.value.set(s.ground);
    palette.uInkB.value.set(s.ink);
    palette.uAccentB.value.set(s.accent);
    stage.style.setProperty("--ground", s.ground);
    stage.style.setProperty("--ink", s.ink);
    stage.style.setProperty("--accent", s.accent);
  }

  function renderAt(t) {
    t = clamp(t, 0, duration - 1e-3);
    const i = sceneIndexAt(t);
    const s = scenes[i], prev = scenes[Math.max(0, i - 1)];
    const lt = t - s.start;
    const blend = i === 0 ? 1 : smooth(lt / SCENE_BLEND);

    let ki = 0;
    for (let k = 0; k < keys.length; k++) if (keys[k].t <= t) ki = k;
    const key = keys[ki], from = keys[Math.max(0, ki - 1)];
    pu.uPosA.value = formations[from.form].pos;
    pu.uColA.value = formations[from.form].col;
    pu.uPosB.value = formations[key.form].pos;
    pu.uColB.value = formations[key.form].col;
    pu.uMix.value = clamp((t - key.t) / key.morph);
    pu.uTurb.value = key.turb ?? 1;
    pu.uTime.value = t;
    pu.uSpin.value = s.spin ? s.spin(lt) : 0;
    pu.uSpinY.value = s.spinY ?? 0;

    const c = camOf(s, lt), pc = camOf(prev, prev.dur);
    camera.position.set(...c.p.map((v, j) => lerp(pc.p[j], v, blend)));
    look.set(...c.l.map((v, j) => lerp(pc.l[j], v, blend)));
    camera.lookAt(look);

    const fx = fxOf(s, lt);
    const m = musicOf(s, lt);
    const kickPulse = m.kick ? Math.exp(-((t * 2) % 1) * 5) : 0;
    const beat = fx.beatOverride ?? kickPulse;
    pu.uBeat.value = beat;
    pu.uShake.value = fx.shake ?? 0;
    pu.uBright.value = s.particles === false ? 0 : (fx.bright ?? 1);
    skyline.visible = !!s.skyline;
    skyline.material.uniforms.uGrow.value = lt - (s.skyline?.growAt ?? 0);

    applyPalette(i, (fx.invert ?? 0) > 0.5);
    palette.uWipe.value = i === 0 ? 1.1 : lerp(-0.02, 1.02, easeInOutCubic(lt / WIPE));

    fu.uTime.value = t;
    fu.uGlitch.value = fx.glitch ?? 0;
    fu.uFade.value = fx.fade ?? 0;

    overlay.update(t);
    composer.render();
    return i;
  }

  window.DURATION = duration;
  window.SCENES = scenes.map((s) => ({ id: s.id, start: s.start, dur: s.dur }));
  window.renderAt = renderAt;
  let wav = null;
  window.renderAudio = async () => {
    wav = await renderWav(scenes, duration);
    return wav.length;
  };
  const base64Chunk = (bytes, offset, size) => {
    const part = bytes.subarray(offset, offset + size);
    let bin = "";
    for (let k = 0; k < part.length; k += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(k, k + 0x8000));
    return btoa(bin);
  };
  window.audioChunk = (offset, size) => base64Chunk(wav, offset, size);

  let encoder = null, mp4 = null;
  window.startVideo = (fps) => (encoder = createVideoEncoder({ scenes, duration, fps })).start();
  window.addVideoFrame = (jpegBase64) => encoder.addFrame(jpegBase64);
  window.finishVideo = async () => (mp4 = await encoder.finish()).length;
  window.videoChunk = (offset, size) => base64Chunk(mp4, offset, size);

  let cards = null;
  const getCards = () => (cards ||= buildCards(stats));
  window.renderCards = () => getCards().map((c) => ({ name: c.name, dataUrl: c.canvas.toDataURL("image/png") }));

  renderAt(Number(params.get("t") || 0));
  window.ready = true;
  if (!CAPTURE) {
    livePlayer({ stage, scenes, duration, renderAt, events: buildEvents(scenes, duration) });
    cardGallery(getCards, stats.year);
  }
}

function livePlayer({ stage, scenes, duration, renderAt, events }) {
  const fit = () => {
    const s = Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  };
  fit();
  addEventListener("resize", fit);

  const bars = document.getElementById("bars");
  bars.innerHTML = scenes.map(() => `<div class="seg"><i></i></div>`).join("");
  const fills = [...bars.querySelectorAll("i")];
  const startEl = document.getElementById("start");
  const endEl = document.getElementById("end");

  let ctx = null, music = null, ctxStart = 0, tStart = Number(new URLSearchParams(location.search).get("t") || 0);
  let scheduledUntil = 0, playing = false, frozenT = tStart;

  const now = () => (playing ? tStart + (ctx.currentTime - ctxStart) : frozenT);

  function startAudioAt(t) {
    music?.stop();
    ctxStart = ctx.currentTime + 0.05;
    tStart = t;
    const end = ctxStart + (duration - t);
    music = createMusic(ctx, { from: ctxStart, end, fadeIn: t < 0.5 ? 1.2 : 0.15 });
    scheduledUntil = t;
  }

  function seek(t) {
    t = clamp(t, 0, duration - 0.05);
    endEl.classList.remove("show");
    if (playing) startAudioAt(t);
    else frozenT = t;
    renderAt(t);
  }

  async function play() {
    ctx ||= new AudioContext({ latencyHint: "playback" });
    await ctx.resume();
    playing = true;
    startAudioAt(frozenT >= duration - 0.1 ? 0 : frozenT);
  }

  function pause() {
    frozenT = now();
    playing = false;
    music?.stop();
    music = null;
  }

  startEl.addEventListener("click", () => {
    startEl.classList.add("gone");
    play();
  });

  stage.parentElement.addEventListener("click", (e) => {
    if (!startEl.classList.contains("gone") || e.target.closest("#end, #cards")) return;
    const i = sceneIndex(now());
    seek(e.clientX < innerWidth * 0.3 ? scenes[Math.max(0, now() - scenes[i].start < 1 ? i - 1 : i)].start : (scenes[i + 1]?.start ?? duration - 0.05));
  });
  addEventListener("keydown", (e) => {
    if (!startEl.classList.contains("gone")) return;
    if (e.code === "Space") { e.preventDefault(); playing ? pause() : play(); }
    if (e.code === "ArrowRight") seek(scenes[sceneIndex(now()) + 1]?.start ?? duration - 0.05);
    if (e.code === "ArrowLeft") seek(scenes[Math.max(0, sceneIndex(now()) - 1)].start);
  });
  document.getElementById("replay").addEventListener("click", (e) => {
    e.stopPropagation();
    endEl.classList.remove("show");
    frozenT = 0;
    play();
  });

  const sceneIndex = (t) => {
    for (let i = scenes.length - 1; i >= 0; i--) if (t >= scenes[i].start) return i;
    return 0;
  };

  function frame() {
    let t = now();
    if (playing) {
      if (t >= duration) {
        pause();
        frozenT = duration - 0.01;
        endEl.classList.add("show");
        t = frozenT;
      } else if (t + 1 > scheduledUntil) {
        const to = Math.min(duration, scheduledUntil + 2);
        music.play(events, scheduledUntil, to, (x) => ctxStart + (x - tStart));
        scheduledUntil = to;
      }
      renderAt(t);
    }
    fills.forEach((f, i) => (f.style.transform = `scaleX(${clamp((t - scenes[i].start) / scenes[i].dur)})`));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// Share cards as plain <img> + download links, so phones can long-press to save and laptops can click.
function cardGallery(getCards, year) {
  const panel = document.getElementById("cards");
  const list = document.getElementById("card-list");
  const open = (e) => {
    e.stopPropagation();
    if (!list.childElementCount) {
      list.innerHTML = getCards().map((c) => {
        const url = c.canvas.toDataURL("image/png");
        return `<figure><img src="${url}" alt="${c.name}"><a class="btn small" href="${url}" download="agent-wrapped-${year}-${c.name}.png">Save</a></figure>`;
      }).join("");
    }
    panel.classList.add("show");
  };
  for (const id of ["open-cards", "open-cards-end"]) document.getElementById(id).addEventListener("click", open);
  document.getElementById("close-cards").addEventListener("click", (e) => { e.stopPropagation(); panel.classList.remove("show"); });
  document.getElementById("save-all").addEventListener("click", (e) => {
    e.stopPropagation();
    list.querySelectorAll("a[download]").forEach((a, i) => setTimeout(() => a.click(), i * 300));
  });
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML("beforeend", `<pre class="err">${String(err?.stack || err)}</pre>`);
});
