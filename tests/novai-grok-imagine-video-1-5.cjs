const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

const cache = new Map();
const stubs = {
  "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
  "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
  "./provider-request-retry": { providerRequestWithRetry: async (_signal, fn) => fn() },
  "./seedance-accounts": {
    getSeedanceApiKey: async () => "test-seedance-key",
    getSeedanceApiSessionToken: async () => "test-session-token",
  },
  "./maivideo-api-keys": { getMaiVideoApiKey: async () => "" },
  "./maxh3-api-keys": {
    getMaxH3ApiKey: async () => "test-maxh3-key",
    getMaxH3ApiBaseUrl: () => "https://maxh3.shop",
  },
  "./novai-api-keys": {
    getNovAiApiKey: async () => "cmsnt_test_novai_key",
    getNovAiApiBaseUrl: () => "https://nov.ai.vn/api",
  },
  "./auth-server": { getCurrentUserId: async () => "test-user" },
  "./data-directory": { dataPath: (...parts) => path.join(process.cwd(), "data", ...parts) },
};

function loadTs(filePath) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved);
  const module = { exports: {} };
  cache.set(resolved, module.exports);
  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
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
}

const settings = loadTs("app/lib/media-generation-settings.ts");
const provider = loadTs("app/lib/media-provider.ts");
const submittedVideo = loadTs("app/lib/scene-submitted-video.ts");
const videoQueueRuntime = loadTs("app/lib/video-queue-runtime.ts");

