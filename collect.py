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
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

HOME = os.path.expanduser("~")
IDLE_GAP_SECONDS = 15 * 60

SWEAR_RE = re.compile(
    r"\b(fuck\w*|shit\w*|bullshit|damn\w*|wtf|crap\w*|bloody|bastard\w*|ass(?:hole)?s?|dumbass|"
    r"stupid|idiot\w*|dumb|hell|bitch\w*|piss\w*|screw(?:ed)?|ffs|omfg|stfu)\b",
    re.I,
)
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
    parts = [p for p in cwd.rstrip("/").split("/") if p]
    for marker in ("worktrees",):
        if marker in parts:
            idx = parts.index(marker)
            # .../<repo>/.claude/worktrees/<branch> -> <repo>
            before = [p for p in parts[:idx] if not p.startswith(".")]
            if before:
                return before[-1]
    name = parts[-1] if parts else "unknown"
    return "~" if cwd.rstrip("/") == HOME else name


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

    def prompt(self, s, ts, text):
        if not self.in_year(ts) or s["sub"]:
            return
        fingerprint = hash(text)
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
        swears = [w.lower() for w in SWEAR_RE.findall(text)]
        if swears:
            self.counts["swears"] += len(swears)
            self.counts["swear_prompts"] += 1
            self.swears_by_day[d.date().isoformat()] += len(swears)
            for w in swears:
                self.swear_words[normalize_swear(w)] += 1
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


def normalize_swear(w):
    for root in ("fuck", "shit", "damn", "crap", "bitch", "piss", "idiot", "bastard"):
        if w.startswith(root):
            return root
    return w


def pretty_tool(name):
    n = name.split("__")[-1] if name.startswith("mcp__") else name
    aliases = {"bash": "Bash", "shell": "Bash", "exec_command": "Bash", "shell_command": "Bash",
               "local_shell": "Bash", "exec": "Bash", "read": "Read", "edit": "Edit", "write": "Write", "grep": "Grep",
               "glob": "Glob", "apply_patch": "Edit", "task": "Agent", "todowrite": "TodoWrite",
               "webfetch": "WebFetch", "websearch": "WebSearch", "list": "LS"}
    return aliases.get(n.lower(), n)


def pretty_model(m):
    m = m.split("/")[-1]
    m = re.sub(r"-\d{8}$", "", m)
    m = re.sub(r"\[.*\]$", "", m)
    return m


def is_real_prompt(text):
    t = text.lstrip()
    if not t:
        return False
    return not (t.startswith("<") or t.startswith("# AGENTS.md") or t.startswith("Caveat:")
                or t.startswith("[Request interrupted") or t.startswith("This session is being continued"))


