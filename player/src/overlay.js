// DOM typography driven purely by time, so every frame is reproducible for video capture.
import { clamp, easeOutCubic, easeOutExpo, seeded } from "./format.js";

const GLYPHS = "!<>-_\\/[]{}—=+*^?#$%&@01ABCDEFXYZ";
const EXIT = 0.3;

export class Overlay {
  constructor(root) {
    this.root = root;
    this.items = [];
  }

  add(sceneStart, sceneEnd, def) {
    const el = document.createElement("div");
    el.className = `tx ${def.cls || ""}`;
    if (def.style) el.setAttribute("style", def.style);
    el.style.top = `${def.y}px`;
    if (def.x !== undefined) {
      el.style.left = `${def.x}px`;
      el.style.right = "auto";
      el.style.textAlign = "left";
    }
    const item = {
      el, def,
      at: sceneStart + (def.at || 0),
      out: def.out !== undefined ? sceneStart + def.out : sceneEnd - 0.15,
      shown: false,
      text: def.text,
      last: null,
    };
    if (def.fx === "letters") {
      el.classList.add("letters");
      el.innerHTML = [...def.text].map((ch) => `<span class="ch">${ch === " " ? "&nbsp;" : ch}</span>`).join("");
      item.chars = [...el.querySelectorAll(".ch")];
    } else if (def.html) {
      el.innerHTML = def.html;
    } else {
      el.textContent = def.text || "";
    }
    el.style.display = "none";
    this.root.appendChild(el);
    this.items.push(item);
  }

  update(t) {
    for (const it of this.items) {
      const visible = t >= it.at && t <= it.out;
      if (!visible) {
        if (it.shown) { it.el.style.display = "none"; it.shown = false; }
        continue;
      }
      if (!it.shown) { it.el.style.display = ""; it.shown = true; }
      this.animate(it, t - it.at, it.out - t);
    }
  }

  // Hard, print-like motion: mask reveals and snaps, no blur and no soft fades.
  animate(it, lt, remaining) {
    const { def, el } = it;
    const exit = easeOutCubic(clamp(remaining / EXIT));
    let opacity = 1, ty = 0, scale = 1, tx = 0;
    let clipBottom = (1 - exit) * 100, clipRight = 0;
    const dur = def.dur || 0.55;
    switch (def.fx) {
      case "slam": {
        const p = easeOutCubic(lt / 0.22);
        scale = 1.35 - 0.35 * p;
        opacity = lt > 0 ? 1 : 0;
        break;
      }
      case "slide": {
        const p = easeOutExpo(lt / dur);
        tx = (1 - p) * -60;
        clipRight = Math.max(clipRight, (1 - p) * 100);
        break;
      }
      // A row of type that keeps sliding for the whole scene, position is a pure function of time.
      case "marquee": {
        const p = easeOutExpo(lt / dur);
        tx = (def.offset || 0) + lt * def.speed;
        clipBottom = Math.max(clipBottom, (1 - p) * 100);
        break;
      }
      case "letters": {
        it.chars.forEach((ch, i) => {
          const p = easeOutExpo((lt - i * (def.stagger ?? 0.04)) / 0.45);
          ch.style.transform = `translateY(${(1 - p) * 105}%)`;
        });
        break;
      }
      case "scramble": {
        const text = def.text;
        const rnd = seeded(Math.floor(lt * 30) + 7);
        let out = "";
        for (let i = 0; i < text.length; i++) {
          const resolveAt = 0.1 + (i / text.length) * (def.dur || 0.7);
          out += lt >= resolveAt || text[i] === " " ? text[i] : GLYPHS[Math.floor(rnd() * GLYPHS.length)];
        }
        this.setText(it, out);
        break;
      }
      case "count": {
        const p = easeOutExpo(lt / (def.dur || 2.2));
        this.setText(it, def.format(def.to * p));
        const q = easeOutExpo(lt / 0.4);
        ty = (1 - q) * 30;
        clipBottom = Math.max(clipBottom, (1 - q) * 100);
        break;
      }
      case "type": {
        const n = Math.floor(clamp(lt / (def.dur || 1.2)) * def.text.length);
        const caret = Math.floor(lt * 3) % 2 === 0 && n < def.text.length ? "_" : "";
        this.setText(it, def.text.slice(0, n) + caret);
        break;
      }
      default: {
        const p = easeOutExpo(lt / dur);
        ty = (1 - p) * 36;
        clipBottom = Math.max(clipBottom, (1 - p) * 100);
      }
    }
    el.style.opacity = opacity;
    el.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    el.style.clipPath = clipBottom > 0.1 || clipRight > 0.1 ? `inset(0 ${clipRight}% ${clipBottom}% 0)` : "none";
  }

  setText(it, text) {
    if (it.last !== text) {
      it.el.textContent = text;
      it.last = text;
    }
  }
}
