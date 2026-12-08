const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(filePath, stubs = {}, cache = new Map()) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} };
  cache.set(resolved, mod.exports);
  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const dir = path.dirname(resolved);
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${outputText}\n})`,
    { filename: resolved },
  );
  fn(
    mod.exports,
    (id) => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.startsWith(".")) {
        const tsCandidate = path.resolve(dir, `${id}.ts`);
        if (fs.existsSync(tsCandidate)) return loadTs(tsCandidate, stubs, cache);
      }
      return require(id);
    },
    mod,
    resolved,
    dir,
  );
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function hasBinary(bin) {
  try {
    execFileSync(bin, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function probeVideoDimensions(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height",
      "-of", "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0] || {};
  return { width: Number(stream.width), height: Number(stream.height) };
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-render-1080p-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  const slug = "full-hd-1080p-test";
  const mediaDir = path.join(tmpDataDir, "media", slug, "A01");
  const outputDir = path.join(tmpDataDir, "outputs", slug);
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  const prevDataDir = process.env.STORYAI_DATA_DIR;
  const prevRenderWidth = process.env.STORYAI_RENDER_WIDTH;
  process.env.STORYAI_DATA_DIR = tmpDataDir;

  try {
    const dataDirectory = loadTs("app/lib/data-directory.ts");
    const projectTypes = loadTs("app/lib/project-types.ts");
    const mediaSettings = loadTs("app/lib/media-generation-settings.ts", { "./project-types": projectTypes });
    const serverStoreStub = {
      readChunkOutput: async () => null,
      saveChunkOutput: async () => "",
    };
    const renderService = loadTs("app/lib/render-service.ts", {
      "./data-directory": dataDirectory,
      "./project-types": projectTypes,
      "./server-store": serverStoreStub,
      "./media-generation-settings": mediaSettings,
      "./story-presets": { isFlowStoryOnlyPreset: () => false },
    });

    // 1. renderDimensions enforces Full HD 1080p on shorter side across all aspect ratios
    assert.equal(renderService.FULL_HD_SHORT_SIDE, 1080);
    assert.deepEqual(renderService.renderDimensions("16:9"), { width: 1920, height: 1080 });
    assert.deepEqual(renderService.renderDimensions("9:16"), { width: 1080, height: 1920 });
    assert.deepEqual(renderService.renderDimensions("1:1"), { width: 1080, height: 1080 });
    assert.deepEqual(renderService.renderDimensions("4:3"), { width: 1440, height: 1080 });
    assert.deepEqual(renderService.renderDimensions("3:4"), { width: 1080, height: 1440 });
    assert.deepEqual(renderService.renderDimensions("4:5"), { width: 1080, height: 1350 });
    assert.deepEqual(renderService.renderDimensions("21:9"), { width: 2520, height: 1080 });
    assert.deepEqual(renderService.renderDimensions(""), { width: 1920, height: 1080 });

    // 2. Ignore STORYAI_RENDER_WIDTH downgrade (e.g. 720 or 1280)
    for (const downgrade of ["720", "1280"]) {
      process.env.STORYAI_RENDER_WIDTH = downgrade;
      assert.deepEqual(renderService.renderDimensions("16:9"), { width: 1920, height: 1080 });
      assert.deepEqual(renderService.renderDimensions("9:16"), { width: 1080, height: 1920 });
      const manifest16x9 = await renderService.buildRenderManifest({
        id: "p1",
        slug,
        title: "Full HD Test",
        presetId: "ai-drama",
        language: "vi",
        aspectRatio: "16:9",
        sceneDurationSec: 5,
        chunks: [{ id: "A01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", updatedAt: new Date().toISOString() }],
        characters: [],
        locations: [],
      }, [{
        id: "S001",
        chunkId: "A01",
        start_sec: 0,
        end_sec: 5,
        duration_sec: 5,
        media: { kind: "image", status: "missing" },
      }]);
      assert.equal(manifest16x9.width, 1920);
      assert.equal(manifest16x9.height, 1080);

      const manifest9x16 = await renderService.buildRenderManifest({
        id: "p2",
        slug,
        title: "Full HD Portrait Test",
        presetId: "ai-drama",
        language: "vi",
        aspectRatio: "9:16",
        sceneDurationSec: 5,
        chunks: [{ id: "A01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", updatedAt: new Date().toISOString() }],
        characters: [],
        locations: [],
      }, [{
        id: "S001",
        chunkId: "A01",
        start_sec: 0,
        end_sec: 5,
        duration_sec: 5,
        media: { kind: "image", status: "missing" },
      }]);
      assert.equal(manifest9x16.width, 1080);
      assert.equal(manifest9x16.height, 1920);
    }

    // 3. Real FFmpeg render + ffprobe check for BOTH episode and full-project renders
    if (hasBinary("ffmpeg") && hasBinary("ffprobe")) {
      const ffmpegBin = process.env.STORYAI_FFMPEG_PATH || process.env.VIBE_FFMPEG_PATH || "ffmpeg";
      const sampleVideo = path.join(mediaDir, "S001-source-720p.mp4");
      execFileSync(ffmpegBin, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "color=c=0x224466:s=1280x720:r=30:d=1",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        sampleVideo,
      ]);

      const project = {
        id: "p-ffmpeg",
        slug,
        title: "Full HD Real Render",
        presetId: "ai-drama",
        language: "vi",
        aspectRatio: "16:9",
        sceneDurationSec: 5,
        chunks: [{ id: "A01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", updatedAt: new Date().toISOString() }],
        characters: [],
        locations: [],
      };
      const baseManifest = {
        schema: "storyai-render.v1",
        projectSlug: slug,
        title: project.title,
        generatedAt: new Date().toISOString(),
        durationSec: 1,
        // Deliberately pass stale 720p dimensions to prove renderProjectVideo forces 1080p
        width: 1280,
        height: 720,
        fps: 30,
        audio: { ready: false, available: false, note: "no audio" },
        missingMedia: 0,
        scenes: [{
          index: 0,
          sceneId: "S001",
          chunkId: "A01",
          startSec: 0,
          endSec: 1,
          durationSec: 1,
          mediaKind: "video",
          mediaPath: `../../data/media/${slug}/A01/S001-source-720p.mp4`,
          source: "scene_media",
          voiceover: "",
        }],
      };

      const epRelPath = await renderService.renderProjectVideo(
        project,
        baseManifest,
        { enableRandomPanZoom: false },
        { chunkId: "A01", episodeNumber: 1, renderId: "ep-1080p" },
      );
      const epAbsPath = dataDirectory.resolveStoredDataPath(epRelPath);
      assert.ok(epAbsPath && fs.existsSync(epAbsPath), "Episode MP4 should exist");
      assert.deepEqual(probeVideoDimensions(epAbsPath), { width: 1920, height: 1080 });

      const fullRelPath = await renderService.renderProjectVideo(
        project,
        baseManifest,
        { enableRandomPanZoom: true },
      );
      const fullAbsPath = dataDirectory.resolveStoredDataPath(fullRelPath);
      assert.ok(fullAbsPath && fs.existsSync(fullAbsPath), "Full project MP4 should exist");
      assert.deepEqual(probeVideoDimensions(fullAbsPath), { width: 1920, height: 1080 });

      const portraitProject = { ...project, aspectRatio: "9:16" };
      const portraitManifest = { ...baseManifest, width: 720, height: 1280 };
      const portraitRelPath = await renderService.renderProjectVideo(
        portraitProject,
        portraitManifest,
        { enableRandomPanZoom: false },
        { chunkId: "A01", episodeNumber: 1, renderId: "ep-1080p-portrait" },
      );
      const portraitAbsPath = dataDirectory.resolveStoredDataPath(portraitRelPath);
      assert.ok(portraitAbsPath && fs.existsSync(portraitAbsPath), "Portrait 9:16 MP4 should exist");
      assert.deepEqual(probeVideoDimensions(portraitAbsPath), { width: 1080, height: 1920 });
      console.log("OK: real FFmpeg + ffprobe confirmed 1920x1080 (16:9) & 1080x1920 (9:16) for episode and full-project renders.");
    } else {
      console.log("SKIP: ffmpeg/ffprobe not available in PATH for binary video verification.");
    }

    console.log("Passed: mandatory Full HD 1080p render tests.");
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    if (prevRenderWidth === undefined) delete process.env.STORYAI_RENDER_WIDTH;
    else process.env.STORYAI_RENDER_WIDTH = prevRenderWidth;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
