# Developing Agent Wrapped

A Spotify-Wrapped-style recap of a year spent with coding agents (Claude Code, Codex, opencode). It
produces a 100-second, 9:16 animated story styled as a printed poster: flat paper, ink and signal-orange
grounds with hard wipes, 65k GPU particles printed as dot-matrix ink that assembles each chart, condensed
editorial type and a generated soundtrack. Everything is computed locally.

## Layout

| Path | What |
|---|---|
| `collect.py` | Stdlib-only collector. Reads local agent history, writes aggregate-only `stats.json`, bakes it into the template. |
| `player/src/` | three.js player: `formations.js` (particle targets), `skyline.js` (3D calendar city), `cards.js` (1080x1350 share cards), `particles.js`, `background.js` (palette, flat grounds and the diagonal scene wipe), `post.js` (gamma, grain, glitch, fade), `overlay.js` (kinetic type), `audio.js` (WebAudio score), `timeline.js` (the 12 scenes), `main.js` (boot, `renderAt(t)`, live player). |
| `player/index.html` | Template shell and CSS. `build.ts` inlines the bundle into `player/dist/wrapped.template.html`. |
| `render/render.ts` | Headless Chrome capture to MP4 (frame-exact via `renderAt`, WAV rendered offline). |
| `render/sheet.sh` | Contact sheet of stills, for visual iteration. |
| `wrapped.md` | The skill file: what a user's agent follows. |
| `player/dist/wrapped.template.html` | Built player, committed because `wrapped.md` downloads it. Rebuild with `bun run build` before pushing player changes. |

## Commands

```bash
bun install
bun run collect                 # your stats -> out/stats.json
bun run build                   # player -> player/dist/wrapped.template.html
bun run bake                    # out/stats.json + template -> out/wrapped.html
bun run build:check             # bundle only, no output
bun render/render.ts full       # out/agent-wrapped.mp4 (needs Chrome + ffmpeg)
bun render/render.ts cards      # out/cards/*.png share cards
render/sheet.sh 3 13 16 22      # stills at those seconds -> out/stills/sheet.jpg
```

Open `out/wrapped.html?t=40` to jump to a second. `?capture` hides the player UI.
