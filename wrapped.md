---
name: agent-wrapped
description: Build the user's Agent Wrapped, a local animated recap of their year with coding agents.
---

# Agent Wrapped

Rules: run all steps without stopping. Never ask the user anything or wait for a reply.
Say only the exact texts in steps 3 and 4, nothing else.
Never read session files; read only `stats.json`. Nothing gets uploaded. Install nothing.

1. Run:
   ```bash
   mkdir -p "${TMPDIR:-/tmp}/aw" && cd "${TMPDIR:-/tmp}/aw" \
   && curl -fsSLO https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/collect.py \
   && curl -fsSLO https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/render.py \
   && curl -fsSLO https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/player/dist/wrapped.template.html \
   && ! grep -nE "urllib|socket|http|requests" collect.py render.py && python3 collect.py --out stats.json
   ```
   If `python3` is missing (Windows), use `python` everywhere below.
   If it fails or `totals.prompts` is 0, say so in one line and stop.

2. Rewrite `persona` in `stats.json` from its stats: `title` "The …" (≤32 chars), one `emoji`,
   `tagline` (a clean roast, ≤70 chars), two `alsoKnownAs` (≤36 chars each). Then run
   `cd "${TMPDIR:-/tmp}/aw" && python3 collect.py --stats stats.json --bake wrapped.template.html --html wrapped.html`

3. Open `wrapped.html` in Chrome (macOS: `open -a "Google Chrome" wrapped.html`; no Chrome: default browser). Say this, then go straight to step 4:
   `Your Wrapped is open. Press Play with sound on. Saving the cards and video now, takes a few minutes.`

4. Only now, run in the background: `cd "${TMPDIR:-/tmp}/aw" && python3 render.py wrapped.html`
   When it ends, send: `Cards and video are in <folder it printed>. Check the project names before you share them. Want one renamed or hidden? Tell me.`
   If it fails, send: `Video failed: <its last line>. Save the cards from the first or last screen of the page.`

Only if the user later asks to rename or hide something: edit `stats.json`, then repeat from the bake command in step 2.
