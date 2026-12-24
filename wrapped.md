---
name: agent-wrapped
description: Build the user's Agent Wrapped, a local animated recap of their year with coding agents.
---

# Agent Wrapped

Rules: talk to the user only in steps 2, 4 and 5, using the exact text given. No other output, no questions.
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

2. Send this and wait:
   ```
   Name: <name>
   Shown on screen: <all names in topProjects, topTools, topModels, topSkills, topSlashCommands>
   Reply "build", or say what to rename or hide.
   ```
   Apply edits to `stats.json` (change `name`, or remove the list entry).

3. Rewrite `persona` in `stats.json` from its stats: `title` "The …" (≤32 chars), one `emoji`,
   `tagline` (a clean roast, ≤70 chars), two `alsoKnownAs` (≤36 chars each). Then run
   `cd "${TMPDIR:-/tmp}/aw" && python3 collect.py --stats stats.json --bake wrapped.template.html --html wrapped.html`

4. Open `wrapped.html` in Chrome (macOS: `open -a "Google Chrome" wrapped.html`; no Chrome: default browser). Send:
   `Your Wrapped is open. Press Play with sound on. Saving the cards and video now, takes a few minutes.`

5. Only now, run in the background: `cd "${TMPDIR:-/tmp}/aw" && python3 render.py wrapped.html`
   When it ends, send: `Cards and video are in <folder it printed>.`
   If it fails, send: `Video failed: <its last line>. Save the cards from the first or last screen of the page.`
