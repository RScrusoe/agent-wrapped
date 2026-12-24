#!/usr/bin/env python3
"""Agent Wrapped collector.

Reads local coding-agent history (Claude Code, Codex, opencode) and writes
AGGREGATE stats only. No prompt text, code or file contents leave this script:
prompts are scanned in memory for counts (swears, "please", length) and dropped.

Usage:
  python3 collect.py                      # current year -> stats.json
  python3 collect.py --year 2026 --out stats.json
  python3 collect.py --bake player/index.html --html out/wrapped.html
"""

import argparse
import glob
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone

HOME = os.path.expanduser("~")
IDLE_GAP_SECONDS = 15 * 60

# Shown word -> spellings. Left out on purpose because they are usually innocent: "bc" (because), "mc",
# "chod"/"chodo" (Hindi for "leave it"), "sale", "rand", and names such as Shital, Harshit and Zaveri.
SWEARS = {
    "fuck": r"(?:mother|dumb|cluster|mind)?fuck\w*|mofos?|fck\w*|fuk(?:in|ing|ed)?|fkin?g?|ffs|stfu",
    "wtf": r"wtf+|omfg|wth",
    "shit": r"(?:bull|horse|dog|bat)?shit(?:s|t\w*|e|head|hole|show|load|storm|face)?",
    "damn": r"(?:god)?damn\w*",
    "crap": r"crap\w*",
    "ass": r"ass(?:es)?|arse",
    "asshole": r"(?:ass|arse)holes?|(?:dumb|jack)ass(?:es)?",
    "bitch": r"bitch\w*",
    "bastard": r"bastard\w*",
    "piss": r"piss\w*",
    "dick": r"dick(?:s|heads?)?",
    "cunt": r"cunts?",
    "idiot": r"idiot\w*",
    "moron": r"moron\w*",
    "stupid": r"stupid\w*",
    "dumb": r"dumb",
    "bloody": r"bloody",
    "hell": r"hell",
    "screw": r"screw(?:ed)?",
    # Hindi and Marathi, typed in English letters or Devanagari
    "madarchod": r"(?:m+a+d+[ae]+r|mother)[ -]?ch?[ou]+[dt]h?\w*|mkc|D(?:मादरचो|मादरच्यो|मदरचो)",
    "madarzat": r"m+a+d+[ae]+r[ -]?(?:z|j|jh)h?a+[dt]h?\w*|D(?:मादरजा|मादरझा)",
    "bhenchod": r"(?:b+h?e+h?[ae]*n|bah[ae]n)[ -]?ch?[ou]+[dt]h?\w*|D(?:बहनचो|बहेनचो|भेनचो|भैनचो|बेनचो)",
    "bhosdike": r"bh?o+sa?r?d+[aiey]\w*|bsdk|bkl|D(?:भोसड|भोसडी)",
    "chutiya": r"ch(?:u+|oo)t+(?:i+|e+)?y+[aeo]\w*|chu+t(?:iye|ad|mar\w*)?|chut+e|D(?:चूति|चुति|चुत्य|चूत)",
    "gandu": r"ga+nd(?:u+|oo|ya|it|it?ali|mast[iy]|fat\w*|phat\w*)?|D(?:गांड(?!ूळ|ुळ)|गाँड|गाण्ड)",
    "lavda": r"l(?:a+[vw]+a?|au|ou|aw|o+)d(?:a+|e+|u+|o+|oo|y[ae]\w*|yat)|lund|lulli|D(?:लवड|लौड|लवडय|लोडू|लंड|लण्ड)",
    "zhatu": r"(?:z|j)h?a+n?t+(?:u+|oo|ya|ye|e)|(?:zh|jh)a+n?t|D(?:झाट|झाँट|झांट|झाटू)",
    "zavadya": r"zh?a+va+d\w+|zh?a+v(?:la|li|lya|nya|ne|to)|yed+zh?a+v\w*|D(?:झवाड|झवल|झवण|झवा|येडझव)",
    "bhadva": r"bh?a+d[vw]+[aey]\w*|bh?a+d+kha+u|D(?:भडव|भडवा|भाडखा|भाडख)",
    "randi": r"ra+ndi(?:ya)?|ra+nd(?:e?chya|wa)|chh?ina+l|D(?:रंडी|रण्डी|रांड|रांडे|छिनाल)",
    "aaighalya": r"a+[iy]\s?gh?a+l\w+|a+i?chya\s(?:ga+va+t|ga+ndi?t)|D(?:आईघाल|आयघाल)",
    "bakchod": r"ba+k[ -]?chod\w*|bhika+rcho[dt]\w*|chodu|chud(?:a+i|wa\w*)|D(?:बकचो|भिकारचो|चोदू|चुदाई)",
    "pucchi": r"pu+c+h+i+|ph?o+dri|D(?:पुच्ची|फोदरी)",
    "harami": r"hara+m(?:i+|kho+r\w*|za+d\w*)|D(?:हरामी|हरामख|हरामज)",
    "kamina": r"ka+mi+n(?:a+|e+|ey|i)|D(?:कमीन|कमिन)",
    "kutta": r"kut+(?:a+|e+|i+|iya)|kutr(?:a|ya|e)|D(?:कुत्ता|कुत्ते|कुत्ति|कुत्र्या)",
    "saala": r"sa+la+|saale+|D(?:साला|साले)(?![\u0900-\u097f])",
    "bewakoof": r"be+[vw]a?ku+f\w*|be+[vw]a?koof\w*|D(?:बेवकूफ|बेवकुफ)",
    "gadha": r"gadh(?:a+|e+|ya)|nala+yak|murkh|yed(?:ya|zh?ava|pat)|ba+va?lat|D(?:गधा|गधे|गाढव|नालायक|मूर्ख|येड्या|येडपट|बावळट)",
    "tatti": r"tat+i+|D(?:टट्टी)",
    "suar": r"su+[av]+r|suw+ar|D(?:सुअर|सूअर)",
}
# Python treats Devanagari vowel signs as word breaks, so \b does not work there. "D" stands for "not in
# the middle of a Devanagari word", which keeps England (इंग्लंड) from matching.
SWEAR_RE = re.compile("|".join(
    "(%s)" % "|".join([r"\b(?:%s)\b" % latin] + ([r"(?<![\u0900-\u097f])" + native] if native else []))
    for latin, _, native in (spellings.partition("|D") for spellings in SWEARS.values())), re.I)
