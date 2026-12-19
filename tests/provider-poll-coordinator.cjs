const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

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

function httpError(statusCode, detail, retryAfterMs) {
  const err = new Error(`${statusCode}: ${detail}`);
  err.statusCode = statusCode;
  if (retryAfterMs !== undefined) err.retryAfterMs = retryAfterMs;
  return err;
}

(async () => {
  const loadCoordinator = createTsLoader({});
  const coordinator = loadCoordinator("app/lib/provider-poll-coordinator.ts");
  const { runPacedPollRequest, runMaiVideoStatusPoll, runPacedSubmitRequest, resetPollCoordinatorForTests } = coordinator;

  // A failed batch must slow subsequent polls under the same key, not fan out.
  {
    const options = { baseCooldownMs: 100, minIntervalMs: 1, jitterMs: 0, batchWindowMs: 10 };
    const headers = { "X-API-Key": "fixture" };
    const base = "https://mai.test/api/v1/video-generation/";
    let count = 0;
    const results = await Promise.allSettled(Array.from({ length: 100 }, (_, id) =>
      runMaiVideoStatusPoll(base + id, headers, undefined, async () => {
        count++;
        throw httpError(503, "Service Unavailable", 100);
      }, options)));
    assert.equal(count, 1);
    assert.ok(results.every(r => r.status === "rejected" && r.reason.statusCode === 503));
    const start = Date.now();
    await runPacedPollRequest(base + "next", headers, undefined, async () => ({}), options);
    assert.ok(Date.now() - start >= 85);
  }

  // 1. 220 concurrent paced single-job polls hitting 429 escape deadlock and respect concurrency/cooldown
  {
    resetPollCoordinatorForTests();
    let inFlight = 0;
    let peakInFlight = 0;
    let totalCalls = 0;
    let cooldownUntil = 0;
    const headers = { "X-API-Key": "sk_test_single_key" };

    async function pollOne(idx) {
      while (true) {
        try {
          return await runPacedPollRequest(
            `https://seedance.example.test/v1/videos/task_${idx}`,
            headers,
            undefined,
            async () => {
              totalCalls += 1;
              inFlight += 1;
              peakInFlight = Math.max(peakInFlight, inFlight);
              try {
                await new Promise((r) => setTimeout(r, 2));
                const now = Date.now();
                // Simulate sliding rate-limit: first burst triggers 429 with 35ms cooldown;
                // hitting again before cooldown resets the cooldown (deadlock if uncoordinated).
                if (totalCalls <= 2 || now < cooldownUntil) {
                  cooldownUntil = now + 35;
                  throw httpError(429, "Rate limit exceeded", 35);
                }
                return { status: "completed", video_url: `https://seedance.example.test/out_${idx}.mp4` };
              } finally {
                inFlight -= 1;
              }
            },
            { pollIntervalMs: 10, maxConcurrency: 2, minIntervalMs: 2, baseCooldownMs: 35, jitterMs: 0 },
          );
        } catch (err) {
          if (err.statusCode !== 429) throw err;
          await new Promise((r) => setTimeout(r, err.retryAfterMs || 15));
        }
      }
    }

    const results = await Promise.all(Array.from({ length: 220 }, (_, i) => pollOne(i)));
    assert.equal(results.length, 220);
    assert.ok(peakInFlight <= 2, `Expected peakInFlight <= 2, got ${peakInFlight}`);
    results.forEach((res, i) => assert.equal(res.video_url, `https://seedance.example.test/out_${i}.mp4`));
    console.log(`Test 1 passed: 220 concurrent paced polls escaped 429 deadlock in ${totalCalls} HTTP calls (peak=${peakInFlight}).`);
  }

  // 2. 150 concurrent MaiVideo /api/v1/video-generation/{jobId} polls hitting 429 coalesce into /status?job_ids=...
  {
    resetPollCoordinatorForTests();
    let batchRequests = 0;
    let singleRequests = 0;
    let cooldownUntil = 0;
    const headers = { "X-API-Key": "sk_test_maivideo_batch" };

    async function pollMaiVideoOne(idx) {
      const jobId = `pixvideo_batch_${idx}`;
      while (true) {
        try {
          const payload = await runMaiVideoStatusPoll(
            `https://maivideo.example.test/api/v1/video-generation/${jobId}`,
            headers,
            undefined,
            async (targetUrl) => {
              const parsed = new URL(targetUrl);
              if (parsed.pathname === "/api/v1/video-generation/status") {
                batchRequests += 1;
                const now = Date.now();
                if (batchRequests === 1 || now < cooldownUntil) {
                  cooldownUntil = now + 35;
                  throw httpError(429, "Too Many Requests", 35);
                }
                const ids = parsed.searchParams.getAll("job_ids");
                assert.ok(ids.length >= 2 && ids.length <= 100, `Unexpected batch size ${ids.length}`);
                return {
                  success: true,
                  jobs: ids.map((id) => ({
                    job_id: id,
                    status: "completed",
                    videos: [{ file_url: `/static/exports/${id}.mp4` }],
                  })),
                  missing_job_ids: [],
                };
              }
              singleRequests += 1;
              throw new Error(`Unexpected single request: ${targetUrl}`);
            },
            { pollIntervalMs: 10, batchWindowMs: 25, maxBatchSize: 75, minIntervalMs: 2, baseCooldownMs: 35, jitterMs: 0 },
          );
          if (payload.status === "completed") return payload;
        } catch (err) {
          if (err.statusCode !== 429) throw err;
          await new Promise((r) => setTimeout(r, err.retryAfterMs || 15));
        }
      }
    }

    const results = await Promise.all(Array.from({ length: 150 }, (_, i) => pollMaiVideoOne(i)));
    assert.equal(results.length, 150);
    assert.equal(singleRequests, 0, "Expected all concurrent polls to coalesce into batch /status");
    assert.ok(batchRequests <= 12, `Expected <= 12 batch HTTP calls for 150 jobs, got ${batchRequests}`);
    results.forEach((res, i) => assert.equal(res.videos[0].file_url, `/static/exports/pixvideo_batch_${i}.mp4`));
    console.log(`Test 2 passed: 150 concurrent MaiVideo polls coalesced into ${batchRequests} batch HTTP calls.`);
  }

  // 3. Batch /status returning 404 falls back transparently to paced single-job GETs
  {
    resetPollCoordinatorForTests();
    let batchAttempts = 0;
    const singleUrls = [];
    const headers = { "X-API-Key": "sk_test_fallback" };

    const results = await Promise.all(
      ["pixvideo_fb_1", "pixvideo_fb_2", "pixvideo_fb_3"].map((id) =>
        runMaiVideoStatusPoll(
          `https://fallback.example.test/api/v1/video-generation/${id}`,
          headers,
          undefined,
          async (targetUrl) => {
            if (targetUrl.includes("/status?")) {
              batchAttempts += 1;
              throw httpError(404, "Not Found");
            }
            singleUrls.push(targetUrl);
            return { job_id: id, status: "completed", videos: [{ file_url: `/static/${id}.mp4` }] };
          },
          { pollIntervalMs: 10, batchWindowMs: 20, minIntervalMs: 1 },
        ),
      ),
    );
    assert.equal(batchAttempts, 1);
    assert.equal(singleUrls.length, 3);
    assert.equal(results[0].videos[0].file_url, "/static/pixvideo_fb_1.mp4");

    // Subsequent batch on same origin skips /status directly
    await Promise.all(
      ["pixvideo_fb_4", "pixvideo_fb_5"].map((id) =>
        runMaiVideoStatusPoll(
          `https://fallback.example.test/api/v1/video-generation/${id}`,
          headers,
          undefined,
          async (targetUrl) => {
            assert.ok(!targetUrl.includes("/status?"), "Should remember unsupported /status endpoint");
            return { job_id: id, status: "completed" };
          },
          { pollIntervalMs: 10, batchWindowMs: 20, minIntervalMs: 1 },
        ),
      ),
    );
    console.log("Test 3 passed: 404 on /status falls back cleanly to paced single-job GETs.");
  }

  // 4. Single-job poll calls direct URL without calling /status
  {
    resetPollCoordinatorForTests();
    const calledUrls = [];
    const res = await runMaiVideoStatusPoll(
      "https://single.example.test/api/v1/video-generation/pixvideo_only_one",
      { "X-API-Key": "sk_single" },
      undefined,
      async (targetUrl) => {
        calledUrls.push(targetUrl);
        return { status: "completed", videos: [{ file_url: "/static/only_one.mp4" }] };
      },
      { pollIntervalMs: 10, batchWindowMs: 15, minIntervalMs: 1 },
    );
    assert.deepEqual(calledUrls, ["https://single.example.test/api/v1/video-generation/pixvideo_only_one"]);
    assert.equal(res.status, "completed");
    console.log("Test 4 passed: Single-job poll calls direct URL without /status.");
  }

  // 5. AbortSignal cancels queued/sleeping pollers cleanly without leaking slots
  {
    resetPollCoordinatorForTests();
    const headers = { "X-API-Key": "sk_abort" };
    let releaseFirst;
    const firstGate = new Promise((r) => { releaseFirst = r; });

    const p1 = runPacedPollRequest(
      "https://abort.example.test/v1/jobs/1",
      headers,
      undefined,
      async () => {
        await firstGate;
        return { ok: 1 };
      },
      { pollIntervalMs: 10, maxConcurrency: 1, minIntervalMs: 1 },
    );

    const ac = new AbortController();
    const p2 = runPacedPollRequest(
      "https://abort.example.test/v1/jobs/2",
      headers,
      ac.signal,
      async () => {
        throw new Error("Aborted waiter must never execute");
      },
      { pollIntervalMs: 10, maxConcurrency: 1, minIntervalMs: 1 },
    );

    await new Promise((r) => setTimeout(r, 10));
    ac.abort(new Error("User cancelled"));
    await assert.rejects(p2, /User cancelled/);

    releaseFirst();
    assert.deepEqual(await p1, { ok: 1 });

    // Confirm slot is not leaked by running another request with maxConcurrency: 1
    const p3 = await runPacedPollRequest(
      "https://abort.example.test/v1/jobs/3",
      headers,
      undefined,
      async () => ({ ok: 3 }),
      { pollIntervalMs: 10, maxConcurrency: 1, minIntervalMs: 1 },
    );
    assert.deepEqual(p3, { ok: 3 });
    console.log("Test 5 passed: AbortSignal removes queued waiter without leaking concurrency slots.");
  }

  // 6. Different API keys / origins have independent cooldowns
  {
    resetPollCoordinatorForTests();
    const start = Date.now();
    await assert.rejects(
      runPacedPollRequest(
        "https://iso.example.test/v1/jobs/1",
        { "X-API-Key": "key_A" },
        undefined,
        async () => { throw httpError(429, "Slow down", 400); },
        { pollIntervalMs: 1000, baseCooldownMs: 400, jitterMs: 0 },
      ),
      /429/,
    );
    const resB = await runPacedPollRequest(
      "https://iso.example.test/v1/jobs/2",
      { "X-API-Key": "key_B" },
      undefined,
      async () => ({ ok: "B" }),
      { pollIntervalMs: 1000, minIntervalMs: 1 },
    );
    const elapsedB = Date.now() - start;
    assert.deepEqual(resB, { ok: "B" });
    assert.ok(elapsedB < 150, `key_B should not be blocked by key_A cooldown (took ${elapsedB}ms)`);
    console.log(`Test 6 passed: Different API keys have independent cooldowns (key_B took ${elapsedB}ms).`);
  }

  // 7. End-to-end pollJob integration via media-provider.ts (32 concurrent MaiVideo video jobs hitting 429)
  {
    let postRetryCalls = 0;
    let pollRetryCalls = 0;
    let batchPollCount = 0;
    let singlePollCount = 0;
    let cooldownUntil = 0;
    const jobCount = 32;
    const tmpPaths = [];

    const stubbedLoader = createTsLoader({
      "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
      "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
      "./provider-request-retry": {
        providerRequestWithRetry: async (signal, fn) => {
          postRetryCalls += 1;
          signal?.throwIfAborted?.();
          return fn();
        },
      },
      "./seedance-accounts": {
        getSeedanceApiKey: async () => "test-seedance-key",
        getSeedanceApiSessionToken: async () => "test-session-token",
      },
      "./maivideo-api-keys": { getMaiVideoApiKey: async () => "sk_live_integration_test" },
      "./auth-server": { getCurrentUserId: async () => "test-user" },
      "./data-directory": { dataPath: (...parts) => path.join(process.cwd(), "data", ...parts) },
      "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
      "./sales-video-storage": {
        saveSalesVideoProject: async () => {},
        salesVideoOwnerDirectory: () => path.join(process.cwd(), "data"),
      },
    });

    const provider = stubbedLoader("app/lib/media-provider.ts");
    const coordinatorMod = stubbedLoader("app/lib/provider-poll-coordinator.ts");
    coordinatorMod.resetPollCoordinatorForTests();

    const originalFetch = global.fetch;
    const savedPollEnv = process.env.MAIVIDEO_POLL_INTERVAL_MS;
    const savedVideoPollEnv = process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS;
    process.env.MAIVIDEO_POLL_INTERVAL_MS = "15";
    process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS = "15";

    const tinyPngDataUrl = "data:image/png;base64," + (await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 160, b: 80 } },
    }).png().toBuffer()).toString("base64");

    try {
      let createdCounter = 0;
      const fakeMp4 = Buffer.alloc(40_000, 7);
      global.fetch = async (url, init) => {
        const target = String(url);
        const method = (init?.method || "GET").toUpperCase();
        if (method === "POST" && target.endsWith("/api/v1/video-generation")) {
          createdCounter += 1;
          const jobId = `pixvideo_e2e_${createdCounter}`;
          return new Response(JSON.stringify({
            success: true,
            job_id: jobId,
            status: "queued",
            status_url: `/api/v1/video-generation/${jobId}`,
            job: { id: jobId, status: "queued", timeout_seconds: 0 },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        const parsed = new URL(target);
        if (method === "GET" && parsed.pathname === "/api/v1/video-generation/status") {
          batchPollCount += 1;
          const now = Date.now();
          if (batchPollCount === 1 || now < cooldownUntil) {
            pollRetryCalls += 1;
            cooldownUntil = now + 40;
            return new Response(JSON.stringify({ detail: "Bạn thao tác quá nhanh. Vui lòng thử lại sau 1 giây." }), {
              status: 429,
              headers: { "Content-Type": "application/json", "Retry-After": "0" },
            });
          }
          const ids = parsed.searchParams.getAll("job_ids");
          return new Response(JSON.stringify({
            success: true,
            jobs: ids.map((id) => ({
              success: true,
              job_id: id,
              status: "completed",
              videos: [{ file_url: `/static/exports/${id}.mp4` }],
            })),
            missing_job_ids: [],
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (method === "GET" && parsed.pathname.startsWith("/api/v1/video-generation/pixvideo_e2e_")) {
          singlePollCount += 1;
          const id = parsed.pathname.split("/").pop();
          return new Response(JSON.stringify({
            success: true,
            job_id: id,
            status: "completed",
            videos: [{ file_url: `/static/exports/${id}.mp4` }],
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (method === "GET" && parsed.pathname.startsWith("/static/exports/pixvideo_e2e_")) {
          return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
        }
        throw new Error(`Unexpected fetch ${method} ${target}`);
      };

      const model = {
        id: "seedance-2.0-fast",
        label: "Seedance 2.0 · PixVerse",
        provider: "maivideo",
        qualities: ["720p"],
        minDurationSec: 5,
        maxDurationSec: 15,
        supportsOffPeak: false,
        supportsAudio: true,
      };

      const assets = await Promise.all(
        Array.from({ length: jobCount }, (_, idx) => {
          const outPath = path.join(process.cwd(), "data", `tmp-test-poll-coord-${idx}.mp4`);
          tmpPaths.push(outPath);
          return provider.generateMaiVideoSalesSegment({
            userId: "test-user",
            prompt: `Scene ${idx + 1}`,
            outputPath: outPath,
            aspectRatio: "16:9",
            durationSec: 5,
            references: [tinyPngDataUrl],
            model,
            quality: "720p",
            offPeak: false,
            audio: true,
            signal: new AbortController().signal,
          });
        }),
      );

      assert.equal(assets.length, jobCount);
      for (const asset of assets) assert.equal(asset.status, "ready");
      assert.equal(postRetryCalls, jobCount, "providerRequestWithRetry must only wrap POST submissions, not GET polls");
      assert.ok(batchPollCount >= 2 && batchPollCount <= 10, `Expected 2..10 batch polls, got ${batchPollCount} (single=${singlePollCount})`);
      console.log(`Test 7 passed: ${jobCount} concurrent MaiVideo Seedance jobs recovered from 429 in ${batchPollCount} batch polls (single=${singlePollCount}, 429s=${pollRetryCalls}).`);
    } finally {
      global.fetch = originalFetch;
      if (savedPollEnv === undefined) delete process.env.MAIVIDEO_POLL_INTERVAL_MS;
      else process.env.MAIVIDEO_POLL_INTERVAL_MS = savedPollEnv;
      if (savedVideoPollEnv === undefined) delete process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS;
      else process.env.MAIVIDEO_VIDEO_POLL_INTERVAL_MS = savedVideoPollEnv;
      for (const p of tmpPaths) fs.rmSync(p, { force: true });
    }
  }

  // 8. runPacedSubmitRequest caps peak POST concurrency while letting 15 run simultaneously
  {
    resetPollCoordinatorForTests();
    const headers = { "X-API-Key": "sk_submit_test" };
    const url = "https://submit.example.test/api/v1/video-generation";

    // 8a: 15 concurrent submissions all enter flight simultaneously under default cap (20)
    let inFlight15 = 0;
    let peak15 = 0;
    let release15;
    const gate15 = new Promise((r) => { release15 = r; });
    await Promise.all(
      Array.from({ length: 15 }, (_, idx) =>
        runPacedSubmitRequest({
          url,
          headers,
          execute: async () => {
            inFlight15 += 1;
            peak15 = Math.max(peak15, inFlight15);
            if (inFlight15 === 15) release15();
            await gate15;
            inFlight15 -= 1;
            return idx;
          },
        }),
      ),
    );
    assert.equal(peak15, 15, `expected 15 parallel submits under default cap 20, saw ${peak15}`);

    // 8b: 45 concurrent submissions cap peak at 20 under default limit
    let inFlight45 = 0;
    let peak45 = 0;
    await Promise.all(
      Array.from({ length: 45 }, (_, idx) =>
        runPacedSubmitRequest({
          url,
          headers,
          execute: async () => {
            inFlight45 += 1;
            peak45 = Math.max(peak45, inFlight45);
            await new Promise((r) => setTimeout(r, 15));
            inFlight45 -= 1;
            return idx;
          },
        }),
      ),
    );
    assert.equal(peak45, 20, `expected default submit cap of 20 across 45 calls, saw ${peak45}`);

    // 8c: explicit maxConcurrency: 4 caps peak at 4 and aborting a queued caller skips execute
    let inFlight4 = 0;
    let peak4 = 0;
    let releaseHolders;
    const holdersGate = new Promise((r) => { releaseHolders = r; });
    let holdersAtCap = 0;
    let releaseReady;
    const readyPromise = new Promise((r) => { releaseReady = r; });

    const ac = new AbortController();
    const queuedExecutes = [];
    const promises = Array.from({ length: 20 }, (_, idx) => {
      if (idx === 19) {
        return runPacedSubmitRequest({
          url,
          headers,
          signal: ac.signal,
          maxConcurrency: 4,
          execute: async () => {
            queuedExecutes.push(idx);
            return idx;
          },
        });
      }
      return runPacedSubmitRequest({
        url,
        headers,
        maxConcurrency: 4,
        execute: async () => {
          inFlight4 += 1;
          peak4 = Math.max(peak4, inFlight4);
          if (idx < 4) {
            holdersAtCap += 1;
            if (holdersAtCap === 4) releaseReady();
            await holdersGate;
          } else {
            await new Promise((r) => setTimeout(r, 8));
          }
          inFlight4 -= 1;
          return idx;
        },
      });
    });

    await readyPromise;
    ac.abort(new Error("ABORTED_WHILE_QUEUED"));
    releaseHolders();

    const settled = await Promise.allSettled(promises);
    for (let i = 0; i < 19; i += 1) {
      assert.equal(settled[i].status, "fulfilled", `submit ${i} should succeed`);
    }
    assert.equal(settled[19].status, "rejected");
    assert.match(settled[19].reason.message, /ABORTED_WHILE_QUEUED/);
    assert.equal(queuedExecutes.length, 0, "aborted queued submit must not run execute");
    assert.equal(peak4, 4, `expected explicit maxConcurrency 4, saw ${peak4}`);
    console.log(`Test 8 passed: runPacedSubmitRequest handles 15 (${peak15}), 45 (${peak45}), and 20@cap4 (${peak4}) cleanly.`);
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