# ---------------------------------------------------------------- Claude Code
def collect_claude(st):
    root = os.path.join(HOME, ".claude", "projects")
    files = glob.glob(os.path.join(root, "**", "*.jsonl"), recursive=True)
    seen_msgs = set()
    seen_tools = set()
    n = 0
    for path in files:
        if os.path.getmtime(path) < st.start:
            continue
        n += 1
        is_subagent = "/subagents/" in path
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if '"type":"assistant"' not in line and '"type":"user"' not in line:
                    continue
                if line.startswith('{"type":"api-request'):
                    continue
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                kind = o.get("type")
                sid = o.get("sessionId")
                if not sid or kind not in ("user", "assistant"):
                    continue
                ts = parse_ts(o.get("timestamp"))
                s = st.session("claude", sid, o.get("cwd"))
                msg = o.get("message") or {}
                content = msg.get("content")
                if kind == "assistant":
                    mid = msg.get("id") or o.get("requestId")
                    usage = msg.get("usage") or {}
                    if mid and mid not in seen_msgs and usage:
                        seen_msgs.add(mid)
                        total = sum(int(usage.get(k) or 0) for k in (
                            "input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"))
                        model = msg.get("model")
                        st.tokens(s, ts, total, int(usage.get("output_tokens") or 0),
                                  model if model and model != "<synthetic>" else None)
                    if isinstance(content, list):
                        for block in content:
                            if isinstance(block, dict) and block.get("type") == "tool_use":
                                tid = block.get("id")
                                if tid in seen_tools:
                                    continue
                                seen_tools.add(tid)
                                st.tool(s, ts, block.get("name"), "claude")
                                if block.get("name") == "Skill" and st.in_year(ts):
                                    skill = (block.get("input") or {}).get("skill")
                                    if skill:
                                        st.skills[skill] += 1
                    continue
                if is_subagent or o.get("isSidechain") or o.get("isMeta"):
                    continue
                texts = []
                if isinstance(content, str):
                    texts = [content]
                elif isinstance(content, list):
                    texts = [b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"]
                for text in texts:
                    if text.startswith("[Request interrupted"):
                        if st.in_year(ts):
                            st.counts["interrupts"] += 1
                        continue
                    m = re.search(r"<command-name>/?([\w:.-]+)</command-name>", text)
                    if m:
                        if st.in_year(ts):
                            st.slash["/" + m.group(1)] += 1
                        continue
                    if is_real_prompt(text):
                        st.prompt(s, ts, text)
    return n


# ---------------------------------------------------------------- Codex
def collect_codex(st):
    roots = [os.path.join(HOME, ".codex", "sessions"), os.path.join(HOME, ".codex", "archived_sessions")]
    files = []
    for r in roots:
        files += glob.glob(os.path.join(r, "**", "*.jsonl"), recursive=True)
    n = 0
    for path in files:
        if os.path.getmtime(path) < st.start:
            continue
        n += 1
        sid = os.path.basename(path)
        s = None
        model = None
        best_total = best_output = 0
        last_ts = None
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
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
                    tot = info.get("total_token_usage") or {}
                    if int(tot.get("total_tokens") or 0) > best_total:
                        best_total = int(tot.get("total_tokens") or 0)
                        best_output = int(tot.get("output_tokens") or 0)
                        last_ts = ts
                    continue
                if kind != "response_item":
                    continue
                ptype = p.get("type")
                if ptype in ("function_call", "custom_tool_call", "local_shell_call"):
                    st.tool(s, ts, p.get("name") or "local_shell", "codex")
                elif ptype == "message" and p.get("role") == "user":
                    for c in p.get("content") or []:
                        text = c.get("text") or ""
                        if is_real_prompt(text):
                            st.prompt(s, ts, text)
                elif ptype == "message" and p.get("role") == "assistant":
                    st.event(s, ts)
        if best_total and s is not None:
            st.tokens(s, last_ts, best_total, best_output, model)
    return n


# ---------------------------------------------------------------- opencode
def collect_opencode(st):
    db_path = os.path.join(HOME, ".local", "share", "opencode", "opencode.db")
    if not os.path.exists(db_path):
        return 0
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    start_ms, end_ms = int(st.start * 1000), int(st.end * 1000)
    top_level = {}
    for sid, directory, parent in con.execute(
            "select id, directory, parent_id from session where time_created < ? and time_updated >= ?", (end_ms, start_ms)):
        top_level[sid] = parent is None
        st.session("opencode", sid, directory, sub=parent is not None)
    rows = con.execute(
        "select session_id, time_created, json_extract(data,'$.role'), json_extract(data,'$.modelID'),"
        " coalesce(json_extract(data,'$.tokens.input'),0) + coalesce(json_extract(data,'$.tokens.output'),0)"
        " + coalesce(json_extract(data,'$.tokens.reasoning'),0) + coalesce(json_extract(data,'$.tokens.cache.read'),0)"
        " + coalesce(json_extract(data,'$.tokens.cache.write'),0), coalesce(json_extract(data,'$.tokens.output'),0)"
        " from message where time_created >= ? and time_created < ?", (start_ms, end_ms))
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
    con.close()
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
    total_tool_calls = sum(st.tools.values())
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
            "topTool": (st.tools_by_agent[a].most_common(1) or [[None]])[0][0],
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
        "topTools": [{"name": k, "count": v} for k, v in st.tools.most_common(8)],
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
    return re.split(r"[._-]+", os.environ.get("USER", "friend"))[0].capitalize()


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
        for label, fn in (("Claude Code", collect_claude), ("Codex", collect_codex), ("opencode", collect_opencode)):
            started = time.time()
            try:
                n = fn(st)
                print(f"  {label:12s} {n:6d} sessions/files scanned in {time.time() - started:5.1f}s", file=sys.stderr)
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
