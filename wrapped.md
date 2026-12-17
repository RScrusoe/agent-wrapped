---
name: agent-wrapped
description: Build the user's Agent Wrapped, a Spotify-Wrapped-style recap of their year with coding agents (Claude Code, Codex, opencode), as a local animated HTML story plus shareable PNG cards.
---

# Agent Wrapped — instructions for your coding agent

You are helping the user build their **Agent Wrapped**: a Spotify-Wrapped-style recap of their year with
coding agents (Claude Code, Codex, opencode). The result is one self-contained HTML file, a 100-second
animated story with music, that opens in their browser, plus four 1080×1350 share cards the user can save
from the page.

Follow the steps in order. Do not skip the privacy review in step 4.

## Privacy rules (non-negotiable)

- **Nothing leaves this machine.** The only network calls allowed are the two downloads in step 2
  (and the browser loading fonts).
  Never upload, paste or send stats, prompts or files anywhere.
- **Never read the user's prompts or code yourself.** `collect.py` scans history in memory and writes
  only counts and names to `stats.json`. Do not open, grep, `cat` or summarise the raw session files.
- **Show before you build.** The user sees exactly what will be in the page and approves it before the
  HTML is generated.
- The persona (step 5) is written **only from `stats.json`**, never from prompt contents.

## 1. Check requirements

All you need is `python3` (3.9+, standard library only — nothing to install), `curl` and a web browser.

Session history must exist in at least one of these places (default paths, all OSes):
- Claude Code: `~/.claude/projects/**/*.jsonl`
- Codex: `~/.codex/sessions/` and `~/.codex/archived_sessions/`
- opencode: `~/.local/share/opencode/opencode.db` (opened read-only)

If none of these exist, tell the user there is no history to recap and stop.

## 2. Download the two files into a temp folder

Work only in a scratch folder in the system temp dir, so nothing is left in the user's home folder.
Shell state may not carry over between your commands, so start every command with the `cd` below.

```bash
mkdir -p "${TMPDIR:-/tmp}/agent-wrapped" && cd "${TMPDIR:-/tmp}/agent-wrapped"
curl -fsSLO https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/collect.py
curl -fsSL  https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/player/dist/wrapped.template.html -o wrapped.template.html
```

On Windows without a POSIX shell, use `%TEMP%\agent-wrapped` instead.

Confirm the collector makes no network calls; this must print nothing:

```bash
grep -nE "urllib|socket|http|requests" collect.py
```

## 3. Collect the stats

Ask the user what first name to show on the cards (default: their OS username, capitalised). Then:

```bash
cd "${TMPDIR:-/tmp}/agent-wrapped" && python3 collect.py --name "<First name>" --out stats.json
```

It prints one line per agent with how many sessions it scanned. Large histories take up to a minute.
Pass `--year <YYYY>` to recap a different year (default: the current one).

## 4. Privacy review — show the user what goes in the page

Read `stats.json` and show the user a short, readable summary, grouped like this:

| Group | Fields to show |
|---|---|
| Totals | prompts, sessions, tokens, active hours, tool calls, projects, active days |
| Agents | each agent's label, prompts, hours, tokens, favourite tool |
| Time | peak hour, favourite weekday, busiest day, longest streak, longest session |
| Names that appear on screen | `topProjects[].name`, `topModels[].name`, `topSkills[].name`, `topSlashCommands[].name` |
| Fun facts | swear total and top words (shown censored, e.g. `f**k`), please/thanks counts, interrupts |

Point out the **names** row explicitly: project folder names can reveal client or employer names. Then ask:

> "This is everything that will appear in your Wrapped. Want to rename or hide anything before I build it?"

Apply what they ask by editing `stats.json` directly:
- Rename: change the `name` string (e.g. `"acme-billing"` → `"day job"`).
- Hide a project, model, skill or command: remove it from its list.
- Hide swearing: set `swears.total` to 0 and `swears.top` to `[]`.

Wait for the user's confirmation before step 5.

## 5. Write the persona

`stats.json` already contains a rule-based `persona`. Make it funnier and more specific to this user.
Use only the numbers and names in `stats.json`. Rewrite these fields:

| Field | Rules |
|---|---|
| `title` | "The …" persona name, at most 32 characters. Examples: "The 3am Refactorer", "The Bash Whisperer". |
| `emoji` | Exactly one emoji that matches the title. |
| `tagline` | One playful roast line, at most 70 characters, grounded in a real stat. |
| `alsoKnownAs` | Two short alter egos, each at most 36 characters. |

Keep it affectionate, not mean. No profanity in the persona, even if the user swears a lot. Show the
user the persona and let them tweak it.

## 6. Build and open the page

```bash
cd "${TMPDIR:-/tmp}/agent-wrapped" && python3 collect.py --stats stats.json --bake wrapped.template.html --html wrapped.html
```

Then open `wrapped.html`: `open wrapped.html` on macOS, `xdg-open wrapped.html` on Linux,
`start wrapped.html` on Windows.

The page needs internet for its fonts (Google Fonts). Everything else, including the music, is
generated in the browser.

## 7. Tell the user how to watch and share it

Print a short summary:
- Where the file is: `wrapped.html` in the temp folder above (print the full path). Temp folders get
  cleaned up, so offer to copy `wrapped.html` to `~/Downloads` if they want to keep it. Copy only if they say yes.
- Controls: press **Play** (sound on), tap the right side or press → for the next scene, tap the left
  side or press ← to go back, Space to pause.
- **Share cards:** the start screen ("Or just get the share cards") and the end screen ("Share cards")
  open four print-style PNGs: tokens, the year day by day, the persona, and a poster with everything.
  "Save all four" downloads them; on a phone, long-press a card to save it.
- Best in a phone-shaped window, or full-screen on a phone (AirDrop or message the HTML file to yourself).
- The three headline numbers (tokens, hours, prompts) and the persona title.

Remind them the HTML and the cards contain only the stats they approved, so they are safe to share.
