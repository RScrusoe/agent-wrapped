#!/usr/bin/env python3
"""Agent Wrapped renderer: saves the share cards (PNG) and the video (MP4) of a baked wrapped.html.

Needs only Python and an installed Chrome, Edge, Brave or Chromium. The browser runs headless with a
throwaway profile and is driven over a local pipe, so no port is opened.

Usage: python3 render.py wrapped.html [--out DIR]
"""

import argparse
import base64
import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

WIDTH, HEIGHT, FPS = 1080, 1920, 30
CHUNK = 3_000_000
REPLY_TIMEOUT = 600
MAC_APPS = ("Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium")
LINUX_COMMANDS = ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser")


def find_browser():
    candidates = [os.environ.get("CHROME_PATH")]
    for app in MAC_APPS:
        for root in ("/Applications", os.path.expanduser("~/Applications")):
            candidates.append(f"{root}/{app}.app/Contents/MacOS/{app}")
    candidates += [shutil.which(c) for c in LINUX_COMMANDS]
    return next((c for c in candidates if c and os.path.exists(c)), None)


class Browser:
    """A headless browser speaking the DevTools protocol over file descriptors 3 and 4."""

    def __init__(self, executable, profile):
        command_read, self.commands = os.pipe()
        self.replies, reply_write = os.pipe()
        args = [executable, "--headless=new", "--remote-debugging-pipe", f"--user-data-dir={profile}",
                "--no-first-run", "--no-default-browser-check", "--ignore-gpu-blocklist", "--hide-scrollbars",
                "--use-mock-keychain", "--password-store=basic"]
        if sys.platform == "darwin":
            args.append("--use-angle=metal")
        redirect = f'exec "$0" "$@" 3<&{command_read} 4>&{reply_write}'
        self.process = subprocess.Popen(["/bin/sh", "-c", redirect] + args, pass_fds=(command_read, reply_write),
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(command_read)
        os.close(reply_write)
        self.buffer = bytearray()
        self.last_id = 0
        self.session = None

    def call(self, method, **params):
        self.last_id += 1
        message = {"id": self.last_id, "method": method, "params": params}
        if self.session:
            message["sessionId"] = self.session
        data = memoryview(json.dumps(message).encode() + b"\0")
        while data:
            data = data[os.write(self.commands, data):]
        while True:
            reply = self.read()
            if reply.get("id") == self.last_id:
                if "error" in reply:
                    raise RuntimeError(f"{method}: {reply['error'].get('message')}")
                return reply["result"]

    def read(self):
        scanned = 0
        while True:
            end = self.buffer.find(b"\0", scanned)
            if end >= 0:
                message = json.loads(self.buffer[:end].decode())
                del self.buffer[:end + 1]
                return message
            scanned = len(self.buffer)
            if not select.select([self.replies], [], [], REPLY_TIMEOUT)[0]:
                raise RuntimeError("the browser stopped responding")
            data = os.read(self.replies, 1 << 20)
            if not data:
                raise RuntimeError("the browser closed unexpectedly")
            self.buffer += data

    def open(self, url):
        target = self.call("Target.createTarget", url="about:blank")["targetId"]
        self.session = self.call("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        self.call("Emulation.setDeviceMetricsOverride", width=WIDTH, height=HEIGHT, deviceScaleFactor=1, mobile=False)
        self.call("Page.navigate", url=url)
        deadline = time.time() + 90
        while not self.js("window.ready === true"):
            if time.time() > deadline:
                raise RuntimeError("the page did not load")
            time.sleep(0.2)

    def js(self, expression):
        reply = self.call("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in reply:
            details = reply["exceptionDetails"]
            raise RuntimeError((details.get("exception") or {}).get("description") or details.get("text"))
        return reply["result"].get("value")

    def close(self):
        self.process.terminate()
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()


def save_cards(browser, out):
    for card in browser.js("renderCards()"):
        (out / f"{card['name']}.png").write_bytes(base64.b64decode(card["dataUrl"].split(",")[1]))
    print(f"cards saved in {out}", flush=True)


def save_video(browser, path):
    browser.js(f"startVideo({FPS})")
    total = round(browser.js("DURATION") * FPS)
    started = time.time()
    for i in range(total):
        browser.js(f"void renderAt({i / FPS})")
        shot = browser.call("Page.captureScreenshot", format="jpeg", quality=92, optimizeForSpeed=True)["data"]
        browser.js(f'addVideoFrame("{shot}")')
        if i % (FPS * 10) == FPS:
            left = (time.time() - started) / (i + 1) * (total - i)
            print(f"video {i * 100 // total}%, about {left / 60:.1f} min left", flush=True)
    size = browser.js("finishVideo()")
    partial = path.with_suffix(".part")
    with open(partial, "wb") as fh:
        for offset in range(0, size, CHUNK):
            fh.write(base64.b64decode(browser.js(f"videoChunk({offset}, {CHUNK})")))
    partial.replace(path)
    print(f"video saved: {path}", flush=True)


def main():
    ap = argparse.ArgumentParser(description="Save the share cards and video of a baked wrapped.html")
    ap.add_argument("html")
    ap.add_argument("--out", default=os.path.expanduser("~/Downloads/agent-wrapped"))
    args = ap.parse_args()
    if os.name == "nt":
        sys.exit("not supported on Windows.")
    executable = find_browser()
    if not executable:
        sys.exit("no Chrome, Edge, Brave or Chromium found.")
    out = Path(args.out).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    profile = tempfile.mkdtemp(prefix="agent-wrapped-")
    browser = Browser(executable, profile)
    try:
        browser.open(Path(args.html).resolve().as_uri() + "?capture=1")
        save_cards(browser, out)
        save_video(browser, out / "agent-wrapped.mp4")
    finally:
        browser.close()
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
