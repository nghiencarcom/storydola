const assert = require("node:assert/strict");
process.env.HIGGSFIELD_VIDEO_POLL_INTERVAL_MS = "1000";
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

(async () => {
  // 1. Settings & legacy Seedance 2.0 migration
  assert.equal(settings.HIGGSFIELD_HAPPY_WAN_MODEL_ID, "higgsfield-happywan");
  assert.equal(settings.isHiggsfieldHappyWanModel("higgsfield-happywan"), true);
  assert.equal(settings.isHiggsfieldHappyWanModel("happy_wan"), true);
  assert.equal(settings.isHiggsfieldHappyWanModel("happy-wan"), true);
  assert.equal(settings.isHiggsfieldHappyWanModel("happywan"), true);
  assert.equal(settings.isHiggsfieldVideoModel("higgsfield-happywan", "higgsfield"), true);
  assert.equal(settings.videoModelDisplayName("higgsfield-happywan", "higgsfield"), "HappyWan · Higgsfield");
  assert.equal(settings.videoModelDisplayName("higgsfield-seedance-2.0", "higgsfield"), "HappyWan · Higgsfield");

  const migratedLegacy = settings.resolveMediaGenerationSettings({
    videoProvider: "higgsfield",
    videoModel: "higgsfield-seedance-2.0",
    videoQuality: "720p",
    videoDurationSec: 10,
  });
  assert.equal(migratedLegacy.videoProvider, "higgsfield");
  assert.equal(migratedLegacy.videoModel, "higgsfield-happywan");
  assert.equal(migratedLegacy.videoQuality, "720p");

  const migratedLegacyUnderscore = settings.resolveMediaGenerationSettings({
    videoModel: "seedance_2_0",
  });
  assert.equal(migratedLegacyUnderscore.videoProvider, "higgsfield");
  assert.equal(migratedLegacyUnderscore.videoModel, "higgsfield-happywan");

  const migratedLegacyWan = settings.resolveMediaGenerationSettings({
    videoProvider: "higgsfield",
    videoModel: "higgsfield-wan-3.0",
  });
  assert.equal(migratedLegacyWan.videoProvider, "higgsfield");
  assert.equal(migratedLegacyWan.videoModel, "higgsfield-happywan");

  const migratedLegacyWanUnderscore = settings.resolveMediaGenerationSettings({
    videoModel: "wan3_0",
  });
  assert.equal(migratedLegacyWanUnderscore.videoProvider, "higgsfield");
  assert.equal(migratedLegacyWanUnderscore.videoModel, "higgsfield-happywan");

  const resolved480p = settings.resolveMediaGenerationSettings({
    videoProvider: "higgsfield",
    videoModel: "higgsfield-happywan",
    videoQuality: "480p",
    videoDurationSec: 25,
    videoAudio: true,
  });
  assert.equal(resolved480p.videoModel, "higgsfield-happywan");
  assert.equal(resolved480p.videoQuality, "480p");
  assert.equal(resolved480p.videoDurationSec, 25);

  const resolvedInvalidQuality = settings.resolveMediaGenerationSettings({
    videoProvider: "higgsfield",
    videoModel: "happy_wan",
    videoQuality: "1080p",
    videoDurationSec: 1,
  });
  assert.equal(resolvedInvalidQuality.videoModel, "higgsfield-happywan");
  assert.equal(resolvedInvalidQuality.videoQuality, "720p");
  assert.equal(resolvedInvalidQuality.videoDurationSec, 2);

  // 2. Catalog verification (mock nov.ai.vn sync so test stays offline)
  const originalFetch = global.fetch;
  let catalog;
  try {
    global.fetch = async (url) => {
      if (String(url).includes("nov.ai.vn/api/v1/models/sync")) {
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error("Unexpected catalog fetch URL: " + String(url));
    };
    catalog = await provider.getMaiVideoModelCatalog("test-user");
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(
    catalog.videoModels.some((item) => item.provider === "higgsfield" && item.id === "higgsfield-seedance-2.0"),
    false,
    "Seedance 2.0 · Higgsfield must be removed from catalog",
  );
  assert.equal(
    catalog.videoModels.some((item) => item.provider === "higgsfield" && item.id === "higgsfield-wan-3.0"),
    false,
    "Wan 3.0 · Higgsfield must be removed from catalog",
  );
  const happyWanModel = catalog.videoModels.find(
    (item) => item.provider === "higgsfield" && item.id === "higgsfield-happywan",
  );
  assert.ok(happyWanModel, "Catalog must include HappyWan · Higgsfield");
  assert.deepEqual(Array.from(happyWanModel.qualities), ["480p", "720p"]);
  assert.deepEqual(Array.from(happyWanModel.aspectRatios), ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9"]);
  assert.equal(happyWanModel.minDurationSec, 2);
  assert.equal(happyWanModel.maxDurationSec, 30);
  assert.equal(happyWanModel.maxReferenceImages, 9);
  assert.equal(happyWanModel.promptMaxLength, 12_000);
  assert.equal(happyWanModel.supportsAudio, true);

  const salesHiggsfieldModels = salesTemplates.salesVideoHiggsfieldModels(catalog.videoModels, undefined, "9:16", true);
  assert.ok(salesHiggsfieldModels.some((item) => item.id === "higgsfield-happywan"));

  // 3. Mock fetch to verify multipart request for 480p and 720p without mode
  const requests = [];
  const tinyPngDataUrl = "data:image/png;base64," + (await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 200, b: 100 } },
  }).png().toBuffer()).toString("base64");
  const outPath480 = path.join(process.cwd(), "data", "tmp-test-happywan-480.mp4");
  const outPath720 = path.join(process.cwd(), "data", "tmp-test-happywan-720.mp4");
  try {
    let jobSeq = 0;
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/api/higgsfield/video")) {
        jobSeq += 1;
        const entries = [];
        for (const [key, val] of init.body.entries()) {
          entries.push([key, typeof val === "string" ? val : { name: val.name, type: val.type, size: val.size }]);
        }
        requests.push({ target, headers: init.headers, entries });
        return new Response(JSON.stringify({ success: true, job: { id: `hfvid_hw_${jobSeq}`, status: "queued" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/api/higgsfield/jobs/hfvid_hw_")) {
        const id = target.split("/").pop();
        return new Response(JSON.stringify({
          success: true,
          job: {
            id,
            status: "completed",
            result: { file_url: `https://maivideo.top/files/${id}.mp4` },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target.startsWith("https://maivideo.top/files/hfvid_hw_")) {
        return new Response(Buffer.alloc(40_000, 1), { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error("Unexpected fetch URL: " + target);
    };

    const asset480 = await provider.generateSalesVideoSegment({
      prompt: "HappyWan 480p test",
      outputPath: outPath480,
      aspectRatio: "16:9",
      durationSec: 12,
      references: [tinyPngDataUrl],
      referenceNames: ["Image1"],
      providerAuthToken: "member-session-token",
      signal: AbortSignal.timeout(30_000),
      audio: true,
      model: happyWanModel,
      quality: "480p",
    });

    const asset720 = await provider.generateSalesVideoSegment({
      prompt: "HappyWan 720p test",
      outputPath: outPath720,
      aspectRatio: "9:16",
      durationSec: 8,
      references: [tinyPngDataUrl],
      referenceNames: ["Image1"],
      providerAuthToken: "member-session-token",
      signal: AbortSignal.timeout(30_000),
      audio: true,
      model: happyWanModel,
      quality: "720p",
    });

    assert.equal(requests.length, 2);
    const fields480 = new Map(requests[0].entries);
    assert.equal(fields480.get("model"), "happy_wan");
    assert.equal(fields480.get("resolution"), "480p");
    assert.equal(fields480.get("duration"), "12");
    assert.equal(fields480.get("sound"), "true");
    assert.equal(fields480.has("mode"), false, "HappyWan must NOT send mode");
    assert.equal(asset480.model, "higgsfield-happywan");
    assert.equal(asset480.quality, "480p");

    const fields720 = new Map(requests[1].entries);
    assert.equal(fields720.get("model"), "happy_wan");
    assert.equal(fields720.get("resolution"), "720p");
    assert.equal(fields720.get("duration"), "8");
    assert.equal(fields720.get("sound"), "true");
    assert.equal(fields720.has("mode"), false, "HappyWan must NOT send mode");
    assert.equal(asset720.model, "higgsfield-happywan");
    assert.equal(asset720.quality, "720p");
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(outPath480, { force: true });
    fs.rmSync(outPath720, { force: true });
  }

  console.log("Passed: Higgsfield HappyWan settings, legacy Seedance 2.0 migration, catalog, and 480p/720p multipart payload.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
