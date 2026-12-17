// Every formation places all N particles. A formation is two RGBA float textures:
//   pos = (x, y, z, size)   col = (accent, inkStrength, 0, flow)
// Colour is resolved per scene in the shader: mix(ground, ink, inkStrength), then towards accent.
import * as THREE from "three";
import { seeded } from "./format.js";

export const SIDE = 256;
export const N = SIDE * SIDE;
export const CAM_Z = 30;
export const FOV = 40;
export const STAGE_W = 1080;
export const STAGE_H = 1920;
export const VIS_H = 2 * CAM_Z * Math.tan((FOV / 2) * (Math.PI / 180));
export const VIS_W = (VIS_H * STAGE_W) / STAGE_H;
export const POINT_SIZE = 0.05;
const PX_PER_SIZE = (POINT_SIZE * STAGE_H) / (2 * Math.tan((FOV / 2) * (Math.PI / 180))) / CAM_Z;
const WORLD_PER_PX = VIS_W / STAGE_W;

export const px2w = (x, y) => [((x - STAGE_W / 2) / STAGE_W) * VIS_W, ((STAGE_H / 2 - y) / STAGE_H) * VIS_H];
export const w2px = (x, y) => [STAGE_W / 2 + (x / VIS_W) * STAGE_W, STAGE_H / 2 - (y / VIS_H) * STAGE_H];

const sizeForPx = (px) => px / PX_PER_SIZE;
const snap = (v, step) => Math.round(v / step) * step;

const MATRIX_PX = 11;
const DOT = sizeForPx(MATRIX_PX * 0.8);
const GRID_STEP = VIS_W / 12;