SWEAR_NAMES = list(SWEARS)
STRETCHED_RE = re.compile(r"([a-z])\1{2,}", re.I)  # fuuuuck, madarchoddd
PLEASE_RE = re.compile(r"\b(please|pls|plz)\b", re.I)
THANKS_RE = re.compile(r"\b(thanks?|thank you|thx|ty)\b", re.I)
WTF_RE = re.compile(r"\b(why|wtf)\b.*\?{2,}|\?{3,}", re.I)


def parse_ts(value):
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return value / 1000 if value > 1e11 else float(value)
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def project_name(cwd):
    if not cwd:
        return "unknown"
    split = lambda path: [p for p in re.split(r"[\\/]+", path) if p]
    parts, home = split(cwd), split(HOME)
    if parts[:1] == ["sessions"]:  # Cowork runs in a VM where every task gets a random /sessions/<name>
        return "Cowork"
    if parts == home:
        return "~"
    if "worktrees" in parts:
        idx = parts.index("worktrees")
        # .../<repo>/.claude/worktrees/<branch> -> <repo>
        before = [p for p in parts[:idx] if not p.startswith(".")]
        if before and before != home:
            return before[-1]
        # ~/.<tool>/worktrees/<repo>/<branch> or ~/.<tool>/worktrees/<hash>/<repo> -> <repo>
        after = [p for p in parts[idx + 1:] if not re.fullmatch(r"[0-9a-f]{4,}", p)]
        if after:
            return after[0]
    return parts[-1] if parts else "unknown"


class Stats:
    def __init__(self, year):
        self.year = year
        self.start = datetime(year, 1, 1).timestamp()
        self.end = datetime(year + 1, 1, 1).timestamp()
        self.sessions = {}  # (agent, sid) -> dict
        self.tools = Counter()
        self.tools_by_agent = defaultdict(Counter)
        self.models = Counter()
        self.skills = Counter()
        self.slash = Counter()
        self.swear_words = Counter()
        self.counts = Counter()
        self.prompt_lengths = []
        self.daily_prompts = Counter()
        self.weekday_hour = [[0] * 24 for _ in range(7)]
        self.swears_by_day = Counter()

    def in_year(self, ts):
        return ts is not None and self.start <= ts < self.end

    def session(self, agent, sid, cwd=None, sub=False):
        key = (agent, sid)
        s = self.sessions.get(key)
        if s is None:
            # sub-sessions (spawned helpers) burn tokens and call tools, but their prompts and
            # wall-clock time belong to the parent session, so they are excluded from those stats
            s = {"agent": agent, "project": project_name(cwd), "events": [], "prompts": 0,
                 "tokens": 0, "output": 0, "tools": 0, "sub": sub, "seen": set()}
            self.sessions[key] = s
        elif cwd and s["project"] == "unknown":
            s["project"] = project_name(cwd)
        return s

    def event(self, s, ts):
        if self.in_year(ts) and not s["sub"]:
            s["events"].append(ts)

    def prompt(self, s, ts, text, key=None):
        if not self.in_year(ts) or s["sub"]:
            return
        fingerprint = hash(key or text)
        if fingerprint in s["seen"]:  # history replayed after compaction / resume
            return
        s["seen"].add(fingerprint)
        s["prompts"] += 1
        s["events"].append(ts)
        d = datetime.fromtimestamp(ts)
        self.daily_prompts[d.date().isoformat()] += 1
        self.weekday_hour[d.weekday()][d.hour] += 1
        self.counts["prompts_" + s["agent"]] += 1
        self.prompt_lengths.append(len(text))
        swears = find_swears(text)
        if swears:
            self.counts["swears"] += len(swears)
            self.counts["swear_prompts"] += 1
            self.swears_by_day[d.date().isoformat()] += len(swears)
            self.swear_words.update(swears)
        self.counts["please"] += len(PLEASE_RE.findall(text))
        self.counts["thanks"] += len(THANKS_RE.findall(text))
        letters = [c for c in text if c.isalpha()]
        self.counts["shouts"] += 1 if len(letters) >= 12 and sum(c.isupper() for c in letters) / len(letters) > 0.7 else 0
        self.counts["exasperated"] += 1 if WTF_RE.search(text) else 0

    def tokens(self, s, ts, total, output, model=None):
        if not self.in_year(ts):
            return
        s["tokens"] += total
        s["output"] += output
        if not s["sub"]:
            s["events"].append(ts)
        if model:
            self.models[pretty_model(model)] += total

    def tool(self, s, ts, name, agent):
        if not self.in_year(ts) or not name:
            return
        name = pretty_tool(name)
        s["tools"] += 1
        self.tools[name] += 1
        self.tools_by_agent[agent][name] += 1


def find_swears(text):
    return [SWEAR_NAMES[m.lastindex - 1] for m in SWEAR_RE.finditer(STRETCHED_RE.sub(r"\1", text))]


