const assert = require("node:assert/strict");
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

function makeTimeoutDomException() {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

function makeFakeMp4Buffer(label = "ok") {
  const buf = Buffer.alloc(40 * 1024, 1);
  Buffer.from(`mp4:${label}`).copy(buf, 0);
  return buf;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-dl-timeout-"));
  const originalFetch = global.fetch;
  const savedEnv = {
    STORYAI_VIDEO_DOWNLOAD_TIMEOUT_MS: process.env.STORYAI_VIDEO_DOWNLOAD_TIMEOUT_MS,
    STORYAI_MEDIA_DOWNLOAD_ATTEMPTS: process.env.STORYAI_MEDIA_DOWNLOAD_ATTEMPTS,
    STORYAI_MEDIA_DOWNLOAD_RETRY_DELAY_MS: process.env.STORYAI_MEDIA_DOWNLOAD_RETRY_DELAY_MS,
    STORYAI_MEDIA_DOWNLOAD_CONCURRENCY: process.env.STORYAI_MEDIA_DOWNLOAD_CONCURRENCY,
    STORYAI_PENDING_JOB_RETRY_DELAY_MS: process.env.STORYAI_PENDING_JOB_RETRY_DELAY_MS,
    MAIVIDEO_POLL_INTERVAL_MS: process.env.MAIVIDEO_POLL_INTERVAL_MS,
    MAIVIDEO_VIDEO_POLL_INTERVAL_MS: process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS,
    HIGGSFIELD_VIDEO_POLL_INTERVAL_MS: process.env.HIGGSFIELD_VIDEO_POLL_INTERVAL_MS,
    MAXH3_API_KEY: process.env.MAXH3_API_KEY,
    MAXH3_VIDEO_CREATE_TIMEOUT_MS: process.env.MAXH3_VIDEO_CREATE_TIMEOUT_MS,
  };

  process.env.STORYAI_VIDEO_DOWNLOAD_TIMEOUT_MS = "150";
  process.env.STORYAI_MEDIA_DOWNLOAD_ATTEMPTS = "3";
  process.env.STORYAI_MEDIA_DOWNLOAD_RETRY_DELAY_MS = "10";
  process.env.STORYAI_MEDIA_DOWNLOAD_CONCURRENCY = "6";
  process.env.STORYAI_PENDING_JOB_RETRY_DELAY_MS = "25";
  process.env.MAIVIDEO_POLL_INTERVAL_MS = "10";
  process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS = "10";
  process.env.HIGGSFIELD_VIDEO_POLL_INTERVAL_MS = "10";
  process.env.MAXH3_API_KEY = "maxh3_test_key";
  process.env.MAXH3_VIDEO_CREATE_TIMEOUT_MS = "150";

  try {
    const loadProvider = createTsLoader({
      "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
      "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
      "./provider-request-retry": { providerRequestWithRetry: async (_signal, fn) => fn() },
      "./seedance-accounts": {
        getSeedanceApiKey: async () => "test-seedance-key",
        getSeedanceApiSessionToken: async () => "test-session-token",
      },
      "./maivideo-api-keys": { getMaiVideoApiKey: async () => "sk_live_test_key" },
      "./maxh3-api-keys": {
        getMaxH3ApiKey: async () => "maxh3_test_key",
        getMaxH3ApiBaseUrl: () => "https://api.maxh3.test",
      },
      "./auth-server": { getCurrentUserId: async () => "test-user" },
      "./data-directory": { dataPath: (...parts) => path.join(tmpRoot, ...parts) },
      "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
      "./sales-video-storage": {
        saveSalesVideoProject: async () => {},
        salesVideoOwnerDirectory: () => tmpRoot,
      },
    });
    const provider = loadProvider("app/lib/media-provider.ts");

    const baseScene = {
      id: "S001",
      sceneIndex: 0,
      chunkId: "A01",
      start_sec: 0,
      end_sec: 10,
      duration_sec: 10,
      video_prompt: "Two cats walking along a sunny path.",
    };

    // 1. MaiVideo video generation: downloadAsset fails twice with TimeoutError (fetch + arrayBuffer), succeeds on attempt 3
    {
      let postCalls = 0;
      let downloadAttempts = 0;
      global.fetch = async (url, init) => {
        const target = String(url);
        if (target.endsWith("/api/v1/image-generation/models")) {
          return jsonResponse({ models: {} });
        }
        if (target.endsWith("/api/v1/video-generation/models")) {
          return jsonResponse({
            models: {
              v6: {
                label: "V6",
                qualities: ["720p", "1080p"],
                supported_durations: [5, 10, 15],
                timeout_seconds: 0,
              },
            },
          });
        }
        if (target.endsWith("/api/v1/video-generation") && init?.method === "POST") {
          postCalls += 1;
          return jsonResponse({ job: { id: "pixvid_retry_ok", status: "queued", timeout_seconds: 0 } });
        }
        if (target.includes("/api/v1/video-generation/pixvid_retry_ok")) {
          return jsonResponse({
            job: { id: "pixvid_retry_ok", status: "completed", timeout_seconds: 0 },
            videos: [{ url: "https://maivideo.top/files/retry-ok.mp4" }],
          });
        }
        if (target === "https://maivideo.top/files/retry-ok.mp4") {
          downloadAttempts += 1;
          if (downloadAttempts === 1) {
            throw makeTimeoutDomException();
          }
          if (downloadAttempts === 2) {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ "content-type": "video/mp4" }),
              arrayBuffer: async () => {
                throw makeTimeoutDomException();
              },
            };
          }
          return new Response(makeFakeMp4Buffer("maivideo-ok"), {
            status: 200,
            headers: { "Content-Type": "video/mp4" },
          });
        }
        throw new Error(`Unexpected fetch in test 1: ${target}`);
      };

      const media = await provider.generateMaiVideoVideoForScene({
        projectSlug: "p-dl-retry",
        chunkId: "A01",
        scene: baseScene,
        presetId: "ai-drama",
        aspectRatio: "16:9",
        mediaGeneration: {
          videoProvider: "maivideo",
          videoModel: "v6",
          videoQuality: "720p",
          videoDurationSec: 10,
          videoUseSceneImageReference: false,
          videoUseCharacterReferences: false,
          videoUseLocationReferences: false,
        },
        userId: "u1",
      });
      assert.equal(postCalls, 1, "Should create video job exactly once");
      assert.equal(downloadAttempts, 3, "Should retry download until attempt 3");
      assert.equal(media.status, "ready");
      console.log("OK: Test 1 - MaiVideo video download retries TimeoutError on fetch & arrayBuffer");
    }

    // 2. MaiVideo video generation: all 3 download attempts timeout -> MediaProviderJobPendingError (same jobId, clean Vietnamese message)
    {
      let downloadAttempts = 0;
      global.fetch = async (url, init) => {
        const target = String(url);
        if (target.endsWith("/api/v1/video-generation") && init?.method === "POST") {
          return jsonResponse({ job: { id: "pixvid_dl_fail", status: "queued", timeout_seconds: 0 } });
        }
        if (target.includes("/api/v1/video-generation/pixvid_dl_fail")) {
          return jsonResponse({
            job: { id: "pixvid_dl_fail", status: "completed", timeout_seconds: 0 },
            videos: [{ url: "https://maivideo.top/files/always-timeout.mp4" }],
          });
        }
        if (target === "https://maivideo.top/files/always-timeout.mp4") {
          downloadAttempts += 1;
          throw makeTimeoutDomException();
        }
        throw new Error(`Unexpected fetch in test 2: ${target}`);
      };

      let caught;
      try {
        await provider.generateMaiVideoVideoForScene({
          projectSlug: "p-dl-fail",
          chunkId: "A01",
          scene: baseScene,
          presetId: "ai-drama",
          aspectRatio: "16:9",
          mediaGeneration: {
            videoProvider: "maivideo",
            videoModel: "v6",
            videoQuality: "720p",
            videoDurationSec: 10,
            videoUseSceneImageReference: false,
            videoUseCharacterReferences: false,
            videoUseLocationReferences: false,
          },
          userId: "u1",
        });
      } catch (err) {
        caught = err;
      }
      assert.equal(downloadAttempts, 3);
      assert.ok(caught instanceof provider.MediaProviderJobPendingError, `Expected MediaProviderJobPendingError, got ${caught}`);
      assert.equal(caught.provider, "maivideo");
      assert.equal(caught.providerJobId, "pixvid_dl_fail");
      assert.ok(!/aborted due to timeout/i.test(caught.message), `Message leaked raw DOMException: ${caught.message}`);
      console.log("OK: Test 2 - MaiVideo exhausted download timeout converts to MediaProviderJobPendingError");
    }

    // 3. Higgsfield POST create TimeoutError -> clean uncertainSubmissionError ("Higgsfield chưa xác nhận job ID...")
    {
      global.fetch = async (url) => {
        const target = String(url);
        if (target.endsWith("/api/higgsfield/video")) {
          throw makeTimeoutDomException();
        }
        throw new Error(`Unexpected fetch in test 3: ${target}`);
      };

      let caught;
      try {
        await provider.generateMaiVideoVideoForScene({
          projectSlug: "p-hf-create-timeout",
          chunkId: "A01",
          scene: baseScene,
          presetId: "ai-drama",
          aspectRatio: "16:9",
          mediaGeneration: {
            videoProvider: "higgsfield",
            videoModel: "higgsfield-seedance-2.0",
            videoQuality: "720p",
            videoDurationSec: 10,
            videoUseSceneImageReference: false,
            videoUseCharacterReferences: false,
            videoUseLocationReferences: false,
          },
          higgsfieldAuthToken: "hf-token",
          userId: "u1",
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof Error);
      assert.match(caught.message, /^Higgsfield chưa xác nhận job ID/);
      assert.ok(!/aborted due to timeout/i.test(caught.message));
      console.log("OK: Test 3 - Higgsfield create TimeoutError returns clean Vietnamese recovery warning");
    }

    // 4. Higgsfield download all 3 timeouts -> MediaProviderJobPendingError ("higgsfield", "hf_dl_1")
    {
      let downloadAttempts = 0;
      global.fetch = async (url) => {
        const target = String(url);
        if (target.endsWith("/api/higgsfield/video")) {
          return jsonResponse({ job_id: "hf_dl_1", status: "queued" });
        }
        if (target.includes("/api/higgsfield/jobs/hf_dl_1")) {
          return jsonResponse({ status: "completed", result: { video_url: "https://cdn.example.com/hf_dl_1.mp4" } });
        }
        if (target === "https://cdn.example.com/hf_dl_1.mp4") {
          downloadAttempts += 1;
          throw makeTimeoutDomException();
        }
        throw new Error(`Unexpected fetch in test 4: ${target}`);
      };

      let caught;
      try {
        await provider.generateMaiVideoVideoForScene({
          projectSlug: "p-hf-dl-fail",
          chunkId: "A01",
          scene: baseScene,
          presetId: "ai-drama",
          aspectRatio: "16:9",
          mediaGeneration: {
            videoProvider: "higgsfield",
            videoModel: "higgsfield-seedance-2.0",
            videoQuality: "720p",
            videoDurationSec: 10,
            videoUseSceneImageReference: false,
            videoUseCharacterReferences: false,
            videoUseLocationReferences: false,
          },
          higgsfieldAuthToken: "hf-token",
          userId: "u1",
        });
      } catch (err) {
        caught = err;
      }
      assert.equal(downloadAttempts, 3);
      assert.ok(caught instanceof provider.MediaProviderJobPendingError);
      assert.equal(caught.provider, "higgsfield");
      assert.equal(caught.providerJobId, "hf_dl_1");
      assert.ok(!/aborted due to timeout/i.test(caught.message));
      console.log("OK: Test 4 - Higgsfield exhausted download timeout converts to MediaProviderJobPendingError");
    }

    // 5. MaxH3 POST /v1/videos TimeoutError on all 4 attempts -> SeedanceGenerationError with clean message
    {
      let createAttempts = 0;
      global.fetch = async (url) => {
        const target = String(url);
        if (target.endsWith("/v1/videos")) {
          createAttempts += 1;
          throw makeTimeoutDomException();
        }
        throw new Error(`Unexpected fetch in test 5: ${target}`);
      };

      let caught;
      try {
        await provider.generateMaiVideoVideoForScene({
          projectSlug: "p-maxh3-create-timeout",
          chunkId: "A01",
          scene: baseScene,
          presetId: "ai-drama",
          aspectRatio: "16:9",
          mediaGeneration: {
            videoProvider: "maxh3",
            videoModel: "minimax-h3-max",
            videoQuality: "720p",
            videoDurationSec: 10,
            videoUseSceneImageReference: false,
            videoUseCharacterReferences: false,
            videoUseLocationReferences: false,
          },
          userId: "u1",
        });
      } catch (err) {
        caught = err;
      }
      assert.equal(createAttempts, 4);
      assert.ok(caught instanceof provider.SeedanceGenerationError);
      assert.match(caught.detail, /^MaxH3 chưa xác nhận job ID/);
      assert.ok(!/aborted due to timeout/i.test(caught.message));
      console.log("OK: Test 5 - MaxH3 create TimeoutError returns clean Vietnamese recovery warning");
    }

    // 6. Download concurrency cap: 12 concurrent video downloads stay <= 6 simultaneous fetch calls
    {
      let activeDownloads = 0;
      let maxConcurrentDownloads = 0;
      let nextConcId = 0;
      global.fetch = async (url, init) => {
        const target = String(url);
        if (target.endsWith("/api/v1/video-generation") && init?.method === "POST") {
          const id = `job_conc_${++nextConcId}`;
          return jsonResponse({ job: { id, status: "queued", timeout_seconds: 0 } });
        }
        if (target.includes("/api/v1/video-generation/status")) {
          const ids = new URL(target).searchParams.getAll("job_ids").flatMap((v) => v.split(",")).filter(Boolean);
          return jsonResponse({
            jobs: ids.map((jobId) => ({
              job: { id: jobId, status: "completed", timeout_seconds: 0 },
              videos: [{ url: `https://maivideo.top/files/${jobId}.mp4` }],
            })),
          });
        }
        if (target.includes("/api/v1/video-generation/")) {
          const jobId = target.split("/").pop();
          return jsonResponse({
            job: { id: jobId, status: "completed", timeout_seconds: 0 },
            videos: [{ url: `https://maivideo.top/files/${jobId}.mp4` }],
          });
        }
        if (target.startsWith("https://maivideo.top/files/")) {
          activeDownloads += 1;
          if (activeDownloads > maxConcurrentDownloads) maxConcurrentDownloads = activeDownloads;
          try {
            await new Promise((resolve) => setTimeout(resolve, 25));
            return new Response(makeFakeMp4Buffer("concurrency"), {
              status: 200,
              headers: { "Content-Type": "video/mp4" },
            });
          } finally {
            activeDownloads -= 1;
          }
        }
        throw new Error(`Unexpected fetch in test 6: ${target}`);
      };

      await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          provider.generateMaiVideoVideoForScene({
            projectSlug: "p-dl-concurrency",
            chunkId: "A01",
            scene: { ...baseScene, id: `S${String(idx + 1).padStart(3, "0")}`, sceneIndex: idx },
            presetId: "ai-drama",
            aspectRatio: "16:9",
            mediaGeneration: {
              videoProvider: "maivideo",
              videoModel: "v6",
              videoQuality: "720p",
              videoDurationSec: 10,
              videoUseSceneImageReference: false,
              videoUseCharacterReferences: false,
              videoUseLocationReferences: false,
            },
            userId: "u1",
          }),
        ),
      );
      assert.ok(maxConcurrentDownloads >= 2 && maxConcurrentDownloads <= 6, `Expected bounded download concurrency 2..6, got ${maxConcurrentDownloads}`);
      console.log(`OK: Test 6 - Video download concurrency bounded (max=${maxConcurrentDownloads} <= 6)`);
    }

    // 7. scene-media-queue.ts pending-job revival: a single running job throwing MediaProviderJobPendingError
    //    after queueRuntime.queues has been drained must revive automatically and finish with the saved maiVideoJobId.
    {
      let storeData = {
        projects: [
          {
            slug: "proj-revive",
            aspectRatio: "16:9",
            mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
            sceneMediaJobs: [
              {
                id: "mjob-revive-1",
                sceneId: "S001",
                chunkId: "A01",
                sceneIndex: 0,
                kind: "video",
                status: "queued",
                attempt: 0,
                maxAttempts: 3,
                createdAt: "2026-12-07T09:00:00.000Z",
                updatedAt: "2026-12-07T09:00:00.000Z",
                provider: "maivideo-video",
                mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
              },
            ],
            _scenes: [{ id: "S001", chunkId: "A01", sceneIndex: 0 }],
          },
        ],
        activities: [],
      };
      const calls = [];
      let callCount = 0;

      const queueLoader = createTsLoader({
        "./location-reference-generation": { ensureLocationReference: async () => {} },
        "./provider-submission-checkpoint": {
          withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
          canSafelyResumeUnsubmittedJob: () => false,
        },
        "./media-provider": {
          cancelFlowJob: async () => ({ cancelled: false }),
          cancelMaiVideoJob: async () => ({ cancelled: false }),
          generateMaiVideoImageForScene: async () => {
            throw new Error("Unexpected image call");
          },
          generateMaiVideoVideoForScene: async (input) => {
            callCount += 1;
            calls.push({ attempt: callCount, maiVideoJobId: input.maiVideoJobId });
            if (callCount === 1) {
              throw new provider.MediaProviderJobPendingError("maivideo", "pixvid_saved_99", "MaiVideo: hết thời gian tải video; sẽ tự tải lại từ job pixvid_saved_99 mà không tạo lại.");
            }
            return {
              kind: "video",
              provider: "maivideo-video",
              status: "ready",
              localPath: "data/media/proj-revive/A01/S001-maivideo-video.mp4",
            };
          },
          isSeedancePendingStatusMessage: () => false,
          MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
          SeedanceGenerationError: provider.SeedanceGenerationError,
        },
        "./higgsfield-session-store": {
          deleteHiggsfieldSessionToken: async () => {},
          getHiggsfieldSessionToken: async () => "",
        },
        "./provider-session-store": {
          deleteProviderSessionToken: async () => {},
          getProviderSessionToken: async () => "",
        },
        "./scene-store": {
          chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
          previousSceneContinuityReference: () => undefined,
          readProjectScenes: async (project) => project._scenes || [],
        },
        "./scene-media-output": {
          saveGeneratedSceneMedia: async () => ({ superseded: false }),
        },
        "./server-store": {
          makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
          now: () => "2026-12-07T09:00:05.000Z",
          readDataForUser: async () => structuredClone(storeData),
          updateDataForUser: async (_userId, updater) => updater(storeData),
        },
        "./scene-reference-assignments": {
          sceneReferenceLocationId: () => "",
        },
      });

      delete globalThis.__storyAiSceneMediaQueue;
      const queueMod = queueLoader("app/lib/scene-media-queue.ts");
      queueMod.startSceneMediaQueue("u1", "proj-revive");

      const started = Date.now();
      while (Date.now() - started < 3000) {
        const job = storeData.projects[0].sceneMediaJobs[0];
        if (job.status === "completed") break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const finalJob = storeData.projects[0].sceneMediaJobs[0];
      assert.equal(finalJob.status, "completed", `Expected pending job to revive & complete, got ${finalJob.status} (${finalJob.error})`);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].maiVideoJobId, undefined);
      assert.equal(calls[1].maiVideoJobId, "pixvid_saved_99", "Second attempt must reuse saved maiVideoJobId without recreating");
      console.log("OK: Test 7 - scene-media-queue automatically revives pending job after download timeout with saved jobId");
    }

    // 8. Retroactive recovery: failed job with saved maiVideoJobId + raw TimeoutError auto-revives & completes without recreating
    {
      let storeData = {
        projects: [
          {
            slug: "proj-retro-revive",
            aspectRatio: "16:9",
            mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
            sceneMediaJobs: [
              {
                id: "mjob-retro-1",
                sceneId: "S001",
                chunkId: "A01",
                sceneIndex: 0,
                kind: "video",
                status: "failed",
                attempt: 1,
                maxAttempts: 3,
                createdAt: "2026-12-07T08:00:00.000Z",
                updatedAt: "2026-12-07T08:05:00.000Z",
                finishedAt: "2026-12-07T08:05:00.000Z",
                provider: "maivideo-video",
                maiVideoJobId: "pixvid_old_timeout",
                error: "The operation was aborted due to timeout",
                mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
              },
            ],
            _scenes: [{ id: "S001", chunkId: "A01", sceneIndex: 0 }],
          },
        ],
        activities: [],
      };
      const calls = [];
      const queueLoader = createTsLoader({
        "./location-reference-generation": { ensureLocationReference: async () => {} },
        "./provider-submission-checkpoint": {
          withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
          canSafelyResumeUnsubmittedJob: () => false,
        },
        "./media-provider": {
          cancelFlowJob: async () => ({ cancelled: false }),
          cancelMaiVideoJob: async () => ({ cancelled: false }),
          generateMaiVideoImageForScene: async () => {
            throw new Error("Unexpected image call");
          },
          generateMaiVideoVideoForScene: async (input) => {
            calls.push({ maiVideoJobId: input.maiVideoJobId });
            return {
              kind: "video",
              provider: "maivideo-video",
              status: "ready",
              localPath: "data/media/proj-retro-revive/A01/S001-maivideo-video.mp4",
            };
          },
          isSeedancePendingStatusMessage: () => false,
          MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
          SeedanceGenerationError: provider.SeedanceGenerationError,
        },
        "./higgsfield-session-store": {
          deleteHiggsfieldSessionToken: async () => {},
          getHiggsfieldSessionToken: async () => "",
        },
        "./provider-session-store": {
          deleteProviderSessionToken: async () => {},
          getProviderSessionToken: async () => "",
        },
        "./scene-store": {
          chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
          previousSceneContinuityReference: () => undefined,
          readProjectScenes: async (project) => project._scenes || [],
        },
        "./scene-media-output": {
          saveGeneratedSceneMedia: async () => ({ superseded: false }),
        },
        "./server-store": {
          makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
          now: () => "2026-12-07T09:00:05.000Z",
          readDataForUser: async () => structuredClone(storeData),
          updateDataForUser: async (_userId, updater) => updater(storeData),
        },
        "./scene-reference-assignments": {
          sceneReferenceLocationId: () => "",
        },
      });

      delete globalThis.__storyAiSceneMediaQueue;
      const queueMod = queueLoader("app/lib/scene-media-queue.ts");
      assert.equal(queueMod.hasRecoverableSceneMediaJob(storeData.projects[0].sceneMediaJobs), true);
      queueMod.startSceneMediaQueue("u1", "proj-retro-revive");

      const started = Date.now();
      while (Date.now() - started < 3000) {
        if (storeData.projects[0].sceneMediaJobs[0].status === "completed") break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(storeData.projects[0].sceneMediaJobs[0].status, "completed");
      assert.deepEqual(calls, [{ maiVideoJobId: "pixvid_old_timeout" }]);
      console.log("OK: Test 8 - Retroactive failed timeout job auto-revives & re-polls saved maiVideoJobId");

      // 9. Guardrails: terminal failures, missing provider IDs, superseded jobs, and already-saved ready videos are NOT revived
      assert.equal(queueMod.isRecoverableSceneMediaJob({
        id: "j-flow-locator",
        sceneId: "S002",
        chunkId: "A01",
        sceneIndex: 1,
        kind: "video",
        status: "failed",
        attempt: 1,
        maxAttempts: 3,
        createdAt: "2026-12-07T08:00:00.000Z",
        updatedAt: "2026-12-07T08:01:00.000Z",
        provider: "flow",
        maiVideoJobId: "flow_1",
        stage: "flow_poll",
        error: "Flow theo dõi task thất bại: Locator.click: Timeout 10000ms exceeded",
      }), false);
      assert.equal(queueMod.isRecoverableSceneMediaJob({
        id: "j-seedance-ref",
        sceneId: "S003",
        chunkId: "A01",
        sceneIndex: 2,
        kind: "video",
        status: "failed",
        attempt: 1,
        maxAttempts: 3,
        createdAt: "2026-12-07T08:00:00.000Z",
        updatedAt: "2026-12-07T08:01:00.000Z",
        provider: "seedance",
        seedanceTaskId: "video_1",
        stage: "seedance_poll",
        error: "Seedance theo dõi task thất bại: Reference image upload timeout task=video_1",
      }), false);
      assert.equal(queueMod.isRecoverableSceneMediaJob({
        id: "j-content-policy",
        sceneId: "S004",
        chunkId: "A01",
        sceneIndex: 3,
        kind: "video",
        status: "failed",
        attempt: 1,
        maxAttempts: 3,
        createdAt: "2026-12-07T08:00:00.000Z",
        updatedAt: "2026-12-07T08:01:00.000Z",
        provider: "maivideo-video",
        maiVideoJobId: "pixvid_cp",
        error: "MaiVideo job failed: content policy",
      }), false);
      assert.equal(queueMod.isRecoverableSceneMediaJob({
        id: "j-no-id",
        sceneId: "S005",
        chunkId: "A01",
        sceneIndex: 4,
        kind: "video",
        status: "failed",
        attempt: 1,
        maxAttempts: 3,
        createdAt: "2026-12-07T08:00:00.000Z",
        updatedAt: "2026-12-07T08:01:00.000Z",
        provider: "maivideo-video",
        error: "The operation was aborted due to timeout",
      }), false);
      const oldFailed = {
        id: "j-old-failed",
        sceneId: "S006",
        chunkId: "A01",
        sceneIndex: 5,
        kind: "video",
        status: "failed",
        attempt: 1,
        maxAttempts: 3,
        createdAt: "2026-12-07T08:00:00.000Z",
        updatedAt: "2026-12-07T08:01:00.000Z",
        provider: "maivideo-video",
        maiVideoJobId: "pixvid_old",
        error: "The operation was aborted due to timeout",
      };
      const newerCompleted = {
        ...oldFailed,
        id: "j-newer-ok",
        status: "completed",
        createdAt: "2026-12-07T08:10:00.000Z",
        maiVideoJobId: "pixvid_new",
        error: undefined,
      };
      assert.equal(queueMod.isRecoverableSceneMediaJob(oldFailed, [oldFailed, newerCompleted]), false);

      // Failed job with ready non-stale video saved on scene must not be revived
      let savedVideoSkippedCalled = false;
      const storeWithReadyVideo = {
        projects: [
          {
            slug: "proj-already-saved",
            aspectRatio: "16:9",
            mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
            sceneMediaJobs: [
              {
                id: "mjob-saved-1",
                sceneId: "S001",
                chunkId: "A01",
                sceneIndex: 0,
                kind: "video",
                status: "failed",
                attempt: 1,
                maxAttempts: 3,
                createdAt: "2026-12-07T08:00:00.000Z",
                updatedAt: "2026-12-07T08:05:00.000Z",
                finishedAt: "2026-12-07T08:05:00.000Z",
                provider: "maivideo-video",
                maiVideoJobId: "pixvid_already_saved",
                error: "The operation was aborted due to timeout",
              },
            ],
            _scenes: [
              {
                id: "S001",
                chunkId: "A01",
                sceneIndex: 0,
                media: {
                  kind: "video",
                  status: "ready",
                  stale: false,
                  localPath: "data/media/proj-already-saved/A01/S001-maivideo-video.mp4",
                  generatedAt: "2026-12-07T08:06:00.000Z",
                },
              },
            ],
          },
        ],
        activities: [],
      };
      const savedQueueLoader = createTsLoader({
        "./location-reference-generation": { ensureLocationReference: async () => {} },
        "./provider-submission-checkpoint": {
          withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
          canSafelyResumeUnsubmittedJob: () => false,
        },
        "./media-provider": {
          cancelFlowJob: async () => ({ cancelled: false }),
          cancelMaiVideoJob: async () => ({ cancelled: false }),
          generateMaiVideoImageForScene: async () => { throw new Error("Unexpected"); },
          generateMaiVideoVideoForScene: async () => {
            savedVideoSkippedCalled = true;
            return { kind: "video", provider: "maivideo-video", status: "ready", localPath: "unused.mp4" };
          },
          isSeedancePendingStatusMessage: () => false,
          MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
          SeedanceGenerationError: provider.SeedanceGenerationError,
        },
        "./higgsfield-session-store": { deleteHiggsfieldSessionToken: async () => {}, getHiggsfieldSessionToken: async () => "" },
        "./provider-session-store": { deleteProviderSessionToken: async () => {}, getProviderSessionToken: async () => "" },
        "./scene-store": {
          chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
          previousSceneContinuityReference: () => undefined,
          readProjectScenes: async (project) => project._scenes || [],
        },
        "./scene-media-output": { saveGeneratedSceneMedia: async () => ({ superseded: false }) },
        "./server-store": {
          makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
          now: () => "2026-12-07T09:00:05.000Z",
          readDataForUser: async () => structuredClone(storeWithReadyVideo),
          updateDataForUser: async (_userId, updater) => updater(storeWithReadyVideo),
        },
        "./scene-reference-assignments": { sceneReferenceLocationId: () => "" },
      });
      delete globalThis.__storyAiSceneMediaQueue;
      const savedQueueMod = savedQueueLoader("app/lib/scene-media-queue.ts");
      savedQueueMod.startSceneMediaQueue("u1", "proj-already-saved");
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(storeWithReadyVideo.projects[0].sceneMediaJobs[0].status, "failed");
      assert.equal(savedVideoSkippedCalled, false, "Must NOT re-poll a failed job when scene already has ready video");
      console.log("OK: Test 9 - Guardrails skip terminal failures, uncheckpointed jobs, superseded jobs, and already-saved videos");
    }

    // 10. Runtime catch: checkpointed maiVideoJobId + raw DOMException TimeoutError re-queues & auto-repoll without failing
    {
      let storeData = {
        projects: [
          {
            slug: "proj-runtime-ckpt",
            aspectRatio: "16:9",
            mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
            sceneMediaJobs: [
              {
                id: "mjob-rt-1",
                sceneId: "S001",
                chunkId: "A01",
                sceneIndex: 0,
                kind: "video",
                status: "queued",
                attempt: 0,
                maxAttempts: 3,
                createdAt: "2026-12-07T09:00:00.000Z",
                updatedAt: "2026-12-07T09:00:00.000Z",
                provider: "maivideo-video",
                mediaGeneration: { videoProvider: "maivideo", videoModel: "v6" },
              },
            ],
            _scenes: [{ id: "S001", chunkId: "A01", sceneIndex: 0 }],
          },
        ],
        activities: [],
      };
      const calls = [];
      let callCount = 0;
      let sawCleanIntermediateError = false;
      const rtLoader = createTsLoader({
        "./location-reference-generation": { ensureLocationReference: async () => {} },
        "./provider-submission-checkpoint": {
          withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
          canSafelyResumeUnsubmittedJob: () => false,
        },
        "./media-provider": {
          cancelFlowJob: async () => ({ cancelled: false }),
          cancelMaiVideoJob: async () => ({ cancelled: false }),
          generateMaiVideoImageForScene: async () => { throw new Error("Unexpected"); },
          generateMaiVideoVideoForScene: async (input) => {
            callCount += 1;
            calls.push({ attempt: callCount, maiVideoJobId: input.maiVideoJobId });
            if (callCount === 1) {
              await input.onMaiVideoJobCreated("pixvid_ckpt_88");
              throw makeTimeoutDomException();
            }
            return {
              kind: "video",
              provider: "maivideo-video",
              status: "ready",
              localPath: "data/media/proj-runtime-ckpt/A01/S001-maivideo-video.mp4",
            };
          },
          isSeedancePendingStatusMessage: () => false,
          MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
          SeedanceGenerationError: provider.SeedanceGenerationError,
        },
        "./higgsfield-session-store": { deleteHiggsfieldSessionToken: async () => {}, getHiggsfieldSessionToken: async () => "" },
        "./provider-session-store": { deleteProviderSessionToken: async () => {}, getProviderSessionToken: async () => "" },
        "./scene-store": {
          chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
          previousSceneContinuityReference: () => undefined,
          readProjectScenes: async (project) => project._scenes || [],
        },
        "./scene-media-output": { saveGeneratedSceneMedia: async () => ({ superseded: false }) },
        "./server-store": {
          makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
          now: () => "2026-12-07T09:00:05.000Z",
          readDataForUser: async () => structuredClone(storeData),
          updateDataForUser: async (_userId, updater) => {
            const res = updater(storeData);
            const current = storeData.projects[0].sceneMediaJobs[0];
            if (current.status === "queued" && current.error && !/aborted due to timeout/i.test(current.error)) {
              sawCleanIntermediateError = true;
            }
            return res;
          },
        },
        "./scene-reference-assignments": { sceneReferenceLocationId: () => "" },
      });

      delete globalThis.__storyAiSceneMediaQueue;
      const rtMod = rtLoader("app/lib/scene-media-queue.ts");
      rtMod.startSceneMediaQueue("u1", "proj-runtime-ckpt");

      const started = Date.now();
      while (Date.now() - started < 3000) {
        if (storeData.projects[0].sceneMediaJobs[0].status === "completed") break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(storeData.projects[0].sceneMediaJobs[0].status, "completed");
      assert.equal(sawCleanIntermediateError, true, "Intermediate error message must be friendly Vietnamese text");
      assert.deepEqual(calls, [
        { attempt: 1, maiVideoJobId: undefined },
        { attempt: 2, maiVideoJobId: "pixvid_ckpt_88" },
      ]);
      console.log("OK: Test 10 - Checkpointed job catching raw TimeoutError auto-revives & completes with saved maiVideoJobId");
    }

    // 11. Lazy reference image loading: resuming with existing maiVideoJobId must NOT read missing image files from disk
    {
      global.fetch = async (url) => {
        const target = String(url);
        if (target.includes("/api/v1/video-generation/pixvid_lazy_1")) {
          return jsonResponse({
            job: { id: "pixvid_lazy_1", status: "completed", timeout_seconds: 0 },
            videos: [{ url: "https://maivideo.top/files/lazy-ok.mp4" }],
          });
        }
        if (target === "https://maivideo.top/files/lazy-ok.mp4") {
          return new Response(makeFakeMp4Buffer("lazy-ok"), {
            status: 200,
            headers: { "Content-Type": "video/mp4" },
          });
        }
        throw new Error(`Unexpected fetch in test 11: ${target}`);
      };

      const media = await provider.generateMaiVideoVideoForScene({
        projectSlug: "p-lazy-resume",
        chunkId: "A01",
        scene: {
          ...baseScene,
          videoReferenceImage: {
            kind: "image",
            status: "ready",
            localPath: "data/media/does-not-exist/missing-ref.png",
          },
        },
        presetId: "ai-drama",
        aspectRatio: "16:9",
        mediaGeneration: {
          videoProvider: "maivideo",
          videoModel: "v6",
          videoQuality: "720p",
          videoDurationSec: 10,
          videoUseSceneImageReference: true,
          videoUseCharacterReferences: false,
          videoUseLocationReferences: false,
        },
        maiVideoJobId: "pixvid_lazy_1",
        userId: "u1",
      });
      assert.equal(media.status, "ready");
      console.log("OK: Test 11 - Resuming existing maiVideoJobId skips reading scene/character/location image files from disk");
    }

    // 12. Auto-poll cap: saved maiVideoJobId failing download/timeout stops at attempt === maxAttempts (3),
    // sets autoPollExhausted = true, reports clear failure to user, and isRecoverableSceneMediaJob returns false.
    {
      let calls = 0;
      const storeData = {
        projects: [{
          slug: "proj-cap",
          aspectRatio: "16:9",
          presetId: "ai-drama",
          chunks: [{ id: "A01", outputPath: "out.json" }],
          mediaGeneration: { videoProvider: "maivideo", videoModel: "v6", videoQuality: "720p", videoDurationSec: 10 },
          sceneMediaJobs: [{
            id: "mjob-cap",
            sceneId: "S001",
            chunkId: "A01",
            sceneIndex: 0,
            kind: "video",
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-07T09:00:00.000Z",
            updatedAt: "2026-12-07T09:00:00.000Z",
            provider: "maivideo-video",
            maiVideoJobId: "pixvid_cap_3",
          }],
          _scenes: [{ id: "S001", sceneIndex: 0, chunkId: "A01", video_prompt: "A dog runs." }],
        }],
        activities: [],
      };

      const capLoader = createTsLoader({
        "./location-reference-generation": { ensureLocationReference: async () => {} },
        "./provider-submission-checkpoint": {
          withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
          canSafelyResumeUnsubmittedJob: () => false,
        },
        "./media-provider": {
          cancelFlowJob: async () => {},
          cancelMaiVideoJob: async () => {},
          generateMaiVideoImageForScene: async () => { throw new Error("unexpected image"); },
          generateMaiVideoVideoForScene: async () => {
            calls += 1;
            throw new provider.MediaProviderJobPendingError("maivideo", "pixvid_cap_3", "MaiVideo: hết thời gian tải video; sẽ tự tải lại từ job pixvid_cap_3 mà không tạo lại.");
          },
          isSeedancePendingStatusMessage: () => false,
          MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
          SeedanceGenerationError: provider.SeedanceGenerationError,
        },
        "./higgsfield-session-store": { deleteHiggsfieldSessionToken: async () => {}, getHiggsfieldSessionToken: async () => "" },
        "./provider-session-store": { deleteProviderSessionToken: async () => {}, getProviderSessionToken: async () => "" },
        "./scene-store": {
          chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
          previousSceneContinuityReference: () => undefined,
          readProjectScenes: async (project) => project._scenes || [],
        },
        "./scene-media-output": { saveGeneratedSceneMedia: async () => ({ superseded: false }) },
        "./server-store": {
          makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
          now: () => "2026-12-07T09:05:00.000Z",
          readDataForUser: async () => structuredClone(storeData),
          updateDataForUser: async (_userId, updater) => updater(storeData),
        },
        "./scene-reference-assignments": { sceneReferenceLocationId: () => "" },
      });

      delete globalThis.__storyAiSceneMediaQueue;
      const capQueueMod = capLoader("app/lib/scene-media-queue.ts");
      capQueueMod.startSceneMediaQueue("u1", "proj-cap");

      const started = Date.now();
      while (Date.now() - started < 3000) {
        if (storeData.projects[0].sceneMediaJobs[0].status === "failed") break;
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      await new Promise((resolve) => setTimeout(resolve, 80));

      const finalJob = storeData.projects[0].sceneMediaJobs[0];
      assert.equal(calls, 3, "Must stop after 3 attempts instead of looping forever");
      assert.equal(finalJob.status, "failed");
      assert.equal(finalJob.attempt, 3);
      assert.equal(finalJob.autoPollExhausted, true);
      assert.ok(finalJob.error.includes("Không tạo/tải được video sau 3 lần tự kiểm tra job pixvid_cap_3"), `Unexpected error: ${finalJob.error}`);
      assert.ok(finalJob.error.includes("Bấm Tạo video để tạo lại."), `Unexpected error: ${finalJob.error}`);
      assert.ok(!finalJob.error.includes("sẽ tự tải lại từ job"), `Final error must not say it will auto-download again: ${finalJob.error}`);
      assert.equal(capQueueMod.isRecoverableSceneMediaJob(finalJob, storeData.projects[0].sceneMediaJobs), false);
      console.log("OK: Test 12 - Auto-poll retry cap marks failed with autoPollExhausted=true and prevents revival");

      // 13. Bare terminal error without colon is rejected & programming TypeError fails immediately instead of auto-retrying
      assert.equal(capQueueMod.isTransientRecoverableErrorMessage("MaiVideo job error"), false);
      assert.equal(capQueueMod.isTransientRecoverableErrorMessage("Higgsfield job failed"), false);
      assert.equal(capQueueMod.sceneHasSavedReadyMedia({
        media: { kind: "video", status: "ready", localPath: "data/media/p/a.mp4", generatedAt: "2026-12-07T09:05:00.000Z" },
      }, "video", "2026-12-07T09:00:00.000Z"), true);
      {
        const typeErrData = {
          projects: [{
            slug: "proj-typeerr",
            aspectRatio: "16:9",
            presetId: "ai-drama",
            chunks: [{ id: "A01", outputPath: "out.json" }],
            mediaGeneration: { videoProvider: "maivideo", videoModel: "v6", videoQuality: "720p", videoDurationSec: 10 },
            sceneMediaJobs: [{
              id: "mjob-typeerr",
              sceneId: "S001",
              chunkId: "A01",
              sceneIndex: 0,
              kind: "video",
              status: "queued",
              attempt: 0,
              maxAttempts: 3,
              createdAt: "2026-12-07T09:00:00.000Z",
              updatedAt: "2026-12-07T09:00:00.000Z",
              provider: "maivideo-video",
              maiVideoJobId: "pixvid_typeerr_1",
            }],
            _scenes: [{ id: "S001", sceneIndex: 0, chunkId: "A01", video_prompt: "A cat." }],
          }],
          activities: [],
        };
        const typeErrLoader = createTsLoader({
          "./location-reference-generation": { ensureLocationReference: async () => {} },
          "./provider-submission-checkpoint": {
            withProviderSubmissionCheckpoint: async (_mark, fn) => fn(),
            canSafelyResumeUnsubmittedJob: () => false,
          },
          "./media-provider": {
            cancelFlowJob: async () => {},
            cancelMaiVideoJob: async () => {},
            generateMaiVideoImageForScene: async () => { throw new Error("unexpected"); },
            generateMaiVideoVideoForScene: async () => { throw new TypeError("Cannot read properties of undefined (reading 'foo')"); },
            isSeedancePendingStatusMessage: () => false,
            MediaProviderJobPendingError: provider.MediaProviderJobPendingError,
            SeedanceGenerationError: provider.SeedanceGenerationError,
          },
          "./higgsfield-session-store": { deleteHiggsfieldSessionToken: async () => {}, getHiggsfieldSessionToken: async () => "" },
          "./provider-session-store": { deleteProviderSessionToken: async () => {}, getProviderSessionToken: async () => "" },
          "./scene-store": {
            chunkForScene: () => ({ id: "A01", outputPath: "out.json" }),
            previousSceneContinuityReference: () => undefined,
            readProjectScenes: async (project) => project._scenes || [],
          },
          "./scene-media-output": { saveGeneratedSceneMedia: async () => ({ superseded: false }) },
          "./server-store": {
            makeActivity: (activity) => ({ id: "act-1", createdAt: new Date().toISOString(), ...activity }),
            now: () => "2026-12-07T09:05:00.000Z",
            readDataForUser: async () => structuredClone(typeErrData),
            updateDataForUser: async (_userId, updater) => updater(typeErrData),
          },
          "./scene-reference-assignments": { sceneReferenceLocationId: () => "" },
        });
        delete globalThis.__storyAiSceneMediaQueue;
        const typeErrQueue = typeErrLoader("app/lib/scene-media-queue.ts");
        typeErrQueue.startSceneMediaQueue("u1", "proj-typeerr");
        const t0 = Date.now();
        while (Date.now() - t0 < 2000) {
          if (typeErrData.projects[0].sceneMediaJobs[0].status === "failed") break;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(typeErrData.projects[0].sceneMediaJobs[0].status, "failed");
        assert.equal(typeErrData.projects[0].sceneMediaJobs[0].attempt, 1);
      }
      console.log("OK: Test 13 - Bare terminal errors & non-network TypeError fail immediately without auto-retrying");
    }

    // 14 & 15. pollJob loop bounds: 3 completed-without-URL polls fail cleanly, 10 HTTP 500 poll errors with Infinity timeout break out with MediaProviderJobPendingError
    {
      const fastPollLoader = createTsLoader({
        "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
        "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
        "./provider-request-retry": { providerRequestWithRetry: async (_signal, fn) => fn() },
        "./provider-poll-coordinator": {
          runPacedSubmitRequest: async ({ execute }) => execute(),
          runMaiVideoStatusPoll: async (url, _headers, _signal, exec) => exec(url),
          runPacedPollRequest: async (_url, _headers, _signal, exec) => exec(),
        },
        "./seedance-accounts": {
          getSeedanceApiKey: async () => "test-seedance-key",
          getSeedanceApiSessionToken: async () => "test-session-token",
        },
        "./maivideo-api-keys": { getMaiVideoApiKey: async () => "sk_live_test_key" },
        "./maxh3-api-keys": {
          getMaxH3ApiKey: async () => "maxh3_test_key",
          getMaxH3ApiBaseUrl: () => "https://api.maxh3.test",
        },
        "./auth-server": { getCurrentUserId: async () => "test-user" },
        "./data-directory": { dataPath: (...parts) => path.join(tmpRoot, ...parts) },
        "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
        "./sales-video-storage": {
          saveSalesVideoProject: async () => {},
          salesVideoOwnerDirectory: () => tmpRoot,
        },
      });
      const fastProvider = fastPollLoader("app/lib/media-provider.ts");
      const realSetTimeout = global.setTimeout;
      global.setTimeout = (cb, ms, ...args) => realSetTimeout(cb, typeof ms === "number" && ms > 10 ? 2 : ms, ...args);

      try {
        // Test 14: status: completed without mediaUrl 3 times -> terminal MaiVideo job failed
        let missingUrlPolls = 0;
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/v1/image-generation/models")) return jsonResponse({ models: {} });
          if (target.endsWith("/api/v1/video-generation/models")) {
            return jsonResponse({ models: { v6: { label: "V6", qualities: ["720p"], supported_durations: [5, 10], timeout_seconds: 0 } } });
          }
          if (target.includes("/api/v1/video-generation/pixvid_no_url")) {
            missingUrlPolls += 1;
            return jsonResponse({ job: { id: "pixvid_no_url", status: "completed", timeout_seconds: 0 } });
          }
          throw new Error(`Unexpected fetch in test 14: ${target}`);
        };
        let err14 = null;
        try {
          await fastProvider.generateMaiVideoVideoForScene({
            projectSlug: "p-no-url",
            chunkId: "A01",
            scene: baseScene,
            aspectRatio: "16:9",
            mediaGeneration: {
              videoProvider: "maivideo",
              videoModel: "v6",
              videoQuality: "720p",
              videoDurationSec: 10,
              videoUseSceneImageReference: false,
              videoUseCharacterReferences: false,
              videoUseLocationReferences: false,
            },
            maiVideoJobId: "pixvid_no_url",
            userId: "u1",
          });
        } catch (cause) {
          err14 = cause;
        }
        assert.ok(err14 instanceof Error && err14.message.startsWith("MaiVideo job failed:"), `Expected MaiVideo job failed, got ${err14}`);
        assert.equal(missingUrlPolls, 3);
        console.log("OK: Test 14 - pollJob throws terminal failure after 3 completed-without-URL polls");

        // Test 15: 10 consecutive HTTP 500 poll errors with Infinity timeout -> MediaProviderJobPendingError
        let err500Polls = 0;
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/v1/image-generation/models")) return jsonResponse({ models: {} });
          if (target.endsWith("/api/v1/video-generation/models")) {
            return jsonResponse({ models: { v6: { label: "V6", qualities: ["720p"], supported_durations: [5, 10], timeout_seconds: 0 } } });
          }
          if (target.includes("/api/v1/video-generation/pixvid_500_loop")) {
            err500Polls += 1;
            return jsonResponse({ message: "server overloaded" }, 500);
          }
          throw new Error(`Unexpected fetch in test 15: ${target}`);
        };
        let err15 = null;
        try {
          await fastProvider.generateMaiVideoVideoForScene({
            projectSlug: "p-500-loop",
            chunkId: "A01",
            scene: baseScene,
            aspectRatio: "16:9",
            mediaGeneration: {
              videoProvider: "maivideo",
              videoModel: "v6",
              videoQuality: "720p",
              videoDurationSec: 10,
              videoUseSceneImageReference: false,
              videoUseCharacterReferences: false,
              videoUseLocationReferences: false,
            },
            maiVideoJobId: "pixvid_500_loop",
            userId: "u1",
          });
        } catch (cause) {
          err15 = cause;
        }
        assert.ok(err15 instanceof fastProvider.MediaProviderJobPendingError, `Expected MediaProviderJobPendingError, got ${err15}`);
        assert.equal(err15.providerJobId, "pixvid_500_loop");
        assert.equal(err500Polls, 10);
        console.log("OK: Test 15 - pollJob breaks out with MediaProviderJobPendingError after 10 consecutive HTTP 500 poll errors");
      } finally {
        global.setTimeout = realSetTimeout;
      }
    }

    console.log("Passed: all video download timeout recovery, bounded download concurrency, and pending-job revival tests.");
  } finally {
    global.fetch = originalFetch;
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
