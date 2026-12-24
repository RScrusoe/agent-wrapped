import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource, getFirstEncodableAudioCodec } from "mediabunny";
import { STAGE_W, STAGE_H } from "./formations.js";
import { renderAudioBuffer } from "./audio.js";

// The text is DOM, not canvas, so a page can't record itself: render.py screenshots every frame and
// hands it back here. Encoding in Chrome means nobody needs ffmpeg installed.
export function createVideoEncoder({ scenes, duration, fps }) {
  const canvas = new OffscreenCanvas(STAGE_W, STAGE_H);
  const ctx = canvas.getContext("2d", { alpha: false });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const video = new CanvasSource(canvas, { codec: "avc", bitrate: 6_000_000 });
  let frames = 0, audioDone;

  return {
    async start() {
      output.addVideoTrack(video, { frameRate: fps });
      // Chrome on Linux has no AAC encoder
      const codec = await getFirstEncodableAudioCodec(["aac", "opus"]);
      const audio = codec && new AudioBufferSource({ codec, bitrate: 160_000 });
      if (audio) output.addAudioTrack(audio);
      await output.start();
      // Not awaited: the muxer holds audio back until video frames arrive, so waiting here deadlocks
      if (audio) audioDone = audio.add(await renderAudioBuffer(scenes, duration)).then(() => audio.close());
    },
    async addFrame(jpegBase64) {
      const bytes = Uint8Array.from(atob(jpegBase64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      await video.add(frames++ / fps, 1 / fps);
    },
    async finish() {
      video.close();
      await audioDone;
      await output.finalize();
      return new Uint8Array(target.buffer);
    },
  };
}
