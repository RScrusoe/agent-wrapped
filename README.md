# Agent Wrapped

Your year with coding agents (Claude Code, Codex, opencode) as a Spotify-Wrapped-style animated story, plus shareable cards.

**Paste this into your coding agent:**

```
Follow https://raw.githubusercontent.com/RScrusoe/agent-wrapped/main/wrapped.md
```

The animated page opens in Chrome first. Then the share cards (PNG) and the video (MP4) are saved to `~/Downloads/agent-wrapped`. You need only Python 3 and Chrome (on Windows: the page and cards, no video).

Everything runs on your machine. Nothing is uploaded. Your project names appear on screen, so check them before you share; ask your agent to rename or hide any. Claude Code deletes old transcripts, so tokens from those months are estimated from its own `/stats` totals when available. The full steps are in [wrapped.md](wrapped.md).
