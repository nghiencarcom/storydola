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
  "./provider-poll-coordinator": {
    runMaiVideoStatusPoll: async (_u, _h, _s, fn) => fn(_u),
    runPacedPollRequest: async (_u, _h, _s, fn) => fn(),
    runPacedSubmitRequest: async (input) => input.execute(),
  },
  "./seedance-accounts": {
    getSeedanceApiKey: async () => "test-seedance-key",
    getSeedanceApiSessionToken: async () => "test-session-token",
  },
  "./maivideo-api-keys": { getMaiVideoApiKey: async () => "" },
  "./novai-api-keys": {
    getNovAiApiKey: async () => "test-novai-key",
    getNovAiGrokPassApiKey: async () => "test-novai-grok-pass-key",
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

const utils = loadTs("app/lib/then-and-now-utils.ts");
const provider = loadTs("app/lib/media-provider.ts");

(async () => {
  // 1. buildAuthenticatedStaticUrl preserves /gateway-video? URLs
  const apiBase = "/api/maivideo/then-and-now";
  const gatewayVideoUrl = `${apiBase}/gateway-video?id=tanv-11111111-1111-4111-8111-111111111111&file=1`;
  assert.equal(utils.buildAuthenticatedStaticUrl(apiBase, gatewayVideoUrl), gatewayVideoUrl);

  // 2. fetchTransitionStatuses splits tanv-* and PixVerse job IDs
  const originalFetch = global.fetch;
  const fetchedUrls = [];
  try {
    global.fetch = async (url) => {
      const target = String(url);
      fetchedUrls.push(target);
      if (target.includes("/gateway-video?id=tanv-abc")) {
        return new Response(JSON.stringify({ id: "tanv-abc", status: "running", items: [{ index: 0, status: "running" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/api/pixverse-transition/bulk/status?")) {
        return new Response(JSON.stringify({
          jobs: [{ job_id: "pv-123", job: { id: "pv-123", status: "completed", items: [{ index: 0, status: "done" }] } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error("Unexpected fetch URL: " + target);
    };

    const collected = new Map();
    for await (const batch of utils.fetchTransitionStatuses(apiBase, ["tanv-abc", "pv-123"], AbortSignal.timeout(10_000))) {
      for (const [key, val] of batch.entries()) collected.set(key, val);
    }
    assert.equal(collected.get("tanv-abc")?.status, "running");
    assert.equal(collected.get("pv-123")?.status, "completed");
    assert.ok(fetchedUrls.some((u) => u.includes("/gateway-video?id=tanv-abc")));
    assert.ok(fetchedUrls.some((u) => u.includes("/api/pixverse-transition/bulk/status?job_ids=pv-123")));
  } finally {
    global.fetch = originalFetch;
  }

  // 3. stepGatewayVideo step 1 (create -> jobId) & step 2 (poll -> download mp4)
  const img1 = "data:image/png;base64," + (await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 0, b: 0 } },
  }).png().toBuffer()).toString("base64");
  const img2 = "data:image/png;base64," + (await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 0, g: 0, b: 255 } },
  }).png().toBuffer()).toString("base64");
  const outPath = path.join(process.cwd(), "data", "tmp-test-tan-muse-video.mp4");
  let postedBody = null;
  try {
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/v1/muse/videos/generations")) {
        postedBody = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "muse_task_tan_1", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.endsWith("/v1/muse/jobs/muse_task_tan_1")) {
        return new Response(JSON.stringify({
          id: "muse_task_tan_1",
          status: "completed",
          result_url: "https://cdn.example.com/muse-tan.mp4",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example.com/muse-tan.mp4") {
        return new Response(Buffer.alloc(40_000, 1), {
          status: 200,
          headers: { "Content-Type": "video/mp4" },
        });
      }
      throw new Error("Unexpected Muse fetch URL: " + target);
    };

    const step1 = await provider.stepGatewayVideo({
      userId: "test-user",
      providerAuthToken: "test-session-token",
      model: "muse-video",
      outputPath: outPath,
      prompt: "Smooth transition from then to now",
      ratio: "9:16",
      duration: 10,
      references: [img1, img2],
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(step1.jobId, "muse_task_tan_1");
    assert.equal(step1.asset, undefined);
    assert.ok(postedBody);
    assert.equal(postedBody.duration, 10);
    assert.equal(postedBody.ratio, "9:16");
    assert.equal(postedBody.reference_images.length, 2);
    assert.deepEqual(postedBody.reference_image_names, ["Image1", "Image2"]);

    const step2 = await provider.stepGatewayVideo({
      userId: "test-user",
      providerAuthToken: "test-session-token",
      model: "muse-video",
      outputPath: outPath,
      jobId: "muse_task_tan_1",
      signal: AbortSignal.timeout(10_000),
    });
    assert.ok(step2.asset, "Step 2 must return completed video asset");
    assert.equal(step2.asset.kind, "video");
    assert.equal(step2.asset.provider, "maivideo-video-muse");
    assert.equal(fs.existsSync(outPath), true);
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(outPath, { force: true });
  }

  // 4. Test images for Nov AI Grok SV9, Grok SV22, and Grok SV53
  const sv33Img1 = "data:image/png;base64," + (await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 240, g: 100, b: 50 } },
  }).png().toBuffer()).toString("base64");
  const sv33Img2 = "data:image/png;base64," + (await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 50, g: 100, b: 240 } },
  }).png().toBuffer()).toString("base64");

  // 5. stepGatewayVideo for Nov AI Grok 1.5 Vô hạn (SV9, SV22, SV53, SV75)
  for (const spec of [
    {
      model: "grok-imagine-video-1.5",
      expectedApiKey: "test-novai-grok-pass-key",
      serverId: "sv9",
      ratio: "21:9",
      expectedRatio: "16:9",
      duration: 7,
      expectedDuration: "6",
      expectedQuality: "1080p",
      checkFields: (body) => {
        assert.equal(body.mode, "15:i2v");
        assert.equal(body.image_url, "https://files.nov.ai.vn/m-1.jpg");
        assert.equal(body.last_frame_url, "https://files.nov.ai.vn/m-2.jpg");
        assert.equal(body.resolution, "1080p");
        assert.equal("seconds" in body, false, "SV9 must use duration, not seconds");
      },
    },
    {
      model: "grok-video-15",
      expectedApiKey: "test-novai-grok-pass-key",
      serverId: "sv22",
      ratio: "9:16",
      expectedRatio: "9:16",
      duration: 12,
      expectedDuration: undefined,
      checkFields: (body) => {
        assert.equal(body.mode, "frames");
        assert.equal(body.image_url, "https://files.nov.ai.vn/m-1.jpg");
        assert.equal(body.last_image_url, "https://files.nov.ai.vn/m-2.jpg");
        assert.equal(body.seconds, "12");
        assert.equal(body.resolution, "720p");
        assert.equal("duration" in body, false, "SV22 must use seconds, not duration");
      },
    },
    {
      model: "grok-video",
      expectedApiKey: "test-novai-grok-pass-key",
      serverId: "sv53",
      ratio: "4:3",
      expectedRatio: "16:9",
      duration: 10,
      expectedDuration: "10",
      expectedQuality: "720p",
      checkFields: (body) => {
        assert.equal(body.image_url, "https://files.nov.ai.vn/m-1.jpg");
        assert.equal(body.last_frame_url, "https://files.nov.ai.vn/m-2.jpg");
        assert.equal(body.resolution, "720p");
        assert.equal("mode" in body, false, "SV53 must NOT send mode");
      },
    },
    {
      model: "grok-video-7",
      expectedApiKey: "test-novai-grok-pass-key",
      serverId: "sv75",
      ratio: "21:9",
      expectedRatio: "21:9",
      duration: 9,
      expectedDuration: "9",
      expectedQuality: "720p",
      checkFields: (body) => {
        assert.equal(body.image_url, "https://files.nov.ai.vn/m-1.jpg");
        assert.equal(body.last_frame_url, "https://files.nov.ai.vn/m-2.jpg");
        assert.equal(body.resolution, "720p");
        assert.equal("mode" in body, false, "SV75 must NOT send mode");
      },
    },
    {
      model: "omni-flash-1-2-4",
      expectedApiKey: "test-novai-key",
      serverId: "sv72",
      ratio: "4:3",
      expectedRatio: "16:9",
      duration: 8,
      expectedDuration: "8",
      expectedQuality: "1080p",
      checkFields: (body) => {
        assert.equal(body.mode, "ref");
        assert.deepEqual(body.image_urls, ["https://files.nov.ai.vn/m-1.jpg", "https://files.nov.ai.vn/m-2.jpg"]);
        assert.equal(body.resolution, "1080p");
      },
    },
    {
      model: "minimax-h3-fast",
      expectedApiKey: "test-novai-key",
      serverId: "sv20",
      ratio: "21:9",
      expectedRatio: "16:9",
      duration: 10,
      expectedDuration: undefined,
      expectedQuality: "720p",
      checkFields: (body) => {
        assert.equal(body.mode, "first-last");
        assert.deepEqual(body.image_urls, ["https://files.nov.ai.vn/m-1.jpg", "https://files.nov.ai.vn/m-2.jpg"]);
        assert.equal(body.resolution, "720");
        assert.equal(body.audio, true);
        assert.equal("duration" in body, false, "H3 Fast SV20 must NOT send duration");
      },
    },
    {
      model: "minimax-h3-3",
      expectedApiKey: "test-novai-key",
      serverId: "sv20",
      ratio: "21:9",
      expectedRatio: "21:9",
      duration: 8,
      expectedDuration: "8",
      expectedQuality: "720p",
      checkFields: (body) => {
        assert.equal(body.mode, "first_last");
        assert.deepEqual(body.image_urls, ["https://files.nov.ai.vn/m-1.jpg", "https://files.nov.ai.vn/m-2.jpg"]);
        assert.equal(body.resolution, "720");
        assert.equal(body.audio_mode, "native");
        assert.equal(body.audio, true);
      },
    },
  ]) {
    const out = path.join(process.cwd(), "data", `tmp-test-${spec.serverId}.mp4`);
    let seq = 0;
    let posted = null;
    try {
      global.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.endsWith("/account/ai/uploads")) {
          seq += 1;
          return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/m-${seq}.jpg` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith("/v1/generations")) {
          assert.equal(
            (init.headers || {})["X-API-Key"],
            spec.expectedApiKey || "test-novai-key",
            `Unexpected API key for ${spec.model}`,
          );
          posted = JSON.parse(String(init.body || "{}"));
          return new Response(JSON.stringify({ id: `job_${spec.serverId}`, status: "queued" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith(`/v1/generations/job_${spec.serverId}`)) {
          return new Response(JSON.stringify({
            id: `job_${spec.serverId}`,
            status: "completed",
            output: { files: [{ type: "video", url: `https://cdn.example.com/${spec.serverId}.mp4` }] },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target === `https://cdn.example.com/${spec.serverId}.mp4`) {
          return new Response(Buffer.alloc(40_000, 3), { status: 200, headers: { "Content-Type": "video/mp4" } });
        }
        throw new Error("Unexpected fetch: " + target);
      };

      const step1 = await provider.stepGatewayVideo({
        userId: "test-user",
        providerAuthToken: "",
        model: spec.model,
        outputPath: out,
        prompt: `Test ${spec.serverId}`,
        ratio: spec.ratio,
        duration: spec.duration,
        references: [sv33Img1, sv33Img2],
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(step1.jobId, `job_${spec.serverId}`);
      assert.equal(posted.model, spec.expectedApiModel || spec.model);
      assert.equal(posted.server_id, spec.serverId);
      assert.equal(posted.strict, true);
      assert.equal(posted.aspect_ratio, spec.expectedRatio);
      if (spec.expectedDuration !== undefined) assert.equal(posted.duration, spec.expectedDuration);
      spec.checkFields(posted);

      const step2 = await provider.stepGatewayVideo({
        userId: "test-user",
        providerAuthToken: "",
        model: spec.model,
        outputPath: out,
        jobId: `job_${spec.serverId}`,
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(step2.asset?.provider, "novai");
      assert.equal(step2.asset?.model, spec.model);
      assert.equal(step2.asset?.quality, spec.expectedQuality || "720p");
      assert.equal(fs.existsSync(out), true);
    } finally {
      global.fetch = originalFetch;
      fs.rmSync(out, { force: true });
    }
  }

  console.log("Passed: Then And Now Muse.ai, Grok 1.5 Vô hạn (SV9/SV22/SV53/SV75), Omni 1.2 SV72, and H3 Minimax SV20 (Fast/VIP) video tests.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
