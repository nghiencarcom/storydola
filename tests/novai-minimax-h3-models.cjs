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
  // 1. Settings normalization for SV32 MiniMax H3 Max, SV32 MiniMax H3 Max Turbo, and SV20 H3 MiniMax VIP
  const h3Max1080 = settings.resolveMediaGenerationSettings({
    videoProvider: "novai",
    videoModel: "novai-h3-max-sv32",
    videoQuality: "1080p",
    videoDurationSec: 7,
  });
  assert.equal(h3Max1080.videoProvider, "novai");
  assert.equal(h3Max1080.videoModel, "novai-h3-max-sv32");
  assert.equal(h3Max1080.videoQuality, "1080p");
  assert.equal(h3Max1080.videoDurationSec, 8);

  const h3Max768 = settings.resolveMediaGenerationSettings({
    videoProvider: "novai",
    videoModel: "novai-h3-max-sv32",
    videoQuality: "768p",
    videoDurationSec: 2,
  });
  assert.equal(h3Max768.videoQuality, "768p");
  assert.equal(h3Max768.videoDurationSec, 3);

  assert.equal(
    settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: "novai-h3-max-sv32", videoQuality: "480p", videoDurationSec: 20 }).videoQuality,
    "1080p",
  );
  assert.equal(
    settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: "novai-h3-max-sv32", videoQuality: "480p", videoDurationSec: 20 }).videoDurationSec,
    15,
  );
  assert.equal(
    settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: "novai-h3-max-sv32", videoQuality: "720p" }).videoQuality,
    "1080p",
  );
  for (const alias of ["h3-max-768p", "h3-max-1080p"]) {
    const resolvedAlias = settings.resolveMediaGenerationSettings({ videoModel: alias });
    assert.equal(resolvedAlias.videoProvider, "novai");
    assert.equal(resolvedAlias.videoModel, "novai-h3-max-sv32");
  }

  const h3Turbo = settings.resolveMediaGenerationSettings({
    videoProvider: "novai",
    videoModel: "novai-h3-max-turbo-sv32",
    videoQuality: "768p",
    videoDurationSec: 7,
  });
  assert.equal(h3Turbo.videoProvider, "novai");
  assert.equal(h3Turbo.videoModel, "novai-h3-max-turbo-sv32");
  assert.equal(h3Turbo.videoQuality, "768p");
  assert.equal(h3Turbo.videoDurationSec, 8);
  assert.equal(
    settings.resolveMediaGenerationSettings({ videoProvider: "novai", videoModel: "novai-h3-max-turbo-sv32", videoQuality: "480p" }).videoQuality,
    "1080p",
  );
  for (const alias of ["h3-max-turbo-768p", "h3-max-turbo-1080p"]) {
    const resolvedAlias = settings.resolveMediaGenerationSettings({ videoModel: alias });
    assert.equal(resolvedAlias.videoProvider, "novai");
    assert.equal(resolvedAlias.videoModel, "novai-h3-max-turbo-sv32");
  }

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
  const maxSv32Option = catalog.videoModels.find((item) => item.id === "novai-h3-max-sv32" && item.provider === "novai");
  const turboSv32Option = catalog.videoModels.find((item) => item.id === "novai-h3-max-turbo-sv32" && item.provider === "novai");
  const vipSv20Option = catalog.videoModels.find((item) => item.id === "minimax-h3-3" && item.provider === "novai");

  assert.ok(maxSv32Option, "Catalog must include novai-h3-max-sv32 under novai");
  assert.deepEqual(maxSv32Option.qualities, ["1080p", "768p"]);
  assert.deepEqual(maxSv32Option.aspectRatios, ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
  assert.deepEqual(maxSv32Option.supportedDurationsSec, [3, 4, 5, 6, 8, 10, 12, 15]);
  assert.equal(maxSv32Option.maxReferenceImages, 9);
  assert.equal(maxSv32Option.promptMaxLength, 20_000);

  assert.ok(turboSv32Option, "Catalog must include novai-h3-max-turbo-sv32 under novai");
  assert.deepEqual(turboSv32Option.qualities, ["1080p", "768p"]);
  assert.deepEqual(turboSv32Option.aspectRatios, ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
  assert.deepEqual(turboSv32Option.supportedDurationsSec, [3, 4, 5, 6, 8, 10, 12, 15]);
  assert.equal(turboSv32Option.maxReferenceImages, 1);
  assert.equal(turboSv32Option.promptMaxLength, 20_000);

  assert.ok(vipSv20Option, "Catalog must include minimax-h3-3 under novai");
  assert.deepEqual(vipSv20Option.qualities, ["1080p", "768p", "720p", "2K", "4K"]);
  assert.deepEqual(vipSv20Option.aspectRatios, ["16:9", "9:16", "1:1", "4:3", "3:4"]);
  assert.deepEqual(vipSv20Option.supportedDurationsSec, [4, 5, 6, 8, 10, 12, 15, 18, 20]);
  assert.equal(vipSv20Option.maxReferenceImages, 9);
  assert.equal(vipSv20Option.promptMaxLength, 50_000);

  // 3. Display names
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "novai-h3-max-sv32" }),
    settings.NOVAI_H3_MAX_SV32_MODEL_LABEL,
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "novai-h3-max-turbo-sv32" }),
    settings.NOVAI_H3_MAX_TURBO_SV32_MODEL_LABEL,
  );
  assert.equal(
    submittedVideo.submittedVideoModelDisplayName({ provider: "novai", model: "minimax-h3-3" }),
    settings.NOVAI_MINIMAX_H3_VIP_SV20_MODEL_LABEL,
  );
  assert.equal(settings.videoModelDisplayName("novai-h3-max-sv32", "novai"), settings.NOVAI_H3_MAX_SV32_MODEL_LABEL);
  assert.equal(settings.videoModelDisplayName("novai-h3-max-turbo-sv32", "novai"), settings.NOVAI_H3_MAX_TURBO_SV32_MODEL_LABEL);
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
    // 4a. novai-h3-max-sv32 T2V 768p
    capturedRequests = [];
    uploadCounter = 0;
    const maxT2vAsset = await provider.generateNovAiGrokVideo(
      "A lone knight walks into the courtyard",
      path.join(tmpDir, "max-t2v.mp4"),
      "16:9",
      [],
      { ...h3Max768, videoDurationSec: 8, videoQuality: "768p" },
      "test-user",
    );
    assert.equal(uploadCounter, 0);
    assert.equal(capturedRequests[0].headers["X-API-Key"], "cmsnt_test_novai_key");
    assert.ok(String(capturedRequests[0].headers["Idempotency-Key"] || "").startsWith("storyai-"));
    assert.deepEqual(capturedRequests[0].body, {
      model: "h3-max-768p",
      server_id: "sv32",
      strict: true,
      prompt: "A lone knight walks into the courtyard",
      aspect_ratio: "16:9",
      duration: "8",
      prompt_mode: "disabled",
      upscale4k: "goc",
    });
    assert.equal(maxT2vAsset.model, "novai-h3-max-sv32");
    assert.equal(maxT2vAsset.quality, "768p");

    // 4b. novai-h3-max-sv32 Refs 1080p with @Image1/@Image2 normalization
    capturedRequests = [];
    uploadCounter = 0;
    const maxRefsAsset = await provider.generateNovAiGrokVideo(
      "@Image1 meets @Image2 in neon rain",
      path.join(tmpDir, "max-refs.mp4"),
      "21:9",
      [tinyPngDataUrl, tinyPngDataUrl],
      { ...h3Max1080, videoDurationSec: 10, videoQuality: "1080p" },
      "test-user",
    );
    assert.equal(uploadCounter, 2);
    assert.deepEqual(capturedRequests[0].body, {
      model: "h3-max-1080p",
      server_id: "sv32",
      strict: true,
      prompt: "Image 1 meets Image 2 in neon rain",
      aspect_ratio: "21:9",
      duration: "10",
      prompt_mode: "disabled",
      upscale4k: "goc",
      image_urls: [
        "https://nov.ai.vn/uploads/ai/inputs/ref-1.png",
        "https://nov.ai.vn/uploads/ai/inputs/ref-2.png",
      ],
    });
    assert.equal(maxRefsAsset.quality, "1080p");

    // 4c. novai-h3-max-sv32 > 9 images throws
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Too many refs",
        path.join(tmpDir, "max-too-many.mp4"),
        "16:9",
        Array.from({ length: 10 }, () => tinyPngDataUrl),
        { ...h3Max1080, videoDurationSec: 5, videoQuality: "1080p" },
        "test-user",
      ),
      /tối đa 9 ảnh/,
    );

    // 4d. novai-h3-max-turbo-sv32 T2V 768p
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo(
      "Racing car drifts through alpine fog",
      path.join(tmpDir, "turbo-t2v.mp4"),
      "9:16",
      [],
      { ...h3Turbo, videoDurationSec: 5, videoQuality: "768p" },
      "test-user",
    );
    assert.deepEqual(capturedRequests[0].body, {
      model: "h3-max-turbo-768p",
      server_id: "sv32",
      strict: true,
      prompt: "Racing car drifts through alpine fog",
      aspect_ratio: "9:16",
      duration: "5",
      prompt_mode: "disabled",
      upscale4k: "goc",
    });

    // 4e. novai-h3-max-turbo-sv32 I2V 1080p uses image_url (never image_urls)
    capturedRequests = [];
    uploadCounter = 0;
    await provider.generateNovAiGrokVideo(
      "Smooth dolly push into the cabin window",
      path.join(tmpDir, "turbo-i2v.mp4"),
      "16:9",
      [tinyPngDataUrl],
      { ...h3Turbo, videoDurationSec: 8, videoQuality: "1080p" },
      "test-user",
    );
    assert.equal(uploadCounter, 1);
    assert.deepEqual(capturedRequests[0].body, {
      model: "h3-max-turbo-1080p",
      server_id: "sv32",
      strict: true,
      prompt: "Smooth dolly push into the cabin window",
      aspect_ratio: "16:9",
      duration: "8",
      prompt_mode: "disabled",
      upscale4k: "goc",
      image_url: "https://nov.ai.vn/uploads/ai/inputs/ref-1.png",
    });

    // 4f. novai-h3-max-turbo-sv32 > 1 image throws
    await assert.rejects(
      () => provider.generateNovAiGrokVideo(
        "Two images not allowed on turbo",
        path.join(tmpDir, "turbo-too-many.mp4"),
        "16:9",
        [tinyPngDataUrl, tinyPngDataUrl],
        { ...h3Turbo, videoDurationSec: 5, videoQuality: "1080p" },
        "test-user",
      ),
      /tối đa 1 ảnh/,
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
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("PASS novai-minimax-h3-models.cjs");
})();