def pretty_tool(name):
    n = name.split("__")[-1] if name.startswith("mcp__") else name
    aliases = {"bash": "Bash", "shell": "Bash", "exec_command": "Bash", "shell_command": "Bash",
               "local_shell": "Bash", "exec": "Bash", "powershell": "Bash", "read": "Read", "edit": "Edit", "write": "Write", "grep": "Grep",
               "glob": "Glob", "apply_patch": "Edit", "task": "Agent", "todowrite": "TodoWrite",
               "webfetch": "WebFetch", "websearch": "WebSearch", "list": "LS"}
    return aliases.get(n.lower(), n)


def pretty_model(m):
    m = m.split("/")[-1]
    m = re.sub(r"\[.*\]$", "", m)
    m = re.sub(r"^(?:[a-z-]+\.)?anthropic\.", "", m)  # Bedrock: us.anthropic.claude-...-20250929-v1:0
    m = re.sub(r"-v\d+(?::\d+)?$", "", m)
    m = re.sub(r"[-@]\d{8}$", "", m)  # Vertex: claude-...@20250929
    return m


def is_real_prompt(text):
    t = text.lstrip()
    if not t:
        return False
    return not (t.startswith("<") or t.startswith("# AGENTS.md") or t.startswith("Caveat:")
                or t.startswith("[Request interrupted") or t.startswith("This session is being continued"))


# ---------------------------------------------------------------- Claude Code
WRAPPER_RE = re.compile(
    r"<(system-reminder|pasted_content|ide_opened_file|ide_selection|ide_diagnostics|local-command-[\w-]+|"
    r"command-[\w-]+|bash-(?:input|stdout|stderr)|task-notification|user-prompt-submit-hook)\b[^>]*>.*?</\1[^>]*>",
    re.S)
MACHINE_TAG_RE = re.compile(r"<[a-z]+[-_][\w-]*[\s>]")
SLASH_RE = re.compile(r"/([\w:.-]+)(?=\s|$)")


def claude_roots():
    """Every config folder Claude Code may have used: the default ones, CLAUDE_CONFIG_DIR, extra
    profiles such as ~/.claude-work, and the per-task folders of Cowork in the desktop app."""
    found = [p.strip() for p in os.environ.get("CLAUDE_CONFIG_DIR", "").split(",") if p.strip()]
    found += [os.path.join(HOME, ".claude"), os.path.join(HOME, ".config", "claude")]
    found += glob.glob(os.path.join(glob.escape(HOME), ".claude*"))
    for app_data in (os.path.join(HOME, "Library", "Application Support"), os.path.join(HOME, ".config"),
                     os.environ.get("APPDATA")):
        for depth in (3, 4):
            if app_data:
                found += glob.glob(os.path.join(glob.escape(app_data), "Claude", "local-agent-mode-sessions",
                                                *["*"] * depth, ".claude"))
    unique = {os.path.realpath(os.path.expanduser(p)): None for p in found}
    return [p for p in unique if os.path.isdir(p)]


def typed_text(blocks):
    """What the user typed in one message, or None when a tool or hook wrote it. Pasted blocks and
    injected context are cut, but a message that was only a paste still counts, as an empty string."""
    text = "\n".join(blocks)
    rest = WRAPPER_RE.sub("", text).strip()
    if not rest:
        return "" if "<pasted_content" in text else None
    if MACHINE_TAG_RE.match(rest) or rest.startswith(
            ("# AGENTS.md", "Caveat:", "[Request interrupted", "This session is being continued")):
        return None
    return rest


def is_subagent_file(path):
    return "subagents" in re.split(r"[\\/]", path)


def text_blocks(content):
    if isinstance(content, str):
        return [content]
    if not isinstance(content, list):
        return []
    return [b.get("text") or "" for b in content if isinstance(b, dict) and b.get("type") == "text"]


