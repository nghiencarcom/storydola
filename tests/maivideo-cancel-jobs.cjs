const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function createTsLoader(stubs = {}) {
  const cache = new Map();
  function loadTs(filePath) {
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
        if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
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
  return loadTs;
}

async function runMediaProviderTests() {
  let activeApiKey = "sk_live_test_key";
  let apiKeyError = null;
  const fetchCalls = [];
  const loadTs = createTsLoader({
    "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
    "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
    "./provider-request-retry": {
      providerRequestWithRetry: async (signal, fn) => {
        signal?.throwIfAborted?.();
        return fn();
      },
    },
    "./seedance-accounts": {
      getSeedanceApiKey: async () => "test-seedance-key",
      getSeedanceApiSessionToken: async () => "test-session-token",
    },
    "./maivideo-api-keys": {
      getMaiVideoApiKey: async () => {
        if (apiKeyError) throw apiKeyError;
        return activeApiKey;
      },
    },
    "./auth-server": { getCurrentUserId: async () => "test-user" },
    "./data-directory": { dataPath: (...parts) => path.join(process.cwd(), "data", ...parts) },
    "./gateway-reference-images": { prepareGatewayReferenceImageDataUrls: async () => [] },
    "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
    "./sales-video-storage": {
      saveSalesVideoProject: async () => {},
      salesVideoOwnerDirectory: () => path.join(process.cwd(), "data"),
    },
  });

  const provider = loadTs("app/lib/media-provider.ts");
  const originalFetch = global.fetch;

  try {
    // 1. cancelMaiVideoJob tests
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      fetchCalls.push({ url: target, method: init.method || "GET", headers: init.headers || {} });
      if (target === "https://maivideo.top/api/v1/image-generation/piximg_123/cancel") {
        assert.equal(init.method, "POST");
        assert.equal(init.headers["X-API-Key"], "sk_live_test_key");
        return new Response(JSON.stringify({
          success: true,
          job_id: "piximg_123",
          status: "canceled",
          provider_deleted: true,
          deleted_provider_task_ids: ["111"],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://maivideo.top/api/v1/video-generation/pixvideo_456/cancel") {
        assert.equal(init.method, "POST");
        assert.equal(init.headers["X-API-Key"], "sk_live_test_key");
        return new Response(JSON.stringify({
          success: true,
          job_id: "pixvideo_456",
          status: "canceled",
          provider_deleted: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://maivideo.top/api/v1/image-generation/piximg_404/cancel") {
        return new Response(JSON.stringify({ detail: "Job không tồn tại." }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://maivideo.top/api/v1/image-generation/piximg_false/cancel") {
        return new Response(JSON.stringify({ success: false, detail: "Không huỷ được job." }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const imgCancel = await provider.cancelMaiVideoJob({ kind: "image", jobId: "piximg_123", userId: "u1" });
    assert.deepEqual(imgCancel, { cancelled: true, providerDeleted: true, status: "canceled", statusCode: 200 });

    const vidCancel = await provider.cancelMaiVideoJob({ kind: "video", jobId: "pixvideo_456", userId: "u1" });
    assert.deepEqual(vidCancel, { cancelled: true, providerDeleted: true, status: "canceled", statusCode: 200 });

    const emptyJobRes = await provider.cancelMaiVideoJob({ kind: "image", jobId: "   ", userId: "u1" });
    assert.deepEqual(emptyJobRes, { cancelled: false, skipped: true });

    activeApiKey = "";
    const noKeyRes = await provider.cancelMaiVideoJob({ kind: "image", jobId: "piximg_123", userId: "u1" });
    assert.deepEqual(noKeyRes, { cancelled: false, skipped: true, error: "MAIVIDEO_API_KEY_REQUIRED" });
    activeApiKey = "sk_live_test_key";

    apiKeyError = new Error("MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED");
    const keyErrRes = await provider.cancelMaiVideoJob({ kind: "image", jobId: "piximg_123", userId: "u1" });
    assert.deepEqual(keyErrRes, { cancelled: false, error: "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED" });
    apiKeyError = null;

    const notFoundRes = await provider.cancelMaiVideoJob({ kind: "image", jobId: "piximg_404", userId: "u1" });
    assert.equal(notFoundRes.cancelled, false);
    assert.equal(notFoundRes.statusCode, 404);
    assert.match(notFoundRes.error, /Job không tồn tại/);

    const falseOkRes = await provider.cancelMaiVideoJob({ kind: "image", jobId: "piximg_false", userId: "u1" });
    assert.deepEqual(falseOkRes, { cancelled: false, statusCode: 200, error: "Không huỷ được job." });

    // 2. generateMaiVideoImageForScene with AbortSignal
    const baseScene = {
      id: "S001",
      sceneNumber: 1,
      image_prompt: "A cinematic street in Hanoi at dusk",
    };

    // 2a. Already aborted signal never calls POST /api/v1/image-generation
    fetchCalls.length = 0;
    const preAborted = new AbortController();
    preAborted.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
    await assert.rejects(
      () => provider.generateMaiVideoImageForScene({
        projectSlug: "test-proj",
        chunkId: "A01",
        scene: baseScene,
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        userId: "u1",
        signal: preAborted.signal,
      }),
      /SCENE_MEDIA_JOB_CANCELLED/,
    );
    assert.equal(fetchCalls.some((c) => c.url.endsWith("/api/v1/image-generation")), false);

    // 2b. Signal aborted during pollJob rejects immediately
    const pollController = new AbortController();
    global.fetch = async (url) => {
      const target = String(url);
      if (target.endsWith("/api/v1/image-generation/models")) {
        return new Response(JSON.stringify({ models: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/image-generation")) {
        return new Response(JSON.stringify({
          success: true,
          job_id: "piximg_poll_abort",
          status: "queued",
          job: { id: "piximg_poll_abort", status: "queued" },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/image-generation/piximg_poll_abort")) {
        pollController.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
        return new Response(JSON.stringify({
          success: true,
          status: "running",
          job: { id: "piximg_poll_abort", status: "running" },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    await assert.rejects(
      () => provider.generateMaiVideoImageForScene({
        projectSlug: "test-proj",
        chunkId: "A01",
        scene: baseScene,
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        userId: "u1",
        signal: pollController.signal,
      }),
      /SCENE_MEDIA_JOB_CANCELLED/,
    );

    // 2c. Signal aborted while POST /api/v1/image-generation is in-flight waits for job_id and cancels it remotely
    const raceController = new AbortController();
    const raceCalls = [];
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      raceCalls.push({ url: target, method: init.method || "GET" });
      if (target.endsWith("/api/v1/image-generation/models")) {
        return new Response(JSON.stringify({ models: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/image-generation") && init.method === "POST") {
        raceController.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(init.signal?.aborted, false, "grace signal keeps POST open briefly so job_id is captured");
        return new Response(JSON.stringify({
          success: true,
          job_id: "piximg_race_1",
          status: "queued",
          job: { id: "piximg_race_1", status: "queued" },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/image-generation/piximg_race_1/cancel") && init.method === "POST") {
        return new Response(JSON.stringify({
          success: true,
          job_id: "piximg_race_1",
          status: "canceled",
          provider_deleted: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    await assert.rejects(
      () => provider.generateMaiVideoImageForScene({
        projectSlug: "test-proj",
        chunkId: "A01",
        scene: baseScene,
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        userId: "u1",
        signal: raceController.signal,
      }),
      /SCENE_MEDIA_JOB_CANCELLED/,
    );
    assert.ok(
      raceCalls.some((c) => c.url.endsWith("/api/v1/image-generation/piximg_race_1/cancel") && c.method === "POST"),
      "Expected remote cancel call for in-flight POST job piximg_race_1",
    );

    // 2d. MAIVIDEO_CREATE_ABORT_GRACE_MS=0 aborts in-flight POST immediately
    const prevGraceEnv = process.env.MAIVIDEO_CREATE_ABORT_GRACE_MS;
    process.env.MAIVIDEO_CREATE_ABORT_GRACE_MS = "0";
    try {
      const zeroGraceController = new AbortController();
      let postSignalAborted = false;
      global.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.endsWith("/api/v1/image-generation/models")) {
          return new Response(JSON.stringify({ models: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target.endsWith("/api/v1/image-generation") && init.method === "POST") {
          zeroGraceController.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
          postSignalAborted = Boolean(init.signal?.aborted);
          throw init.signal?.reason || new Error("Aborted");
        }
        throw new Error(`Unexpected fetch: ${target}`);
      };
      await assert.rejects(
        () => provider.generateMaiVideoImageForScene({
          projectSlug: "test-proj",
          chunkId: "A01",
          scene: baseScene,
          mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
          userId: "u1",
          signal: zeroGraceController.signal,
        }),
        /SCENE_MEDIA_JOB_CANCELLED/,
      );
      assert.equal(postSignalAborted, true, "MAIVIDEO_CREATE_ABORT_GRACE_MS=0 must abort POST signal immediately");
    } finally {
      if (prevGraceEnv === undefined) delete process.env.MAIVIDEO_CREATE_ABORT_GRACE_MS;
      else process.env.MAIVIDEO_CREATE_ABORT_GRACE_MS = prevGraceEnv;
    }
  } finally {
    global.fetch = originalFetch;
  }
  console.log("OK: cancelMaiVideoJob and generateMaiVideoImageForScene AbortSignal + mid-POST race");
}

async function runSceneMediaQueueTests() {
  const remoteCancels = [];
  const novAiCancels = [];
  const flowCancels = [];
  const abortedSignals = [];
  let storeData = {
    projects: [],
    activities: [],
  };

  let mockGenerateImageImpl = async () => ({
    kind: "image",
    provider: "maivideo-image",
    status: "ready",
    localPath: "data/media/p/A01/S001-maivideo-image.png",
  });

  const loadTs = createTsLoader({
    "./location-reference-generation": { ensureLocationReference: async () => {} },
    "./provider-submission-checkpoint": {
      withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
      canSafelyResumeUnsubmittedJob: () => false,
    },
    "./media-provider": {
      cancelFlowJob: async (input) => {
        flowCancels.push(input);
        return { cancelled: true, providerDeleted: true, status: "cancelled", statusCode: 200 };
      },
      cancelNovAiJob: async (input) => {
        novAiCancels.push(input);
        return input.jobId === "gen_running"
          ? { cancelled: false, statusCode: 409, error: "Tác vụ đã gửi sang máy chủ xử lý" }
          : { cancelled: true, status: "cancelled", statusCode: 200 };
      },
      cancelMaiVideoJob: async (input) => {
        remoteCancels.push(input);
        return { cancelled: true, providerDeleted: true, status: "canceled", statusCode: 200 };
      },
      generateMaiVideoImageForScene: async (input) => mockGenerateImageImpl(input),
      generateMaiVideoVideoForScene: async () => {
        throw new Error("Unexpected video generation call");
      },
      isSeedancePendingStatusMessage: () => false,
      MediaProviderJobPendingError: class MediaProviderJobPendingError extends Error {
        constructor(provider, providerJobId) {
          super("pending");
          this.provider = provider;
          this.providerJobId = providerJobId;
        }
      },
      SeedanceGenerationError: class SeedanceGenerationError extends Error {},
    },
    "./higgsfield-session-store": {
      deleteHiggsfieldSessionToken: async () => {},
      getHiggsfieldSessionToken: async () => "",
    },
    "./provider-session-store": {
      deleteProviderSessionToken: async () => {},
      getProviderSessionToken: async () => "provider-token",
    },
    "./scene-store": {
      chunkForScene: (project, scene) => ({ id: scene.chunkId || "A01", outputPath: "out.json" }),
      previousSceneContinuityReference: () => undefined,
      readProjectScenes: async (project) => project._scenes || [],
    },
    "./scene-media-output": {
      saveGeneratedSceneMedia: async () => ({ superseded: false }),
    },
    "./server-store": {
      makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
      now: () => "2026-12-06T09:00:00.000Z",
      readDataForUser: async () => structuredClone(storeData),
      updateDataForUser: async (_userId, updater) => updater(storeData),
    },
    "./scene-reference-assignments": {
      sceneReferenceLocationId: () => "",
    },
  });

  // Reset shared queue runtime before loading so activeJobs map is clean for this test.
  delete globalThis.__storyAiSceneMediaQueue;
  const queueMod = loadTs("app/lib/scene-media-queue.ts");
  const runtime = globalThis.__storyAiSceneMediaQueue;

  // 3a. Batch cancel of MaiVideo image & video jobs routes MaiVideo to cancelMaiVideoJob,
  // routes flow-image to cancelFlowJob, and skips muse-image
  remoteCancels.length = 0;
  flowCancels.length = 0;
  abortedSignals.length = 0;
  const ctrl1 = new AbortController();
  const ctrl2 = new AbortController();
  ctrl1.signal.addEventListener("abort", () => abortedSignals.push("mjob-img-1"));
  ctrl2.signal.addEventListener("abort", () => abortedSignals.push("mjob-vid-1"));
  runtime.activeJobs.set("mjob-img-1", { userId: "u1", promise: Promise.resolve(), controller: ctrl1 });
  runtime.activeJobs.set("mjob-vid-1", { userId: "u1", promise: Promise.resolve(), controller: ctrl2 });

  storeData = {
    projects: [
      {
        slug: "proj-1",
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        sceneMediaJobs: [
          {
            id: "mjob-img-1",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "image",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:00.000Z",
            updatedAt: "2026-12-06T09:00:00.000Z",
            provider: "maivideo-image",
            maiVideoJobId: "piximg_1",
          },
          {
            id: "mjob-img-flow",
            sceneId: "S002",
            chunkId: "A01",
            sceneIndex: 1,
            kind: "image",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:01.000Z",
            updatedAt: "2026-12-06T09:00:01.000Z",
            provider: "flow-image",
            maiVideoJobId: "flowimg_1",
          },
          {
            id: "mjob-img-muse",
            sceneId: "S003",
            chunkId: "A01",
            sceneIndex: 2,
            kind: "image",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:02.000Z",
            updatedAt: "2026-12-06T09:00:02.000Z",
            provider: "maivideo-image",
            maiVideoJobId: "museimg_1",
            mediaGeneration: { imageModel: "muse-image" },
          },
          {
            id: "mjob-vid-1",
            sceneId: "S004",
            chunkId: "A01",
            sceneIndex: 3,
            kind: "video",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:03.000Z",
            updatedAt: "2026-12-06T09:00:03.000Z",
            provider: "maivideo-video",
            maiVideoJobId: "pixvideo_1",
          },
        ],
      },
    ],
    activities: [],
  };

  const imgRes = await queueMod.cancelSceneMediaJobs("u1", "proj-1", { kind: "image" });
  assert.equal(imgRes.cancelledJobs.length, 3);
  assert.equal(imgRes.remoteCancelledCount, 2);
  assert.equal(imgRes.remoteFailedCount, 0);
  assert.deepEqual(remoteCancels, [{ kind: "image", jobId: "piximg_1", userId: "u1" }]);
  assert.deepEqual(flowCancels, [{ jobId: "flowimg_1", userId: "u1" }]);
  assert.deepEqual(abortedSignals, ["mjob-img-1"]);

  remoteCancels.length = 0;
  const vidRes = await queueMod.cancelSceneMediaJobs("u1", "proj-1", { kind: "video" });
  assert.equal(vidRes.cancelledJobs.length, 1);
  assert.equal(vidRes.remoteCancelledCount, 1);
  assert.deepEqual(remoteCancels, [{ kind: "video", jobId: "pixvideo_1", userId: "u1" }]);
  assert.deepEqual(abortedSignals, ["mjob-img-1", "mjob-vid-1"]);

  // 3a-2. Nov AI: queued job is cancelled remotely, a job already processing (409) is reported separately, not as a failure.
  const novAiJob = (id, sceneId, index, remoteId) => ({
    id, sceneId, chunkId: "A01", sceneIndex: index, kind: "video", status: "running", attempt: 1, maxAttempts: 3,
    createdAt: `2026-12-06T09:10:0${index}.000Z`, updatedAt: `2026-12-06T09:10:0${index}.000Z`, provider: "novai", maiVideoJobId: remoteId,
  });
  storeData = {
    projects: [{ slug: "proj-1", mediaGeneration: {}, sceneMediaJobs: [novAiJob("nov-job-1", "S010", 1, "gen_queued"), novAiJob("nov-job-2", "S011", 2, "gen_running")] }],
    activities: [],
  };
  novAiCancels.length = 0;
  const novRes = await queueMod.cancelSceneMediaJobs("u1", "proj-1", { kind: "video" });
  assert.equal(novRes.cancelledJobs.length, 2);
  assert.equal(novRes.remoteCancelledCount, 1);
  assert.equal(novRes.remoteAlreadyRunningCount, 1);
  assert.equal(novRes.remoteFailedCount, 0);
  assert.deepEqual(novAiCancels.map((item) => item.jobId).sort(), ["gen_queued", "gen_running"]);

  runtime.activeJobs.clear();

  // 3b. Race condition: job cancelled before checkpointProviderJobId saves job_id, and
  // normal checkpoint for provider === "maivideo" does NOT pollute seedanceTaskId/stage.
  remoteCancels.length = 0;
  storeData = {
    projects: [
      {
        slug: "proj-race",
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        _scenes: [{ id: "S001", sceneIndex: 0, chunkId: "A01", image_prompt: "test" }],
        sceneMediaJobs: [
          {
            id: "mjob-race",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "image",
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:00.000Z",
            updatedAt: "2026-12-06T09:00:00.000Z",
            provider: "maivideo-image",
          },
        ],
      },
    ],
    activities: [],
  };

  mockGenerateImageImpl = async (input) => {
    assert.ok(input.signal, "generateMaiVideoImageForScene must receive AbortSignal");
    // Simulate checkpointing on a normal running job first? Let's cancel right before onMaiVideoJobCreated runs:
    storeData.projects[0].sceneMediaJobs[0].status = "cancelled";
    await input.onMaiVideoJobCreated("piximg_race_cb");
    return { kind: "image", provider: "maivideo-image", status: "ready" };
  };

  queueMod.startSceneMediaQueue("u1", "proj-race");
  // Wait for queue pump to run claimNextJobs + runJob
  for (let i = 0; i < 40; i++) {
    if (remoteCancels.length > 0 && runtime.activeJobs.size === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const racedJob = storeData.projects[0].sceneMediaJobs[0];
  assert.equal(racedJob.status, "cancelled", "Job status must remain cancelled, not failed");
  assert.equal(racedJob.maiVideoJobId, "piximg_race_cb");
  assert.equal(racedJob.seedanceTaskId, undefined);
  assert.equal(racedJob.stage, undefined);
  assert.deepEqual(remoteCancels, [{ kind: "image", jobId: "piximg_race_cb", userId: "u1" }]);

  // 3c. Verify normal checkpoint for provider === "maivideo" does NOT set seedanceTaskId/stage
  remoteCancels.length = 0;
  storeData = {
    projects: [
      {
        slug: "proj-normal",
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        _scenes: [{ id: "S001", sceneIndex: 0, chunkId: "A01", image_prompt: "test" }],
        sceneMediaJobs: [
          {
            id: "mjob-normal",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "image",
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:00.000Z",
            updatedAt: "2026-12-06T09:00:00.000Z",
            provider: "maivideo-image",
          },
        ],
      },
    ],
    activities: [],
  };
  mockGenerateImageImpl = async (input) => {
    await input.onMaiVideoJobCreated("piximg_normal_1");
    const saved = storeData.projects[0].sceneMediaJobs[0];
    assert.equal(saved.maiVideoJobId, "piximg_normal_1");
    assert.equal(saved.seedanceTaskId, undefined);
    assert.equal(saved.stage, undefined);
    return { kind: "image", provider: "maivideo-image", status: "ready" };
  };
  queueMod.startSceneMediaQueue("u1", "proj-normal");
  for (let i = 0; i < 40; i++) {
    if (storeData.projects[0].sceneMediaJobs[0].status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  assert.equal(storeData.projects[0].sceneMediaJobs[0].status, "completed");

  console.log("OK: cancelSceneMediaJobs remote cancel, provider filtering, race condition, and checkpoint hygiene");
}

(async () => {
  await runMediaProviderTests();
  await runSceneMediaQueueTests();
  console.log("Passed: all MaiVideo cancel job tests.");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
