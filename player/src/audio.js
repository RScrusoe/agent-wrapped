// Procedural soundtrack: 120 BPM, A minor (vi-IV-I-V). The same event list drives the live
// AudioContext and an OfflineAudioContext, so the MP4 sounds exactly like the browser version.
import { seeded } from "./format.js";

export const BEAT = 0.5;
export const BAR = 2;
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

const PAD = [[57, 60, 64, 71], [53, 57, 60, 64], [55, 60, 64, 67], [55, 59, 62, 64]];
const BASS = [33, 29, 36, 31];
const ARP_ORDER = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3];

export function buildEvents(scenes, duration) {
  const ev = [];
  const sceneAt = (t) => scenes.find((s) => t >= s.start && t < s.start + s.dur) || scenes[scenes.length - 1];
  const bars = Math.ceil(duration / BAR);
  for (let b = 0; b < bars; b++) {
    const t0 = b * BAR;
    const sc = sceneAt(t0 + 0.01);
    const m = typeof sc.music === "function" ? sc.music(t0 - sc.start) : sc.music;
    const chord = b % 4;
    if (m.pad > 0) ev.push({ t: t0, type: "pad", notes: PAD[chord], level: m.pad, cutoff: m.cutoff || 1400 });
    for (let k = 0; k < 16; k++) {
      const t = t0 + k * (BAR / 16);
      if (m.arp > 0) {
        const tones = PAD[chord].concat([PAD[chord][0] + 12]);
        const note = tones[ARP_ORDER[k] % tones.length] + 12;
        ev.push({ t, type: "arp", note, level: m.arp * (k % 4 === 0 ? 1 : 0.7) });
      }
      if (m.hats && k % 2 === 1) ev.push({ t, type: "hat", level: k % 4 === 2 ? 0.09 : 0.05 });
      if (m.hats > 1 && k % 2 === 0) ev.push({ t, type: "hat", level: 0.03 });
    }
    for (let q = 0; q < 4; q++) {
      const t = t0 + q * BEAT;
      if (m.kick) ev.push({ t, type: "kick" });
      if (m.snare && q % 2 === 1) ev.push({ t, type: "snare" });
      if (m.bass) ev.push({ t: t + BEAT / 2, type: "bass", note: BASS[chord], dirty: !!m.dirty });
    }
  }
  for (const sc of scenes) {
    if (sc.start > 0) ev.push({ t: sc.start - 0.55, type: "whoosh" });
    for (const s of sc.sfx || []) ev.push({ ...s, t: sc.start + s.t });
  }
  ev.sort((a, b) => a.t - b.t);
  return ev;
}

function impulse(ctx, seconds) {
  const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  const r = seeded(99);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  return buf;
}

function noiseBuffer(ctx) {
  const len = ctx.sampleRate * 3;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const r = seeded(5);
  for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
  return buf;
}

