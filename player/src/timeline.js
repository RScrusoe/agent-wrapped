// The whole film as data: scene durations, copy, particle keyframes, camera, palette, music, FX.
// Every scene time is local (seconds from scene start); main.js converts to global time.
import { PAPER, INK, SIGNAL } from "./background.js";
import { STAGE_W, CAM_Z, VIS_W, VIS_H, px2w } from "./formations.js";
import { fmtInt, fmtShort, fmtHour, fmtDate, escapeHtml as esc, censor, harryPotterLine, plural, smooth, easeInOutCubic, lerp } from "./format.js";

const DEFAULT_CAM = { p: [0, 0, CAM_Z], l: [0, 0, 0] };
const SCENE_COUNT = 12;

const ON_INK = { ground: INK, ink: PAPER, accent: SIGNAL };
const ON_PAPER = { ground: PAPER, ink: INK, accent: SIGNAL };
const ON_SIGNAL = { ground: SIGNAL, ink: INK, accent: PAPER };

const pct = (x) => `${Math.round(x)}%`;
const acc = (s) => `<span class="acc">${s}</span>`;
const weekdayOf = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });
const table = (rows) =>
  `<div class="table">${rows.map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join("")}</div>`;

// Where a world point at z=0 lands on the stage for a camera looking straight down -z.
function project(x, y, cam) {
  const scale = cam.p[2] / CAM_Z;
  return [STAGE_W / 2 + ((x - cam.p[0]) / (VIS_W * scale)) * STAGE_W, 960 - ((y - cam.p[1]) / (VIS_H * scale)) * 1920];
}

export function computeLayout(stats) {
  const agents = [...stats.agents].filter((a) => a.prompts > 0 || a.tokens > 0).sort((a, b) => b.prompts - a.prompts);
  const maxPrompts = Math.max(1, ...agents.map((a) => a.prompts));
  const gap = Math.min(360, 1000 / Math.max(1, agents.length));
  const firstY = 880 - (gap * (agents.length - 1)) / 2;
  const agentOrbs = agents.map((a, i) => {
    const py = firstY + i * gap;
    const [x, y] = px2w(250, py);
    return { id: a.id, py, x, y, radius: 0.6 + 0.9 * Math.sqrt(a.prompts / maxPrompts), top: i === 0 };
  });

  const projects = stats.topProjects.slice(0, 6);
  const projectTotal = Math.max(1, projects.reduce((n, p) => n + p.prompts, 0));
  // A floor keeps the smallest blocks big enough to print a name in.
  const projectBlocks = squarify(projects.map((p) => Math.max(p.prompts, projectTotal * 0.035)), { x: 72, y: 190, w: 936, h: 1170 });

  const tools = stats.topTools.slice(0, 8);
  const maxTool = Math.max(1, ...tools.map((t) => t.count));
  const maxUnits = 18;
  const perUnit = niceUnit(maxTool / maxUnits);
  const toolUnits = {
    x0: 330, pitch: 34, diameter: 26, perUnit,
    rows: tools.map((t, i) => ({ name: t.name, count: t.count, y: 330 + i * 110, units: t.count / perUnit })),
  };

  return {
    tokensShort: fmtShort(stats.totals.tokens),
    hoursShort: `${fmtInt(stats.totals.activeHours)}H`,
    agents, agentOrbs, projects, projectTotal, projectBlocks, toolUnits,
  };
}

