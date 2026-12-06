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

async function runFlowMediaProviderTests() {
  let seedanceKey = "sd_live_flow_key";
  let seedanceKeyError = null;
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
      getSeedanceApiKey: async () => {
        if (seedanceKeyError) throw seedanceKeyError;
        return seedanceKey;
      },
      getSeedanceApiSessionToken: async () => "test-session-token",
    },
    "./maivideo-api-keys": {
      getMaiVideoApiKey: async () => "sk_unused",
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
    // 1. cancelFlowJob sends DELETE /v1/flow/jobs/{id} with Bearer key
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      fetchCalls.push({ url: target, method: init.method || "GET", headers: init.headers || {} });
      if (target.endsWith("/v1/flow/jobs/flowjob_ok")) {
        assert.equal(init.method, "DELETE");
        assert.equal(init.headers.Authorization, "Bearer sd_live_flow_key");
        return new Response(JSON.stringify({
          ok: true,
          id: "flowjob_ok",
          status: "cancelled",
          deleted: true,
          provider_deleted: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/v1/flow/jobs/flowjob_404")) {
        return new Response(JSON.stringify({ detail: "Flow task not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const okRes = await provider.cancelFlowJob({ jobId: "flowjob_ok", userId: "u1" });
    assert.deepEqual(okRes, { cancelled: true, providerDeleted: true, status: "cancelled", statusCode: 200 });

    const notFoundRes = await provider.cancelFlowJob({ jobId: "flowjob_404", userId: "u1" });
    assert.equal(notFoundRes.cancelled, false);
    assert.equal(notFoundRes.statusCode, 404);
    assert.match(notFoundRes.error, /Flow task not found/);

    const emptyRes = await provider.cancelFlowJob({ jobId: "  ", userId: "u1" });
    assert.deepEqual(emptyRes, { cancelled: false, skipped: true });

    seedanceKey = "";
    const noKeyRes = await provider.cancelFlowJob({ jobId: "flowjob_ok", userId: "u1" });
    assert.deepEqual(noKeyRes, { cancelled: false, skipped: true, error: "SEEDANCE_API_KEY_REQUIRED" });
    seedanceKey = "sd_live_flow_key";

    seedanceKeyError = new Error("SEEDANCE_KEY_READ_FAILED");
    const errKeyRes = await provider.cancelFlowJob({ jobId: "flowjob_ok", userId: "u1" });
    assert.deepEqual(errKeyRes, { cancelled: false, error: "SEEDANCE_KEY_READ_FAILED" });
    seedanceKeyError = null;

    // 2. Mid-POST abort during Flow video creation waits for task id and deletes remotely
    const videoRaceController = new AbortController();
    const videoRaceCalls = [];
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      videoRaceCalls.push({ url: target, method: init.method || "GET" });
      if (target.endsWith("/v1/flow/videos/generations") && init.method === "POST") {
        videoRaceController.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(init.signal?.aborted, false, "grace signal keeps Flow video POST alive briefly");
        return new Response(JSON.stringify({
          id: "flowvid_race_1",
          status: "queued",
        }), { status: 202, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/v1/flow/jobs/flowvid_race_1") && init.method === "DELETE") {
        return new Response(JSON.stringify({
          ok: true,
          id: "flowvid_race_1",
          status: "cancelled",
          deleted: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    await assert.rejects(
      () => provider.generateMaiVideoVideoForScene({
        projectSlug: "flow-proj",
        chunkId: "A01",
        scene: { id: "S001", sceneNumber: 1, video_prompt: "A drone pan across misty hills" },
        sceneIndex: 0,
        mediaGeneration: {
          videoProvider: "flow",
          videoModel: "flow-omni-1.2-flash",
          videoDurationMode: "fixed",
          videoDurationSec: 8,
          videoUseSceneImageReference: false,
        },
        userId: "u1",
        signal: videoRaceController.signal,
      }),
      /SCENE_MEDIA_JOB_CANCELLED/,
    );
    assert.ok(
      videoRaceCalls.some((c) => c.url.endsWith("/v1/flow/jobs/flowvid_race_1") && c.method === "DELETE"),
      "Expected remote DELETE /v1/flow/jobs/flowvid_race_1 after mid-POST abort",
    );

    // 3. Mid-POST abort during Flow image creation waits for task id and deletes remotely
    const imageRaceController = new AbortController();
    const imageRaceCalls = [];
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      imageRaceCalls.push({ url: target, method: init.method || "GET" });
      if (target.endsWith("/v1/flow/images/generations") && init.method === "POST") {
        imageRaceController.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(init.signal?.aborted, false, "grace signal keeps Flow image POST alive briefly");
        return new Response(JSON.stringify({
          id: "flowimg_race_1",
          status: "queued",
        }), { status: 202, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/v1/flow/jobs/flowimg_race_1") && init.method === "DELETE") {
        return new Response(JSON.stringify({
          ok: true,
          id: "flowimg_race_1",
          status: "cancelled",
          deleted: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    await assert.rejects(
      () => provider.generateMaiVideoImageForScene({
        projectSlug: "flow-proj",
        chunkId: "A01",
        scene: { id: "S002", sceneNumber: 2, image_prompt: "Sunlit botanical conservatory" },
        mediaGeneration: { imageModel: "flow-nano-banana-2-1" },
        userId: "u1",
        signal: imageRaceController.signal,
      }),
      /SCENE_MEDIA_JOB_CANCELLED/,
    );
    assert.ok(
      imageRaceCalls.some((c) => c.url.endsWith("/v1/flow/jobs/flowimg_race_1") && c.method === "DELETE"),
      "Expected remote DELETE /v1/flow/jobs/flowimg_race_1 after mid-POST abort",
    );
  } finally {
    global.fetch = originalFetch;
  }
  console.log("OK: cancelFlowJob and Flow mid-POST cancel race");
}

async function runFlowQueueTests() {
  const flowCancels = [];
  const maiCancels = [];
  let storeData = {
    projects: [],
    activities: [],
  };

  let mockVideoImpl = async () => ({ kind: "video", provider: "flow", status: "ready" });

  const loadTs = createTsLoader({
    "./location-reference-generation": { ensureLocationReference: async () => {} },
    "./provider-submission-checkpoint": {
      withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
      canSafelyResumeUnsubmittedJob: () => false,
    },
    "./media-provider": {
      cancelFlowJob: async (input) => {
        flowCancels.push(input);
        if (input.jobId === "flow_fail") {
          return { cancelled: false, statusCode: 500, error: "Gateway error" };
        }
        return { cancelled: true, providerDeleted: true, status: "cancelled", statusCode: 200 };
      },
      cancelMaiVideoJob: async (input) => {
        maiCancels.push(input);
        return { cancelled: true, providerDeleted: true, status: "canceled", statusCode: 200 };
      },
      generateMaiVideoImageForScene: async () => {
        throw new Error("Unexpected image call");
      },
      generateMaiVideoVideoForScene: async (input) => mockVideoImpl(input),
      isSeedancePendingStatusMessage: () => false,
      MediaProviderJobPendingError: class MediaProviderJobPendingError extends Error {},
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
      chunkForScene: (_project, scene) => ({ id: scene.chunkId || "A01", outputPath: "out.json" }),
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

  delete globalThis.__storyAiSceneMediaQueue;
  const queueMod = loadTs("app/lib/scene-media-queue.ts");
  const runtime = globalThis.__storyAiSceneMediaQueue;

  storeData = {
    projects: [
      {
        slug: "flow-batch",
        mediaGeneration: { videoProvider: "flow", imageModel: "flow-nano-banana-2-1" },
        sceneMediaJobs: [
          {
            id: "j-flow-vid",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "video",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:00.000Z",
            updatedAt: "2026-12-06T09:00:00.000Z",
            provider: "flow",
            maiVideoJobId: "flow_vid_1",
          },
          {
            id: "j-flow-img",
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
            maiVideoJobId: "flow_img_1",
          },
          {
            id: "j-flow-fail",
            sceneId: "S003",
            chunkId: "A01",
            sceneIndex: 2,
            kind: "video",
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:02.000Z",
            updatedAt: "2026-12-06T09:00:02.000Z",
            provider: "flow",
            maiVideoJobId: "flow_fail",
          },
          {
            id: "j-seedance-skip",
            sceneId: "S004",
            chunkId: "A01",
            sceneIndex: 3,
            kind: "video",
            status: "running",
            attempt: 1,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:03.000Z",
            updatedAt: "2026-12-06T09:00:03.000Z",
            provider: "seedance",
            seedanceTaskId: "sd_123",
          },
        ],
      },
    ],
    activities: [],
  };

  const res = await queueMod.cancelSceneMediaJobs("u1", "flow-batch");
  assert.equal(res.cancelledJobs.length, 4);
  assert.equal(res.remoteCancelledCount, 2);
  assert.equal(res.remoteFailedCount, 1);
  assert.deepEqual(maiCancels, []);
  assert.deepEqual(flowCancels, [
    { jobId: "flow_vid_1", userId: "u1" },
    { jobId: "flow_img_1", userId: "u1" },
    { jobId: "flow_fail", userId: "u1" },
  ]);

  // Race: video cancelled just before onSeedanceTaskCreated saves Flow task id
  flowCancels.length = 0;
  runtime.activeJobs.clear();
  storeData = {
    projects: [
      {
        slug: "flow-race",
        mediaGeneration: { videoProvider: "flow" },
        _scenes: [{ id: "S001", sceneIndex: 0, chunkId: "A01", video_prompt: "flow video" }],
        sceneMediaJobs: [
          {
            id: "j-flow-race",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "video",
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-06T09:00:00.000Z",
            updatedAt: "2026-12-06T09:00:00.000Z",
            provider: "flow",
          },
        ],
      },
    ],
    activities: [],
  };
  mockVideoImpl = async (input) => {
    storeData.projects[0].sceneMediaJobs[0].status = "cancelled";
    await input.onSeedanceTaskCreated("flow_vid_race_cb", "2026-12-06T09:00:05.000Z");
    return { kind: "video", provider: "flow", status: "ready" };
  };
  queueMod.startSceneMediaQueue("u1", "flow-race");
  for (let i = 0; i < 40; i++) {
    if (flowCancels.length > 0 && runtime.activeJobs.size === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const racedJob = storeData.projects[0].sceneMediaJobs[0];
  assert.equal(racedJob.status, "cancelled");
  assert.equal(racedJob.maiVideoJobId, "flow_vid_race_cb");
  assert.deepEqual(flowCancels, [{ jobId: "flow_vid_race_cb", userId: "u1" }]);

  console.log("OK: cancelSceneMediaJobs Flow video/image remote cancel and checkpoint race");
}

(async () => {
  await runFlowMediaProviderTests();
  await runFlowQueueTests();
  console.log("Passed: all Flow cancel job tests.");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