function build(seed, fn) {
  const pos = new Float32Array(N * 4);
  const col = new Float32Array(N * 4);
  const r = seeded(seed);
  const p = { x: 0, y: 0, z: 0, s: 1, accent: 0, ink: 1, f: 0 };
  for (let i = 0; i < N; i++) {
    p.s = DOT; p.f = 0; p.z = 0; p.accent = 0; p.ink = 1;
    fn(i, r, p);
    pos.set([p.x, p.y, p.z, p.s], i * 4);
    col.set([p.accent, p.ink, 0, p.f], i * 4);
  }
  const tex = (data) => {
    const t = new THREE.DataTexture(data, SIDE, SIDE, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  };
  return { pos: tex(pos), col: tex(col) };
}

// Resting place for particles a formation doesn't need: a faint registration grid, like graph paper.
function gridDot(r, p, ink = 0.22) {
  const cols = 13, rows = Math.ceil(VIS_H / GRID_STEP) + 1;
  p.x = (Math.floor(r() * cols) - (cols - 1) / 2) * GRID_STEP;
  p.y = (Math.floor(r() * rows) - (rows - 1) / 2) * GRID_STEP;
  p.s = sizeForPx(5);
  p.ink = ink;
}

// ------------------------------------------------------------------ dot-matrix sampling
function sampleCells(draw, w, h, cell) {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  draw(ctx, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const cells = [];
  for (let y = cell / 2; y < h; y += cell) {
    for (let x = cell / 2; x < w; x += cell) {
      const k = (Math.floor(y) * w + Math.floor(x)) * 4;
      const a = data[k + 3] / 255;
      if (a < 0.5) continue;
      const lum = (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]) / 255;
      cells.push({ x: x / w - 0.5, y: 0.5 - y / h, lum });
    }
  }
  return { cells, aspect: w / h, w };
}

// Hero numbers sit in the upper half: 936px wide, at most 520px tall, centred on y=620px.
const HERO = { w: (936 / STAGE_W) * VIS_W, h: (520 / STAGE_H) * VIS_H, cy: px2w(0, 620)[1] };

export const DISPLAY_FONT = "900 extra-condensed {s}px 'Archivo', 'Arial Narrow', sans-serif";

// Fits the text inside widthWorld x maxHeightWorld and samples it on the stage dot pitch.
function sampleText(text, widthWorld, maxHeightWorld) {
  const size = 400;
  const font = DISPLAY_FONT.replace("{s}", size);
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const m = probe.measureText(text);
  const pad = 8;
  const w = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + pad * 2;
  const h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + pad * 2;
  const width = Math.min(widthWorld, maxHeightWorld * (w / h));
  const cell = (MATRIX_PX / (width / WORLD_PER_PX)) * w;
  const sample = sampleCells((ctx) => {
    ctx.font = font;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#000";
    ctx.fillText(text, pad + m.actualBoundingBoxLeft, pad + m.actualBoundingBoxAscent);
  }, w, h, cell);
  return { ...sample, width };
}

function sampleEmoji(emoji, widthWorld) {
  const w = 900;
  const cell = ((MATRIX_PX * 1.1) / (widthWorld / WORLD_PER_PX)) * w;
  const sample = sampleCells((ctx) => {
    ctx.font = `${Math.floor(w * 0.82)}px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emoji, w / 2, w / 2 + w * 0.04);
  }, w, w, cell);
  return { ...sample, width: widthWorld };
}

function fromCells(sample, { cx = 0, cy = 0, share = 0.92, accent = 0, halftone = false }) {
  const { width } = sample;
  const height = width / sample.aspect;
  const { cells } = sample;
  return (i, r, p) => {
    if (r() > share || cells.length === 0) return gridDot(r, p);
    const c = cells[Math.floor(r() * cells.length)];
    p.x = cx + c.x * width;
    p.y = cy + c.y * height;
    p.accent = accent;
    // Halftone on a dark ground: dot area tracks brightness, so the emoji prints as a positive.
    if (halftone) p.s = DOT * 1.15 * Math.sqrt(0.06 + 0.94 * c.lum);
  };
}

// ------------------------------------------------------------------ formations
export function buildFormations(stats, layout) {
  const F = {};
  const add = (name, seed, fn) => (F[name] = build(seed, fn));

  add("grid", 1, (i, r, p) => gridDot(r, p));

  const hero = (text) => sampleText(text, HERO.w, HERO.h);
  add("year", 2, fromCells(hero(String(stats.year)), { cy: HERO.cy }));
  add("hours", 6, fromCells(hero(layout.hoursShort), { cy: HERO.cy }));
  add("swear", 12, fromCells(hero("#@$%!"), { cy: HERO.cy }));
  add("persona", 14, fromCells(sampleEmoji(stats.persona.emoji || "⚡", 7.6), { cy: px2w(0, 640)[1], halftone: true }));

  // one halftone disc per agent, area proportional to its share of prompts
  add("agents", 7, (i, r, p) => {
    const orbs = layout.agentOrbs;
    if (r() < 0.1 || orbs.length === 0) return gridDot(r, p);
    const o = orbs[Math.min(orbs.length - 1, Math.floor(r() * orbs.length))];
    const step = MATRIX_PX * WORLD_PER_PX;
    let x, y;
    do { x = r() * 2 - 1; y = r() * 2 - 1; } while (x * x + y * y > 1);
    p.x = o.x + snap(x * o.radius, step);
    p.y = o.y + snap(y * o.radius, step);
    p.accent = o.top ? 1 : 0;
  });

  // 24h x 7 weekday radial clock, extruded towards the camera by activity
  const wh = stats.weekdayHour;
  const maxCell = Math.max(1, ...wh.flat());
  const peakHour = stats.habits.peakHour;
  add("clock", 8, (i, r, p) => {
    const roll = r();
    if (roll < 0.06) return gridDot(r, p, 0.12);
    const cy = 2.4;
    if (roll < 0.14) {
      const h = Math.floor(r() * 24), a = Math.PI / 2 - (h / 24) * Math.PI * 2;
      const major = h % 6 === 0;
      const rr = 5.7 + r() * (major ? 0.5 : 0.2);
      p.x = Math.cos(a) * rr; p.y = cy + Math.sin(a) * rr;
      p.s = sizeForPx(major ? 7 : 5);
      p.ink = major ? 1 : 0.5;
      return;
    }
    const day = Math.floor(r() * 7), hour = Math.floor(r() * 24);
    const v = wh[day][hour] / maxCell;
    const a0 = Math.PI / 2 - (hour / 24) * Math.PI * 2;
    const a = a0 - (0.08 + r() * 0.84) * (Math.PI * 2 / 24);
    const rr = 1.45 + day * 0.56 + r() * 0.44;
    p.x = Math.cos(a) * rr;
    p.y = cy + Math.sin(a) * rr;
    p.z = r() * Math.pow(v, 0.7) * 3.2;
    p.s = sizeForPx(4 + v * 5);
    p.ink = 0.12 + Math.pow(v, 0.55) * 0.88;
    p.accent = hour === peakHour ? 1 : 0;
  });

  // one big printed dot per unit of tool calls; a part-unit prints as a smaller dot
  const unitDots = layout.toolUnits.rows.flatMap((row, ri) => {
    const [x0, y] = px2w(layout.toolUnits.x0, row.y);
    const pitch = layout.toolUnits.pitch * WORLD_PER_PX;
    const whole = Math.floor(row.units), part = row.units - whole;
    const dots = Array.from({ length: whole }, (_, k) => ({ x: x0 + k * pitch, y, scale: 1 }));
    if (part > 0.08 || whole === 0) dots.push({ x: x0 + whole * pitch, y, scale: Math.sqrt(Math.max(part, 0.08)) });
    return dots.map((d) => ({ ...d, accent: ri === 0 ? 1 : 0 }));
  });
  const unitSize = sizeForPx(layout.toolUnits.diameter);
  add("units", 11, (i, r, p) => {
    if (r() < 0.1 || unitDots.length === 0) return gridDot(r, p);
    const d = unitDots[Math.floor(r() * unitDots.length)];
    p.x = d.x; p.y = d.y;
    p.s = unitSize * d.scale;
    p.accent = d.accent;
  });

  add("heart", 13, (i, r, p) => {
    if (r() < 0.08) return gridDot(r, p);
    let x, y;
    do {
      x = r() * 2.4 - 1.2; y = r() * 2.4 - 1.3;
    } while (Math.pow(x * x + y * y - 1, 3) - x * x * y * y * y > 0);
    const step = MATRIX_PX * WORLD_PER_PX;
    p.x = snap(x * 3.6, step); p.y = 4.2 + snap(y * 3.6, step);
    p.accent = 1;
  });

  return F;
}
