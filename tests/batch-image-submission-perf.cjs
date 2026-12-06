const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const sharp = require("sharp");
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

async function runGatewayCompressionCacheTest() {
  const loadTs = createTsLoader();
  const gateway = loadTs("app/lib/gateway-reference-images.ts");

  const pngBuffer = await sharp({
    create: { width: 1200, height: 800, channels: 4, background: { r: 60, g: 120, b: 190, alpha: 1 } },
  }).png().toBuffer();
  const dataUrl = `data:image/png;base64,${pngBuffer.toString("base64")}`;

  const batches = await Promise.all(
    Array.from({ length: 20 }, () => gateway.prepareGatewayReferenceImageDataUrls([dataUrl], "MaiVideo")),
  );
  assert.equal(batches.length, 20);
  const first = batches[0][0];
  assert.ok(first.startsWith("data:image/jpeg;base64,"));
  for (const result of batches) {
    assert.equal(result.length, 1);
    assert.equal(result[0], first);
  }

  const invalidDataUrl = `data:image/png;base64,${Buffer.from("not-a-valid-png-image").toString("base64")}`;
  const [maiErr, flowErr] = await Promise.all([
    gateway.prepareGatewayReferenceImageDataUrls([invalidDataUrl], "MaiVideo").catch((err) => err),
    gateway.prepareGatewayReferenceImageDataUrls(["https://example.com/ok.png", invalidDataUrl], "Flow").catch((err) => err),
  ]);
  assert.ok(maiErr instanceof Error);
  assert.ok(flowErr instanceof Error);
  assert.match(maiErr.message, /^MaiVideo: ảnh tham chiếu 1 không thể đọc/);
  assert.match(flowErr.message, /^Flow: ảnh tham chiếu 2 không thể đọc/);

  console.log("OK: gateway reference compression single-flight & LRU cache");
}

