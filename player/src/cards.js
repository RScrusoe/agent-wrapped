// Shareable print cards, 1080x1350 (the 4:5 feed format), drawn straight onto 2D canvases from the stats
// so any browser can export them as PNGs without screenshots or a server.
import { PAPER, INK, SIGNAL } from "./background.js";
import { fmtInt, fmtShort, fmtDate, harryPotterReads, harryPotterLine, plural } from "./format.js";

export const CARD_W = 1080;
export const CARD_H = 1350;
const M = 72;
const INNER = CARD_W - M * 2;
const REPO = "github.com/RScrusoe/agent-wrapped";

const ON_INK = { ground: INK, ink: PAPER, accent: SIGNAL };
const ON_PAPER = { ground: PAPER, ink: INK, accent: SIGNAL };
const ON_SIGNAL = { ground: SIGNAL, ink: INK, accent: PAPER };

const font = {
  display: (px) => `900 extra-condensed ${px}px 'Archivo', 'Arial Narrow', sans-serif`,
  h2: (px) => `800 condensed ${px}px 'Archivo', 'Arial Narrow', sans-serif`,
  body: (px) => `500 ${px}px 'Archivo', Arial, sans-serif`,
  mono: (px, weight = 400) => `${weight} ${px}px 'IBM Plex Mono', Menlo, monospace`,
};

function newCard(pal) {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = pal.ground;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.textBaseline = "alphabetic";
  return { canvas, ctx };
}

function text(ctx, s, x, y, f, color, align = "left") {
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

// Largest size (up to max) at which s fits in width.
function fitSize(ctx, s, fontOf, max, width) {
  ctx.font = fontOf(max);
  const w = ctx.measureText(s).width;
  return w <= width ? max : Math.floor((max * width) / w);
}

// Greedy word wrap at a size that keeps the text within maxLines.
function wrapLines(ctx, s, fontOf, max, width, maxLines) {
  for (let size = max; size > 20; size -= 4) {
    ctx.font = fontOf(size);
    const lines = [];
    for (const word of s.split(/\s+/)) {
      const tryLine = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && ctx.measureText(tryLine).width <= width) lines[lines.length - 1] = tryLine;
      else lines.push(word);
    }
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= width)) return { size, lines };
  }
  return { size: 20, lines: [s] };
}

function rule(ctx, y, color, weight = 4) {
  ctx.fillStyle = color;
  ctx.fillRect(M, y, INNER, weight);
}

function frame(ctx, pal, kicker, right, footer) {
  ctx.letterSpacing = "1.5px";
  text(ctx, kicker.toUpperCase(), M, 110, font.mono(24, 500), pal.ink);
  text(ctx, right.toUpperCase(), CARD_W - M, 110, font.mono(24, 500), pal.ink, "right");
  ctx.letterSpacing = "0px";
  rule(ctx, 132, pal.ink);
  rule(ctx, CARD_H - 118, pal.ink);
  text(ctx, footer, M, CARD_H - 72, font.mono(22), pal.ink);
  text(ctx, REPO, CARD_W - M, CARD_H - 72, font.mono(22), pal.ink, "right");
}

function tableRows(ctx, pal, rows, y, rowH = 76) {
  rows.forEach(([k, v], i) => {
    const top = y + i * rowH;
    rule(ctx, top, pal.ink, 3);
    ctx.letterSpacing = "1px";
    text(ctx, k.toUpperCase(), M, top + 48, font.mono(24), pal.ink);
    ctx.letterSpacing = "0px";
    text(ctx, v, CARD_W - M, top + 56, font.h2(52), pal.ink, "right");
  });
  rule(ctx, y + rows.length * rowH, pal.ink, 3);
}