export function buildTimeline(stats, layout) {
  const T = stats.totals;
  const H = stats.habits;
  const S = stats.swears;
  const name = esc(stats.name || "you");
  const scenes = [];
  const scene = (def) => scenes.push(def);
  const head = (kicker) => ({
    html: `<span>${kicker}</span><span>${String(scenes.length + 1).padStart(2, "0")} / ${SCENE_COUNT}</span>`,
    cls: "head", y: 92, at: 0.2,
  });
  const full = { pad: 1, arp: 0.8, kick: 1, snare: 1, hats: 2, bass: 1 };
  const punch = (lt, at, len = 0.07) => (lt >= at && lt < at + len ? 1 : 0);

  // ---------------------------------------------------------------- 1. intro
  scene({
    id: "intro", dur: 8, palette: ON_INK,
    music: (lt) => ({ pad: 1, arp: lt >= 2 ? 0.55 : 0, hats: lt >= 4 ? 1 : 0, cutoff: 900 + lt * 140 }),
    sfx: [{ t: 0.6, type: "chime", note: 76 }, { t: 4, type: "riser", dur: 4 }],
    keys: [{ at: 0, form: "grid", morph: 0.01 }, { at: 0.5, form: "year", morph: 2.6, turb: 0.7 }],
    fx: (lt) => ({ bright: smooth(lt / 0.8) }),
    texts: [
      head("Agent Wrapped"),
      { text: `Hey ${stats.name || "there"}.`, cls: "display", y: 950, at: 1.6, fx: "letters" },
      { text: "This year, you didn't code alone.", cls: "lede", y: 1150, at: 2.8 },
      { text: "Let's rewind.", cls: "h2 acc", y: 1290, at: 4.8, fx: "slam" },
      { text: layout.agents.map((a) => a.label).join("  ·  "), cls: "mono", y: 1770, at: 3.4 },
    ],
  });

  // ---------------------------------------------------------------- 2. tokens
  const wallRows = 9;
  scene({
    id: "tokens", dur: 10, palette: ON_PAPER, particles: false,
    music: full, sfx: [{ t: 0, type: "impact" }, { t: 3.6, type: "chime", note: 88 }],
    keys: [{ at: 0, form: "grid", morph: 0.01 }],
    texts: [
      ...Array.from({ length: wallRows }, (_, i) => ({
        text: `${layout.tokensShort} tokens — `.repeat(8),
        cls: `wall${i % 2 ? " outline" : ""}${i === 4 ? " acc" : ""}`,
        x: 0, y: 150 + i * 200, at: 0.05 + i * 0.06,
        fx: "marquee", speed: i % 2 ? 90 : -90, offset: i % 2 ? -1400 : -200 - i * 37,
      })),
      head("Tokens processed"),
      // 170px fits about 13 characters in the band; heavier users reach 14+ ("26,497,367,504").
      { cls: "num band", y: 560, at: 0.7, fx: "count", to: T.tokens, dur: 3.2, format: fmtInt,
        style: `font-size:${Math.min(170, Math.floor(2200 / fmtInt(T.tokens).length))}px` },
      { html: harryPotterLine(T.tokens, acc, "<br>"), cls: "lede band", y: 1000, at: 3.8, fx: "slide" },
      { html: `Your agents wrote back ${fmtShort(T.outputTokens)} tokens.<br>You read maybe 3% of them.`, cls: "mono band", y: 1300, at: 5.4, fx: "slide" },
    ],
  });

  // ---------------------------------------------------------------- 3. time
  const ls = stats.longestSession;
  // Only topProjects gets reviewed before baking, so a name renamed or hidden there must not resurface here.
  const lsProject = ls && stats.topProjects.some((p) => p.name === ls.project) ? ` on ${esc(ls.project)}` : "";
  scene({
    id: "time", dur: 8, palette: ON_SIGNAL,
    music: { ...full, snare: 0, hats: 1 }, sfx: [],
    keys: [{ at: 0, form: "hours", morph: 2.2, turb: 0.9 }],
    texts: [
      head("Time together"),
      { html: T.activeHours >= 48 ? `That's ${acc((T.activeHours / 24).toFixed(1))} full days.<br>Nonstop.` : `That's ${acc(fmtInt(T.activeHours * 60))} minutes.<br>Nonstop.`, cls: "h2", y: 920, at: 1.6 },
      { html: table([["Sessions", fmtInt(T.sessions)], ["Prompts", fmtInt(T.prompts)], ["Active days", fmtInt(T.activeDays)]]), cls: "plain", y: 1150, at: 2.6 },
      ls && ls.hours > 0 && {
        html: `Longest session: ${ls.hours}h${lsProject}<br>with ${esc(agentLabel(stats, ls.agent))}`,
        cls: "mono", y: 1560, at: 4.2,
      },
    ],
  });

  // ---------------------------------------------------------------- 4. agents
  const topModel = stats.topModels[0];
  const promptTotal = Math.max(1, layout.agents.reduce((s, a) => s + a.prompts, 0));
  scene({
    id: "agents", dur: 8, palette: ON_INK,
    music: full, sfx: [],
    keys: [{ at: 0, form: "agents", morph: 2.0, turb: 0.8 }],
    texts: [
      head(layout.agents.length > 1 ? "Your band" : "Your sidekick"),
      ...layout.agents.map((a, i) => ({
        html: `<div class="agent-name${i === 0 ? " acc" : ""}">${esc(a.label)}</div>
          <div class="agent-meta">${pct((a.prompts / promptTotal) * 100)} of prompts · ${fmtInt(a.activeHours)}h</div>
          <div class="agent-meta">${fmtShort(a.tokens)} tokens${a.topTool ? ` · loves ${esc(a.topTool)}` : ""}</div>`,
        cls: "agent", x: 480, y: layout.agentOrbs[i].py - 86, at: 1.2 + i * 0.3, fx: "slide",
      })),
      topModel && { html: `Favourite brain: ${esc(topModel.name)} · ${pct(topModel.share * 100)} of tokens`, cls: "mono rule", y: 1660, at: 3.4 },
    ],
  });

  // ---------------------------------------------------------------- 5. clock
  const hourShare = (from, to) => stats.hourly.slice(from, to).reduce((a, b) => a + b, 0) / Math.max(1, T.prompts) * 100;
  const clockCam = { p: [0, 0.4, 42], l: [0, 0.4, 0] };
  const hourLabel = (h, r = 6.55) => {
    const a = Math.PI / 2 - (h / 24) * Math.PI * 2;
    const [x, y] = project(Math.cos(a) * r, 2.4 + Math.sin(a) * r, clockCam);
    return { text: fmtHour(h), cls: "tick", style: `left:${x - 80}px;width:160px;right:auto;text-align:center`, y: y - 16, at: 3.0 };
  };
  scene({
    id: "clock", dur: 10, palette: ON_PAPER,
    music: { ...full, arp: 0.6, snare: 0 }, sfx: [{ t: 3.2, type: "chime", note: 81 }],
    keys: [{ at: 0, form: "clock", morph: 2.2, turb: 0.9 }],
    camera: (lt) => {
      const k = easeInOutCubic((lt - 0.3) / 2.8);
      return { p: [0, lerp(-15, 0.4, k), lerp(22, 42, k)], l: [0, 0.4, 0] };
    },
    texts: [
      head("When you code"),
      hourLabel(0), hourLabel(6), hourLabel(12), hourLabel(18),
      { html: `${acc(`${esc(H.peakWeekday)}s`)}, mostly.`, cls: "h2 rule", y: 1390, at: 3.4, fx: "slam" },
      { html: table([["Weekends", pct(H.weekendPct)], ["After 6 PM", pct(hourShare(18, 24))], ["After midnight", pct(H.nightOwlPct)]]), cls: "plain", y: 1500, at: 4.2 },
      { text: nightJoke(H), cls: "mono", y: 1780, at: 6.0 },
    ],
  });

  // ---------------------------------------------------------------- 6. calendar
  const bd = stats.busiestDay;
  const valentine = bd.date.slice(5) === "02-14";
  scene({
    id: "calendar", dur: 9, palette: ON_INK, particles: false, skyline: { growAt: 0.9 },
    music: full, sfx: [{ t: 3.0, type: "chime", note: 84 }],
    keys: [{ at: 0, form: "grid", morph: 0.01 }],
    camera: (lt) => {
      const k = easeInOutCubic((lt - 1.2) / 3.2);
      const drift = smooth((lt - 4.4) / 4.6);
      return { p: [lerp(0, 4.2 - drift * 7, k), lerp(30, 9.5, k), lerp(0.6, 17, k)], l: [0, lerp(0, -1.5, k), lerp(0, -0.6, k)] };
    },
    texts: [
      head("The year, day by day"),
      { text: "Jan → Dec, one block per day", cls: "tick", x: 72, y: 168, at: 0.6 },
      { html: `Busiest day ${acc(fmtDate(bd.date))}`, cls: "h2 rule", y: 1390, at: 3.4, fx: "slam" },
      {
        html: valentine ? `${plural(bd.prompts, "prompt")}. On Valentine's Day.`
          : `${plural(bd.prompts, "prompt")} on a ${weekdayOf(bd.date)}. Unstoppable.`,
        cls: "lede", y: 1510, at: 4.0,
      },
      { html: table([["Longest streak", plural(stats.streak.days, "day")], ["Days with an agent", `${fmtInt(T.activeDays)} / 365`]]), cls: "plain", y: 1640, at: 4.8 },
    ],
  });

  // ---------------------------------------------------------------- 7. projects
  const offChart = T.projects - layout.projects.length;
  scene({
    id: "projects", dur: 8, palette: ON_PAPER, particles: false,
    music: full, sfx: [{ t: 0.5, type: "impact" }],
    keys: [{ at: 0, form: "grid", morph: 0.01 }],
    texts: [
      head("Where you built"),
      ...layout.projects.map((p, i) => {
        const b = layout.projectBlocks[i], gap = 5;
        const size = Math.round(Math.max(26, Math.min(130, b.w * 0.15, b.h * 0.3)));
        return {
          html: `<span class="rank">${String(i + 1).padStart(2, "0")}</span>
            <b style="font-size:${size}px">${esc(p.name)}</b>
            <span>${fmtInt(p.prompts)}${b.w > 300 ? " prompts" : ""} · ${pct((p.prompts / layout.projectTotal) * 100)}</span>`,
          cls: `blk${i === 0 ? " lead" : ""}`,
          style: `left:${b.x + gap}px;width:${b.w - gap * 2}px;height:${b.h - gap * 2}px`,
          x: b.x + gap, y: b.y + gap, at: 0.5 + i * 0.16, fx: i === 0 ? "slam" : "slide",
        };
      }),
      { html: `${acc(fmtInt(T.projects))} ${T.projects === 1 ? "project" : "projects"} touched this year`, cls: "lede rule", y: 1420, at: 2.6 },
      offChart > 0 && { text: `…and ${fmtInt(offChart)} more that didn't fit here.`, cls: "mono", y: 1590, at: 3.4 },
    ],
  });

  // ---------------------------------------------------------------- 8. tools
  const secsPerCall = T.toolCalls > 0 ? (T.activeHours * 3600) / T.toolCalls : 0;
  const skill = stats.topSkills[0], cmd = stats.topSlashCommands[0];
  scene({
    id: "tools", dur: 8, palette: ON_INK,
    music: full, sfx: [{ t: 0.2, type: "impact" }],
    keys: [{ at: 0, form: "units", morph: 1.8, turb: 0.8 }],
    texts: [
      head("Tools of the trade"),
      ...layout.toolUnits.rows.flatMap((row, i) => [
        { text: row.name.length > 13 ? `${row.name.slice(0, 12)}…` : row.name, cls: `unit-name${i === 0 ? " acc" : ""}`, x: 72, y: row.y - 20, at: 0.8 + i * 0.1, fx: "slide" },
        { text: fmtShort(row.count), cls: "unit-val", style: "left:auto;right:72px;text-align:right", y: row.y - 20, at: 1.0 + i * 0.1 },
      ]),
      { text: `● = ${fmtShort(layout.toolUnits.perUnit)} calls`, cls: "tick", x: 72, y: 1200, at: 1.6 },
      { cls: "num-sm rule", y: 1320, at: 1.6, fx: "count", to: T.toolCalls, dur: 2.2, format: (v) => `${fmtInt(v)} calls` },
      secsPerCall >= 1 && { html: `That's ${acc(`one every ${plural(Math.round(secsPerCall), "second")}`)},<br>for ${plural(Math.round(T.activeHours), "hour")}.`, cls: "lede", y: 1490, at: 3.4 },
      (skill || cmd) && {
        text: [skill && `fave skill ${skill.name}`, cmd && `most typed ${cmd.name} ×${cmd.count}`].filter(Boolean).join("   ·   "),
        cls: "mono", y: 1720, at: 4.6,
      },
    ],
  });

  // ---------------------------------------------------------------- 9. swears
  const bleeps = S.top.slice(0, 4).map((_, i) => 3.0 + i * 0.5);
  scene({
    id: "swears", dur: 8, palette: ON_SIGNAL,
    music: { pad: 0.35, arp: 0, kick: 1, snare: 1, hats: 2, bass: 1, dirty: true, cutoff: 700 },
    sfx: [{ t: 0, type: "impact" }, ...bleeps.map((t) => ({ t, type: "bleep", dur: 0.32 }))],
    keys: [{ at: 0, form: "swear", morph: 1.0, turb: 1.4 }],
    camera: (lt) => ({ p: [Math.sin(lt * 23) * 0.05, Math.cos(lt * 19) * 0.05, CAM_Z], l: [0, 0, 0] }),
    fx: (lt) => {
      const hit = bleeps.reduce((m, b) => Math.max(m, lt >= b ? Math.exp(-(lt - b) * 7) : 0), 0);
      return {
        glitch: hit * 0.9 + Math.exp(-lt * 4) * 0.5,
        shake: 0.04 + hit * 0.35,
        invert: bleeps.reduce((m, b) => Math.max(m, punch(lt, b)), 0),
      };
    },
    texts: S.total > 0 ? [
      head("Language check"),
      { text: fmtInt(S.total), cls: "num", y: 920, at: 0.5, fx: "slam" },
      { text: "times you swore at your agent.", cls: "lede", y: 1110, at: 1.2 },
      { html: table(S.top.slice(0, 4).map((w) => [esc(censor(w.word)), `×${fmtInt(w.count)}`])), cls: "plain", y: 1230, at: 2.9 },
      S.worstDay && { html: `Worst day ${fmtDate(S.worstDay)} · ${fmtInt(S.worstDayCount)} swears.<br>What happened?`, cls: "mono", y: 1640, at: 5.0 },
    ] : [
      head("Language check"),
      { text: "0", cls: "num", y: 920, at: 0.5, fx: "slam" },
      { text: "swears. Not one. Saint behaviour.", cls: "lede", y: 1110, at: 1.2 },
    ],
  });

  // ---------------------------------------------------------------- 10. manners
  const M = stats.manners;
  scene({
    id: "manners", dur: 6, palette: ON_PAPER,
    music: { pad: 1, arp: 0.45, kick: 0, hats: 0, bass: 0, cutoff: 1100 }, sfx: [{ t: 0.3, type: "chime", note: 79 }],
    keys: [{ at: 0, form: "heart", morph: 1.8, turb: 0.8 }],
    fx: (lt) => ({ beatOverride: 0.5 + 0.5 * Math.sin(lt * Math.PI * 2 * 0.9) }),
    texts: [
      head("But also"),
      { text: "You said please", cls: "lede", y: 1050, at: 0.8 },
      { cls: "num", y: 1115, at: 0.9, fx: "count", to: M.please, dur: 1.8, format: (v) => `${fmtInt(v)}×` },
      { html: `and thanks ${acc(`${fmtInt(M.thanks)}×`)}`, cls: "h2 rule", y: 1330, at: 2.3 },
      { text: M.please === 0 ? "Straight to business." : M.thanks < M.please / 10 ? "Polite to start. Busy to finish." : "Raised right.", cls: "lede", y: 1460, at: 3.1 },
      { text: H.interrupts ? `You hit Esc on your agent ${plural(H.interrupts, "time")}.` : "You never hit Esc. Not once.", cls: "mono", y: 1620, at: 3.8 },
    ],
  });

  // ---------------------------------------------------------------- 11. persona
  const P = stats.persona;
  scene({
    id: "persona", dur: 10, palette: ON_INK,
    music: (lt) => (lt < 4 ? { pad: 1, arp: 0.7, kick: 0, hats: 2, bass: 0, cutoff: 600 + lt * 500 } : full),
    sfx: [{ t: 0, type: "riser", dur: 4 }, { t: 4, type: "impact" }, { t: 4, type: "chime", note: 88 }],
    keys: [{ at: 0, form: "grid", morph: 2.0, turb: 1.2 }, { at: 4, form: "persona", morph: 1.3, turb: 0.8 }],
    spin: (lt) => (lt < 4 ? Math.PI * 2 * easeInOutCubic(lt / 4) : 0), spinY: 0,
    fx: (lt) => ({
      invert: punch(lt, 4, 0.1),
      shake: lt < 4 ? smooth((lt - 2) / 2) * 0.12 : 0,
      glitch: lt < 4 ? smooth((lt - 3) / 1) * 0.5 : 0,
    }),
    texts: [
      head("Your agent personality"),
      { text: "And you are…", cls: "h2", y: 900, at: 0.6, fx: "type", dur: 1.2, out: 3.9 },
      { text: P.title, cls: "display persona", y: 1000, at: 4.15, fx: "slam" },
      { text: P.tagline, cls: "lede rule", y: 1450, at: 5.0 },
      P.alsoKnownAs?.length && { html: `Also known as<br>${P.alsoKnownAs.map(esc).join("<br>")}`, cls: "mono", y: 1660, at: 6.4 },
    ],
  });

  // ---------------------------------------------------------------- 12. outro
  const topAgent = layout.agents[0];
  scene({
    id: "outro", dur: 10, palette: ON_PAPER,
    music: (lt) => (lt < 6 ? { ...full, snare: 0 } : { pad: 1, arp: 0.5, cutoff: 900 }),
    sfx: [{ t: 1.4, type: "chime", note: 81 }, { t: 7.5, type: "chime", note: 69 }],
    keys: [{ at: 0, form: "grid", morph: 2.0, turb: 0.8 }],
    fx: (lt) => ({ fade: smooth((lt - 8.4) / 1.6) }),
    texts: [
      { html: `<span>Agent Wrapped</span><span>${stats.year}</span>`, cls: "head", y: 92, at: 0.2, out: 9.9 },
      { text: stats.name || "You", cls: "display", y: 200, at: 0.6, fx: "slam", out: 9.9 },
      { text: `${P.emoji}  ${P.title}`, cls: "lede acc", y: 410, at: 1.1, out: 9.9 },
      {
        html: table([
          ["Tokens", fmtShort(T.tokens)], ["Hours", fmtInt(T.activeHours)],
          ["Prompts", fmtInt(T.prompts)], ["Sessions", fmtInt(T.sessions)],
          ["Top agent", topAgent ? esc(topAgent.label) : "—"], ["Longest streak", stats.streak.days ? plural(stats.streak.days, "day") : "—"],
          ["Said please", `${fmtInt(M.please)}×`], ["Swears", fmtInt(S.total)],
        ]),
        cls: "plain", y: 520, at: 1.4, out: 9.9,
      },
      { text: "See you next year.", cls: "h2", y: 1460, at: 3.2, out: 9.9 },
      { text: `${name} · made locally · nothing uploaded`, cls: "mono rule", y: 1740, at: 3.8, out: 9.9 },
    ],
  });

  let start = 0;
  for (const s of scenes) {
    s.start = start;
    start += s.dur;
    s.texts = s.texts.filter(Boolean);
    s.camera ||= () => DEFAULT_CAM;
  }
  return { scenes, duration: start };
}