async function runServerStoreCoalescingTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-coalesce-test-"));
  const prevDataDir = process.env.STORYAI_DATA_DIR;
  process.env.STORYAI_DATA_DIR = tempDir;
  let renameCount = 0;

  try {
    const wrappedFsp = {
      ...fsp,
      rename: async (from, to) => {
        renameCount += 1;
        return fsp.rename(from, to);
      },
    };
    const loadTs = createTsLoader({
      "node:fs/promises": wrappedFsp,
      "next/headers": { headers: async () => new Headers({ "x-storyai-user-id": "user-1" }) },
    });
    const store = loadTs("app/lib/server-store.ts");

    await store.updateDataForUser("user-1", (data) => {
      data.projects.push({
        id: "p1",
        slug: "proj-coalesce",
        title: "Coalesce Test",
        sourceText: "test",
        durationMinutes: 1,
        sceneDurationSec: 15,
        chunkSize: 1,
        aspectRatio: "16:9",
        style: "cinematic",
        presetId: "ai-drama",
        status: "ready",
        chunks: [],
        createdAt: "2026-12-06T00:00:00.000Z",
        updatedAt: "2026-12-06T00:00:00.000Z",
      });
    });

    renameCount = 0;
    const orderLog = [];
    const tasks = [];
    for (let i = 0; i < 15; i += 1) {
      tasks.push(
        store.updateDataForUser("user-1", (data) => {
          orderLog.push(`c-${i}`);
          data.activities.unshift({
            id: `act-${i}`,
            projectSlug: "proj-coalesce",
            kind: "chunk",
            title: `item-${i}`,
            detail: "",
            status: "info",
            createdAt: "2026-12-06T00:00:00.000Z",
          });
          return i;
        }, { coalesce: true }),
      );
    }
    tasks.push(
      store.updateDataForUser("user-1", (data) => {
        orderLog.push("barrier");
        data.projects[0].title = "After Barrier";
        return "barrier";
      }),
    );
    for (let i = 15; i < 30; i += 1) {
      tasks.push(
        store.updateDataForUser("user-1", (data) => {
          orderLog.push(`c-${i}`);
          data.activities.unshift({
            id: `act-${i}`,
            projectSlug: "proj-coalesce",
            kind: "chunk",
            title: `item-${i}`,
            detail: "",
            status: "info",
            createdAt: "2026-12-06T00:00:00.000Z",
          });
          return i;
        }, { coalesce: true }),
      );
    }

    const results = await Promise.all(tasks);
    assert.equal(results[15], "barrier");
    assert.equal(orderLog.indexOf("barrier"), 15, "non-coalesced mutation must preserve strict FIFO barrier order");
    assert.ok(renameCount < 10, `expected far fewer than 31 disk writes, got ${renameCount}`);

    const saved = await store.readDataForUser("user-1");
    assert.equal(saved.projects[0].title, "After Barrier");
    assert.equal(saved.activities.length, 30);
    for (let i = 0; i < 30; i += 1) {
      assert.ok(saved.activities.some((a) => a.id === `act-${i}`), `missing activity act-${i}`);
    }
    console.log(`OK: server-store group-commit coalescing (31 mutations -> ${renameCount} disk writes)`);
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function runUnlimitedSubmissionTest() {
  const prevPollInterval = process.env.MAIVIDEO_POLL_INTERVAL_MS;
  process.env.MAIVIDEO_POLL_INTERVAL_MS = "10";

  const tinyPng = await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 20, g: 40, b: 80, alpha: 1 } },
  }).png().toBuffer();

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
    "./maivideo-api-keys": { getMaiVideoApiKey: async () => "sk_live_test_key" },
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
  let inFlightPosts = 0;
  let maxInFlightPosts = 0;
  let totalPosts = 0;
  let jobCounter = 0;
  let releasePosts;
  const allPostsArrived = new Promise((resolve) => {
    releasePosts = resolve;
  });
  const tmpSlug = `tmp-unlim-test-${Date.now()}`;

  try {
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/api/v1/image-generation/models")) {
        return new Response(JSON.stringify({ models: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/image-generation") && init.method === "POST") {
        totalPosts += 1;
        inFlightPosts += 1;
        maxInFlightPosts = Math.max(maxInFlightPosts, inFlightPosts);
        const id = `piximg_unlim_${++jobCounter}`;
        if (inFlightPosts === 15) releasePosts();
        await allPostsArrived;
        inFlightPosts -= 1;
        return new Response(JSON.stringify({
          success: true,
          job_id: id,
          status: "queued",
          job: { id, status: "queued" },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      const parsed = new URL(target);
      if (parsed.pathname === "/api/v1/image-generation/status") {
        const ids = parsed.searchParams.getAll("job_ids");
        return new Response(JSON.stringify({
          success: true,
          jobs: ids.map((id) => ({
            success: true,
            job_id: id,
            status: "completed",
            images: [{ file_url: `https://maivideo.top/static/exports/${id}.png` }],
            job: { id, status: "completed" },
          })),
          missing_job_ids: [],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.includes("/api/v1/image-generation/piximg_unlim_")) {
        const id = target.split("/").pop();
        return new Response(JSON.stringify({
          success: true,
          status: "completed",
          images: [{ file_url: `https://maivideo.top/static/exports/${id}.png` }],
          job: { id, status: "completed" },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.startsWith("https://maivideo.top/static/exports/")) {
        return new Response(Buffer.concat([tinyPng, Buffer.alloc(2048)]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const abortedController = new AbortController();
    abortedController.abort(new Error("ALREADY_ABORTED"));

    const runPromises = [
      ...Array.from({ length: 15 }, (_, index) => provider.generateMaiVideoImageForScene({
        projectSlug: tmpSlug,
        chunkId: "A01",
        scene: { id: `S${String(index + 1).padStart(3, "0")}`, sceneNumber: index + 1, image_prompt: `Scene ${index + 1}` },
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        userId: "u1",
      })),
      provider.generateMaiVideoImageForScene({
        projectSlug: tmpSlug,
        chunkId: "A01",
        scene: { id: "S016", sceneNumber: 16, image_prompt: "Aborted scene" },
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        userId: "u1",
        signal: abortedController.signal,
      }),
    ];

    const settled = await Promise.allSettled(runPromises);
    for (let i = 0; i < 15; i += 1) {
      assert.equal(settled[i].status, "fulfilled", `job ${i} should succeed`);
    }
    assert.equal(settled[15].status, "rejected");
    assert.match(settled[15].reason.message, /ALREADY_ABORTED/);
    assert.equal(maxInFlightPosts, 15, `expected all 15 POSTs in flight simultaneously, saw ${maxInFlightPosts}`);
    assert.equal(totalPosts, 15, "aborted job must never send POST");
    console.log("OK: MaiVideo submission runs all 15 POSTs concurrently without artificial cap");
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(path.join(process.cwd(), "data", "media", tmpSlug), { recursive: true, force: true });
    if (prevPollInterval === undefined) delete process.env.MAIVIDEO_POLL_INTERVAL_MS;
    else process.env.MAIVIDEO_POLL_INTERVAL_MS = prevPollInterval;
  }
}

async function runQueueBatchSharingTest() {
  let readProjectScenesCalls = 0;
  let ensureLocationCalls = 0;
  const coalesceFlags = [];

  const totalScenes = 120;
  const storeData = {
    projects: [
      {
        slug: "proj-batch-share",
        presetId: "ai-drama",
        mediaGeneration: { imageModel: "gemini-nano-banana-2.1" },
        locations: [
          {
            id: "loc-1",
            name: "Courtyard",
            description: "Brick courtyard",
            referenceImagePath: "data/media/proj-batch-share/locations/loc-1.png",
            createdAt: "2026-12-06T00:00:00.000Z",
            updatedAt: "2026-12-06T00:00:00.000Z",
          },
        ],
        sceneMediaJobs: Array.from({ length: totalScenes }, (_, i) => ({
          id: `mjob-${i}`,
          sceneId: `S${String(i + 1).padStart(3, "0")}`,
          chunkId: "A01",
          sceneIndex: i,
          kind: "image",
          status: "queued",
          attempt: 0,
          maxAttempts: 3,
          createdAt: `2026-12-06T09:00:${String(i % 60).padStart(2, "0")}.000Z`,
          updatedAt: `2026-12-06T09:00:${String(i % 60).padStart(2, "0")}.000Z`,
          provider: "maivideo-image",
        })),
      },
    ],
    activities: [],
  };

  let perJobDelayMs = 0;
  const loadTs = createTsLoader({
    "./location-reference-generation": {
      ensureLocationReference: async () => {
        ensureLocationCalls += 1;
      },
    },
    "./provider-submission-checkpoint": {
      withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
      canSafelyResumeUnsubmittedJob: () => false,
    },
    "./media-provider": {
      cancelMaiVideoJob: async () => ({ cancelled: true }),
      generateMaiVideoImageForScene: async ({ scene, onMaiVideoJobCreated }) => {
        if (perJobDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, perJobDelayMs));
        await onMaiVideoJobCreated(`piximg_${scene.id}`);
        return { kind: "image", provider: "maivideo-image", status: "ready", localPath: `data/media/p/${scene.id}.png` };
      },
      generateMaiVideoVideoForScene: async () => {
        throw new Error("unexpected video call");
      },
      isSeedancePendingStatusMessage: () => false,
      MediaProviderJobPendingError: class MediaProviderJobPendingError extends Error {},
      SeedanceGenerationError: class SeedanceGenerationError extends Error {},
    },
    "./higgsfield-session-store": { deleteHiggsfieldSessionToken: async () => {}, getHiggsfieldSessionToken: async () => "" },
    "./provider-session-store": { deleteProviderSessionToken: async () => {}, getProviderSessionToken: async () => "" },
    "./scene-store": {
      chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
      previousSceneContinuityReference: () => undefined,
      readProjectScenes: async () => {
        readProjectScenesCalls += 1;
        return Array.from({ length: totalScenes }, (_, i) => ({
          id: `S${String(i + 1).padStart(3, "0")}`,
          sceneIndex: i,
          chunkId: "A01",
          locationId: "loc-1",
          image_prompt: `Prompt ${i + 1}`,
        }));
      },
    },
    "./scene-media-output": { saveGeneratedSceneMedia: async () => ({ superseded: false }) },
    "./server-store": {
      makeActivity: (activity) => ({ id: "act", createdAt: "2026-12-06T09:00:00.000Z", ...activity }),
      now: () => "2026-12-06T09:00:00.000Z",
      readDataForUser: async () => structuredClone(storeData),
      updateDataForUser: async (_userId, updater, options) => {
        coalesceFlags.push(Boolean(options && options.coalesce));
        return updater(storeData);
      },
    },
    "./scene-reference-assignments": { sceneReferenceLocationId: (scene) => scene.locationId || "" },
  });

  delete globalThis.__storyAiSceneMediaQueue;
  const prevSceneMediaConcurrency = process.env.STORYAI_SCENE_MEDIA_CONCURRENCY;
  delete process.env.STORYAI_SCENE_MEDIA_CONCURRENCY;
  const queueMod = loadTs("app/lib/scene-media-queue.ts");
  queueMod.startSceneMediaQueue("u1", "proj-batch-share");

  for (let i = 0; i < 80; i += 1) {
    if (storeData.projects[0].sceneMediaJobs.every((job) => job.status === "completed")) break;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }

  assert.equal(storeData.projects[0].sceneMediaJobs.every((job) => job.status === "completed"), true, "all 120 jobs must complete without 100-job cap");
  assert.equal(readProjectScenesCalls, 1, `expected 1 shared readProjectScenes call per 120-job batch, got ${readProjectScenesCalls}`);
  assert.equal(ensureLocationCalls, 0, `expected 0 ensureLocationReference calls when image already exists, got ${ensureLocationCalls}`);
  assert.ok(coalesceFlags.includes(true), "expected updateJob/checkpointProviderJobId to pass coalesce: true");

  // Also verify that when STORYAI_SCENE_MEDIA_CONCURRENCY is explicitly set (e.g. 2),
  // projects with remaining queued jobs are NOT evicted from queueRuntime.queues and all complete.
  process.env.STORYAI_SCENE_MEDIA_CONCURRENCY = "2";
  perJobDelayMs = 15;
  try {
    storeData.projects[0].sceneMediaJobs = Array.from({ length: 5 }, (_, i) => ({
      id: `mjob-cap-${i}`,
      sceneId: `S${String(i + 1).padStart(3, "0")}`,
      chunkId: "A01",
      sceneIndex: i,
      kind: "image",
      status: "queued",
      attempt: 0,
      maxAttempts: 3,
      createdAt: `2026-12-06T09:01:0${i}.000Z`,
      updatedAt: `2026-12-06T09:01:0${i}.000Z`,
      provider: "maivideo-image",
    }));
    queueMod.startSceneMediaQueue("u1", "proj-batch-share");
    for (let i = 0; i < 80; i += 1) {
      if (storeData.projects[0].sceneMediaJobs.every((job) => job.status === "completed")) break;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.equal(storeData.projects[0].sceneMediaJobs.every((job) => job.status === "completed"), true, "all 5 capped jobs must complete without queue eviction");
  } finally {
    if (prevSceneMediaConcurrency === undefined) delete process.env.STORYAI_SCENE_MEDIA_CONCURRENCY;
    else process.env.STORYAI_SCENE_MEDIA_CONCURRENCY = prevSceneMediaConcurrency;
  }

  console.log("OK: scene-media-queue runs 120+ jobs without cap, preserves capped queues, shares batch reads, and coalesces checkpoints");
}

(async () => {
  await runGatewayCompressionCacheTest();
  await runServerStoreCoalescingTest();
  await runUnlimitedSubmissionTest();
  await runQueueBatchSharingTest();
  console.log("Passed: all batch image submission performance & correctness tests.");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