// `from`/`end` are context times: fade in from `from`, fade out over the last 4s before `end`.
export function createMusic(ctx, { from = 0, end, fadeIn = 1.2 }) {
  const g = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const master = g(0.0001);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
  master.connect(comp).connect(ctx.destination);
  const fadeOutAt = Math.max(from + fadeIn + 0.1, end - 4);
  master.gain.setValueAtTime(0.0001, from);
  master.gain.exponentialRampToValueAtTime(0.85, from + fadeIn);
  if (end > fadeOutAt) {
    master.gain.setValueAtTime(0.85, fadeOutAt);
    master.gain.linearRampToValueAtTime(0.0001, end);
  }

  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(ctx, 3.4);
  const revOut = g(0.5);
  reverb.connect(revOut).connect(master);

  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.375;
  const fb = g(0.36);
  const dlp = ctx.createBiquadFilter();
  dlp.type = "lowpass"; dlp.frequency.value = 2800;
  delay.connect(dlp).connect(fb).connect(delay);
  const delayOut = g(0.45);
  dlp.connect(delayOut).connect(master);
  delayOut.connect(reverb);

  const padBus = g(1);
  padBus.connect(master);
  const padSend = g(0.7);
  padBus.connect(padSend).connect(reverb);
  const arpBus = g(0.5);
  arpBus.connect(master); arpBus.connect(delay);
  const drumBus = g(0.9);
  drumBus.connect(master);
  const fxBus = g(0.8);
  fxBus.connect(master); fxBus.connect(reverb);

  const noise = noiseBuffer(ctx);
  const noiseSrc = (t, dur, offset = 0) => {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.start(t, offset % 2, dur);
    return s;
  };
  const env = (node, t, a, peak, d) => {
    node.gain.setValueAtTime(0.0001, t);
    node.gain.linearRampToValueAtTime(peak, t + a);
    node.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  };

  const voices = {
    pad(t, e) {
      for (const n of e.notes) {
        const amp = g(0);
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass"; lp.frequency.value = e.cutoff; lp.Q.value = 0.6;
        amp.gain.setValueAtTime(0, t);
        amp.gain.linearRampToValueAtTime(0.045 * e.level, t + 0.45);
        amp.gain.setValueAtTime(0.045 * e.level, t + BAR - 0.2);
        amp.gain.linearRampToValueAtTime(0, t + BAR + 0.5);
        lp.connect(amp).connect(padBus);
        for (const det of [-9, 9, 0]) {
          const o = ctx.createOscillator();
          o.type = det === 0 ? "triangle" : "sawtooth";
          o.frequency.value = midi(det === 0 ? n - 12 : n);
          o.detune.value = det;
          o.connect(lp);
          o.start(t); o.stop(t + BAR + 0.6);
        }
      }
    },
    arp(t, e) {
      const amp = g(0);
      env(amp, t, 0.004, 0.11 * e.level, 0.2);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 5200;
      lp.connect(amp).connect(arpBus);
      const o1 = ctx.createOscillator(); o1.type = "triangle"; o1.frequency.value = midi(e.note);
      const o2 = ctx.createOscillator(); o2.type = "square"; o2.frequency.value = midi(e.note);
      const o2g = g(0.18);
      o1.connect(lp); o2.connect(o2g).connect(lp);
      o1.start(t); o2.start(t); o1.stop(t + 0.3); o2.stop(t + 0.3);
    },
    kick(t) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(165, t);
      o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
      const amp = g(0);
      env(amp, t, 0.002, 0.95, 0.42);
      o.connect(amp).connect(drumBus);
      o.start(t); o.stop(t + 0.5);
      // sidechain-style pump on the pad bus
      padBus.gain.setValueAtTime(0.25, t);
      padBus.gain.linearRampToValueAtTime(1, t + 0.32);
    },
    snare(t) {
      const s = noiseSrc(t, 0.25, t * 7.3);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = 1900; bp.Q.value = 0.7;
      const amp = g(0);
      env(amp, t, 0.002, 0.32, 0.17);
      s.connect(bp).connect(amp).connect(drumBus);
      amp.connect(reverb);
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
      const og = g(0);
      env(og, t, 0.002, 0.18, 0.09);
      o.connect(og).connect(drumBus);
      o.start(t); o.stop(t + 0.15);
    },
    hat(t, e) {
      const s = noiseSrc(t, 0.08, t * 3.1);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = 8200;
      const amp = g(0);
      env(amp, t, 0.001, e.level, 0.045);
      s.connect(hp).connect(amp).connect(drumBus);
    },
    bass(t, e) {
      const amp = g(0);
      env(amp, t, 0.006, e.dirty ? 0.2 : 0.26, 0.2);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass"; lp.Q.value = e.dirty ? 9 : 4;
      lp.frequency.setValueAtTime(e.dirty ? 2400 : 1100, t);
      lp.frequency.exponentialRampToValueAtTime(160, t + 0.2);
      lp.connect(amp).connect(master);
      const o = ctx.createOscillator();
      o.type = e.dirty ? "square" : "sawtooth";
      o.frequency.value = midi(e.note + 12);
      o.connect(lp);
      const sub = ctx.createOscillator();
      sub.frequency.value = midi(e.note);
      const sg = g(0);
      env(sg, t, 0.006, 0.32, 0.22);
      sub.connect(sg).connect(master);
      o.start(t); sub.start(t); o.stop(t + 0.3); sub.stop(t + 0.3);
    },
    riser(t, e) {
      const dur = e.dur || 4;
      const s = noiseSrc(t, dur, 0.3);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.Q.value = 5;
      bp.frequency.setValueAtTime(260, t);
      bp.frequency.exponentialRampToValueAtTime(9000, t + dur);
      const amp = g(0);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(0.5, t + dur);
      amp.gain.linearRampToValueAtTime(0, t + dur + 0.02);
      s.connect(bp).connect(amp).connect(fxBus);
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(110, t);
      o.frequency.exponentialRampToValueAtTime(880, t + dur);
      const og = g(0);
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(0.05, t + dur);
      og.gain.linearRampToValueAtTime(0, t + dur + 0.02);
      const olp = ctx.createBiquadFilter(); olp.type = "lowpass"; olp.frequency.value = 2400;
      o.connect(olp).connect(og).connect(fxBus);
      o.start(t); o.stop(t + dur + 0.05);
    },
    impact(t) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(90, t);
      o.frequency.exponentialRampToValueAtTime(32, t + 0.6);
      const amp = g(0);
      env(amp, t, 0.003, 1.0, 2.2);
      o.connect(amp).connect(master);
      o.start(t); o.stop(t + 2.4);
      const s = noiseSrc(t, 2.2, 1.1);
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
      const sa = g(0);
      env(sa, t, 0.003, 0.28, 1.9);
      s.connect(hp).connect(sa).connect(fxBus);
    },
    whoosh(t) {
      const s = noiseSrc(t, 0.75, t * 1.7);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.Q.value = 2.2;
      bp.frequency.setValueAtTime(5200, t);
      bp.frequency.exponentialRampToValueAtTime(350, t + 0.7);
      const amp = g(0);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(0.22, t + 0.42);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
      s.connect(bp).connect(amp).connect(fxBus);
    },
    bleep(t, e) {
      const o = ctx.createOscillator();
      o.frequency.value = 1000;
      const amp = g(0);
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(0.16, t + 0.01);
      amp.gain.setValueAtTime(0.16, t + (e.dur || 0.4));
      amp.gain.linearRampToValueAtTime(0, t + (e.dur || 0.4) + 0.02);
      o.connect(amp).connect(master);
      o.start(t); o.stop(t + (e.dur || 0.4) + 0.05);
    },
    chime(t, e) {
      for (const [mult, lvl] of [[1, 0.12], [2.76, 0.05], [5.4, 0.025]]) {
        const o = ctx.createOscillator();
        o.frequency.value = midi(e.note || 81) * mult;
        const amp = g(0);
        env(amp, t, 0.003, lvl, 1.6);
        o.connect(amp).connect(fxBus);
        o.start(t); o.stop(t + 1.8);
      }
    },
  };

  return {
    play(events, from, to, toCtx) {
      for (const e of events) {
        if (e.t < from || e.t >= to) continue;
        const t = toCtx(e.t);
        if (t < ctx.currentTime) continue;
        voices[e.type]?.(t, e);
      }
    },
    stop() {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03);
      setTimeout(() => comp.disconnect(), 300);
    },
  };
}

const STEP = 1, AHEAD = 0.5;

export async function renderAudioBuffer(scenes, duration, sampleRate = 48000) {
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  const music = createMusic(ctx, { end: duration });
  const events = buildEvents(scenes, duration);
  const schedule = (from, to) => music.play(events, from, to, (t) => Math.max(0, t));
  // Scheduling every note up front keeps thousands of idle nodes in the graph and takes minutes
  schedule(-1, STEP + AHEAD);
  for (let t = STEP; t < duration; t += STEP) {
    ctx.suspend(t).then(() => {
      schedule(t + AHEAD, t + STEP + AHEAD);
      ctx.resume();
    });
  }
  return ctx.startRendering();
}

export async function renderWav(scenes, duration) {
  return encodeWav(await renderAudioBuffer(scenes, duration));
}

function encodeWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, rate = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); out.setUint32(4, 36 + len * ch * 2, true); str(8, "WAVE"); str(12, "fmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true); str(36, "data"); out.setUint32(40, len * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}