(async () => {
  // 1. Settings defaults & resolution/duration/aspectRatio normalization
  const resolvedNovAi = settings.resolveMediaGenerationSettings({ videoProvider: "novai" });
  assert.equal(resolvedNovAi.videoProvider, "novai");
  assert.equal(resolvedNovAi.videoModel, "grok-imagine-video-1.5");
  assert.equal(resolvedNovAi.videoQuality, "720p");
  assert.equal(settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoQuality: "2K upscale" }).videoQuality, "720p");
  assert.equal(resolvedNovAi.videoAudio, true);
  assert.equal(resolvedNovAi.videoOffPeak, false);
  assert.ok([6, 8, 10, 15].includes(resolvedNovAi.videoDurationSec));

  const resolvedFromModel = settings.resolveMediaGenerationSettings({ videoModel: "grok-imagine-video-1.5" });
  assert.equal(resolvedFromModel.videoProvider, "novai");
  assert.equal(resolvedFromModel.videoModel, "grok-imagine-video-1.5");
  const resolvedSv22 = settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: "grok-video-15", videoQuality: "720p", videoDurationSec: 11 });
  assert.equal(resolvedSv22.videoModel, "grok-video-15");
  assert.equal(resolvedSv22.videoQuality, "720p");
  assert.equal(resolvedSv22.videoDurationSec, 12);
  assert.deepEqual(settings.videoDurationOptions(settings.NOVAI_GROK_VIDEO_15_SV22_MODEL_OPTION), [5, 6, 8, 10, 12, 15]);

  assert.equal(settings.novAiGrokApiResolution("15:t2v"), "720p");
  assert.equal(settings.novAiGrokApiResolution("15:i2v"), "720p");
  assert.equal(settings.novAiGrokApiResolution("15:ref"), "720p");
  assert.equal(settings.novAiGrokApiResolution("ref"), "720p");

  assert.equal(settings.novAiGrokApiAspectRatio("4:3", "15:ref"), "16:9");
  assert.equal(settings.novAiGrokApiAspectRatio("3:4", "15:ref"), "9:16");
  assert.equal(settings.novAiGrokApiAspectRatio("1:1", "15:ref"), "1:1");
  assert.equal(settings.novAiGrokApiAspectRatio("4:3", "15:i2v"), "4:3");
  assert.equal(settings.novAiGrokApiAspectRatio("3:4", "15:t2v"), "3:4");

  // 2. Model catalog includes grok-imagine-video-1.5 under novai
  const catalog = await provider.getMaiVideoModelCatalog("test-user");
  const novAiModel = catalog.videoModels.find((item) => item.id === "grok-imagine-video-1.5" && item.provider === "novai");
  assert.ok(novAiModel, "Catalog must include grok-imagine-video-1.5 under provider novai");
  assert.deepEqual(novAiModel.qualities, ["720p"]);
  assert.equal(novAiModel.maxReferenceImages, 5);
  assert.deepEqual(novAiModel.supportedDurationsSec, [6, 8, 10, 15]);
  assert.equal(novAiModel.supportsAudio, true);
  const sv22Model = catalog.videoModels.find((item) => item.id === "grok-video-15" && item.provider === "novai");
  assert.ok(sv22Model, "Catalog must show the separate SV22 package");
  assert.deepEqual(sv22Model.qualities, ["720p"]);
  assert.equal(sv22Model.maxReferenceImages, 14);
  assert.deepEqual(sv22Model.supportedDurationsSec, [5, 6, 8, 10, 12, 15]);

  // 3. Submitted video display name
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "grok-imagine-video-1.5" }),
    settings.NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_LABEL,
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai-video" }),
    settings.NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_LABEL,
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "grok-video-15" }),
    settings.NOVAI_GROK_VIDEO_15_SV22_MODEL_LABEL,
  );

  // 4. End-to-end mocked generateNovAiGrokVideo tests
  const tmpDir = path.join(process.cwd(), "data", `tmp-test-novai-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const tinyPngBuffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 24, g: 144, b: 255 } },
  }).png().toBuffer();
  const tinyPngDataUrl = `data:image/png;base64,${tinyPngBuffer.toString("base64")}`;

  const fakeMp4 = Buffer.alloc(40_000, 0);
  Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
  ]).copy(fakeMp4, 0);

  const originalFetch = globalThis.fetch;
  try {
    // 4a. 15:t2v (0 images): polls queued -> succeeded, downloads from external CDN WITHOUT X-API-Key
    const t2vPath = path.join(tmpDir, "out-t2v.mp4");
    const t2vStatuses = ["queued", "succeeded"];
    let t2vPollIndex = 0;
    let t2vCreateRequest = null;
    let cdnDownloadHeaders = null;

    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/v1/generations") {
        t2vCreateRequest = {
          headers: init.headers || {},
          body: JSON.parse(String(init.body || "{}")),
        };
        return new Response(JSON.stringify({ id: "gen_t2v_1", code: "T2V1", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_t2v_1") {
        assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
        const status = t2vStatuses[Math.min(t2vPollIndex, t2vStatuses.length - 1)];
        t2vPollIndex += 1;
        return new Response(JSON.stringify({
          id: "gen_t2v_1",
          status,
          ...(status === "succeeded" ? {
            output: {
              type: "video",
              files: [{ url: "https://cdn.example-novai.test/outputs/t2v.mp4", type: "video", name: "t2v.mp4" }],
            },
          } : {}),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example-novai.test/outputs/t2v.mp4") {
        cdnDownloadHeaders = init.headers || {};
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in 15:t2v test: ${target}`);
    };

    const t2vAsset = await provider.generateNovAiGrokVideo(
      "Cinematic lantern courtyard at dusk",
      t2vPath,
      "16:9",
      [],
      { ...resolvedNovAi, videoDurationSec: 6, videoQuality: "720p" },
      "test-user",
    );
    assert.ok(t2vCreateRequest, "POST /v1/generations must be called");
    assert.equal(t2vCreateRequest.headers["X-API-Key"], "cmsnt_test_novai_key");
    assert.ok(String(t2vCreateRequest.headers["Idempotency-Key"] || "").startsWith("storyai-"));
    assert.deepEqual(t2vCreateRequest.body, {
      model: "grok-imagine-video-1.5",
      server_id: "sv9",
      strict: true,
      mode: "15:t2v",
      prompt: "Cinematic lantern courtyard at dusk",
      aspect_ratio: "16:9",
      duration: "6",
      resolution: "720p",
    });
    assert.equal(t2vPollIndex, 2);
    assert.equal(cdnDownloadHeaders["X-API-Key"], undefined, "Must NOT send X-API-Key to external CDN origin");
    assert.ok(fs.existsSync(t2vPath) && fs.statSync(t2vPath).size > 0);
    assert.deepEqual(
      { kind: t2vAsset.kind, provider: t2vAsset.provider, model: t2vAsset.model, quality: t2vAsset.quality, durationSec: t2vAsset.durationSec },
      { kind: "video", provider: "novai-video", model: "grok-imagine-video-1.5", quality: "720p", durationSec: 6 },
    );

    // 4b. 15:i2v (singleSceneFrame: true, 1 image)
    const i2vPath = path.join(tmpDir, "out-i2v.mp4");
    let i2vCreateBody = null;
    let i2vUploadCount = 0;
    let sameOriginDownloadHeaders = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/account/ai/uploads") {
        assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
        assert.ok(init.body instanceof FormData);
        i2vUploadCount += 1;
        return new Response(JSON.stringify({ url: `https://nov.ai.vn/uploads/ai/inputs/img-${i2vUploadCount}.png` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations") {
        i2vCreateBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_i2v_1", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_i2v_1") {
        return new Response(JSON.stringify({
          id: "gen_i2v_1",
          status: "succeeded",
          output: { files: [{ url: "/uploads/ai/outputs/i2v.mp4", type: "video" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://nov.ai.vn/uploads/ai/outputs/i2v.mp4") {
        sameOriginDownloadHeaders = init.headers || {};
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in 15:i2v test: ${target}`);
    };

    const i2vAsset = await provider.generateNovAiGrokVideo(
      "Slow dolly push in",
      i2vPath,
      "9:16",
      [tinyPngDataUrl],
      { ...resolvedNovAi, videoDurationSec: 10, videoQuality: "720p" },
      "test-user",
      undefined,
      undefined,
      undefined,
      undefined,
      { singleSceneFrame: true },
    );
    assert.equal(i2vUploadCount, 1);
    assert.deepEqual(i2vCreateBody, {
      model: "grok-imagine-video-1.5",
      server_id: "sv9",
      strict: true,
      mode: "15:i2v",
      prompt: "Slow dolly push in",
      aspect_ratio: "9:16",
      duration: "10",
      resolution: "720p",
      image_url: "https://nov.ai.vn/uploads/ai/inputs/img-1.png",
    });
    assert.equal(sameOriginDownloadHeaders["X-API-Key"], "cmsnt_test_novai_key", "Same-origin download may send X-API-Key");
    assert.equal(i2vAsset.quality, "720p");

    // SV22 is a separate package: it uses mode t2v/i2v and seconds, not SV9's duration.
    let sv22CreateBody = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/v1/generations") {
        sv22CreateBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_sv22_1", status: "queued" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_sv22_1") {
        return new Response(JSON.stringify({
          id: "gen_sv22_1", status: "succeeded",
          output: { files: [{ url: "https://cdn.example-novai.test/outputs/sv22.mp4", type: "video" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example-novai.test/outputs/sv22.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in SV22 test: ${target}`);
    };
    const sv22Asset = await provider.generateNovAiGrokVideo(
      "Rainy street at night", path.join(tmpDir, "out-sv22.mp4"), "16:9", [], resolvedSv22, "test-user",
    );
    assert.deepEqual(sv22CreateBody, {
      model: "grok-video-15", server_id: "sv22", strict: true,
      mode: "t2v", prompt: "Rainy street at night", aspect_ratio: "16:9",
      seconds: "12", resolution: "720p",
    });
    assert.equal(sv22Asset.model, "grok-video-15");
    assert.equal(sv22Asset.quality, "720p");
    let sv22ImageBody = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/account/ai/uploads") {
        return new Response(JSON.stringify({ url: "https://nov.ai.vn/uploads/ai/inputs/sv22.png" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations") {
        sv22ImageBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_sv22_i2v", status: "queued" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_sv22_i2v") {
        return new Response(JSON.stringify({
          id: "gen_sv22_i2v", status: "succeeded",
          output: { files: [{ url: "https://cdn.example-novai.test/outputs/sv22-i2v.mp4", type: "video" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example-novai.test/outputs/sv22-i2v.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in SV22 image test: ${target}`);
    };
    await provider.generateNovAiGrokVideo(
      "Camera tracks forward", path.join(tmpDir, "out-sv22-i2v.mp4"), "9:16", [tinyPngDataUrl],
      { ...resolvedSv22, videoDurationSec: 5 }, "test-user",
      undefined, undefined, undefined, undefined, { singleSceneFrame: true },
    );
    assert.deepEqual(sv22ImageBody, {
      model: "grok-video-15", server_id: "sv22", strict: true,
      mode: "i2v", prompt: "Camera tracks forward", aspect_ratio: "9:16",
      seconds: "5", resolution: "720p", image_url: "https://nov.ai.vn/uploads/ai/inputs/sv22.png",
    });

    // 4c. Reference mode uses native 720p on SV9.
    let refCreateBody = null;
    let refUploadCount = 0;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/account/ai/uploads") {
        refUploadCount += 1;
        return new Response(JSON.stringify({ url: `https://nov.ai.vn/uploads/ai/inputs/ref-${refUploadCount}.png` }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations") {
        refCreateBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_ref_1", status: "queued" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_ref_1") {
        return new Response(JSON.stringify({
          id: "gen_ref_1", status: "succeeded",
          output: { files: [{ url: "https://cdn.example-novai.test/outputs/ref.mp4", type: "video" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example-novai.test/outputs/ref.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in reference test: ${target}`);
    };
    const refAsset = await provider.generateNovAiGrokVideo(
      "Character @Image1 walks with @Image2",
      path.join(tmpDir, "out-ref.mp4"),
      "4:3",
      [tinyPngDataUrl, tinyPngDataUrl],
      { ...resolvedNovAi, videoDurationSec: 10, videoQuality: "720p" },
      "test-user",
    );
    assert.equal(refUploadCount, 2);
    assert.deepEqual(refCreateBody, {
      model: "grok-imagine-video-1.5",
      server_id: "sv9",
      strict: true,
      mode: "15:ref",
      prompt: "Character @Image1 walks with @Image2",
      aspect_ratio: "16:9",
      duration: "10",
      resolution: "720p",
      image_urls: [
        "https://nov.ai.vn/uploads/ai/inputs/ref-1.png",
        "https://nov.ai.vn/uploads/ai/inputs/ref-2.png",
      ],
    });
    assert.equal(refAsset.quality, "720p");

    // 4d. Respect the SV9 package limit before uploading or creating a paid job.
    let attemptedTooManyReferences = false;
    globalThis.fetch = async () => {
      attemptedTooManyReferences = true;
      throw new Error("No request should be sent when the SV9 image limit is exceeded");
    };
    await assert.rejects(
      provider.generateNovAiGrokVideo(
        "Too many refs",
        path.join(tmpDir, "out-too-many.mp4"),
        "16:9",
        Array.from({ length: 6 }, () => tinyPngDataUrl),
        resolvedNovAi,
        "test-user",
      ),
      /nhận tối đa 5 ảnh tham chiếu/,
    );
    assert.equal(attemptedTooManyReferences, false);

    // 4e. Resume existingJobId skips upload and create
    const resumePath = path.join(tmpDir, "out-resume.mp4");
    let resumePollCalled = false;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/v1/generations/gen_resume_1") {
        resumePollCalled = true;
        return new Response(JSON.stringify({
          id: "gen_resume_1",
          status: "succeeded",
          output: { files: [{ url: "https://cdn.example-novai.test/outputs/resume.mp4", type: "video" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example-novai.test/outputs/resume.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in resume test: ${target}`);
    };
    const resumedAsset = await provider.generateNovAiGrokVideo(
      "Resume test",
      resumePath,
      "16:9",
      [tinyPngDataUrl],
      resolvedNovAi,
      "test-user",
      "gen_resume_1",
    );
    assert.equal(resumePollCalled, true);
    assert.equal(resumedAsset.provider, "novai-video");

    // 4f. Error handling: HTTP 404 model_disabled, HTTP 409 server_maintenance, failed poll status
    globalThis.fetch = async () => new Response(JSON.stringify({ statusCode: 404, code: "model_disabled", message: "Gói đã tắt" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
    await assert.rejects(
      provider.generateNovAiGrokVideo("Disabled test", path.join(tmpDir, "out-404.mp4"), "16:9", [], resolvedNovAi, "test-user"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "novai_create" && err.statusCode === 404,
    );

    globalThis.fetch = async () => new Response(JSON.stringify({ statusCode: 409, code: "server_maintenance", message: "SV9 bảo trì" }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });
    await assert.rejects(
      provider.generateNovAiGrokVideo("Maintenance test", path.join(tmpDir, "out-409.mp4"), "16:9", [], resolvedNovAi, "test-user"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "novai_create" && err.statusCode === 409,
    );

    globalThis.fetch = async (url) => {
      if (String(url) === "https://nov.ai.vn/api/v1/generations/gen_fail_1") {
        return new Response(JSON.stringify({ id: "gen_fail_1", status: "failed", error: "Nội dung không hợp lệ" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL in failed poll test: ${url}`);
    };
    await assert.rejects(
      provider.generateNovAiGrokVideo("Failed poll test", path.join(tmpDir, "out-fail.mp4"), "16:9", [], resolvedNovAi, "test-user", "gen_fail_1"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "novai_poll" && err.taskId === "gen_fail_1" && err.retryStrategy === "new_task",
    );
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 5. Video queue runtime recovery & canResumeVideoQueueJob for novai
  const resumableJob = {
    id: "vjob-novai-resume",
    sceneId: "S001",
    chunkId: "chunk-1",
    sceneIndex: 0,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    provider: "novai",
    stage: "novai_poll",
    maiVideoJobId: "gen_resume_99",
  };
  const unconfirmedCreateJob = {
    id: "vjob-novai-create",
    sceneId: "S002",
    chunkId: "chunk-1",
    sceneIndex: 1,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    provider: "novai",
    stage: "novai_create",
  };
  assert.equal(videoQueueRuntime.canResumeVideoQueueJob(resumableJob), true);
  assert.equal(videoQueueRuntime.canResumeVideoQueueJob(unconfirmedCreateJob), false);
  const queueState = {
    status: "running",
    concurrency: 10,
    jobs: [resumableJob, unconfirmedCreateJob],
    updatedAt: "2026-12-09T10:00:00.000Z",
  };
  const recoveredCount = videoQueueRuntime.recoverInterruptedVideoQueue(queueState, "2026-12-09T10:05:00.000Z");
  assert.equal(recoveredCount, 2);
  assert.equal(resumableJob.status, "queued");
  assert.equal(resumableJob.stage, "novai_poll");
  assert.equal(resumableJob.retryStrategy, "same_task");
  assert.equal(unconfirmedCreateJob.status, "failed");
  assert.equal(unconfirmedCreateJob.retryStrategy, "new_task");

  // Cancel: documented POST /v1/generations/{id}/cancel only (queued jobs); 409 when already processing; never throws.
  {
    const cancelRequests = [];
    const respond = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const cancelFetchOriginal = globalThis.fetch;
    try {
      globalThis.fetch = async (url, init = {}) => {
        const target = String(url);
        const method = init.method || "GET";
        cancelRequests.push({ target, method, apiKey: init.headers?.["X-API-Key"] });
        if (target.endsWith("/gen_cancel_ok/cancel") && method === "POST") return respond(200, { id: "gen_cancel_ok", object: "generation", status: "cancelled", refunded: true });
        if (target.endsWith("/gen_processing/cancel") && method === "POST") return respond(409, { error: { message: "Tác vụ đã gửi sang máy chủ xử lý, không thể huỷ", type: "conflict_error", code: "not_cancellable" } });
        return respond(500, { error: "unexpected" });
      };
      const okResult = await provider.cancelNovAiJob({ jobId: "gen_cancel_ok" });
      assert.equal(okResult.cancelled, true);
      assert.equal(okResult.status, "cancelled");
      assert.deepEqual(cancelRequests.map((item) => `${item.method} ${item.target}`), ["POST https://nov.ai.vn/api/v1/generations/gen_cancel_ok/cancel"]);
      assert.equal(cancelRequests[0].apiKey, "cmsnt_test_novai_key");

      cancelRequests.length = 0;
      const processingResult = await provider.cancelNovAiJob({ jobId: "gen_processing" });
      assert.equal(processingResult.cancelled, false);
      assert.equal(processingResult.statusCode, 409);
      assert.match(String(processingResult.error), /không thể huỷ/);
      assert.equal(cancelRequests.length, 1, "No DELETE or retry: Nov AI documents only the POST cancel route");

      const skipped = await provider.cancelNovAiJob({ jobId: "  " });
      assert.equal(skipped.skipped, true);
    } finally {
      globalThis.fetch = cancelFetchOriginal;
    }
  }

  console.log("Passed: Nov AI Grok Imagine Video 1.5 settings, resolution/aspect mapping, catalog, upload/create/poll/download flow, error stages, and queue recovery.");
})();
