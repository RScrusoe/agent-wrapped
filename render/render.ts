// Usage:
//   bun render/render.ts stills 3 12 40          -> out/stills/t_<sec>.jpg
//   bun render/render.ts cards                   -> out/cards/NN-name.png (1080x1350 share cards)
//   bun render/render.ts full                    -> out/agent-wrapped.mp4 (1080x1920, 30fps, with soundtrack)
// Options: --html <baked wrapped.html> (default out/wrapped.html), --fps <n>, --out <mp4 path>, --from/--to <sec>
/// <reference lib="dom" />
import puppeteer from "puppeteer-core";
import { mkdir, rm } from "node:fs/promises";
import { join, dirname, basename, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const argv = Bun.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv.splice(i, 2)[1] : fallback;
};
const htmlPath = resolve(opt("html", join(ROOT, "out/wrapped.html")));
const fps = Number(opt("fps", "30"));
const outPath = resolve(opt("out", join(ROOT, "out/agent-wrapped.mp4")));
const fromSec = Number(opt("from", "0"));
const toSecArg = opt("to", "");
const [mode = "stills", ...rest] = argv;

const server = Bun.serve({
  port: 0,
  fetch: () => new Response(Bun.file(htmlPath), { headers: { "content-type": "text/html" } }),
});

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--autoplay-policy=no-user-gesture-required"],
});

try {
  const page = await browser.newPage();
  page.on("pageerror", (err) => console.error("[page error]", String(err)));
  page.on("console", (msg) => msg.type() === "error" && console.error("[page]", msg.text()));
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${server.port}/${basename(htmlPath)}?capture=1`, { waitUntil: "networkidle0", timeout: 120_000 });
  await page.waitForFunction("window.ready === true", { timeout: 120_000 });
  const duration: number = await page.evaluate(() => (window as any).DURATION);

  const frame = async (t: number) => {
    await page.evaluate((time) => (window as any).renderAt(time), t);
    return page.screenshot({ type: "jpeg", quality: 92, optimizeForSpeed: true });
  };

  if (mode === "cards") {
    const dir = join(ROOT, "out/cards");
    await mkdir(dir, { recursive: true });
    const cards: { name: string; dataUrl: string }[] = await page.evaluate(() => (window as any).renderCards());
    for (const c of cards) {
      await Bun.write(join(dir, `${c.name}.png`), Buffer.from(c.dataUrl.split(",")[1], "base64"));
      console.log(`out/cards/${c.name}.png`);
    }
  } else if (mode === "stills") {
    const dir = join(ROOT, "out/stills");
    await mkdir(dir, { recursive: true });
    for (const t of rest.map(Number)) {
      await Bun.write(join(dir, `t_${t}.jpg`), await frame(t));
      console.log(`out/stills/t_${t}.jpg`);
    }
  } else if (mode === "full") {
    const wavPath = join(dirname(outPath), ".soundtrack.wav");
    await mkdir(dirname(outPath), { recursive: true });
    const size: number = await page.evaluate(() => (window as any).renderAudio());
    const chunks: Buffer[] = [];
    for (let o = 0; o < size; o += 2_000_000) {
      const b64: string = await page.evaluate((off, n) => (window as any).audioChunk(off, n), o, 2_000_000);
      chunks.push(Buffer.from(b64, "base64"));
    }
    await Bun.write(wavPath, Buffer.concat(chunks));

    const toSec = toSecArg ? Number(toSecArg) : duration;
    const ffmpeg = Bun.spawn([
      "ffmpeg", "-loglevel", "error", "-y",
      "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-ss", String(fromSec), "-i", wavPath,
      "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", outPath,
    ], { stdin: "pipe", stderr: "inherit" });

    const total = Math.round((toSec - fromSec) * fps);
    const started = performance.now();
    for (let f = 0; f < total; f++) {
      ffmpeg.stdin.write(await frame(fromSec + f / fps));
      if (f % (fps * 5) === 0) {
        const el = (performance.now() - started) / 1000;
        console.log(`frame ${f}/${total}  ${el.toFixed(0)}s elapsed  eta ${((el / Math.max(1, f)) * (total - f)).toFixed(0)}s`);
      }
    }
    ffmpeg.stdin.end();
    const code = await ffmpeg.exited;
    await rm(wavPath, { force: true });
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    console.log(`wrote ${outPath} in ${((performance.now() - started) / 1000).toFixed(0)}s`);
  } else {
    throw new Error(`unknown mode ${mode}; use "stills" or "full"`);
  }
} finally {
  await browser.close();
  server.stop();
}