// Squarified treemap (Bruls et al.): lays values, sorted large to small, into rect with near-square cells.
function squarify(values, rect) {
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const scale = (rect.w * rect.h) / total;
  const queue = values.map((v, i) => ({ i, area: v * scale }));
  const out = [];
  let { x, y, w, h } = rect;
  const worst = (row, side) => {
    const sum = row.reduce((n, r) => n + r.area, 0);
    const areas = row.map((r) => r.area);
    return Math.max((side * side * Math.max(...areas)) / (sum * sum), (sum * sum) / (side * side * Math.min(...areas)));
  };
  const place = (row) => {
    const sum = row.reduce((n, r) => n + r.area, 0);
    if (w >= h) {
      const cw = sum / h;
      let cy = y;
      for (const r of row) { out[r.i] = { x, y: cy, w: cw, h: r.area / cw }; cy += r.area / cw; }
      x += cw; w -= cw;
    } else {
      const ch = sum / w;
      let cx = x;
      for (const r of row) { out[r.i] = { x: cx, y, w: r.area / ch, h: ch }; cx += r.area / ch; }
      y += ch; h -= ch;
    }
  };
  let row = [];
  while (queue.length) {
    const side = Math.min(w, h);
    if (row.length === 0 || worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift());
    else { place(row); row = []; }
  }
  if (row.length) place(row);
  return out;
}

// Rounds a raw per-dot amount to a readable 1/2/5 x 10^n, so the legend reads "= 5K calls".
function niceUnit(x) {
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, x))));
  return [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= x);
}

function agentLabel(stats, id) {
  return stats.agents.find((a) => a.id === id)?.label || id;
}

function nightJoke(h) {
  if (h.nightOwlPct >= 15) return "Sleep is a suggestion, apparently.";
  if (h.weekendPct >= 28) return "Weekends are just weekdays with fewer meetings.";
  if (h.peakHour >= 9 && h.peakHour <= 17) return "A daylight hacker. Your therapist approves.";
  if (h.peakHour >= 18) return "The evening shift. Dinner can wait.";
  return "Early bird gets the merge.";
}
