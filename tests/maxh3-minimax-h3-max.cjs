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
const salesTemplates = loadTs("app/lib/sales-video-templates.ts");
const submittedVideo = loadTs("app/lib/scene-submitted-video.ts");
const videoQueueRuntime = loadTs("app/lib/video-queue-runtime.ts");

(async () => {
  // 1. Settings defaults & resolution mapping
  const resolvedMaxH3 = settings.resolveMediaGenerationSettings({ videoProvider: "maxh3" });
  assert.equal(resolvedMaxH3.videoProvider, "maxh3");
  assert.equal(resolvedMaxH3.videoModel, "minimax-h3-max");
  assert.equal(resolvedMaxH3.videoQuality, "1080p");
  assert.equal(resolvedMaxH3.videoAudio, true);
  assert.equal(resolvedMaxH3.videoOffPeak, false);

  assert.equal(settings.maxH3ApiResolution(undefined), "1080P");
  assert.equal(settings.maxH3ApiResolution("1080p"), "1080P");
  assert.equal(settings.maxH3ApiResolution("768p"), "768P");
  assert.equal(settings.maxH3ApiResolution("480p"), "480P");

  // 2. MaxH3 reference token normalization & email preservation
  assert.equal(
    settings.normalizeMaxH3ReferenceTokens(
      "Use @Image1 beside @image2.webp, sync @Video1 and @Audio1, contact hello@example.com.",
    ),
    "Use Image 1 beside Image 2, sync Video 1 and Audio 1, contact hello@example.com.",
  );

  // 3. injectCharacterImageTokensIntoPrompt idempotency for (Image 2) and [Image 2]
  const parenPrompt = "Khoang Nâu (Image 2) walks forward calmly.";
  assert.equal(
    provider.injectCharacterImageTokensIntoPrompt(
      parenPrompt,
      [{ name: "Khoang Nâu", token: "Image 2" }],
      { allOccurrences: true },
    ),
    parenPrompt,
  );
  const bracketPrompt = "Khoang Nâu [Image 2] pauses under the lantern.";
  assert.equal(
    provider.injectCharacterImageTokensIntoPrompt(
      bracketPrompt,
      [{ name: "Khoang Nâu", token: "Image 2" }],
      { allOccurrences: true },
    ),
    bracketPrompt,
  );

  // 4. Sales video product reference lock & instruction with { maxH3Tokens: true }
  const lockText = salesTemplates.salesVideoProductReferenceLock(2, { maxH3Tokens: true });
  assert.ok(lockText.includes("Image 1"), "lockText must use Image 1");
  assert.ok(lockText.includes("Image 2"), "lockText must use Image 2");
  assert.ok(lockText.includes("Image 3"), "lockText must use Image 3");
  assert.equal(/@image\d+/i.test(lockText), false, "lockText must not use @imageN");

  const instructionText = salesTemplates.salesVideoProductInstructionForImages(2, { maxH3Tokens: true });
  assert.ok(instructionText.includes("Image 1"), "instructionText must use Image 1");
  assert.ok(instructionText.includes("Image 2"), "instructionText must use Image 2");
  assert.ok(instructionText.includes("Image 3"), "instructionText must use Image 3");
  assert.equal(/@image\d+/i.test(instructionText), false, "instructionText must not use @imageN");

  // 5. Submitted video display name
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "maxh3", model: "minimax-h3-max" }),
    "MiniMax H3 Max · MaxH3",
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "maxh3" }),
    "MiniMax H3 Max · MaxH3",
  );

  // 6. Scene prompt preview & end-to-end mocked generateMaxH3Video
  const tmpDir = path.join(process.cwd(), "data", `tmp-test-maxh3-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const tinyPngBuffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 24, g: 144, b: 255 } },
  }).png().toBuffer();
  const tinyPngDataUrl = `data:image/png;base64,${tinyPngBuffer.toString("base64")}`;

  const sceneFramePath = path.join(tmpDir, "scene-frame.png");
  const char1Path = path.join(tmpDir, "char-1.png");
  const loc1Path = path.join(tmpDir, "loc-1.png");
  fs.writeFileSync(sceneFramePath, tinyPngBuffer);
  fs.writeFileSync(char1Path, tinyPngBuffer);
  fs.writeFileSync(loc1Path, tinyPngBuffer);
  const rel = (p) => path.relative(process.cwd(), p).replace(/\\/g, "/");

  let composedRefs = [];
  const previewPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "maxh3-test",
    chunkId: "chunk-1",
    presetId: "ai-drama",
    scene: {
      id: "scene-1",
      title: "Lantern Courtyards",
      action: "Khoang Nâu steps into Sân Đèn.",
      characters: ["Khoang Nâu", "Mực Đen"],
      character_ids: ["char-1", "char-2"],
      location_id: "loc-1",
      video_prompt: "Khoang Nâu and Mực Đen walk through Sân Đèn looking toward the lantern light.",
      duration_sec: 6,
      media: {
        kind: "image",
        status: "ready",
        provider: "maivideo-image",
        localPath: rel(sceneFramePath),
      },
    },
    characters: [
      {
        id: "char-1",
        name: "Khoang Nâu",
        description: "Male, warm calm voice. Brown dog.",
        referenceImagePath: rel(char1Path),
      },
      {
        id: "char-2",
        name: "Mực Đen",
        description: "Male, steady low voice. Black dog.",
        referenceImagePath: rel(loc1Path),
      },
    ],
    locations: [
      {
        id: "loc-1",
        name: "Sân Đèn",
        description: "Lantern stone courtyard at dusk.",
        referenceImagePath: rel(loc1Path),
      },
    ],
    mediaGeneration: {
      ...resolvedMaxH3,
      videoUseSceneImageReference: true,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: false,
    },
    onVideoReferencesComposed: async (refs) => {
      composedRefs = refs;
    },
  });

  assert.equal(composedRefs.length, 3, "Expected 3 composed references (scene, char1, char2)");
  assert.ok(composedRefs[0]?.name.startsWith("Image 1 (Scene frame)"), "Expected Image 1 (Scene frame)");
  assert.ok(composedRefs[1]?.name.startsWith("Image 2 (Character -"), "Expected Image 2 (Character - ...)");
  assert.ok(composedRefs[2]?.name.startsWith("Image 3 (Character -"), "Expected Image 3 (Character - ...)");
  assert.ok(previewPrompt.includes("Image 1"), "Preview prompt must reference Image 1");
  assert.ok(previewPrompt.includes("Image 2"), "Preview prompt must reference Image 2");
  assert.ok(previewPrompt.includes("Image 3"), "Preview prompt must reference Image 3");
  assert.equal(/@Image\d+/i.test(previewPrompt), false, "Preview prompt must not contain @ImageN");

  const originalFetch = globalThis.fetch;
  const outPath = path.join(tmpDir, "out-maxh3.mp4");
  const uploadCalls = [];
  let videoCreateCall = null;
  const pollStatuses = ["queued", "in_progress", "completed"];
  let pollIndex = 0;

  try {
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === "https://maxh3.shop/v1/uploads") {
        const headers = init.headers || {};
        assert.equal(headers.Authorization, "Bearer test-maxh3-key");
        assert.ok(init.body instanceof FormData, "/v1/uploads body must be FormData");
        const fileEntry = init.body.get("file");
        assert.ok(fileEntry, "FormData must include 'file' field");
        uploadCalls.push({ name: fileEntry.name, type: fileEntry.type, size: fileEntry.size });
        const uploadId = `upl_${uploadCalls.length}`;
        return new Response(JSON.stringify({ id: uploadId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (target === "https://maxh3.shop/v1/videos") {
        const headers = init.headers || {};
        const parsedBody = JSON.parse(String(init.body || "{}"));
        videoCreateCall = { headers, body: parsedBody };
        return new Response(JSON.stringify({ id: "vid_test_1", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (target === "https://maxh3.shop/v1/videos/vid_test_1") {
        const headers = init.headers || {};
        assert.equal(headers.Authorization, "Bearer test-maxh3-key");
        const status = pollStatuses[Math.min(pollIndex, pollStatuses.length - 1)];
        pollIndex += 1;
        return new Response(JSON.stringify({ id: "vid_test_1", status }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (target === "https://maxh3.shop/v1/videos/vid_test_1/content") {
        const headers = init.headers || {};
        assert.equal(headers.Authorization, "Bearer test-maxh3-key");
        const fakeMp4 = Buffer.alloc(40_000, 0);
        Buffer.from([
          0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
          0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
          0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
        ]).copy(fakeMp4, 0);
        return new Response(fakeMp4, {
          status: 200,
          headers: { "Content-Type": "video/mp4" },
        });
      }

      throw new Error(`Unexpected fetch URL in MaxH3 test: ${target}`);
    };

    const asset = await provider.generateMaxH3Video(
      "Use @Image1 and @image2.webp together smoothly.",
      outPath,
      "16:9",
      [tinyPngDataUrl, tinyPngDataUrl],
      resolvedMaxH3,
      "test-user",
    );

    assert.equal(uploadCalls.length, 2, "Expected 2 sequential uploads to /v1/uploads");
    assert.deepEqual(uploadCalls.map((u) => u.name), ["Image1.jpg", "Image2.jpg"], "PNG references must upload as JPEG");

    assert.ok(videoCreateCall, "POST /v1/videos must be called");
    assert.equal(videoCreateCall.headers.Authorization, "Bearer test-maxh3-key");
    assert.ok(
      typeof videoCreateCall.headers["Idempotency-Key"] === "string" && videoCreateCall.headers["Idempotency-Key"].trim().length > 0,
      "Idempotency-Key header must be non-empty",
    );
    assert.equal(videoCreateCall.body.model, "minimax-h3-max");
    assert.equal(videoCreateCall.body.mode, "reference");
    assert.equal(videoCreateCall.body.resolution, "1080P");
    assert.equal(videoCreateCall.body.prompt_expansion_mode, "disabled");
    assert.deepEqual(videoCreateCall.body.reference_image_urls, ["upl_1", "upl_2"]);
    assert.equal(videoCreateCall.body.image_url, undefined);
    assert.equal(videoCreateCall.body.end_image_url, undefined);
    assert.equal(videoCreateCall.body.prompt, "Use Image 1 and Image 2 together smoothly.");

    assert.equal(pollIndex, 3, "Expected polling queued -> in_progress -> completed");
    assert.ok(fs.existsSync(outPath), "Downloaded MP4 file must exist");
    assert.ok(fs.statSync(outPath).size > 0, "Downloaded MP4 file must be non-empty");
    assert.deepEqual(
      { kind: asset.kind, provider: asset.provider, model: asset.model, quality: asset.quality },
      { kind: "video", provider: "maxh3-video", model: "minimax-h3-max", quality: "1080p" },
    );

    // 7. Download HTTP 503 must map to same_task + maxh3_download + taskId for safe retry
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === "https://maxh3.shop/v1/videos/vid_dl_503") {
        return new Response(JSON.stringify({ id: "vid_dl_503", status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://maxh3.shop/v1/videos/vid_dl_503/content") {
        return new Response("upstream busy", { status: 503, headers: { "Content-Type": "text/plain" } });
      }
      throw new Error(`Unexpected fetch URL in 503 download test: ${target}`);
    };
    await assert.rejects(
      provider.generateMaxH3Video(
        "Test download 503 recovery",
        path.join(tmpDir, "out-maxh3-503.mp4"),
        "16:9",
        [],
        resolvedMaxH3,
        "test-user",
        "vid_dl_503",
      ),
      (err) => {
        assert.ok(err instanceof provider.SeedanceGenerationError, "Must throw SeedanceGenerationError");
        assert.equal(err.stage, "maxh3_download");
        assert.equal(err.taskId, "vid_dl_503");
        assert.equal(err.retryStrategy, "same_task");
        assert.equal(err.automaticRetry, true);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 8. Video queue runtime recovery & canResumeVideoQueueJob for maxh3
  const resumableJob = {
    id: "vjob-maxh3-resume",
    sceneId: "S001",
    chunkId: "chunk-1",
    sceneIndex: 0,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    provider: "maxh3",
    stage: "maxh3_poll",
    maiVideoJobId: "vid_resume_1",
  };
  const unconfirmedCreateJob = {
    id: "vjob-maxh3-create",
    sceneId: "S002",
    chunkId: "chunk-1",
    sceneIndex: 1,
    status: "running",
    attempt: 1,
    maxAttempts: 3,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    provider: "maxh3",
    stage: "maxh3_create",
  };
  assert.equal(videoQueueRuntime.canResumeVideoQueueJob(resumableJob), true);
  assert.equal(videoQueueRuntime.canResumeVideoQueueJob(unconfirmedCreateJob), false);
  const queueState = {
    status: "running",
    concurrency: 10,
    jobs: [resumableJob, unconfirmedCreateJob],
    updatedAt: "2026-12-05T10:00:00.000Z",
  };
  const recoveredCount = videoQueueRuntime.recoverInterruptedVideoQueue(queueState, "2026-12-05T10:05:00.000Z");
  assert.equal(recoveredCount, 2);
  assert.equal(resumableJob.status, "queued");
  assert.equal(resumableJob.stage, "maxh3_poll");
  assert.equal(resumableJob.retryStrategy, "same_task");
  assert.equal(unconfirmedCreateJob.status, "failed");
  assert.equal(unconfirmedCreateJob.retryStrategy, "new_task");

  console.log("Passed: MaxH3 minimax-h3-max settings, reference tokens, prompt preview, upload/create/poll/download flow, 503 retry metadata, queue recovery, and labels.");
})();