// The year as a 12-month x 31-day dot grid: dot area tracks prompts that day, busiest day in accent.
function calendarDots(ctx, pal, stats, { x0, y0, width, rowH, maxR, labels }) {
  const daily = stats.daily;
  const max = Math.max(1, ...daily);
  const busiest = daily.indexOf(max);
  const labelW = labels ? 64 : 0;
  const pitch = (width - labelW) / 31;
  for (let d = 0; d < daily.length; d++) {
    const date = new Date(Date.UTC(stats.year, 0, 1 + d));
    const m = date.getUTCMonth(), dom = date.getUTCDate() - 1;
    const cx = x0 + labelW + pitch * (dom + 0.5), cy = y0 + rowH * (m + 0.5);
    const v = daily[d] / max;
    ctx.fillStyle = d === busiest ? pal.accent : pal.ink;
    ctx.globalAlpha = v > 0 ? 1 : 0.3;
    ctx.beginPath();
    ctx.arc(cx, cy, v > 0 ? Math.max(2.5, maxR * Math.pow(v, 0.32)) : 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (labels) {
    "JFMAMJJASOND".split("").forEach((ch, m) => text(ctx, ch, x0, y0 + rowH * (m + 0.5) + 8, font.mono(22, 500), pal.ink));
  }
}

// The persona emoji reprinted as a halftone: dot area follows how dark the emoji is at that spot.
function halftoneEmoji(ctx, pal, emoji, cx, cy, size) {
  const res = 64;
  const src = document.createElement("canvas");
  src.width = src.height = res;
  const s = src.getContext("2d", { willReadFrequently: true });
  s.font = `${res * 0.82}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  s.textAlign = "center";
  s.textBaseline = "middle";
  s.fillText(emoji, res / 2, res / 2 + res * 0.04);
  const data = s.getImageData(0, 0, res, res).data;
  const pitch = size / res;
  ctx.fillStyle = pal.ink;
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const k = (y * res + x) * 4;
      if (data[k + 3] < 128) continue;
      const lum = (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]) / 255;
      const r = (pitch / 2) * 1.05 * Math.sqrt(0.12 + 0.88 * (1 - lum));
      ctx.beginPath();
      ctx.arc(cx - size / 2 + (x + 0.5) * pitch, cy - size / 2 + (y + 0.5) * pitch, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function tokensCard(stats, footer) {
  const pal = ON_PAPER, T = stats.totals;
  const { canvas, ctx } = newCard(pal);
  frame(ctx, pal, "Agent Wrapped", `${stats.year} · 01 / 03`, footer);
  const big = fmtShort(T.tokens);
  ctx.save();
  ctx.font = font.display(170);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 2.5;
  ctx.textAlign = "left";
  for (const [i, y] of [300, 1010].entries()) ctx.strokeText(`TOKENS — ${big} TOKENS — ${big} TOKENS`, M - 40 - i * 260, y);
  ctx.restore();
  const size = fitSize(ctx, big, font.display, 470, INNER);
  text(ctx, big, M - 6, 720, font.display(size), pal.accent);
  text(ctx, "TOKENS PROCESSED", M, 860, font.display(fitSize(ctx, "TOKENS PROCESSED", font.display, 150, INNER)), pal.ink);
  rule(ctx, 1048, pal.ink);
  const reads = harryPotterLine(T.tokens);
  text(ctx, reads, M, 1110, font.body(fitSize(ctx, reads, font.body, 44, INNER)), pal.ink);
  text(ctx, `${fmtInt(T.prompts)} prompts · ${fmtInt(T.activeHours)} hours · ${fmtInt(T.sessions)} sessions`, M, 1170, font.mono(26), pal.ink);
  return canvas;
}

function calendarCard(stats, footer) {
  const pal = ON_INK, bd = stats.busiestDay;
  const { canvas, ctx } = newCard(pal);
  frame(ctx, pal, "The year, day by day", `${stats.year} · 02 / 03`, footer);
  calendarDots(ctx, pal, stats, { x0: M, y0: 180, width: INNER, rowH: 42, maxR: 13, labels: true });
  const label = "BUSIEST DAY ";
  const date = fmtDate(bd.date).toUpperCase();
  ctx.font = font.h2(96);
  const lw = ctx.measureText(label).width;
  text(ctx, label, M, 800, font.h2(96), pal.ink);
  text(ctx, date, M + lw, 800, font.h2(96), pal.accent);
  const valentine = bd.date.slice(5) === "02-14";
  text(ctx, `${plural(bd.prompts, "prompt")}${valentine ? ". On Valentine's Day." : " in one day."}`, M, 866, font.body(44), pal.ink);
  tableRows(ctx, pal, [
    ["Longest streak", plural(stats.streak.days, "day")],
    ["Days with an agent", `${fmtInt(stats.totals.activeDays)} / 365`],
    ["On weekends", `${Math.round(stats.habits.weekendPct)}%`],
  ], 920);
  return canvas;
}

function personaCard(stats, footer) {
  const pal = ON_SIGNAL, P = stats.persona;
  const { canvas, ctx } = newCard(pal);
  frame(ctx, pal, "Agent personality", `${stats.year} · 03 / 03`, footer);
  halftoneEmoji(ctx, pal, P.emoji || "⚡", CARD_W / 2, 450, 520);
  ctx.letterSpacing = "1.5px";
  text(ctx, "YOU ARE", M, 790, font.mono(26, 500), pal.ink);
  ctx.letterSpacing = "0px";
  const title = wrapLines(ctx, P.title.toUpperCase(), font.display, 150, INNER, 2);
  title.lines.forEach((l, i) => text(ctx, l, M, 790 + title.size * 0.9 * (i + 1), font.display(title.size), pal.ink));
  const after = 790 + title.size * 0.9 * title.lines.length + 40;
  rule(ctx, after, pal.ink);
  const tag = wrapLines(ctx, P.tagline, font.body, 44, INNER, 2);
  tag.lines.forEach((l, i) => text(ctx, l, M, after + 64 + i * tag.size * 1.2, font.body(tag.size), pal.ink));
  return canvas;
}

function posterCard(stats, footer) {
  const pal = ON_PAPER, T = stats.totals, P = stats.persona;
  const { canvas, ctx } = newCard(pal);
  frame(ctx, pal, "Agent Wrapped", String(stats.year), footer);
  const name = (stats.name || "You").toUpperCase();
  text(ctx, name, M - 4, 330, font.display(fitSize(ctx, name, font.display, 200, INNER)), pal.ink);
  const persona = `${P.emoji || ""} ${P.title}`.trim().toUpperCase();
  text(ctx, persona, M, 398, font.h2(fitSize(ctx, persona, font.h2, 54, INNER)), pal.accent);

  const cellW = (INNER - 24) / 2;
  [["Tokens", fmtShort(T.tokens)], ["Hours", fmtInt(T.activeHours)], ["Prompts", fmtInt(T.prompts)], ["Tool calls", fmtShort(T.toolCalls)]]
    .forEach(([k, v], i) => {
      const x = M + (i % 2) * (cellW + 24), y = 440 + Math.floor(i / 2) * 170;
      ctx.fillStyle = pal.ink;
      ctx.fillRect(x, y, cellW, 4);
      ctx.letterSpacing = "1px";
      text(ctx, k.toUpperCase(), x, y + 40, font.mono(22, 500), pal.ink);
      ctx.letterSpacing = "0px";
      text(ctx, v, x, y + 148, font.display(fitSize(ctx, v, font.display, 116, cellW)), i === 0 ? pal.accent : pal.ink);
    });

  // Six small, personal facts instead of a chart: top tool/project/peak hour come out the same for almost everyone.
  const H = stats.habits, bd = stats.busiestDay;
  const facts = [
    ["Harry Potter, read", harryPotterReads(T.tokens) >= 1.5 && `${fmtInt(harryPotterReads(T.tokens))}×`],
    ["Longest streak", stats.streak.days > 1 && `${stats.streak.days} days`],
    ["Said please", stats.manners.please && `${fmtInt(stats.manners.please)}×`],
    ["Swore", stats.swears.total && `${fmtInt(stats.swears.total)}×`],
    [bd && `Prompts on ${fmtDate(bd.date)}`, bd && bd.prompts > 1 && fmtInt(bd.prompts)],
    ["Hit Esc on it", H.interrupts && `${fmtInt(H.interrupts)}×`],
    ["Longest prompt", H.longestPromptChars && `${fmtShort(H.longestPromptChars)} chars`],
    ["On weekends", H.weekendPct && `${Math.round(H.weekendPct)}%`],
    ["Projects", T.projects && fmtInt(T.projects)],
  ].filter(([, v]) => v).slice(0, 6);
  const colW = (INNER - 48) / 3;
  facts.forEach(([k, v], i) => {
    const x = M + (i % 3) * (colW + 24), y = 800 + Math.floor(i / 3) * 216;
    ctx.fillStyle = pal.ink;
    ctx.fillRect(x, y, colW, 4);
    ctx.letterSpacing = "1px";
    text(ctx, k.toUpperCase(), x, y + 40, font.mono(20, 500), pal.ink);
    ctx.letterSpacing = "0px";
    text(ctx, v, x, y + 134, font.display(fitSize(ctx, v, font.display, 88, colW - 16)), pal.ink);
  });
  return canvas;
}

export function buildCards(stats) {
  const footer = `${stats.name || "you"} · made locally`;
  return [
    { name: "01-tokens", canvas: tokensCard(stats, footer) },
    { name: "02-calendar", canvas: calendarCard(stats, footer) },
    { name: "03-persona", canvas: personaCard(stats, footer) },
    { name: "04-poster", canvas: posterCard(stats, footer) },
  ];
}
