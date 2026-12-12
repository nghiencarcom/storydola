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
  "./seedvis-api-keys": {
    getSeedvisApiKey: async () => "sv_test_seedvis_key",
    getSeedvisApiBaseUrl: () => "https://seedvis.com/api/v1",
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
  // 1. Settings defaults, aspect ratio & duration mapping
  const resolvedSeedvis = settings.resolveMediaGenerationSettings({ videoProvider: "seedvis" });
  assert.equal(resolvedSeedvis.videoProvider, "seedvis");
  assert.equal(resolvedSeedvis.videoModel, "Omni-Flash-1.2");
  assert.equal(resolvedSeedvis.videoQuality, "1080p");
  assert.equal(resolvedSeedvis.videoAudio, true);
  assert.equal(resolvedSeedvis.videoOffPeak, false);
  assert.ok([4, 6, 8, 10, 15].includes(resolvedSeedvis.videoDurationSec));

  const resolvedFromModel = settings.resolveMediaGenerationSettings({ videoModel: "Omni-Flash-1.2" });
  assert.equal(resolvedFromModel.videoProvider, "seedvis");
  assert.equal(resolvedFromModel.videoModel, "Omni-Flash-1.2");

  assert.equal(settings.seedvisOmniApiAspectRatio("9:16"), "9:16");
  assert.equal(settings.seedvisOmniApiAspectRatio("3:4"), "9:16");
  assert.equal(settings.seedvisOmniApiAspectRatio("16:9"), "16:9");
  assert.equal(settings.seedvisOmniApiAspectRatio("4:3"), "16:9");
  assert.equal(settings.seedvisOmniApiAspectRatio("1:1"), "16:9");

  assert.equal(settings.seedvisOmniApiDuration(4), "4s");
  assert.equal(settings.seedvisOmniApiDuration(5), "6s");
  assert.equal(settings.seedvisOmniApiDuration(8), "8s");
  assert.equal(settings.seedvisOmniApiDuration(10), "10s");
  assert.equal(settings.seedvisOmniApiDuration(15), "15s");

  // 2. Model catalog includes Omni-Flash-1.2 under seedvis
  const catalog = await provider.getMaiVideoModelCatalog("test-user");
  const omniModel = catalog.videoModels.find((item) => item.id === "Omni-Flash-1.2" && item.provider === "seedvis");
  assert.ok(omniModel, "Catalog must include Omni-Flash-1.2 under provider seedvis");
  assert.equal(omniModel.maxReferenceImages, 3);
  assert.deepEqual(omniModel.qualities, ["1080p"]);
  assert.deepEqual(omniModel.supportedDurationsSec, [4, 6, 8, 10, 15]);
  assert.equal(omniModel.supportsAudio, true);

  // 3. Submitted video display name
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "seedvis", model: "Omni-Flash-1.2" }),
    settings.SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL,
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "seedvis-video" }),
    settings.SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL,
  );

  // 4. End-to-end mocked generateSeedvisOmniVideo tests
  const tmpDir = path.join(process.cwd(), "data", `tmp-test-seedvis-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const tinyPngBuffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 24, g: 144, b: 255 } },
  }).png().toBuffer();
  const tinyPngRawBase64 = tinyPngBuffer.toString("base64");
  const tinyPngDataUrl = `data:image/png;base64,${tinyPngRawBase64}`;

  const fakeMp4 = Buffer.alloc(40_000, 0);
  Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
  ]).copy(fakeMp4, 0);

  const originalFetch = globalThis.fetch;
  const prevPollMs = process.env.SEEDVIS_VIDEO_POLL_INTERVAL_MS;
  process.env.SEEDVIS_VIDEO_POLL_INTERVAL_MS = "5000";
  try {
    // 4a. text-to-video (0 images): follows next.url, downloads from cdn.seedvis.com without Authorization
    const t2vPath = path.join(tmpDir, "out-t2v.mp4");
    let t2vCreateRequest = null;
    let t2vPollCount = 0;
    let cdnDownloadHeaders = null;

    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://seedvis.com/api/v1/developer/generations") {
        t2vCreateRequest = {
          headers: init.headers || {},
          body: JSON.parse(String(init.body || "{}")),
        };
        return new Response(JSON.stringify({
          success: true,
          status: 202,
          data: {
            id: "sv_t2v_1",
            object: "generation",
            status: "queued",
            is_final: false,
            next: {
              action: "poll",
              url: "https://seedvis.com/api/v1/developer/generations/sv_t2v_1?wait=0",
              after_seconds: 1,
            },
            outputs: [],
          },
        }), { status: 202, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://seedvis.com/api/v1/developer/generations/sv_t2v_1?wait=0") {
        assert.equal((init.headers || {}).Authorization, "Bearer sv_test_seedvis_key");
        t2vPollCount += 1;
        if (t2vPollCount === 1) {
          return new Response(JSON.stringify({
            success: true,
            data: {
              id: "sv_t2v_1",
              status: "processing",
              is_final: false,
              next: {
                action: "poll",
                url: "https://seedvis.com/api/v1/developer/generations/sv_t2v_1?wait=1",
                after_seconds: 1,
              },
              outputs: [],
            },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response("unexpected url", { status: 500 });
      }
      if (target === "https://seedvis.com/api/v1/developer/generations/sv_t2v_1?wait=1") {
        t2vPollCount += 1;
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: "sv_t2v_1",
            status: "completed",
            is_final: true,
            next: { action: "done" },
            outputs: [{ type: "video", url: "https://cdn.seedvis.com/outputs/sv_t2v_1.mp4" }],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.seedvis.com/outputs/sv_t2v_1.mp4") {
        cdnDownloadHeaders = init.headers || {};
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in text-to-video test: ${target}`);
    };

    const t2vAsset = await provider.generateSeedvisOmniVideo(
      "Sunrise over misty mountains",
      t2vPath,
      "16:9",
      [],
      { ...resolvedSeedvis, videoDurationSec: 10 },
      "test-user",
    );
    assert.ok(t2vCreateRequest);
    assert.equal(t2vCreateRequest.headers.Authorization, "Bearer sv_test_seedvis_key");
    assert.ok(String(t2vCreateRequest.headers["Idempotency-Key"] || "").startsWith("storyai-"));
    assert.deepEqual(t2vCreateRequest.body, {
      model: "Omni-Flash-1.2",
      server: "basic",
      upscale: "1080p",
      mode: "text-to-video",
      prompt: "Sunrise over misty mountains",
      aspect_ratio: "16:9",
      duration: "10s",
    });
    assert.equal(t2vPollCount, 2);
    assert.equal(cdnDownloadHeaders.Authorization, undefined, "Must NOT send Authorization to cdn.seedvis.com");
    assert.ok(fs.existsSync(t2vPath) && fs.statSync(t2vPath).size > 0);
    assert.deepEqual(
      { kind: t2vAsset.kind, provider: t2vAsset.provider, model: t2vAsset.model, quality: t2vAsset.quality, durationSec: t2vAsset.durationSec },
      { kind: "video", provider: "seedvis-video", model: "Omni-Flash-1.2", quality: "1080p", durationSec: 10 },
    );

    // 4b. image-to-video (1 image as data URL)
    const i2vPath = path.join(tmpDir, "out-i2v.mp4");
    let i2vBody = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://seedvis.com/api/v1/developer/generations") {
        i2vBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: "sv_i2v_1",
            status: "completed",
            is_final: true,
            outputs: [{ type: "video", url: "https://cdn.seedvis.com/outputs/sv_i2v_1.mp4" }],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.seedvis.com/outputs/sv_i2v_1.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in image-to-video test: ${target}`);
    };
    const i2vAsset = await provider.generateSeedvisOmniVideo(
      "Slow zoom in",
      i2vPath,
      "9:16",
      [tinyPngDataUrl],
      { ...resolvedSeedvis, videoDurationSec: 5 },
      "test-user",
    );
    // PNG references are converted to JPEG quality 98 at their original resolution.
    assert.equal(i2vBody.image.file_name, "Image1.jpg");
    assert.ok(i2vBody.image.data.startsWith("/9j/"), "Seedvis PNG reference must be sent as JPEG");
    assert.deepEqual({ ...i2vBody, image: undefined }, {
      model: "Omni-Flash-1.2",
      server: "basic",
      upscale: "1080p",
      mode: "image-to-video",
      prompt: "Slow zoom in",
      aspect_ratio: "9:16",
      duration: "6s",
      image: undefined,
    });
    assert.equal(i2vAsset.durationSec, 6);

    // 4c. multi-image-to-video (3 mixed images) and >3 rejection
    const multiPath = path.join(tmpDir, "out-multi.mp4");
    let multiBody = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://seedvis.com/api/v1/developer/generations") {
        multiBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: "sv_multi_1",
            status: "completed",
            is_final: true,
            outputs: [{ type: "video", url: "https://cdn.seedvis.com/outputs/sv_multi_1.mp4" }],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.seedvis.com/outputs/sv_multi_1.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in multi-image test: ${target}`);
    };
    await provider.generateSeedvisOmniVideo(
      "Two characters meet",
      multiPath,
      "4:3",
      [tinyPngDataUrl, "https://example.com/char2.png", tinyPngDataUrl],
      { ...resolvedSeedvis, videoDurationSec: 15 },
      "test-user",
    );
    assert.deepEqual(multiBody.images.map((img) => (typeof img === "string" ? img : img.file_name)), [
      "Image1.jpg",
      "https://example.com/char2.png",
      "Image3.jpg",
    ]);
    assert.ok(multiBody.images[0].data.startsWith("/9j/") && multiBody.images[2].data.startsWith("/9j/"), "PNG references must be sent as JPEG");
    assert.deepEqual({ ...multiBody, images: undefined }, {
      model: "Omni-Flash-1.2",
      server: "basic",
      upscale: "1080p",
      mode: "multi-image-to-video",
      prompt: "Two characters meet",
      aspect_ratio: "16:9",
      duration: "15s",
      images: undefined,
    });

    await assert.rejects(
      provider.generateSeedvisOmniVideo(
        "Too many refs",
        path.join(tmpDir, "out-4.mp4"),
        "16:9",
        Array.from({ length: 4 }, () => tinyPngDataUrl),
        resolvedSeedvis,
        "test-user",
      ),
      /tối đa 3 ảnh tham chiếu/,
    );

    // 4d. Resume existingJobId skips POST
    const resumePath = path.join(tmpDir, "out-resume.mp4");
    let resumePollHit = false;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === "https://seedvis.com/api/v1/developer/generations/sv_resume_1?wait=0") {
        resumePollHit = true;
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: "sv_resume_1",
            status: "completed",
            is_final: true,
            outputs: [{ type: "video", url: "https://cdn.seedvis.com/outputs/sv_resume_1.mp4" }],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.seedvis.com/outputs/sv_resume_1.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch URL in resume test: ${target}`);
    };
    const resumed = await provider.generateSeedvisOmniVideo(
      "Resume test",
      resumePath,
      "16:9",
      [tinyPngDataUrl],
      resolvedSeedvis,
      "test-user",
      "sv_resume_1",
    );
    assert.equal(resumePollHit, true);
    assert.equal(resumed.provider, "seedvis-video");

    // 4e. Error handling: 402 insufficient_credits, 503 model_maintenance (no retry), 503 server_busy (retries with SAME Idempotency-Key), poll failed
    let maintenanceCalls = 0;
    globalThis.fetch = async () => {
      maintenanceCalls += 1;
      return new Response(JSON.stringify({ success: false, status: 503, code: "model_maintenance", message: "Under maintenance" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    };
    await assert.rejects(
      provider.generateSeedvisOmniVideo("Maintenance test", path.join(tmpDir, "out-maint.mp4"), "16:9", [], resolvedSeedvis, "test-user"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "seedvis_create" && err.statusCode === 503,
    );
    assert.equal(maintenanceCalls, 1, "503 model_maintenance must fail fast without retrying");

    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, status: 402, code: "insufficient_credits", message: "Not enough credits" }), {
      status: 402,
      headers: { "Content-Type": "application/json" },
    });
    await assert.rejects(
      provider.generateSeedvisOmniVideo("Credit test", path.join(tmpDir, "out-402.mp4"), "16:9", [], resolvedSeedvis, "test-user"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "seedvis_create" && err.statusCode === 402,
    );

    const busyKeys = [];
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://seedvis.com/api/v1/developer/generations") {
        busyKeys.push((init.headers || {})["Idempotency-Key"]);
        if (busyKeys.length === 1) {
          return new Response(JSON.stringify({ success: false, status: 503, code: "server_busy", message: "Try again" }), {
            status: 503,
            headers: { "Content-Type": "application/json", "Retry-After": "1" },
          });
        }
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: "sv_busy_ok",
            status: "completed",
            is_final: true,
            outputs: [{ type: "video", url: "https://cdn.seedvis.com/outputs/sv_busy_ok.mp4" }],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.seedvis.com/outputs/sv_busy_ok.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected URL in server_busy test: ${target}`);
    };
    await provider.generateSeedvisOmniVideo("Busy retry test", path.join(tmpDir, "out-busy.mp4"), "16:9", [], resolvedSeedvis, "test-user");
    assert.equal(busyKeys.length, 2);
    assert.equal(busyKeys[0], busyKeys[1], "Retry after 503 server_busy must reuse the same Idempotency-Key");

    globalThis.fetch = async (url) => {
      if (String(url) === "https://seedvis.com/api/v1/developer/generations/sv_fail_1?wait=0") {
        return new Response(JSON.stringify({
          success: true,
          data: { id: "sv_fail_1", status: "failed", is_final: true, error: { code: "not_started", message: "Job failed to start" } },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected URL in failed poll test: ${url}`);
    };
    await assert.rejects(
      provider.generateSeedvisOmniVideo("Failed poll test", path.join(tmpDir, "out-fail.mp4"), "16:9", [], resolvedSeedvis, "test-user", "sv_fail_1"),
      (err) => err instanceof provider.SeedanceGenerationError && err.stage === "seedvis_poll" && err.taskId === "sv_fail_1" && err.retryStrategy === "new_task",
    );
  } finally {
    if (prevPollMs === undefined) delete process.env.SEEDVIS_VIDEO_POLL_INTERVAL_MS;
    else process.env.SEEDVIS_VIDEO_POLL_INTERVAL_MS = prevPollMs;
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 5. Video queue runtime recovery & canResumeVideoQueueJob for seedvis
  const resumableJob = {
    id: "vjob-seedvis-resume",
    sceneId: "S001",
    chunkId: "chunk-1",
    sceneIndex: 0,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    provider: "seedvis",
    stage: "seedvis_poll",
    maiVideoJobId: "sv_resume_99",
  };
  const unconfirmedCreateJob = {
    id: "vjob-seedvis-create",
    sceneId: "S002",
    chunkId: "chunk-1",
    sceneIndex: 1,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    provider: "seedvis",
    stage: "seedvis_create",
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
  assert.equal(resumableJob.stage, "seedvis_poll");
  assert.equal(resumableJob.retryStrategy, "same_task");
  assert.equal(unconfirmedCreateJob.status, "failed");
  assert.equal(unconfirmedCreateJob.retryStrategy, "new_task");

  console.log("Passed: Seedvis Omni Flash 1.2 Basic (Upscale 1080p) settings, aspect/duration mapping, catalog, inline reference images, next.url polling, retry semantics, and queue recovery.");
})();
