const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function createTsLoader(stubs = {}) {
  const cache = new Map();
  return function loadTs(filePath) {
    const resolved = path.resolve(filePath);
    if (cache.has(resolved)) return cache.get(resolved);
    const module = { exports: {} };
    cache.set(resolved, module.exports);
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
      module.exports,
      (id) => {
        if (stubs[id]) return stubs[id];
        if (id.startsWith(".")) {
          const tsCandidate = path.resolve(dir, `${id}.ts`);
          if (fs.existsSync(tsCandidate)) return loadTs(tsCandidate);
          const tsxCandidate = path.resolve(dir, `${id}.tsx`);
          if (fs.existsSync(tsxCandidate)) return loadTs(tsxCandidate);
        }
        return require(id);
      },
      module,
      resolved,
      dir,
    );
    cache.set(resolved, module.exports);
    return module.exports;
  };
}

function runFfmpeg(args) {
  const bin = process.env.STORYAI_FFMPEG_PATH || process.env.VIBE_FFMPEG_PATH || "ffmpeg";
  const result = spawnSync(bin, args, { stdio: "pipe", encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed: ${result.stderr}`);
  }
}

function makeTestVideo(outputPath, { width, height, durationSec, color, withAudio = true, freq = 440 }) {
  const args = [
    "-y",
    "-f", "lavfi",
    "-i", `color=c=${color}:s=${width}x${height}:r=30:d=${durationSec}`,
  ];
  if (withAudio) {
    args.push("-f", "lavfi", "-i", `sine=frequency=${freq}:sample_rate=48000:duration=${durationSec}`);
  }
  args.push(
    "-c:v", "libx264",
    "-preset", "ultrafast",
    "-pix_fmt", "yuv420p",
    ...(withAudio ? ["-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest"] : []),
    outputPath,
  );
  runFfmpeg(args);
}

function makeTestWav(outputPath, durationSec = 5.5) {
  runFfmpeg([
    "-y",
    "-f", "lavfi",
    "-i", `sine=frequency=520:sample_rate=48000:duration=${durationSec}`,
    "-c:a", "pcm_s16le",
    "-ar", "48000",
    "-ac", "2",
    outputPath,
  ]);
}

async function readStreamToBuffer(readable) {
  const reader = readable.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-short-test-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(tmpDataDir, { recursive: true });
  const prevDataDir = process.env.STORYAI_DATA_DIR;
  process.env.STORYAI_DATA_DIR = tmpDataDir;

  try {
    const shortRenderer = createTsLoader()("app/lib/short-highlight-render.ts");

    // Prepare sample media clips
    const slug = "short-highlight-proj";
    const epDir = path.join(tmpDataDir, "media", slug, "A01");
    const shortsDir = path.join(tmpDataDir, "media", slug, "shorts");
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(shortsDir, { recursive: true });

    const clip1Rel = `data/media/${slug}/A01/S001.mp4`;
    const clip2Rel = `data/media/${slug}/A01/S002.mp4`;
    const outroRel = `data/media/${slug}/shorts/A01-short-1-outro-seed.mp4`;
    const clip1Abs = path.join(tmpDataDir, "media", slug, "A01", "S001.mp4");
    const clip2Abs = path.join(tmpDataDir, "media", slug, "A01", "S002.mp4");
    const outroAbs = path.join(tmpDataDir, "media", slug, "shorts", "A01-short-1-outro-seed.mp4");
    const wavAbs = path.join(tmpRoot, "narration.wav");

    makeTestVideo(clip1Abs, { width: 1280, height: 720, durationSec: 2, color: "navy", withAudio: true, freq: 380 });
    makeTestVideo(clip2Abs, { width: 1280, height: 720, durationSec: 2, color: "darkred", withAudio: false });
    makeTestVideo(outroAbs, { width: 720, height: 1280, durationSec: 3, color: "indigo", withAudio: true, freq: 620 });
    makeTestWav(wavAbs, 4.5);

    // Test 1: blur-fit + original audio (mixed audio + silent clip + portrait outro)
    const out1Abs = path.join(tmpRoot, "short-blur-original.mp4");
    const res1 = await shortRenderer.renderShortHighlightVideo({
      outputPath: out1Abs,
      highlightClips: [
        { path: clip1Abs, sceneId: "S001" },
        { path: clip2Abs, sceneId: "S002" },
      ],
      framingMode: "blur-fit",
      audioMode: "original",
      outroVideoPath: outroAbs,
      maxTotalDurationSec: 45,
    });
    assert.equal(res1.width, 1080);
    assert.equal(res1.height, 1920);
    assert.ok(res1.durationSec >= 6.5 && res1.durationSec <= 7.5, `Unexpected duration: ${res1.durationSec}`);
    const probe1 = await shortRenderer.probeVideoStreamInfo(out1Abs);
    assert.equal(probe1.width, 1080);
    assert.equal(probe1.height, 1920);
    assert.equal(probe1.hasAudio, true);
    console.log("OK: Test 1 - FFmpeg blur-fit + original audio stitches 16:9 clips (including silent clip) + 9:16 outro to 1080x1920");

    // Test 2: crop-fill + TTS audio (short clip padded with tpad to match longer WAV + outro)
    const out2Abs = path.join(tmpRoot, "short-crop-tts.mp4");
    const res2 = await shortRenderer.renderShortHighlightVideo({
      outputPath: out2Abs,
      highlightClips: [{ path: clip2Abs, sceneId: "S002" }],
      framingMode: "crop-fill",
      audioMode: "tts",
      ttsAudioPath: wavAbs,
      outroVideoPath: outroAbs,
      maxTotalDurationSec: 45,
    });
    assert.equal(res2.width, 1080);
    assert.equal(res2.height, 1920);
    assert.ok(res2.durationSec >= 7.0 && res2.durationSec <= 8.2, `Unexpected TTS short duration: ${res2.durationSec}`);
    const probe2 = await shortRenderer.probeVideoStreamInfo(out2Abs);
    assert.equal(probe2.width, 1080);
    assert.equal(probe2.height, 1920);
    assert.equal(probe2.hasAudio, true);
    console.log("OK: Test 2 - FFmpeg crop-fill + TTS audio pads video frame cleanly and appends 9:16 outro");

    // Test 3: POST & GET /api/projects/[slug]/publishing-package/short
    const storeData = {
      projects: [{
        id: "p-short",
        slug,
        title: "Midnight Vault",
        presetId: "ai-drama",
        language: "en-US",
        aspectRatio: "16:9",
        voiceId: "voice-1",
        voiceName: "Narrator",
        voiceLanguage: "en-US",
        mediaGeneration: {
          videoProvider: "maivideo",
          videoModel: "v6",
          videoQuality: "1080p",
          videoDurationMode: "scene",
          videoDurationSec: 5,
        },
        characters: [{
          id: "char-villain",
          name: "Victor Sterling",
          description: "Antagonist",
          referenceImagePath: "data/media/c.png",
          referenceImageName: "c.png",
          referenceImageMimeType: "image/png",
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        }],
        locations: [],
        chunks: [
          { id: "A01", sceneStart: 1, sceneEnd: 3, generatedScenes: 3, status: "completed", outputPath: "data/A01.json", updatedAt: "2026-12-10T00:00:00.000Z" },
          { id: "A02", sceneStart: 4, sceneEnd: 5, generatedScenes: 2, status: "completed", outputPath: "data/A02.json", updatedAt: "2026-12-10T00:00:00.000Z" },
        ],
        publishingPackage: {
          series: {
            shortLanguage: "en-US",
            titles: [{ title: "Full Movie: Midnight Vault", description: "Full series description.\n\n#Drama #Mystery #Series", hook: "Hook", angle: "Mystery" }],
            thumbnails: [{ concept: "Series burning safe", prompt: "Dramatic wide shot", overlayText: "THE TRUTH?" }],
            shorts: [{
              sceneIds: ["S001", "S004"],
              estimatedDurationSec: 36,
              highlightReason: "Series climax across episodes",
              ttsScript: "This secret stayed buried inside the vault for twenty years.",
              outroCharacterId: "char-villain",
              outroCharacterName: "Victor Sterling",
              outroVideoPrompt: "Vertical 9:16 5s villain smirking and pointing down to the full movie link.",
              outroCtaLine: "Tap the link below for the full movie.",
            }],
          },
          episodes: {
            A01: {
              shortLanguage: "project",
              titles: [{ title: "Who Burned the Second Will?", description: "Watch until midnight.\n\n#Drama #Mystery #Thriller", hook: "Hook", angle: "Mystery" }],
              thumbnails: [{ concept: "Burning envelope", prompt: "Dramatic close up", overlayText: "WHO DID IT?" }],
              shorts: [{
                sceneIds: ["S001", "S002"],
                estimatedDurationSec: 34,
                highlightReason: "Peak confrontation",
                ttsScript: "Someone burned the second will right before midnight. Wait until you see who held the match.",
                outroCharacterId: "char-villain",
                outroCharacterName: "Victor Sterling",
                outroVideoPrompt: "Vertical 9:16 5s villain smirking and pointing down to the link.",
                outroCtaLine: "Click the link below to see what happens next.",
              }],
            },
          },
        },
        updatedAt: "2026-12-10T00:00:00.000Z",
      }],
      activities: [],
    };

    const projectScenes = [
      { id: "S001", chunkId: "A01", sceneIndex: 0, video_prompt: "Scene 1 prompt", media: { kind: "video", provider: "maivideo-video", status: "ready", localPath: clip1Rel } },
      { id: "S002", chunkId: "A01", sceneIndex: 1, video_prompt: "Scene 2 prompt", media: { kind: "video", provider: "maivideo-video", status: "ready", localPath: clip2Rel } },
      { id: "S003", chunkId: "A01", sceneIndex: 2, video_prompt: "Scene 3 prompt", media: { kind: "image", provider: "maivideo-image", status: "ready", localPath: "data/media/s3.png" } },
      // Incomplete second episode A02 (must NOT block A01 once A01 is ready, and A01 cannot use S004)
      { id: "S004", chunkId: "A02", sceneIndex: 0, video_prompt: "Scene 4 prompt", media: { kind: "image", provider: "maivideo-image", status: "ready", localPath: "data/media/s4.png" } },
      { id: "S005", chunkId: "A02", sceneIndex: 1, video_prompt: "Scene 5 prompt", media: { kind: "image", provider: "maivideo-image", status: "ready", localPath: "data/media/s5.png" } },
    ];

    const dataDirectory = createTsLoader()("app/lib/data-directory.ts");
    const renderFileResponse = createTsLoader({ "./data-directory": dataDirectory })("app/lib/render-file-response.ts");
    const outroCalls = [];
    const ttsCalls = [];
    const outroBehavior = { mode: "success", gate: null };

    const routeLoader = createTsLoader({
      "next/server": {
        NextResponse: class MockNextResponse {
          constructor(body, init = {}) {
            this.body = body;
            this.status = init.status || 200;
            this.headers = new Map(Object.entries(init.headers || {}));
          }
          static json(data, init = {}) {
            return new this(JSON.stringify(data), { status: init.status || 200, headers: init.headers });
          }
          async json() {
            return JSON.parse(String(this.body));
          }
        },
      },
      "../../../../../lib/auth-server": { getCurrentUserId: async () => "u1" },
      "../../../../../lib/data-directory": dataDirectory,
      "../../../../../lib/maivideo-auth-shared": { readMaiVideoAuthCookie: () => "tok" },
      "../../../../../lib/media-provider": {
        generateMaiVideoVideoForScene: async (input) => {
          outroCalls.push(input);
          if (outroBehavior.gate) await outroBehavior.gate;
          if (outroBehavior.mode === "pending") {
            await input.onMaiVideoJobCreated("mv-outro-job-1");
            const pendingError = new Error("MaiVideo chưa trả trạng thái cuối; sẽ tiếp tục theo dõi job mv-outro-job-1.");
            pendingError.name = "MediaProviderJobPendingError";
            pendingError.providerJobId = "mv-outro-job-1";
            throw pendingError;
          }
          return {
            kind: "video",
            provider: "maivideo-video",
            status: "ready",
            localPath: outroRel,
            model: "v6",
            quality: "1080p",
            durationSec: 3,
          };
        },
      },
      "../../../../../lib/omnivoice-tts-server": {
        synthesizeOmniVoice: async (scriptText, voiceId, language, outputPath) => {
          ttsCalls.push({ scriptText, voiceId, language, outputPath });
          fs.copyFileSync(wavAbs, outputPath);
        },
      },
      "../../../../../lib/render-file-response": renderFileResponse,
      "../../../../../lib/scene-store": {
        readProjectScenes: async () => projectScenes,
        sceneMediaLocalPath: (scene) => scene?.media?.localPath,
      },
      "../../../../../lib/server-store": {
        makeActivity: (activity) => ({ id: "act-short", createdAt: "2026-12-10T11:00:00.000Z", ...activity }),
        now: () => "2026-12-10T11:00:00.000Z",
        readData: async () => storeData,
        readProjectForMedia: async (targetSlug) => storeData.projects.find((item) => item.slug === targetSlug),
        updateData: async (mutator) => mutator(storeData),
      },
      "../../../../../lib/short-highlight-render": shortRenderer,
      "../../../../../lib/wav-duration": { wavDurationMs: async () => 4500 },
    });

    const routeMod = routeLoader("app/api/projects/[slug]/publishing-package/short/route.ts");

    // Episode incomplete (S003 has no video yet):
    // 1) render-short MUST reject with HTTP 409 EPISODE_VIDEOS_INCOMPLETE even when S001+S002 are ready
    const incompleteEpisodeRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "render-short", scope: "A01", index: 0, sceneIds: ["S001", "S002"] }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(incompleteEpisodeRes.status, 409);
    const incompleteJson = await incompleteEpisodeRes.json();
    assert.equal(incompleteJson.code, "EPISODE_VIDEOS_INCOMPLETE");
    assert.deepEqual(incompleteJson.missingSceneIds, ["S003"]);

    // 2) generate-tts and generate-outro MUST still succeed while episode videos are incomplete (just like Thumbnails)
    const ttsRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate-tts", scope: "A01", index: 0 }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(ttsRes.status, 200);
    const ttsDefaultJson = await ttsRes.json();
    assert.equal(ttsCalls.length, 1);
    assert.equal(ttsCalls[0].voiceId, "voice-1");
    assert.equal(ttsCalls[0].language, "en-US");
    assert.equal(ttsDefaultJson.short.ttsAudio.voiceId, "voice-1");
    assert.equal(ttsDefaultJson.short.ttsAudio.voiceName, "Narrator");

    const customTtsRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate-tts",
          scope: "A01",
          index: 0,
          voiceId: "voice-custom-narrator",
          voiceName: "Gia Huy Narrative",
          language: "vi",
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(customTtsRes.status, 200);
    const customTtsJson = await customTtsRes.json();
    assert.equal(ttsCalls.length, 2);
    assert.equal(ttsCalls[1].voiceId, "voice-custom-narrator");
    assert.equal(ttsCalls[1].language, "vi");
    assert.equal(customTtsJson.short.ttsAudio.voiceId, "voice-custom-narrator");
    assert.equal(customTtsJson.short.ttsAudio.voiceName, "Gia Huy Narrative");
    assert.equal(customTtsJson.short.ttsAudio.language, "vi");

    // generate-outro -> forces 9:16, 5s, villain character ref
    const outroRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate-outro", scope: "A01", index: 0 }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(outroRes.status, 200);
    assert.equal(outroCalls.length, 1);
    assert.equal(outroCalls[0].aspectRatio, "9:16");
    assert.equal(outroCalls[0].chunkId, "shorts");
    assert.equal(outroCalls[0].mediaGeneration.videoDurationMode, "fixed");
    assert.equal(outroCalls[0].mediaGeneration.videoDurationSec, 5);
    assert.equal(outroCalls[0].mediaGeneration.videoUseCharacterReferences, true);
    assert.deepEqual(outroCalls[0].scene.characterIds, ["char-villain"]);

    // 3) Complete S003 video in A01 (even while A02 S004-S005 remain incomplete!) -> A01 render-short MUST succeed, and cross-episode scene S004 MUST be rejected
    projectScenes[2].media = { kind: "video", provider: "maivideo-video", status: "ready", localPath: clip1Rel };

    const crossEpisodeRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "render-short", scope: "A01", index: 0, sceneIds: ["S001", "S004"] }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(crossEpisodeRes.status, 409);
    const crossJson = await crossEpisodeRes.json();
    assert.deepEqual(crossJson.missingSceneIds, ["S004"]);

    const renderRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "render-short",
          scope: "A01",
          index: 0,
          sceneIds: ["S001", "S002"],
          framingMode: "blur-fit",
          audioMode: "original",
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(renderRes.status, 200);
    const renderJson = await renderRes.json();
    assert.equal(renderJson.short.renderedVideo.aspectRatio, "9:16");
    assert.equal(renderJson.short.renderedVideo.framingMode, "blur-fit");
    assert.equal(renderJson.short.renderedVideo.audioMode, "original");
    assert.equal(renderJson.short.renderedVideo.includeOutro, true);

    // GET kind=final, outro, tts
    const getFinal = await routeMod.GET(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short?scope=A01&index=0&kind=final"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(getFinal.status, 200);
    const finalBuf = await readStreamToBuffer(getFinal.body);
    assert.ok(finalBuf.byteLength > 1000);

    const getTts = await routeMod.GET(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short?scope=A01&index=0&kind=tts"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(getTts.status, 200);
    assert.equal(getTts.headers.get("Content-Type"), "audio/wav");

    console.log("OK: Test 3 - POST & GET /api/projects/[slug]/publishing-package/short handles TTS, 9:16 villain Outro, missing-scene guard, and MP4 stitch");

    // Test 4: Series scope ("Video toàn dự án") supports Outro 5s, TTS, full-project readiness gate, and Short MP4 render
    const seriesOutroRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate-outro", scope: "series", index: 0 }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(seriesOutroRes.status, 200);

    // Series render MUST fail with HTTP 409 while A02 (S004, S005) lacks ready videos
    const seriesIncompleteRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "render-short", scope: "series", index: 0, sceneIds: ["S001", "S002"] }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(seriesIncompleteRes.status, 409);
    const seriesIncompleteJson = await seriesIncompleteRes.json();
    assert.equal(seriesIncompleteJson.code, "EPISODE_VIDEOS_INCOMPLETE");
    assert.deepEqual(seriesIncompleteJson.missingSceneIds, ["S004", "S005"]);

    // Complete A02 scenes -> all 5/5 project scenes ready -> series render succeeds across episodes!
    projectScenes[3].media = { kind: "video", provider: "maivideo-video", status: "ready", localPath: clip1Rel };
    projectScenes[4].media = { kind: "video", provider: "maivideo-video", status: "ready", localPath: clip2Rel };

    const seriesRenderRes = await routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "render-short", scope: "series", index: 0, sceneIds: ["S001", "S004"], framingMode: "blur-fit", audioMode: "original" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(seriesRenderRes.status, 200);
    const getSeriesFinal = await routeMod.GET(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short?scope=series&index=0&kind=final"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(getSeriesFinal.status, 200);
    console.log("OK: Test 4 - Series scope supports Video Outro 5s, full-project readiness gate, and Short MP4 stitching");

    // Test 5: Outro 5s job is persisted with its provider job id, survives reload/restart, and resumes the SAME job
    const outroPost = (payload) => routeMod.POST(
      new Request("http://localhost/api/projects/short-highlight-proj/publishing-package/short", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ slug }) },
    );
    const a01Short = () => storeData.projects[0].publishingPackage.episodes.A01.shorts[0];

    // 5a) Provider still processing -> 202 pending, job id saved, status running
    outroBehavior.mode = "pending";
    const callsBeforePending = outroCalls.length;
    const pendingRes = await outroPost({ action: "generate-outro", scope: "A01", index: 0 });
    assert.equal(pendingRes.status, 202);
    const pendingJson = await pendingRes.json();
    assert.equal(pendingJson.pending, true);
    assert.equal(a01Short().outroPendingJob.status, "running");
    assert.equal(a01Short().outroPendingJob.maiVideoJobId, "mv-outro-job-1");
    assert.equal(outroCalls.length, callsBeforePending + 1);

    // 5b) Resume (after reload) polls the same provider job id, saves the video and clears the pending job
    outroBehavior.mode = "success";
    const resumeRes = await outroPost({ action: "generate-outro", scope: "A01", index: 0, resume: true });
    assert.equal(resumeRes.status, 200);
    assert.equal(outroCalls[outroCalls.length - 1].maiVideoJobId, "mv-outro-job-1");
    assert.equal(a01Short().outroPendingJob, undefined);
    assert.ok(a01Short().outroVideo.localPath);
    assert.equal(storeData.activities[0].title, "Đã poll lại và lưu Video Outro 5s");

    // 5c) Resume with nothing pending is a no-op (no provider call)
    const callsBeforeIdle = outroCalls.length;
    const idleRes = await outroPost({ action: "generate-outro", scope: "A01", index: 0, resume: true });
    assert.equal(idleRes.status, 200);
    assert.equal((await idleRes.json()).idle, true);
    assert.equal(outroCalls.length, callsBeforeIdle);

    // 5d) Server restarted before the provider returned a job id -> marked failed, never re-submitted silently
    a01Short().outroPendingJob = { jobId: "stale-job", status: "running", startedAt: "2026-12-10T10:00:00.000Z", updatedAt: "2026-12-10T10:00:00.000Z", request: {} };
    const interruptedRes = await outroPost({ action: "generate-outro", scope: "A01", index: 0, resume: true });
    assert.equal(interruptedRes.status, 409);
    assert.equal(a01Short().outroPendingJob.status, "failed");
    assert.equal(outroCalls.length, callsBeforeIdle);

    // 5e) Double click / reload while a job runs in this process joins it instead of creating a second job
    let releaseGate;
    outroBehavior.gate = new Promise((resolve) => { releaseGate = resolve; });
    const callsBeforeConcurrent = outroCalls.length;
    const firstConcurrent = outroPost({ action: "generate-outro", scope: "A01", index: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const secondConcurrent = outroPost({ action: "generate-outro", scope: "A01", index: 0, resume: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseGate();
    const [firstConcurrentRes, secondConcurrentRes] = await Promise.all([firstConcurrent, secondConcurrent]);
    outroBehavior.gate = null;
    assert.equal(firstConcurrentRes.status, 200);
    assert.equal(secondConcurrentRes.status, 200);
    assert.equal(outroCalls.length, callsBeforeConcurrent + 1);
    assert.equal(a01Short().outroPendingJob, undefined);
    console.log("OK: Test 5 - Outro 5s job persists provider job id, resumes the same job after reload, and never duplicates jobs");

    console.log("Passed: all Short Highlight A/B tests.");
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
