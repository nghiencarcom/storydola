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
  "./maivideo-api-keys": { getMaiVideoApiKey: async () => "sk_live_test_key" },
  "./auth-server": { getCurrentUserId: async () => "test-user" },
  "./data-directory": { dataPath: (...parts) => path.join(process.cwd(), "data", ...parts) },
  "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
  "./sales-video-storage": {
    saveSalesVideoProject: async () => {},
    salesVideoOwnerDirectory: () => path.join(process.cwd(), "data"),
  },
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

const provider = loadTs("app/lib/media-provider.ts");
const recovery = loadTs("app/lib/sales-video-recovery.ts");
const videoQueueRuntime = loadTs("app/lib/video-queue-runtime.ts");

(async () => {
  const originalFetch = global.fetch;
  const originalDateNow = Date.now;
  const savedEnv = {
    MAIVIDEO_POLL_INTERVAL_MS: process.env.MAIVIDEO_POLL_INTERVAL_MS,
    MAIVIDEO_VIDEO_POLL_INTERVAL_MS: process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS,
    MAIVIDEO_VIDEO_TIMEOUT_MS: process.env.MAIVIDEO_VIDEO_TIMEOUT_MS,
    HIGGSFIELD_VIDEO_POLL_INTERVAL_MS: process.env.HIGGSFIELD_VIDEO_POLL_INTERVAL_MS,
    HIGGSFIELD_VIDEO_TIMEOUT_MS: process.env.HIGGSFIELD_VIDEO_TIMEOUT_MS,
    SALES_VIDEO_TIMEOUT_MS: process.env.SALES_VIDEO_TIMEOUT_MS,
  };

  try {
    // A failed MaiVideo catalog and create request must never contact Nov AI.
    const { assertVideoJobTarget, resolveMediaGenerationSettings } = loadTs("app/lib/media-generation-settings.ts");
    const queued = { provider: "maivideo-video", videoModel: "pixverse-v7" };
    const pixverse = resolveMediaGenerationSettings({
      videoProvider: "maivideo", videoModel: queued.videoModel, videoUseSceneImageReference: false,
    });
    assertVideoJobTarget(queued, pixverse);
    assert.throws(() => assertVideoJobTarget({ maiVideoJobId: "legacy" }, resolveMediaGenerationSettings({ videoProvider: "novai" })));
    assert.throws(() => assertVideoJobTarget(queued, resolveMediaGenerationSettings({ videoProvider: "novai" })));
    assert.throws(() => assertVideoJobTarget(queued, { ...pixverse, videoModel: "v6" }));
    const calls = [];
    global.fetch = async (url, init) => {
      calls.push([String(url), init?.method, init?.body]);
      return Response.json({ detail: "MaiVideo unavailable" }, { status: 503 });
    };
    const sceneRequest = {
      projectSlug: "test", chunkId: "test", scene: { id: "S001", video_prompt: "Rain on a street" },
      userId: "test-outage", mediaGeneration: pixverse,
    };
    for (const videoModel of ["v6", "pixverse-c1", "pixverse-v7", "happywan"]) {
      const mixed = resolveMediaGenerationSettings({ ...pixverse, videoProvider: "novai", videoModel });
      assert.equal(mixed.videoModel, videoModel);
      await assert.rejects(provider.generateMaiVideoVideoForScene({ ...sceneRequest, mediaGeneration: mixed }), /Model Nov AI/);
      await assert.rejects(provider.generateNovAiGrokVideo("test", "test.mp4", "16:9", [], mixed), /Đã chặn/);
    }
    assert.equal(calls.length, 0);
    await assert.rejects(provider.generateMaiVideoVideoForScene(sceneRequest), /MaiVideo/);
    const posts = calls.filter(([, method]) => method === "POST");
    assert.equal(posts.length, 1);
    assert.equal(JSON.parse(posts[0][2]).model, "pixverse-v7");
    assert.ok(calls.every(([url]) => url.startsWith("https://maivideo.top/api/v1/")), JSON.stringify(calls.map(([url]) => url)));

    for (let duration = 5; duration <= 15; duration++) {
      const scene = { ...sceneRequest.scene, start_sec: 0, end_sec: duration, duration_sec: duration };
      await assert.rejects(provider.generateMaiVideoVideoForScene({ ...sceneRequest, scene, presetId: "ai-drama" }), /MaiVideo/);
      assert.equal(JSON.parse(calls.at(-1)[2]).duration, duration);
    }
    const fixed = { ...pixverse, videoDurationMode: "fixed", videoDurationSec: 7 };
    const scene = { ...sceneRequest.scene, start_sec: 0, end_sec: 15, duration_sec: 15, mediaGeneration: fixed };
    await assert.rejects(provider.generateMaiVideoVideoForScene({ ...sceneRequest, scene, presetId: "ai-drama", mediaGeneration: fixed }), /MaiVideo/);
    assert.equal(JSON.parse(calls.at(-1)[2]).duration, 7);

    calls.length = 0;
    await Promise.all(Array.from({ length: 250 }, (_, i) =>
      provider.getMaiVideoModelCatalog("burst", i % 2 ? "all" : "generation")));
    await provider.getMaiVideoModelCatalog("burst", "generation");
    const catalogCalls = () => calls.filter(([url]) => url.includes("-generation/models"));
    assert.equal(catalogCalls().length, 2, "one image and one video catalog fetch even during a 503 burst");
    await provider.getMaiVideoModelCatalog("other-account", "generation");
    assert.equal(catalogCalls().length, 4, "separate cache entries for different users");

    // 1. providerTimeoutFromResponse & providerTimeoutFromModel
    assert.equal(provider.providerTimeoutFromResponse({ job: { timeout_seconds: 0 } }, false), Number.POSITIVE_INFINITY);
    assert.equal(provider.providerTimeoutFromResponse({ timeout_seconds: 0 }, false), Number.POSITIVE_INFINITY);
    assert.equal(
      provider.providerTimeoutFromResponse({ job: { timeout_seconds: 7200, off_peak_timeout_seconds: 0 } }, true),
      Number.POSITIVE_INFINITY,
    );
    assert.equal(
      provider.providerTimeoutFromResponse({ job: { timeout_seconds: 7200, off_peak_timeout_seconds: 0 } }, false),
      7200 * 1000 + 60_000,
    );
    assert.equal(provider.providerTimeoutFromResponse({}, false), undefined);
    assert.equal(provider.providerTimeoutFromResponse({ job: { timeout_seconds: null } }, false), undefined);
    assert.equal(provider.providerTimeoutFromResponse({ job: { timeout_seconds: "" } }, false), undefined);
    for (const invalid of [false, true, "   ", [], -1, Number.NaN]) {
      assert.equal(provider.providerTimeoutFromResponse({ job: { timeout_seconds: invalid } }, false), undefined);
    }

    assert.equal(
      provider.providerTimeoutFromModel({ id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, timeoutSeconds: 0, offPeakTimeoutSeconds: 0 }, true),
      Number.POSITIVE_INFINITY,
    );
    assert.equal(
      provider.providerTimeoutFromModel({ id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, timeoutSeconds: 3600, offPeakTimeoutSeconds: 0 }, true),
      Number.POSITIVE_INFINITY,
    );
    assert.equal(
      provider.providerTimeoutFromModel({ id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, timeoutSeconds: 3600, offPeakTimeoutSeconds: 0 }, false),
      3600 * 1000 + 60_000,
    );
    assert.equal(
      provider.providerTimeoutFromModel({ id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15 }, false),
      undefined,
    );

    // 2. resolveMaiVideoVideoPollTimeoutMs
    delete process.env.MAIVIDEO_VIDEO_TIMEOUT_MS;
    assert.equal(provider.resolveMaiVideoVideoPollTimeoutMs({}, undefined, false), Number.POSITIVE_INFINITY);
    process.env.MAIVIDEO_VIDEO_TIMEOUT_MS = "0";
    assert.equal(provider.resolveMaiVideoVideoPollTimeoutMs({}, undefined, false), Number.POSITIVE_INFINITY);
    process.env.MAIVIDEO_VIDEO_TIMEOUT_MS = "120000";
    assert.equal(provider.resolveMaiVideoVideoPollTimeoutMs({}, undefined, false), 120_000);
    assert.equal(
      provider.resolveMaiVideoVideoPollTimeoutMs({}, { id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, timeoutSeconds: 0 }, false),
      Number.POSITIVE_INFINITY,
    );
    delete process.env.MAIVIDEO_VIDEO_TIMEOUT_MS;

    // 2b. resolveMaiVideoPollIntervalMs defaults to 60s for video (even if MAIVIDEO_POLL_INTERVAL_MS is 4000) and at least 20s for image
    delete process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS;
    process.env.MAIVIDEO_POLL_INTERVAL_MS = "4000";
    assert.equal(provider.resolveMaiVideoPollIntervalMs(false), 60_000);
    assert.equal(provider.resolveMaiVideoPollIntervalMs(true), 20_000);
    delete process.env.MAIVIDEO_POLL_INTERVAL_MS;
    assert.equal(provider.resolveMaiVideoPollIntervalMs(false), 60_000);
    assert.equal(provider.resolveMaiVideoPollIntervalMs(true), 20_000);
    process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS = "90000";
    assert.equal(provider.resolveMaiVideoPollIntervalMs(false), 90_000);
    delete process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS;

    // 3. getMaiVideoModelCatalog preserves timeout_seconds: 0 and off_peak_timeout_seconds: 0 and positive limits
    global.fetch = async (url) => {
      const target = String(url);
      if (target.endsWith("/api/v1/image-generation/models")) {
        return new Response(JSON.stringify({ models: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.endsWith("/api/v1/video-generation/models")) {
        return new Response(JSON.stringify({
          timeout_seconds: 0,
          off_peak_timeout_seconds: 0,
          models: {
            v6: {
              label: "PixVerse v6",
              qualities: ["720p", "1080p"],
              aspect_ratios: ["16:9", "9:16"],
              min_duration: 5,
              max_duration: 15,
              off_peak_supported: true,
              timeout_seconds: 0,
              off_peak_timeout_seconds: 0,
            },
            "wan-3.0": {
              label: "Wan 3.0",
              qualities: ["720p", "1080p"],
              aspect_ratios: ["16:9", "9:16"],
              min_duration: 2,
              max_duration: 30,
              timeout_seconds: 7200,
              off_peak_timeout_seconds: 14400,
            },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error("Unexpected catalog fetch URL: " + target);
    };

    const catalog = await provider.getMaiVideoModelCatalog("test-user-timeout");
    const v6Catalog = catalog.videoModels.find((m) => m.id === "v6" && m.provider === "maivideo");
    const wanCatalog = catalog.videoModels.find((m) => m.id === "wan-3.0" && m.provider === "maivideo");
    assert.ok(v6Catalog);
    assert.strictEqual(v6Catalog.timeoutSeconds, 0);
    assert.strictEqual(v6Catalog.offPeakTimeoutSeconds, 0);
    assert.ok(wanCatalog);
    assert.strictEqual(wanCatalog.timeoutSeconds, 7200);
    assert.strictEqual(wanCatalog.offPeakTimeoutSeconds, 14400);

    // 4. End-to-end mocked polling >25 hours
    process.env.MAIVIDEO_POLL_INTERVAL_MS = "10";
    process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS = "10";
    process.env.HIGGSFIELD_VIDEO_POLL_INTERVAL_MS = "10";
    const tinyPngDataUrl = "data:image/png;base64," + (await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 160, b: 80 } },
    }).png().toBuffer()).toString("base64");

    // 4a. generateMaiVideoSalesSegment with timeout_seconds: 0 & provider_queue (>25 hours)
    {
      const baseNow = 1_700_000_000_000;
      let fakeNow = baseNow;
      let pollCount = 0;
      Date.now = () => fakeNow;
      const outPath = path.join(process.cwd(), "data", "tmp-test-maivideo-unlimited.mp4");
      try {
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/v1/video-generation")) {
            return new Response(JSON.stringify({
              success: true,
              job_id: "pixvideo_unlimited",
              status: "queued",
              status_url: "/api/v1/video-generation/pixvideo_unlimited",
              job: { id: "pixvideo_unlimited", status: "queued", timeout_seconds: 0 },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target.endsWith("/api/v1/video-generation/pixvideo_unlimited")) {
            pollCount += 1;
            if (pollCount === 1) {
              fakeNow = baseNow + 2 * 60 * 60 * 1000; // +2h (past old 62m limit)
              return new Response(JSON.stringify({
                success: true,
                status: "running",
                job: {
                  id: "pixvideo_unlimited",
                  status: "running",
                  timeout_seconds: 0,
                  provider_queue: { queue_count: 12, queue_time_seconds: 300, estimated_total_seconds: 7200, slow_queue: true },
                },
              }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            if (pollCount === 2) {
              fakeNow = baseNow + 25 * 60 * 60 * 1000; // +25h (past 24h)
              return new Response(JSON.stringify({
                success: true,
                status: "running",
                job: { id: "pixvideo_unlimited", status: "running", timeout_seconds: 0 },
              }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            return new Response(JSON.stringify({
              success: true,
              status: "completed",
              videos: [{ file_url: "/static/exports/pixvideo_unlimited.mp4" }],
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target === "https://maivideo.top/static/exports/pixvideo_unlimited.mp4") {
            return new Response(Buffer.alloc(40_000, 2), { status: 200, headers: { "Content-Type": "video/mp4" } });
          }
          throw new Error("Unexpected fetch URL: " + target);
        };

        const asset = await provider.generateMaiVideoSalesSegment({
          userId: "test-user",
          prompt: "Test unlimited wait",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          model: { id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, supportsOffPeak: true, supportsAudio: true },
          quality: "1080p",
          offPeak: true,
          audio: true,
          signal: new AbortController().signal,
        });
        assert.equal(asset.status, "ready");
        assert.equal(pollCount, 3);
      } finally {
        Date.now = originalDateNow;
        fs.rmSync(outPath, { force: true });
      }
    }

    // 4b. Dynamic upgrade from small MAIVIDEO_VIDEO_TIMEOUT_MS to timeout_seconds: 0 in poll response
    {
      const baseNow = 1_700_000_000_000;
      let fakeNow = baseNow;
      let pollCount = 0;
      process.env.MAIVIDEO_VIDEO_TIMEOUT_MS = "100";
      Date.now = () => fakeNow;
      const outPath = path.join(process.cwd(), "data", "tmp-test-maivideo-upgrade.mp4");
      try {
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/v1/video-generation")) {
            return new Response(JSON.stringify({
              success: true,
              job_id: "pixvideo_upgrade",
              status: "queued",
              job: { id: "pixvideo_upgrade", status: "queued" },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target.endsWith("/api/v1/video-generation/pixvideo_upgrade")) {
            pollCount += 1;
            if (pollCount === 1) {
              fakeNow = baseNow + 5 * 60 * 60 * 1000; // +5h > 100ms, but poll response sends timeout_seconds: 0
              return new Response(JSON.stringify({
                success: true,
                status: "running",
                job: { id: "pixvideo_upgrade", status: "running", timeout_seconds: 0 },
              }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            return new Response(JSON.stringify({
              success: true,
              status: "completed",
              videos: [{ file_url: "/static/exports/pixvideo_upgrade.mp4" }],
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target === "https://maivideo.top/static/exports/pixvideo_upgrade.mp4") {
            return new Response(Buffer.alloc(40_000, 3), { status: 200, headers: { "Content-Type": "video/mp4" } });
          }
          throw new Error("Unexpected fetch URL: " + target);
        };

        const asset = await provider.generateMaiVideoSalesSegment({
          userId: "test-user",
          prompt: "Test dynamic timeout upgrade",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          model: { id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, supportsOffPeak: true, supportsAudio: true },
          quality: "1080p",
          offPeak: true,
          audio: true,
          signal: new AbortController().signal,
        });
        assert.equal(asset.status, "ready");
        assert.equal(pollCount, 2);
      } finally {
        Date.now = originalDateNow;
        delete process.env.MAIVIDEO_VIDEO_TIMEOUT_MS;
        fs.rmSync(outPath, { force: true });
      }
    }

    // 4c. generateMaiVideoPixverseV6ReferenceSegment (>25 hours)
    {
      const baseNow = 1_700_000_000_000;
      let fakeNow = baseNow;
      let pollCount = 0;
      Date.now = () => fakeNow;
      const outPath = path.join(process.cwd(), "data", "tmp-test-pixverse-v6-ref.mp4");
      try {
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/pixverse-video/bulk")) {
            return new Response(JSON.stringify({
              success: true,
              job: { id: "pixbulk_ref_1", status: "queued", off_peak_timeout_seconds: 0 },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target.endsWith("/api/pixverse-video/bulk/pixbulk_ref_1")) {
            pollCount += 1;
            if (pollCount === 1) {
              fakeNow = baseNow + 25 * 60 * 60 * 1000;
              return new Response(JSON.stringify({
                success: true,
                job: { id: "pixbulk_ref_1", status: "running", off_peak_timeout_seconds: 0 },
              }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            return new Response(JSON.stringify({
              success: true,
              job: { id: "pixbulk_ref_1", status: "completed", file_url: "/static/exports/pixbulk_ref_1.mp4" },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target === "https://maivideo.top/static/exports/pixbulk_ref_1.mp4") {
            return new Response(Buffer.alloc(40_000, 4), { status: 200, headers: { "Content-Type": "video/mp4" } });
          }
          throw new Error("Unexpected fetch URL: " + target);
        };

        const asset = await provider.generateMaiVideoPixverseV6ReferenceSegment({
          prompt: "Ref test",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          referenceVideo: new File([Buffer.alloc(1024, 9)], "ref.mp4", { type: "video/mp4" }),
          authToken: "member-session",
          model: { id: "v6", label: "v6", provider: "maivideo", qualities: ["720p"], minDurationSec: 5, maxDurationSec: 15, offPeakTimeoutSeconds: 0 },
          quality: "720p",
          signal: new AbortController().signal,
        });
        assert.equal(asset.status, "ready");
        assert.equal(pollCount, 2);
      } finally {
        Date.now = originalDateNow;
        fs.rmSync(outPath, { force: true });
      }
    }

    // 4d. generateSalesVideoSegment (Higgsfield, >25 hours)
    {
      const baseNow = 1_700_000_000_000;
      let fakeNow = baseNow;
      let pollCount = 0;
      delete process.env.HIGGSFIELD_VIDEO_TIMEOUT_MS;
      Date.now = () => fakeNow;
      const outPath = path.join(process.cwd(), "data", "tmp-test-higgsfield-unlimited.mp4");
      try {
        global.fetch = async (url) => {
          const target = String(url);
          if (target.endsWith("/api/higgsfield/video")) {
            return new Response(JSON.stringify({
              success: true,
              job: { id: "hfvid_unlimited", status: "queued" },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target.endsWith("/api/higgsfield/jobs/hfvid_unlimited")) {
            pollCount += 1;
            if (pollCount === 1) {
              fakeNow = baseNow + 25 * 60 * 60 * 1000;
              return new Response(JSON.stringify({
                success: true,
                job: { id: "hfvid_unlimited", status: "running" },
              }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            return new Response(JSON.stringify({
              success: true,
              job: { id: "hfvid_unlimited", status: "completed", result: { file_url: "/files/hfvid_unlimited.mp4" } },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          if (target === "https://maivideo.top/files/hfvid_unlimited.mp4") {
            return new Response(Buffer.alloc(40_000, 5), { status: 200, headers: { "Content-Type": "video/mp4" } });
          }
          throw new Error("Unexpected fetch URL: " + target);
        };

        const asset = await provider.generateSalesVideoSegment({
          prompt: "Higgsfield unlimited wait",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          providerAuthToken: "member-session",
          signal: new AbortController().signal,
          audio: true,
        });
        assert.equal(asset.status, "ready");
        assert.equal(pollCount, 2);
      } finally {
        Date.now = originalDateNow;
        fs.rmSync(outPath, { force: true });
      }
    }

    // 4e. AbortController still cancels immediately
    {
      const controller = new AbortController();
      const outPath = path.join(process.cwd(), "data", "tmp-test-maivideo-abort.mp4");
      global.fetch = async (url) => {
        const target = String(url);
        if (target.endsWith("/api/v1/video-generation")) {
          return new Response(JSON.stringify({
            success: true,
            job_id: "pixvideo_abort",
            status: "queued",
            job: { id: "pixvideo_abort", status: "queued", timeout_seconds: 0 },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target.endsWith("/api/v1/video-generation/pixvideo_abort")) {
          controller.abort(new Error("USER_CANCELLED"));
          return new Response(JSON.stringify({
            success: true,
            status: "running",
            job: { id: "pixvideo_abort", status: "running", timeout_seconds: 0 },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        throw new Error("Unexpected fetch URL: " + target);
      };

      await assert.rejects(
        () => provider.generateMaiVideoSalesSegment({
          userId: "test-user",
          prompt: "Abort test",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          model: { id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, supportsOffPeak: true, supportsAudio: true },
          quality: "1080p",
          offPeak: true,
          audio: true,
          signal: controller.signal,
        }),
        /USER_CANCELLED/,
      );
      fs.rmSync(outPath, { force: true });
    }

    // 4f. Terminal status: "error" still throws immediately with job.items[0].error
    {
      const outPath = path.join(process.cwd(), "data", "tmp-test-maivideo-error.mp4");
      global.fetch = async (url) => {
        const target = String(url);
        if (target.endsWith("/api/v1/video-generation")) {
          return new Response(JSON.stringify({
            success: true,
            job_id: "pixvideo_err",
            status: "queued",
            job: { id: "pixvideo_err", status: "queued", timeout_seconds: 0 },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target.endsWith("/api/v1/video-generation/pixvideo_err")) {
          return new Response(JSON.stringify({
            success: true,
            status: "error",
            job: {
              id: "pixvideo_err",
              status: "error",
              items: [{ error: "PixVerse policy rejected prompt" }],
            },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        throw new Error("Unexpected fetch URL: " + target);
      };

      await assert.rejects(
        () => provider.generateMaiVideoSalesSegment({
          userId: "test-user",
          prompt: "Error test",
          outputPath: outPath,
          aspectRatio: "16:9",
          durationSec: 5,
          references: [tinyPngDataUrl],
          model: { id: "v6", label: "v6", qualities: ["1080p"], minDurationSec: 5, maxDurationSec: 15, supportsOffPeak: true, supportsAudio: true },
          quality: "1080p",
          offPeak: true,
          audio: true,
          signal: new AbortController().signal,
        }),
        /PixVerse policy rejected prompt/,
      );
      fs.rmSync(outPath, { force: true });
    }

    // 5. createSalesVideoSignal
    delete process.env.SALES_VIDEO_TIMEOUT_MS;
    assert.equal(recovery.createSalesVideoSignal().aborted, false);
    process.env.SALES_VIDEO_TIMEOUT_MS = "0";
    assert.equal(recovery.createSalesVideoSignal().aborted, false);
    process.env.SALES_VIDEO_TIMEOUT_MS = "15";
    const timedSignal = recovery.createSalesVideoSignal();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(timedSignal.aborted, true);
    delete process.env.SALES_VIDEO_TIMEOUT_MS;

    // 6. canResumeVideoQueueJob & recoverInterruptedVideoQueue for maivideo job
    const maiVideoJob = {
      id: "job-maivideo-1",
      sceneId: "S001",
      chunkId: "A01",
      provider: "maivideo",
      status: "running",
      attempt: 1,
      maxAttempts: 3,
      maiVideoJobId: "pixvideo_saved_1",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    };
    assert.equal(videoQueueRuntime.canResumeVideoQueueJob(maiVideoJob), true);
    const queue = {
      status: "running",
      concurrency: 1,
      updatedAt: "2026-12-04T00:00:00.000Z",
      jobs: [{ ...maiVideoJob }],
    };
    const recoveredCount = videoQueueRuntime.recoverInterruptedVideoQueue(queue, "2026-12-04T01:00:00.000Z");
    assert.equal(recoveredCount, 1);
    assert.equal(queue.jobs[0].status, "queued");
    assert.equal(queue.jobs[0].retryStrategy, "same_task");
    assert.equal(queue.jobs[0].stage, undefined);
    assert.match(queue.jobs[0].error, /MaiVideo/);

    console.log("Passed: MaiVideo & Higgsfield unlimited video timeout, dynamic timeout upgrade, sales video signal, and queue recovery.");
  } finally {
    global.fetch = originalFetch;
    Date.now = originalDateNow;
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
