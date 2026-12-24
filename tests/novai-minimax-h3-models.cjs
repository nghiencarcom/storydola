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

(async () => {
  // 1. Settings normalization for SV32 MiniMax H3 Max and SV20 H3 MiniMax VIP; removed H3 models migrate to SV32.
  for (const legacy of ["minimax-h3-max-v2-720p", "minimax-h3-max-zl", "minimax-h3-enhanced"]) {
    const migrated = settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: legacy, videoQuality: "768p", videoDurationSec: 7 });
    assert.equal(migrated.videoProvider, "novai");
    assert.equal(migrated.videoModel, "novai-h3-max-sv32");
    assert.equal(migrated.videoQuality, "768p");
    assert.equal(migrated.videoDurationSec, 8);
    assert.equal(settings.resolveMediaGenerationSettings({ videoModel: legacy }).videoProvider, "novai");
  }
  assert.equal(settings.resolveMediaGenerationSettings({ videoModel: "h3-max-768p" }).videoModel, "novai-h3-max-sv32");
  assert.equal(settings.resolveMediaGenerationSettings({ videoModel: "h3-max-768p", videoQuality: "768p" }).videoQuality, "768p");
  assert.equal(settings.NOVAI_MINIMAX_H3_SV33_MODEL_ID, undefined, "SV33 constants must be removed");
  assert.equal(settings.NOVAI_MINIMAX_H3_RH_MODEL_ID, undefined, "H3-RH constants must be removed");

  const h3Vip = settings.resolveMediaGenerationSettings({
    videoModel: "minimax-h3-3",
    videoQuality: "2k-upscale",
    videoDurationSec: 7,
  });
  assert.equal(h3Vip.videoProvider, "novai");
  assert.equal(h3Vip.videoModel, "minimax-h3-3");
  assert.equal(h3Vip.videoQuality, "2K");
  assert.equal(h3Vip.videoDurationSec, 8);
  assert.equal(
    settings.resolveMediaGenerationSettings({ videoModel: "minimax-h3-3", videoDurationSec: 16 }).videoDurationSec,
    18,
  );
  assert.equal(
    settings.resolveMediaGenerationSettings({ videoModel: "minimax-h3-3", videoDurationSec: 20 }).videoDurationSec,
    20,
  );
  for (const [raw, expected] of [["720", "720p"], ["768", "768p"], ["1080", "1080p"], ["2k-upscale", "2K"], ["4k-upscale", "4K"]]) {
    assert.equal(settings.novAiVideoQuality("minimax-h3-3", raw), expected);
  }

  // Ensure MaxH3 minimax-h3-max remains separate and unaffected
  assert.equal(settings.isMaxH3VideoModel("minimax-h3-max"), true);
  assert.equal(settings.isMaxH3VideoModel("novai-h3-max-sv32"), false);
  assert.equal(settings.isMaxH3VideoModel("minimax-h3-3"), false);

  // 2. Model catalog verification
  const catalog = await provider.getMaiVideoModelCatalog("test-user");
  const vipSv20Option = catalog.videoModels.find((item) => item.id === "minimax-h3-3" && item.provider === "novai");

  for (const removed of ["minimax-h3-max-v2-720p", "minimax-h3-max-zl", "minimax-h3-enhanced", "novai-h3-max-turbo-sv32"]) {
    assert.equal(catalog.videoModels.some((item) => item.id === removed), false, `${removed} must be removed from the catalog`);
  }
  const sv32Option = catalog.videoModels.find((item) => item.id === "novai-h3-max-sv32" && item.provider === "novai");
  assert.ok(sv32Option, "Catalog must include novai-h3-max-sv32 under novai");
  assert.equal(sv32Option.label, "Minimax H3 Max SV32");
  assert.deepEqual(sv32Option.qualities, ["1080p", "768p"]);
  assert.deepEqual(sv32Option.supportedDurationsSec, [3, 4, 5, 6, 8, 10, 12, 15]);
  assert.equal(sv32Option.maxReferenceImages, 9);
  assert.ok(vipSv20Option, "Catalog must include minimax-h3-3 under novai");
  assert.deepEqual(vipSv20Option.qualities, ["1080p", "768p", "720p", "2K", "4K"]);
  assert.deepEqual(vipSv20Option.aspectRatios, ["16:9", "9:16", "1:1", "4:3", "3:4"]);
  assert.deepEqual(vipSv20Option.supportedDurationsSec, [4, 5, 6, 8, 10, 12, 15, 18, 20]);
  assert.equal(vipSv20Option.maxReferenceImages, 9);
  assert.equal(vipSv20Option.promptMaxLength, 50_000);

  const sv32Settings = settings.resolveMediaGenerationSettings({ videoModel: "novai-h3-max-sv32", videoQuality: "768p", videoDurationSec: 7 });
  assert.equal(sv32Settings.videoProvider, "novai");
  assert.equal(sv32Settings.videoModel, "novai-h3-max-sv32");
  assert.equal(sv32Settings.videoQuality, "768p");
  assert.equal(sv32Settings.videoDurationSec, 8);
  assert.equal(settings.resolveMediaGenerationSettings({ videoModel: "novai-h3-max-sv32", videoQuality: "480p" }).videoQuality, "1080p");
  assert.equal(settings.resolveMediaGenerationSettings({ videoModel: "h3-max-1080p" }).videoModel, "novai-h3-max-sv32");
  assert.equal(settings.novAiH3MaxSv32ApiModel("768p"), "h3-max-768p");
  assert.equal(settings.novAiH3MaxSv32ApiModel("1080p"), "h3-max-1080p");
  assert.equal(settings.videoModelDisplayName("novai-h3-max-sv32", "novai"), "Minimax H3 Max SV32");

  // 3. Display names
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "minimax-h3-3" }),
    settings.NOVAI_MINIMAX_H3_VIP_SV20_MODEL_LABEL,
  );
  assert.equal(settings.videoModelDisplayName("minimax-h3-3", "novai"), settings.NOVAI_MINIMAX_H3_VIP_SV20_MODEL_LABEL);

  // 4. End-to-end mocked generation payload verification
  const tmpDir = path.join(process.cwd(), "data", `tmp-test-novai-minimax-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const tinyPngBuffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 24, g: 144, b: 255 } },
  }).png().toBuffer();
  const tinyPngDataUrl = `data:image/png;base64,${tinyPngBuffer.toString("base64")}`;

  const fakeMp4 = Buffer.alloc(40_000, 0);
  Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
  ]).copy(fakeMp4, 0);

  let capturedRequests = [];
  let uploadCounter = 0;
  let jobCounter = 0;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target === "https://nov.ai.vn/api/account/ai/uploads") {
      assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
      uploadCounter += 1;
      return new Response(JSON.stringify({ url: `https://nov.ai.vn/uploads/ai/inputs/ref-${uploadCounter}.png` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (target === "https://nov.ai.vn/api/v1/generations") {
      jobCounter += 1;
      const jobId = `gen_minimax_${jobCounter}`;
      capturedRequests.push({
        headers: init.headers || {},
        body: JSON.parse(String(init.body || "{}")),
      });
      return new Response(JSON.stringify({ id: jobId, status: "queued" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (target.startsWith("https://nov.ai.vn/api/v1/generations/gen_minimax_")) {
      assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
      return new Response(JSON.stringify({
        id: target.split("/").pop(),
        status: "succeeded",
        output: { files: [{ url: "https://cdn.example-novai.test/outputs/minimax.mp4", type: "video" }] },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (target === "https://cdn.example-novai.test/outputs/minimax.mp4") {
      return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
    }
    throw new Error(`Unexpected fetch URL in minimax test: ${target}`);
  };

  try {
    // 4-pre. SV32 Max 1080p: package h3-max-1080p, Image N tokens, image_urls / single image_url
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo(
      "@Image1 meets @Image2",
      path.join(tmpDir, "sv32-refs.mp4"),
      "21:9",
      [tinyPngDataUrl, tinyPngDataUrl],
      { ...sv32Settings, videoDurationSec: 10, videoQuality: "1080p" },
      "test-user",
    );
    assert.deepEqual(capturedRequests[0].body, {
      model: "h3-max-1080p",
      server_id: "sv32",
      strict: true,
      prompt: "Image 1 meets Image 2",
      aspect_ratio: "21:9",
      duration: "10",
      prompt_mode: "disabled",
      upscale4k: "goc",
      image_urls: [
        "https://nov.ai.vn/uploads/ai/inputs/ref-1.png",
        "https://nov.ai.vn/uploads/ai/inputs/ref-2.png",
      ],
    });
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo(
      "Slow push in",
      path.join(tmpDir, "sv32-frame.mp4"),
      "16:9",
      [tinyPngDataUrl],
      { ...sv32Settings, videoDurationSec: 5, videoQuality: "768p" },
      "test-user",
      undefined, undefined, undefined, undefined,
      { singleSceneFrame: true },
    );
    assert.equal(capturedRequests[0].body.model, "h3-max-768p");
    assert.equal(capturedRequests[0].body.server_id, "sv32");
    assert.equal(capturedRequests[0].body.strict, true);
    assert.equal(capturedRequests[0].body.image_url, "https://nov.ai.vn/uploads/ai/inputs/ref-1.png");
    assert.equal(capturedRequests[0].body.image_urls, undefined);
    await assert.rejects(
      () => provider.generateNovAiGrokVideo("x", path.join(tmpDir, "sv32-many.mp4"), "16:9", Array.from({ length: 10 }, () => tinyPngDataUrl), sv32Settings, "test-user"),
      /tối đa 9 ảnh/,
    );

    // 4-omni. Omni Flash 1.2 SV4: package omni-flash-1-2-sieu-toc, t2v/ref modes, 5/10/15s
    const sv4 = settings.resolveMediaGenerationSettings({ videoModel: "omni-flash-1-2-sieu-toc", videoQuality: "1080p", videoDurationSec: 7 });
    assert.equal(sv4.videoProvider, "novai");
    assert.equal(sv4.videoQuality, "1080p");
    assert.equal(sv4.videoDurationSec, 10);
    assert.equal(settings.videoModelDisplayName("omni-flash-1-2-sieu-toc", "novai"), "Omni Flash 1.2 SV4");
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo("Rain on neon street", path.join(tmpDir, "sv4-t2v.mp4"), "21:9", [], sv4, "test-user");
    assert.deepEqual(capturedRequests[0].body, {
      model: "omni-flash-1-2-sieu-toc", server_id: "sv4", strict: true, prompt: "Rain on neon street",
      mode: "t2v", duration: "10", aspect_ratio: "16:9", resolution: "1080p",
    });
    capturedRequests = [];
    await provider.generateNovAiGrokVideo("@Image1 waves", path.join(tmpDir, "sv4-ref.mp4"), "9:16", [tinyPngDataUrl, tinyPngDataUrl], { ...sv4, videoQuality: "720p", videoDurationSec: 5 }, "test-user");
    assert.equal(capturedRequests[0].body.mode, "ref");
    assert.equal(capturedRequests[0].body.resolution, "1080p", "SV4 is 1080p only");
    assert.equal(capturedRequests[0].body.image_urls.length, 2);
    assert.equal(settings.resolveMediaGenerationSettings({ videoModel: "omni-flash-1-2-sieu-toc", videoQuality: "720p" }).videoQuality, "1080p");
    await assert.rejects(
      () => provider.generateNovAiGrokVideo("x", path.join(tmpDir, "sv4-many.mp4"), "16:9", Array.from({ length: 6 }, () => tinyPngDataUrl), sv4, "test-user"),
      /tối đa 5 ảnh/,
    );

    // 4g. minimax-h3-3 T2V 720p 10s
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo(
      "A violinist plays on a moonlit bridge",
      path.join(tmpDir, "vip-t2v.mp4"),
      "16:9",
      [],
      { ...h3Vip, videoDurationSec: 10, videoQuality: "720p", videoAudio: true },
      "test-user",
    );
    assert.deepEqual(capturedRequests[0].body, {
      model: "minimax-h3-3",
      server_id: "sv20",
      strict: true,
      mode: "free_create",
      prompt: "A violinist plays on a moonlit bridge",
      aspect_ratio: "16:9",
      resolution: "720",
      duration: "10",
      audio_mode: "native",
      audio: true,
    });

    // 4h. minimax-h3-3 multimodal 1080p 20s preserves @Image1/@Image2
    capturedRequests = [];
    uploadCounter = 0;
    const vipMultimodalAsset = await provider.generateNovAiGrokVideo(
      "@Image1 talks to @Image2 beside the train station",
      path.join(tmpDir, "vip-mm.mp4"),
      "9:16",
      [tinyPngDataUrl, tinyPngDataUrl],
      { ...h3Vip, videoDurationSec: 20, videoQuality: "1080p", videoAudio: true },
      "test-user",
    );
    assert.equal(uploadCounter, 2);
    assert.deepEqual(capturedRequests[0].body, {
      model: "minimax-h3-3",
      server_id: "sv20",
      strict: true,
      mode: "multimodal",
      prompt: "@Image1 talks to @Image2 beside the train station",
      aspect_ratio: "9:16",
      resolution: "1080",
      duration: "20",
      audio_mode: "native",
      audio: true,
      image_urls: [
        "https://nov.ai.vn/uploads/ai/inputs/ref-1.png",
        "https://nov.ai.vn/uploads/ai/inputs/ref-2.png",
      ],
    });
    assert.equal(vipMultimodalAsset.quality, "1080p");

    // 4i. minimax-h3-3 2K & 4K mapping + unsupported 21:9 fallback to 16:9
    capturedRequests = [];
    await provider.generateNovAiGrokVideo(
      "Wide desert vista",
      path.join(tmpDir, "vip-2k.mp4"),
      "21:9",
      [],
      { ...h3Vip, videoDurationSec: 15, videoQuality: "2K" },
      "test-user",
    );
    assert.equal(capturedRequests[0].body.resolution, "2k-upscale");
    assert.equal(capturedRequests[0].body.aspect_ratio, "16:9");

    capturedRequests = [];
    await provider.generateNovAiGrokVideo(
      "Ultra crisp harbor flyover",
      path.join(tmpDir, "vip-4k.mp4"),
      "4:3",
      [],
      { ...h3Vip, videoDurationSec: 10, videoQuality: "4K" },
      "test-user",
    );
    assert.equal(capturedRequests[0].body.resolution, "4k-upscale");
    assert.equal(capturedRequests[0].body.aspect_ratio, "4:3");

    // 4j. minimax-h3-3 > 9 images throws
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Too many refs on VIP",
        path.join(tmpDir, "vip-too-many.mp4"),
        "16:9",
        Array.from({ length: 10 }, () => tinyPngDataUrl),
        { ...h3Vip, videoDurationSec: 10, videoQuality: "1080p" },
        "test-user",
      ),
      /tối đa 9 ảnh/,
    );

    // 5. Live Nov AI /v1/models/sync status annotation & fail-open behavior
    provider.clearNovAiModelStatusCacheForTests();
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/v1/models/sync") {
        return new Response(JSON.stringify({
          active: [
            {
              id: "grok-imagine-video-1.5",
              server_id: "sv9",
              server_name: "SV9",
              status: "active",
              enabled: true,
              server_status: "healthy",
              maintenance: false,
              pricing: {
                tables: [{ rows: [{ label: "480p", prices: [199] }, { label: "720p", prices: [255, 255] }, { label: "1080p", prices: [299] }] }],
              },
            },
            {
              id: "h3-max-1080p",
              server_id: "sv32",
              server_name: "SV32",
              status: "active",
              enabled: true,
              server_status: "healthy",
              maintenance: false,
              pricing: { items: [{ label: "3s", price: 250 }, { label: "15s", price: 1250 }], min_price: 250, max_price: 1250 },
            },
            {
              id: "h3-max-768p",
              server_id: "sv32",
              server_name: "SV32",
              status: "maintenance",
              enabled: true,
              server_status: "maintenance",
              maintenance: true,
              maintenance_until: "18:00",
              pricing: { items: [{ label: "3s", price: 125 }, { label: "15s", price: 625 }], min_price: 125, max_price: 625 },
            },
            {
              id: "minimax-h3-3",
              server_id: "sv20",
              server_name: "SV20",
              status: "active",
              enabled: true,
              server_status: "healthy",
              maintenance: false,
              pricing: {
                tables: [{
                  rows: [
                    { label: "720p HD", prices: [950, 950] },
                    { label: "1080p Full HD", prices: [1045, 1045] },
                    { label: "2K", prices: [1099, 1315] },
                    { label: "4K", prices: [1153, 1585] },
                    { label: "768p", prices: [950, 950] },
                  ],
                }],
              },
            },
            {
              id: "omni-flash-1-2",
              server_id: "sv25",
              server_name: "SV25",
              status: "maintenance",
              enabled: true,
              server_status: "maintenance",
              maintenance: true,
              pricing: {
                tables: [{ rows: [{ label: "720p", prices: [650] }, { label: "1080p", prices: [750, 750] }] }],
              },
            },
          ],
          disabled: [
            { id: "omni-flash-1-2-sieu-toc", server_id: "sv4", server_name: "SV4", status: "disabled", enabled: false, server_status: "disabled", disabled_reason: "deleted", pricing: null },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch URL in sync test: ${target}`);
    };

    const syncedCatalog = await provider.getMaiVideoModelCatalog("test-user-sync");
    const syncedSv4 = syncedCatalog.videoModels.find((item) => item.id === "omni-flash-1-2-sieu-toc" && item.provider === "novai");
    const syncedOmniSv25 = syncedCatalog.videoModels.find((item) => item.id === "omni-flash-1-2" && item.provider === "novai");
    const syncedSv32 = syncedCatalog.videoModels.find((item) => item.id === "novai-h3-max-sv32" && item.provider === "novai");
    const syncedVip = syncedCatalog.videoModels.find((item) => item.id === "minimax-h3-3" && item.provider === "novai");
    const syncedGrok = syncedCatalog.videoModels.find((item) => item.id === "grok-imagine-video-1.5" && item.provider === "novai");

    assert.equal(syncedSv4.availabilityStatus, "disabled");
    assert.equal(settings.videoModelOptionDisplayLabel(syncedSv4), "Omni Flash 1.2 SV4 · 300đ [Lỗi · Nov AI tạm tắt]");
    assert.ok(settings.videoModelAvailabilityWarning(syncedSv4).length > 0);

    assert.equal(syncedOmniSv25.availabilityStatus, "maintenance");
    assert.equal(settings.videoModelOptionDisplayLabel(syncedOmniSv25), "Omni 1.2 Flash SV25 · 750đ [Đang bảo trì]");
    assert.ok(settings.videoModelAvailabilityWarning(syncedOmniSv25).includes("bảo trì"));

    assert.equal(syncedSv32.availabilityStatus, "active");
    assert.equal(syncedSv32.availabilityByQuality["1080p"].status, "active");
    assert.equal(syncedSv32.availabilityByQuality["768p"].status, "maintenance");
    assert.equal(settings.videoModelOptionDisplayLabel(syncedSv32), "Minimax H3 Max SV32 · 125đ–1.250đ");
    assert.equal(settings.videoModelAvailabilityWarning(syncedSv32, "1080p"), "");
    assert.ok(settings.videoModelAvailabilityWarning(syncedSv32, "768p").includes("bảo trì"));
    assert.equal(settings.videoQualityOptionDisplayLabel(syncedSv32, "768p"), "768p · 125đ–625đ [Bảo trì]");
    assert.equal(settings.videoQualityOptionDisplayLabel(syncedSv32, "1080p"), "1080p · 250đ–1.250đ");

    assert.equal(syncedVip.availabilityStatus, "active");
    assert.equal(settings.videoModelOptionDisplayLabel(syncedVip), "H3 MiniMax VIP SV20 · 950đ–1.585đ");
    assert.equal(settings.videoQualityOptionDisplayLabel(syncedVip, "1080p"), "1080p · 1.045đ");
    assert.equal(settings.videoQualityOptionDisplayLabel(syncedVip, "4K"), "4K · 1.153đ–1.585đ");

    assert.equal(syncedGrok.availabilityStatus, "active");
    assert.equal(settings.videoModelOptionDisplayLabel(syncedGrok), "Grok 1.5 SV9 5 ảnh · 255đ");
    assert.equal(settings.videoModelAvailabilityWarning(syncedGrok), "");

    // Fail-open when /v1/models/sync rejects
    provider.clearNovAiModelStatusCacheForTests();
    globalThis.fetch = async () => {
      throw new Error("Simulated offline Nov AI sync");
    };
    const offlineCatalog = await provider.getMaiVideoModelCatalog("test-user-offline");
    const offlineSv32 = offlineCatalog.videoModels.find((item) => item.id === "novai-h3-max-sv32" && item.provider === "novai");
    assert.ok(offlineSv32, "Offline sync must still return static Nov AI catalog models");
    assert.equal(offlineSv32.availabilityStatus, undefined);
    assert.equal(offlineSv32.priceLabel, "125đ–1.250đ");

    // 6. Regression guards from nov.ai.vn/api-docs audit:
    const h3MaxSv32Settings = settings.resolveMediaGenerationSettings({ videoModel: "novai-h3-max-sv32", videoDurationSec: 5, videoQuality: "1080p" });
    // 6a. Upload HTTP 413 with HTML body fails immediately (1 attempt) instead of throwing SyntaxError and retrying.
    let upload413Attempts = 0;
    globalThis.fetch = async (url) => {
      if (String(url) === "https://nov.ai.vn/api/account/ai/uploads") {
        upload413Attempts += 1;
        return new Response("<html><body>413 Request Entity Too Large</body></html>", {
          status: 413,
          headers: { "Content-Type": "text/html" },
        });
      }
      throw new Error(`Unexpected fetch in 413 test: ${url}`);
    };
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Upload 413 HTML test",
        path.join(tmpDir, "upload-413.mp4"),
        "16:9",
        [tinyPngDataUrl],
        h3MaxSv32Settings,
        "test-user",
      ),
      (err) => err instanceof provider.SeedanceGenerationError
        && err.stage === "novai_create"
        && err.statusCode === 413
        && /HTTP 413/.test(err.message),
    );
    assert.equal(upload413Attempts, 1, "HTTP 413 HTML upload response must not retry 4 times as a JSON SyntaxError");

    // 6b. Create HTTP 409 without permanent code (concurrency limit) retries and succeeds;
    //     omni-flash-1-2 also sends strict: true.
    let create409Attempts = 0;
    let omniPayloadCaptured = null;
    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target === "https://nov.ai.vn/api/v1/generations") {
        create409Attempts += 1;
        if (create409Attempts === 1) {
          return new Response(JSON.stringify({ statusCode: 409, message: "Đang chạy quá 15 luồng song song" }), {
            status: 409,
            headers: { "Content-Type": "application/json", "Retry-After": "1" },
          });
        }
        omniPayloadCaptured = JSON.parse(init.body);
        return new Response(JSON.stringify({ id: "gen_409_retry_ok", status: "queued" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://nov.ai.vn/api/v1/generations/gen_409_retry_ok") {
        return new Response(JSON.stringify({
          id: "gen_409_retry_ok",
          status: "succeeded",
          output: { files: [{ type: "video", url: "https://nov.ai.vn/uploads/ai/outputs/omni.mp4" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://nov.ai.vn/uploads/ai/outputs/omni.mp4") {
        return new Response(fakeMp4, { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch in 409 retry test: ${target}`);
    };
    const omniSettings = settings.resolveMediaGenerationSettings({ videoModel: "omni-flash-1-2", videoDurationSec: 5 });
    const omniAsset = await provider.generateNovAiGrokVideo(
      "Strict mode omni test",
      path.join(tmpDir, "omni-409-retry.mp4"),
      "16:9",
      [],
      omniSettings,
      "test-user",
    );
    assert.equal(create409Attempts, 2, "Transient concurrency HTTP 409 should retry and succeed");
    assert.equal(omniPayloadCaptured.strict, true, "omni-flash-1-2 must include strict: true");
    assert.equal(omniAsset.status, "ready");

    // 6c. Create HTTP 409 server_maintenance fails immediately (1 attempt) and surfaces healthy_servers
    let maintenanceAttempts = 0;
    globalThis.fetch = async (url) => {
      if (String(url) === "https://nov.ai.vn/api/v1/generations") {
        maintenanceAttempts += 1;
        return new Response(JSON.stringify({
          statusCode: 409,
          code: "server_maintenance",
          message: "Máy chủ SV32 đang bảo trì.",
          healthy_servers: [{ server_id: "sv20", server_name: "SV20" }, { server_id: "sv29" }],
        }), { status: 409, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch in maintenance test: ${url}`);
    };
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Maintenance healthy_servers test",
        path.join(tmpDir, "maint-409.mp4"),
        "16:9",
        [],
        h3MaxSv32Settings,
        "test-user",
      ),
      (err) => err instanceof provider.SeedanceGenerationError
        && err.stage === "novai_create"
        && err.statusCode === 409
        && err.message.includes("sv20")
        && err.message.includes("sv29"),
    );
    assert.equal(maintenanceAttempts, 1, "server_maintenance 409 must not retry");

    // 6d. Failed poll with refunded: true appends credit refund confirmation
    globalThis.fetch = async (url) => {
      if (String(url) === "https://nov.ai.vn/api/v1/generations/gen_refunded_1") {
        return new Response(JSON.stringify({
          id: "gen_refunded_1",
          status: "failed",
          error: "Nội dung không phù hợp chính sách.",
          refunded: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch in refunded test: ${url}`);
    };
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Refund poll test",
        path.join(tmpDir, "refunded.mp4"),
        "16:9",
        [],
        h3MaxSv32Settings,
        "test-user",
        "gen_refunded_1",
      ),
      (err) => err instanceof provider.SeedanceGenerationError
        && err.stage === "novai_poll"
        && err.message.includes("Nov AI đã tự hoàn Credit"),
    );

    // 7. Nov AI Muse Video SV58, SV59, SV51 catalog & Phim AI payload verification
    const sv58Cat = catalog.videoModels.find((m) => m.id === "muse-video-7" && m.provider === "novai");
    const sv59Cat = catalog.videoModels.find((m) => m.id === "muse-video-8" && m.provider === "novai");
    const sv51Cat = catalog.videoModels.find((m) => m.id === "muse-video-pro" && m.provider === "novai");
    assert.ok(sv58Cat && /\d+đ$/.test(sv58Cat.priceLabel || "") && sv58Cat.minDurationSec === 4 && sv58Cat.maxDurationSec === 30);
    assert.ok(sv59Cat && /\d+đ$/.test(sv59Cat.priceLabel || "") && sv59Cat.minDurationSec === 3 && sv59Cat.maxDurationSec === 30 && sv59Cat.promptMaxLength === 8000);
    assert.ok(sv51Cat && /\d+đ$/.test(sv51Cat.priceLabel || "") && sv51Cat.minDurationSec === 10 && sv51Cat.maxDurationSec === 10 && sv51Cat.promptMaxLength === 4000);

    for (const spec of [
      { id: "muse-video-7", serverId: "sv58", duration: 6, singleSceneFrame: false, expectDuration: 6, expectImageUrl: false },
      { id: "muse-video-8", serverId: "sv59", duration: 3, singleSceneFrame: true, expectDuration: 3, expectImageUrl: true },
      { id: "muse-video-pro", serverId: "sv51", duration: 10, singleSceneFrame: true, expectDuration: undefined, expectImageUrl: true },
    ]) {
      let submitted = null;
      let upSeq = 0;
      globalThis.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.endsWith("/account/ai/uploads")) {
          upSeq += 1;
          return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/phim-${upSeq}.jpg` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith("/v1/generations")) {
          submitted = JSON.parse(String(init.body || "{}"));
          return new Response(JSON.stringify({ id: `gen_${spec.serverId}` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith(`/v1/generations/gen_${spec.serverId}`)) {
          return new Response(JSON.stringify({
            id: `gen_${spec.serverId}`,
            status: "succeeded",
            output: { files: [{ type: "video", url: `https://cdn.example.com/phim-${spec.serverId}.mp4` }] },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target === `https://cdn.example.com/phim-${spec.serverId}.mp4`) {
          return new Response(Buffer.alloc(40_000, 4), { status: 200, headers: { "Content-Type": "video/mp4" } });
        }
        throw new Error(`Unexpected fetch in ${spec.serverId} test: ${target}`);
      };
      const museSettings = settings.resolveMediaGenerationSettings({
        videoProvider: "novai",
        videoModel: spec.id,
        videoDurationSec: spec.duration,
      });
      const tinyImg = "data:image/png;base64," + (await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 120, b: 220 } },
      }).png().toBuffer()).toString("base64");
      const asset = await provider.generateNovAiGrokVideo(
        `Phim AI ${spec.serverId} test`,
        path.join(tmpDir, `phim-${spec.serverId}.mp4`),
        "16:9",
        [tinyImg],
        museSettings,
        "test-user",
        undefined,
        undefined,
        undefined,
        undefined,
        { singleSceneFrame: spec.singleSceneFrame },
      );
      assert.equal(asset.status, "ready");
      assert.equal(submitted.model, spec.id);
      assert.equal(submitted.server_id, spec.serverId);
      assert.equal(submitted.strict, true);
      if (spec.expectDuration !== undefined) assert.equal(submitted.duration, spec.expectDuration);
      else assert.equal("duration" in submitted, false, "SV51 must not send duration");
      if (spec.expectImageUrl) assert.equal(submitted.image_url, "https://files.nov.ai.vn/phim-1.jpg");
      else assert.deepEqual(submitted.image_urls, ["https://files.nov.ai.vn/phim-1.jpg"]);
    }
  } finally {
    provider.clearNovAiModelStatusCacheForTests();
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("PASS novai-minimax-h3-models.cjs");
})();