class ClaudeReader:
    def __init__(self, st):
        self.st = st
        self.usage = {}  # message id -> (total, output) already counted
        self.seen_tools = set()
        self.seen_rows = set()
        self.typed_at = defaultdict(list)  # typed text -> timestamps, to match against history.jsonl
        # What stats-cache.json would hold for the same transcripts, see recover_deleted_usage
        self.cache_tokens = Counter()  # (root, day, model) -> input + output
        self.cache_tools = Counter()  # (root, day) -> tool calls
        self.real_tokens = Counter()  # (root, local day, model) -> tokens, each reply once
        self.repeated = Counter()

    def read(self, root, path):
        in_subagent = is_subagent_file(path)
        first_day = None
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if not ('"type":"assistant"' in line or '"type":"user"' in line or '"queued_command"' in line):
                    continue
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(o, dict):
                    continue
                kind, sid, ts = o.get("type"), o.get("sessionId"), parse_ts(o.get("timestamp"))
                if not sid or ts is None or kind not in ("user", "assistant", "attachment"):
                    continue
                first_day = first_day or datetime.fromtimestamp(ts, timezone.utc).date().isoformat()
                # Created on the first row, copied or not, so the project is the folder it was started in
                self.st.session("claude", sid, o.get("cwd"))
                msg = o.get("message") if isinstance(o.get("message"), dict) else {}
                if kind == "assistant":
                    self.assistant(o, msg, sid, ts, (root, first_day))
                elif in_subagent or o.get("isSidechain") or o.get("isMeta") or o.get("isCompactSummary"):
                    continue
                elif kind == "user":
                    self.user(o, msg.get("content"), o.get("uuid"), o.get("promptSource") == "system", sid, ts)
                else:
                    # A message typed while Claude is busy is stored only as this attachment
                    queued = o.get("attachment") if isinstance(o.get("attachment"), dict) else {}
                    if queued.get("type") == "queued_command" and queued.get("commandMode") in (None, "prompt"):
                        self.user({**o, "origin": queued.get("origin")}, queued.get("prompt"),
                                  queued.get("source_uuid") or o.get("uuid"), bool(queued.get("isMeta")), sid, ts)

    def assistant(self, o, msg, sid, ts, cache_day):
        st, s = self.st, self.st.session("claude", sid, o.get("cwd"))
        usage = msg.get("usage") if isinstance(msg.get("usage"), dict) else {}
        model = msg.get("model") if msg.get("model") != "<synthetic>" else None
        output = int(usage.get("output_tokens") or 0)
        total = output + sum(int(usage.get(k) or 0) for k in (
            "input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        if total:
            # One reply spans several lines and its output count grows, so only the increase is added
            mid = msg.get("id") or o.get("requestId") or o.get("uuid")
            old_total, old_output = self.usage.get(mid, (0, 0))
            self.usage[mid] = (max(total, old_total), max(output, old_output))
            if total > old_total or output > old_output:
                st.tokens(s, ts, max(total - old_total, 0), max(output - old_output, 0), model)
            if model:
                local_day = datetime.fromtimestamp(ts).date().isoformat()
                self.real_tokens[(cache_day[0], local_day, model)] += max(total - old_total, 0)
                self.cache_tokens[cache_day + (model,)] += int(usage.get("input_tokens") or 0) + output
            self.repeated.update(total=total, output=output)
        for block in msg.get("content") if isinstance(msg.get("content"), list) else []:
            if not isinstance(block, dict) or block.get("type") != "tool_use":
                continue
            self.cache_tools[cache_day] += 1
            tid = block.get("id")
            if tid in self.seen_tools:
                continue
            if tid:
                self.seen_tools.add(tid)
            st.tool(s, ts, block.get("name"), "claude")
            if block.get("name") == "Skill" and st.in_year(ts) and isinstance(block.get("input"), dict):
                skill = block["input"].get("skill")
                if isinstance(skill, str) and skill:
                    st.skills[skill] += 1

    def user(self, o, content, uuid, automatic, sid, ts):
        st = self.st
        origin = o.get("origin")
        origin = origin.get("kind") if isinstance(origin, dict) else origin
        blocks = text_blocks(content)
        if automatic or origin not in (None, "human") or not blocks:
            return
        # Resumed and forked sessions copy earlier rows under a new session id, sometimes a new uuid too
        raw = "\n".join(blocks)
        keys = {(ts, hash(raw))} | ({uuid} if uuid else set())
        copied = not self.seen_rows.isdisjoint(keys)
        self.seen_rows |= keys
        if copied:
            return
        command = re.search(r"<command-name>/?([\w:.-]+)</command-name>", raw)
        if command:
            if st.in_year(ts):
                st.slash["/" + command.group(1)] += 1
                self.typed_at["/" + command.group(1)].append(ts)
            return
        if raw.startswith("[Request interrupted"):
            if st.in_year(ts):
                st.counts["interrupts"] += 1
            return
        text = typed_text(blocks)
        if text is not None:
            st.prompt(st.session("claude", sid, o.get("cwd")), ts, text, key=(ts, raw))
            self.typed_at[text].append(ts)


def collect_claude(st):
    roots = claude_roots()
    files = {}
    for root in roots:
        for path in glob.glob(os.path.join(glob.escape(root), "projects", "**", "*.jsonl"), recursive=True):
            files.setdefault(os.path.realpath(path), root)
    dated = []
    for path, root in files.items():
        try:
            dated.append((is_subagent_file(path), os.path.getmtime(path), path, root))
        except OSError:
            continue
    reader = ClaudeReader(st)
    n = unreadable = 0
    # Sessions before their subagents, and oldest first so originals are read before their forks
    for _, mtime, path, root in sorted(dated):
        if mtime < st.start:
            continue
        n += 1
        try:
            reader.read(root, path)
        except Exception:  # one damaged transcript must not lose the rest
            unreadable += 1
    if unreadable:
        print(f"  Claude Code: {unreadable} transcripts only partly read", file=sys.stderr)
    for root in roots:
        for step in (recover_deleted_prompts, recover_deleted_usage):
            try:
                step(st, reader, root)
            except Exception as exc:
                print(f"  Claude Code: {step.__name__} skipped: {exc!r}", file=sys.stderr)
    return n


# Claude Code deletes transcripts after 30 days by default (cleanupPeriodDays), but keeps every typed
# prompt in history.jsonl. It has no tokens or tool calls.
def recover_deleted_prompts(st, reader, root):
    path = os.path.join(root, "history.jsonl")
    if not os.path.exists(path):
        return
    have_transcript = {sid for (agent, sid), s in st.sessions.items() if agent == "claude" and s["events"]}
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                o = json.loads(line)
            except ValueError:
                continue
            ts = parse_ts(o.get("timestamp")) if isinstance(o, dict) else None
            text = o.get("display") if ts else None
            if not isinstance(text, str) or not st.in_year(ts) or text.startswith("!"):
                continue
            text, cwd, sid = text.strip(), o.get("project"), o.get("sessionId")
            command = SLASH_RE.match(text)
            typed = "/" + command.group(1) if command else text
            if sid in have_transcript or any(abs(ts - t) < 120 for t in reader.typed_at.get(typed, ())):
                continue
            if (ts, typed) in reader.seen_rows:
                continue
            reader.seen_rows.add((ts, typed))
            if command:
                st.slash[typed] += 1
            elif typed_text([text]) is not None:
                # Older versions did not store the session id, so a day in one folder stands in for it
                sid = sid or f"history:{cwd}:{datetime.fromtimestamp(ts).date()}"
                st.prompt(st.session("claude", sid, cwd), ts, text, key=(ts, text))


# /stats keeps daily totals in stats-cache.json after the transcripts are gone, in one of two formats.
# New (has dailyModelTokensVersion): real tokens per local day, cache reads included, so they are used as is.
# Old: input + output only. It adds usage once per transcript line, so a reply is counted several times, and books a session on its first UTC day.
# reader.cache_* repeats that method on the transcripts we have: what the cache holds beyond it was
# deleted, and dividing by the repeat rate turns it back into real tokens. The result is an estimate.
def recover_deleted_usage(st, reader, root):
    path = os.path.join(root, "stats-cache.json")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        cache = json.load(fh)
    counted_total = sum(total for total, _ in reader.usage.values())
    counted_output = sum(output for _, output in reader.usage.values())
    # 2.5 and 3 are typical repeat rates, used when no transcript is left to measure them on
    repeat_total = max(reader.repeated["total"] / counted_total, 1) if counted_total else 2.5
    repeat_output = max(reader.repeated["output"] / counted_output, 1) if counted_output else 3
    s = st.session("claude", "deleted transcripts")
    in_year = lambda day: isinstance(day, str) and day.startswith(f"{st.year}-")

    has_real_totals = "dailyModelTokensVersion" in cache
    daily_sum = Counter()
    for row in cache.get("dailyModelTokens") or []:
        daily_sum.update(row.get("tokensByModel") or {})

    for row in cache.get("dailyModelTokens") or []:
        if not in_year(row.get("date")):
            continue
        for model, in_out in (row.get("tokensByModel") or {}).items():
            usage = (cache.get("modelUsage") or {}).get(model) or {}
            model_output = usage.get("outputTokens") or 0
            model_in_out = (usage.get("inputTokens") or 0) + model_output
            model_total = model_in_out + (usage.get("cacheReadInputTokens") or 0) + (
                usage.get("cacheCreationInputTokens") or 0)
            # Old daily figures add up to input + output; more than that means cache reads are in there
            if has_real_totals or daily_sum[model] > model_in_out * 1.05:
                total = max(in_out - reader.real_tokens[(root, row["date"], model)], 0)
                output = round(total * model_output / model_total) if model_total else 0
            elif model_in_out:
                deleted = max(in_out - reader.cache_tokens[(root, row["date"], model)], 0)
                total = round(deleted * model_total / model_in_out / repeat_total)
                output = round(deleted * model_output / model_in_out / repeat_output)
            else:
                continue
            s["tokens"] += total
            s["output"] += output
            st.models[pretty_model(model)] += total
            st.counts["estimated_tokens"] += total
    # The two formats book a session on different days, so tool calls are compared for the whole year
    last_day = cache.get("lastComputedDate") or "9999"
    cached = sum(row.get("toolCallCount") or 0 for row in cache.get("dailyActivity") or [] if in_year(row.get("date")))
    read = sum(n for (r, day), n in reader.cache_tools.items() if r == root and in_year(day) and day <= last_day)
    deleted = max(cached - read, 0)
    s["tools"] += deleted
    st.counts["unnamed_tools"] += deleted


# ---------------------------------------------------------------- Codex
@contextmanager
def open_text(path):
    """Codex zstd-compresses archived sessions. Python only reads zstd natively from 3.14, so fall back
    to the zstd CLI; yields None when neither exists."""
    if not path.endswith(".zst"):
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            yield fh
        return
    try:
        from compression import zstd
        with zstd.open(path, "rt", encoding="utf-8", errors="replace") as fh:
            yield fh
        return
    except ImportError:
        pass
    if not shutil.which("zstd"):
        yield None
        return
    proc = subprocess.Popen(["zstd", "-dcq", path], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        yield io.TextIOWrapper(proc.stdout, encoding="utf-8", errors="replace")
    finally:
        proc.stdout.close()
        proc.wait()


def collect_codex(st):
    roots = [os.path.join(HOME, ".codex", "sessions"), os.path.join(HOME, ".codex", "archived_sessions")]
    # Archiving can leave a session in both folders, plain and zstd; read each one once.
    files = {}
    for r in roots:
        for pattern in ("*.jsonl", "*.jsonl.zst"):
            for f in glob.glob(os.path.join(r, "**", pattern), recursive=True):
                files.setdefault(os.path.basename(f).split(".jsonl")[0], f)
    # Forked and subagent sessions replay the parent's history, token counts and tool calls included.
    # Rollout names start with their start time, so parents are read first and replays can be dropped.
    seen_usage, seen_calls = set(), set()
    n = unreadable = 0
    for _, path in sorted(files.items()):
        if os.path.getmtime(path) < st.start:
            continue
        n += 1
        sid = os.path.basename(path)
        s = None
        model = None
        with open_text(path) as fh:
            if fh is None:
                unreadable += 1
                continue
            for line in fh:
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                kind = o.get("type")
                p = o.get("payload") or {}
                ts = parse_ts(o.get("timestamp"))
                if kind == "session_meta":
                    sid = p.get("id") or sid
                    source = p.get("source")
                    sub = isinstance(source, dict) and "subagent" in source
                    s = st.session("codex", sid, p.get("cwd"), sub)
                    parent = st.sessions.get(("codex", p.get("forked_from_id")))
                    if parent:
                        s["seen"] |= parent["seen"]
                    continue
                if s is None:
                    s = st.session("codex", sid, None)
                if kind == "turn_context":
                    model = p.get("model") or model
                    if p.get("cwd") and s["project"] == "unknown":
                        s["project"] = project_name(p.get("cwd"))
                    continue
                if kind == "event_msg" and p.get("type") == "token_count":
                    info = p.get("info") or {}
                    total, last = info.get("total_token_usage") or {}, info.get("last_token_usage") or {}
                    usage_key = (total.get("total_tokens"), total.get("input_tokens"),
                                 total.get("output_tokens"), last.get("total_tokens"))
                    if last and usage_key not in seen_usage:
                        seen_usage.add(usage_key)
                        st.tokens(s, ts, int(last.get("total_tokens") or 0), int(last.get("output_tokens") or 0), model)
                    continue
                if kind != "response_item":
                    continue
                ptype = p.get("type")
                if ptype in ("function_call", "custom_tool_call", "local_shell_call"):
                    call_id = p.get("call_id") or p.get("id")
                    if call_id in seen_calls:
                        continue
                    if call_id:
                        seen_calls.add(call_id)
                    st.tool(s, ts, p.get("name") or "local_shell", "codex")
                elif ptype == "message" and p.get("role") == "user":
                    for c in p.get("content") or []:
                        text = c.get("text") or ""
                        if is_real_prompt(text):
                            st.prompt(s, ts, text)
                elif ptype == "message" and p.get("role") == "assistant":
                    st.event(s, ts)
    if unreadable:
        print(f"  Codex: {unreadable} compressed sessions skipped (needs Python 3.14+ or the zstd command)",
              file=sys.stderr)
    return n


# ---------------------------------------------------------------- opencode
def collect_opencode(st):
    db_path = os.path.join(HOME, ".local", "share", "opencode", "opencode.db")
    if not os.path.exists(db_path):
        return 0
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        if con.execute("select 1 from sqlite_master where name = 'session_message'").fetchone():
            return collect_opencode_v2(st, con)
        return collect_opencode_v1(st, con)
    finally:
        con.close()


TOKEN_SUM_SQL = (
    " coalesce(json_extract(data,'$.tokens.input'),0) + coalesce(json_extract(data,'$.tokens.output'),0)"
    " + coalesce(json_extract(data,'$.tokens.reasoning'),0) + coalesce(json_extract(data,'$.tokens.cache.read'),0)"
    " + coalesce(json_extract(data,'$.tokens.cache.write'),0), coalesce(json_extract(data,'$.tokens.output'),0)")


# Newer opencode migrated every old session into session_v2/session_message and stopped writing the
# old tables, so reading both would double count. Tool calls live in message content for older
# messages and in session_part for newer ones; the two never overlap.
def collect_opencode_v2(st, con):
    start_ms, end_ms = int(st.start * 1000), int(st.end * 1000)
    in_year = (start_ms, end_ms)
    n = 0
    for sid, directory, parent in con.execute(
            "select id, directory, parent_id from session_v2 where time_created < ? and time_updated >= ?",
            (end_ms, start_ms)):
        n += parent is None
        st.session("opencode", sid, directory, sub=parent is not None)
    for sid, created, model, total, output in con.execute(
            "select session_id, time_created, json_extract(data,'$.model.id')," + TOKEN_SUM_SQL +
            " from session_message where type = 'assistant' and time_created >= ? and time_created < ?", in_year):
        st.tokens(st.session("opencode", sid, None), created / 1000, int(total or 0), int(output or 0), model)
    for sid, created, tool in con.execute(
            "select m.session_id, m.time_created, json_extract(c.value,'$.name')"
            " from session_message m, json_each(m.data,'$.content') c"
            " where m.type = 'assistant' and m.time_created >= ? and m.time_created < ?"
            " and json_extract(c.value,'$.type') = 'tool'", in_year):
        st.tool(st.session("opencode", sid, None), created / 1000, tool, "opencode")
    for sid, created, tool in con.execute(
            "select session_id, time_created, json_extract(data,'$.name') from session_part"
            " where type = 'tool' and time_created >= ? and time_created < ?", in_year):
        st.tool(st.session("opencode", sid, None), created / 1000, tool, "opencode")
    for sid, created, text in con.execute(
            "select session_id, time_created, json_extract(data,'$.text') from session_message"
            " where type = 'user' and time_created >= ? and time_created < ?", in_year):
        if is_real_prompt(text or ""):
            st.prompt(st.session("opencode", sid, None), created / 1000, text or "")
    return n


def collect_opencode_v1(st, con):
    start_ms, end_ms = int(st.start * 1000), int(st.end * 1000)
    top_level = {}
    for sid, directory, parent in con.execute(
            "select id, directory, parent_id from session where time_created < ? and time_updated >= ?", (end_ms, start_ms)):
        top_level[sid] = parent is None
        st.session("opencode", sid, directory, sub=parent is not None)
    rows = con.execute(
        "select session_id, time_created, json_extract(data,'$.role'), json_extract(data,'$.modelID'),"
        + TOKEN_SUM_SQL + " from message where time_created >= ? and time_created < ?", (start_ms, end_ms))
    for sid, created, role, model, total, output in rows:
        s = st.session("opencode", sid, None)
        ts = created / 1000
        if role == "assistant":
            st.tokens(s, ts, int(total or 0), int(output or 0), model)
    rows = con.execute(
        "select p.session_id, p.time_created, json_extract(p.data,'$.type'), json_extract(p.data,'$.tool'),"
        " json_extract(p.data,'$.text'), json_extract(p.data,'$.synthetic'), json_extract(m.data,'$.role')"
        " from part p join message m on m.id = p.message_id"
        " where p.time_created >= ? and p.time_created < ? and json_extract(p.data,'$.type') in ('tool','text')",
        (start_ms, end_ms))
    for sid, created, ptype, tool, text, synthetic, role in rows:
        s = st.session("opencode", sid, None)
        ts = created / 1000
        if ptype == "tool":
            st.tool(s, ts, tool, "opencode")
        elif role == "user" and not synthetic and is_real_prompt(text or ""):
            st.prompt(s, ts, text or "")
    return len(top_level)


# ---------------------------------------------------------------- aggregate
def active_spans(events):
    """Split sorted timestamps into active spans broken by idle gaps."""
    spans = []
    if not events:
        return spans
    start = prev = events[0]
    for t in events[1:]:
        if t - prev > IDLE_GAP_SECONDS:
            spans.append((start, prev))
            start = t
        prev = t
    spans.append((start, prev))
    return spans


def longest_streak(days):
    best = (0, None, None)
    run_start = prev = None
    run = 0
    for d in sorted(days):
        if prev and d - prev == timedelta(days=1):
            run += 1
        else:
            run, run_start = 1, d
        if run > best[0]:
            best = (run, run_start, d)
        prev = d
    return best


def persona(stats):
    t = stats["totals"]
    prompts = max(t["prompts"], 1)
    night = stats["habits"]["nightOwlPct"]
    weekend = stats["habits"]["weekendPct"]
    swear_rate = stats["swears"]["total"] / prompts * 1000
    please_rate = stats["manners"]["please"] / prompts * 100
    interrupts = stats["habits"]["interrupts"] / prompts * 100
    avg_session_h = t["activeHours"] / max(t["sessions"], 1)
    agents_used = sum(1 for a in stats["agents"] if a["prompts"] > 0)
    candidates = [
        (night * 2.2, "The 3 AM Refactorer", "Your best code happens when sensible people are asleep.", "🌙"),
        (swear_rate / 3, "The Agent Whisperer (Who Yells)", "You and your agent have a… passionate relationship.", "🤬"),
        (please_rate * 0.9, "The Polite Overlord", "Ruling the machines, but with manners.", "🎩"),
        (interrupts * 2.5, "The Esc-Key Sniper", "You never let the agent finish a sentence.", "🎯"),
        (avg_session_h * 18, "The Marathon Pair-Programmer", "Your sessions have chapters.", "🏃"),
        (weekend * 1.2, "The Weekend Warrior", "Saturdays are for shipping.", "⚔️"),
        (agents_used * 12 + (t["sessions"] / 365) * 3, "The Agent Orchestra Conductor",
         "Why use one agent when you can run a whole band?", "🎼"),
        (20, "The Prompt Machine", "Input: coffee. Output: prompts.", "⚡"),
    ]
    candidates.sort(key=lambda c: -c[0])
    score, title, line, emoji = candidates[0]
    runner_up = [c[1] for c in candidates[1:3]]
    return {"title": title, "tagline": line, "emoji": emoji, "alsoKnownAs": runner_up}


def top_tools(tools, n):
    """Bash is everyone's most used tool, so it says nothing about the user. It still counts in the total."""
    return [(k, v) for k, v in tools.most_common(n + 1) if k != "Bash"][:n]


def build(st, name):
    agents_meta = [("claude", "Claude Code"), ("codex", "Codex"), ("opencode", "opencode")]
    per_agent = {a: Counter() for a, _ in agents_meta}
    per_project = defaultdict(Counter)
    total_active = 0.0
    longest = None
    active_days = set()
    hour_minutes = [0.0] * 24
    for (agent, sid), s in st.sessions.items():
        pa = per_agent[agent]
        pa["tokens"] += s["tokens"]
        pa["output"] += s["output"]
        pa["tools"] += s["tools"]
        per_project[s["project"]]["tokens"] += s["tokens"]
        ev = sorted(s["events"])
        if not ev:
            continue
        spans = active_spans(ev)
        active = sum(b - a for a, b in spans) + 60 * len(spans)
        total_active += active
        pa["active"] += active
        if s["prompts"]:
            pa["sessions"] += 1
        pp = per_project[s["project"]]
        pp["prompts"] += s["prompts"]
        pp["sessions"] += 1 if s["prompts"] else 0
        pp["active"] += active
        for a, b in spans:
            if not longest or b - a > longest["seconds"]:
                longest = {"seconds": b - a, "start": a, "project": s["project"], "agent": agent,
                           "prompts": s["prompts"]}
        for t in ev:
            active_days.add(datetime.fromtimestamp(t).date())

    year_start = date(st.year, 1, 1)
    n_days = (date(st.year + 1, 1, 1) - year_start).days
    daily = [st.daily_prompts.get((year_start + timedelta(days=i)).isoformat(), 0) for i in range(n_days)]
    busiest_idx = max(range(n_days), key=lambda i: daily[i])
    prompt_days = {year_start + timedelta(days=i) for i, v in enumerate(daily) if v}
    streak = longest_streak(prompt_days)

    hourly = [sum(st.weekday_hour[d][h] for d in range(7)) for h in range(24)]
    total_prompts = sum(hourly)
    weekday = [sum(row) for row in st.weekday_hour]
    night = sum(hourly[h] for h in range(0, 5))
    weekend = weekday[5] + weekday[6]
    days_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    total_tokens = sum(pa["tokens"] for pa in per_agent.values())
    total_tool_calls = sum(st.tools.values()) + st.counts["unnamed_tools"]
    model_total = sum(st.models.values()) or 1

    projects = sorted(per_project.items(), key=lambda kv: -kv[1]["prompts"])
    lengths = sorted(st.prompt_lengths)

    stats = {
        "version": 1,
        "year": st.year,
        "name": name,
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "totals": {
            "prompts": total_prompts,
            "sessions": sum(pa["sessions"] for pa in per_agent.values()),
            "tokens": total_tokens,
            "estimatedTokens": st.counts["estimated_tokens"],
            "outputTokens": sum(pa["output"] for pa in per_agent.values()),
            "activeHours": round(total_active / 3600, 1),
            "toolCalls": total_tool_calls,
            "projects": sum(1 for _, v in projects if v["prompts"]),
            "activeDays": len(prompt_days),
        },
        "agents": [{
            "id": a, "label": label,
            "prompts": st.counts["prompts_" + a],
            "sessions": per_agent[a]["sessions"],
            "tokens": per_agent[a]["tokens"],
            "outputTokens": per_agent[a]["output"],
            "activeHours": round(per_agent[a]["active"] / 3600, 1),
            "toolCalls": per_agent[a]["tools"],
            "topTool": (top_tools(st.tools_by_agent[a], 1) or [[None]])[0][0],
        } for a, label in agents_meta],
        "daily": daily,
        "hourly": hourly,
        "weekdayHour": st.weekday_hour,
        "busiestDay": {"date": (year_start + timedelta(days=busiest_idx)).isoformat(), "prompts": daily[busiest_idx]},
        "streak": {"days": streak[0], "start": streak[1].isoformat() if streak[1] else None,
                   "end": streak[2].isoformat() if streak[2] else None},
        "longestSession": {
            "hours": round(longest["seconds"] / 3600, 2), "project": longest["project"],
            "agent": longest["agent"], "prompts": longest["prompts"],
            "date": datetime.fromtimestamp(longest["start"]).date().isoformat(),
            "startHour": datetime.fromtimestamp(longest["start"]).hour,
        } if longest else None,
        "topProjects": [{"name": k, "prompts": v["prompts"], "sessions": v["sessions"], "tokens": v["tokens"],
                         "hours": round(v["active"] / 3600, 1)} for k, v in projects[:6] if v["prompts"]],
        "topTools": [{"name": k, "count": v} for k, v in top_tools(st.tools, 8)],
        "topModels": [{"name": k, "tokens": v, "share": round(v / model_total, 4)} for k, v in st.models.most_common(5)],
        "topSkills": [{"name": k, "count": v} for k, v in st.skills.most_common(5)],
        "topSlashCommands": [{"name": k, "count": v} for k, v in st.slash.most_common(5)],
        "swears": {
            "total": st.counts["swears"],
            "prompts": st.counts["swear_prompts"],
            "top": [{"word": k, "count": v} for k, v in st.swear_words.most_common(5)],
            "worstDay": max(st.swears_by_day.items(), key=lambda kv: kv[1])[0] if st.swears_by_day else None,
            "worstDayCount": max(st.swears_by_day.values()) if st.swears_by_day else 0,
        },
        "manners": {"please": st.counts["please"], "thanks": st.counts["thanks"]},
        "habits": {
            "peakHour": max(range(24), key=lambda h: hourly[h]),
            "peakWeekday": days_names[max(range(7), key=lambda d: weekday[d])],
            "nightOwlPct": round(night / max(total_prompts, 1) * 100, 1),
            "weekendPct": round(weekend / max(total_prompts, 1) * 100, 1),
            "interrupts": st.counts["interrupts"],
            "shoutingPrompts": st.counts["shouts"],
            "exasperatedPrompts": st.counts["exasperated"],
            "avgPromptChars": round(sum(lengths) / len(lengths)) if lengths else 0,
            "longestPromptChars": lengths[-1] if lengths else 0,
        },
    }
    stats["persona"] = persona(stats)
    return stats


def default_name():
    try:
        out = subprocess.run(["git", "config", "--global", "user.name"], capture_output=True, text=True, timeout=3)
        full = out.stdout.strip()
        if full:
            return re.split(r"[\s._-]+", full)[0].capitalize()
    except (OSError, subprocess.SubprocessError):
        pass
    return re.split(r"[._-]+", os.environ.get("USER") or os.environ.get("USERNAME") or "friend")[0].capitalize()


def bake(stats, template_path, html_path):
    with open(template_path, encoding="utf-8") as fh:
        template = fh.read()
    payload = json.dumps(stats, separators=(",", ":")).replace("</", "<\\/")
    marker_re = re.compile(r'(<script id="stats" type="application/json">)(.*?)(</script>)', re.S)
    if not marker_re.search(template):
        sys.exit("template has no <script id=\"stats\" type=\"application/json\"> block")
    html = marker_re.sub(lambda m: m.group(1) + payload + m.group(3), template, count=1)
    os.makedirs(os.path.dirname(os.path.abspath(html_path)), exist_ok=True)
    with open(html_path, "w", encoding="utf-8") as fh:
        fh.write(html)


def main():
    ap = argparse.ArgumentParser(description="Agent Wrapped: aggregate stats from local agent history")
    ap.add_argument("--year", type=int, default=datetime.now().year)
    ap.add_argument("--name", default=None)
    ap.add_argument("--out", default="stats.json")
    ap.add_argument("--stats", help="skip collection, bake an existing stats.json")
    ap.add_argument("--bake", help="player template HTML to inject stats into")
    ap.add_argument("--html", default="wrapped.html", help="output HTML when --bake is given")
    args = ap.parse_args()

    if args.stats:
        with open(args.stats, encoding="utf-8") as fh:
            stats = json.load(fh)
    else:
        st = Stats(args.year)
        sources = (("Claude Code", collect_claude), ("Codex", collect_codex), ("opencode", collect_opencode))
        for label, fn in sources:
            started = time.time()
            try:
                n = fn(st)
                print(f"  {label:14s} {n:6d} items scanned in {time.time() - started:5.1f}s", file=sys.stderr)
            except Exception as exc:  # one broken source must not kill the whole wrapped
                print(f"  {label:12s} skipped: {exc!r}", file=sys.stderr)
        stats = build(st, args.name or default_name())
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(stats, fh, indent=1)
        print(f"wrote {args.out}", file=sys.stderr)
    if args.bake:
        bake(stats, args.bake, args.html)
        print(f"wrote {args.html}", file=sys.stderr)


if __name__ == "__main__":
    main()
