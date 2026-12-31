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
    getNovAiGrokPassApiKey: async () => "nov_test_grok_pass_key",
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

(async () => {
  // 1. Non-Nov-AI MaxH3 minimax-h3-max remains separate and unaffected
  assert.equal(settings.isMaxH3VideoModel("minimax-h3-max"), true);
  assert.equal(settings.isMaxH3VideoModel("novai-h3-max-sv32"), false);
  assert.equal(settings.isMaxH3VideoModel("minimax-h3-3"), false);

  // 2. Verify all Nov AI MiniMax and Muse video models are removed from the catalog
  const catalog = await provider.getMaiVideoModelCatalog("test-user");
  for (const removed of [
    "novai-h3-max-sv32",
    "h3-max-1080p",
    "h3-max-768p",
    "minimax-h3-max-v2-720p",
    "minimax-h3-max-zl",
    "minimax-h3-enhanced",
    "novai-h3-max-turbo-sv32",
    "muse-video-7",
    "muse-video-8",
    "muse-video-pro",
  ]) {
    assert.equal(
      catalog.videoModels.some((item) => item.id === removed && item.provider === "novai"),
      false,
      `${removed} must be removed from Nov AI catalog`,
    );
  }

  // 3. Verify Omni 1.2 Flash SV7 is available in the catalog
  const sv7Cat = catalog.videoModels.find((m) => m.id === "gemini-omni-1.2-flash" && m.provider === "novai");
  assert.ok(
    sv7Cat
    && sv7Cat.qualities.includes("1080p")
    && sv7Cat.minDurationSec === 3
    && sv7Cat.maxDurationSec === 15
    && sv7Cat.maxReferenceImages === 3
    && /\d+đ$/.test(sv7Cat.priceLabel || ""),
    `Expected Omni 1.2 Flash SV7 in catalog, got: ${JSON.stringify(sv7Cat)}`,
  );

  // 4. End-to-end mocked SV7 generation payload + refunded poll check
  const tmpDir = path.join(process.cwd(), "data", `tmp-test-novai-sv7-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const originalFetch = globalThis.fetch;
  try {
    let sv7Submitted = null;
    let sv7UpSeq = 0;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/account/ai/uploads")) {
        sv7UpSeq += 1;
        return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/phim-sv7-${sv7UpSeq}.jpg` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.endsWith("/v1/generations")) {
        sv7Submitted = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_sv7" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.endsWith("/v1/generations/gen_sv7")) {
        return new Response(JSON.stringify({
          id: "gen_sv7",
          status: "succeeded",
          output: { files: [{ type: "video", url: "https://cdn.example.com/phim-sv7.mp4" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example.com/phim-sv7.mp4") {
        return new Response(Buffer.alloc(40_000, 4), { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch in sv7 test: ${target}`);
    };
    const sv7Settings = settings.resolveMediaGenerationSettings({
      videoProvider: "novai",
      videoModel: "gemini-omni-1.2-flash",
      videoQuality: "1080p",
      videoDurationSec: 8,
    });
    const tinyImg = "data:image/png;base64," + (await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 120, b: 220 } },
    }).png().toBuffer()).toString("base64");
    const sv7Asset = await provider.generateNovAiGrokVideo(
      "Phim AI sv7 test",
      path.join(tmpDir, "phim-sv7.mp4"),
      "16:9",
      [tinyImg],
      sv7Settings,
      "test-user",
    );
    assert.equal(sv7Asset.status, "ready");
    assert.equal(sv7Submitted.model, "gemini-omni-1.2-flash");
    assert.equal(sv7Submitted.server_id, "sv7");
    assert.equal(sv7Submitted.strict, true);
    assert.equal(sv7Submitted.duration, "8");
    assert.equal(sv7Submitted.size, "16:9");
    assert.equal(sv7Submitted.resolution, "1080p");
    assert.deepEqual(sv7Submitted.image_urls, ["https://files.nov.ai.vn/phim-sv7-1.jpg"]);
    assert.equal("mode" in sv7Submitted, false, "SV7 must not send mode");
    assert.equal("aspect_ratio" in sv7Submitted, false, "SV7 must use size instead of aspect_ratio");

    // 3b. Verify all 4 Grok 1.5 Vô hạn models (SV9, SV22, SV53, SV75) are in Phim AI catalog with priceLabel "Vô hạn"
    for (const [id, maxRefs] of [
      ["grok-imagine-video-1.5", 5],
      ["grok-video-15", 14],
      ["grok-video", 14],
      ["grok-video-7", 14],
    ]) {
      const cat = catalog.videoModels.find((m) => m.id === id && m.provider === "novai");
      assert.ok(
        cat
        && cat.qualities.includes("720p")
        && cat.maxReferenceImages === maxRefs
        && cat.priceLabel === "Vô hạn",
        `Expected Grok 1.5 Vô hạn model ${id} in catalog, got: ${JSON.stringify(cat)}`,
      );
    }
    for (const spec of [
      { id: "grok-video", serverId: "sv53", ratio: "4:3", expectedRatio: "16:9", duration: 10 },
      { id: "grok-video-7", serverId: "sv75", ratio: "21:9", expectedRatio: "21:9", duration: 9 },
    ]) {
      let grokSubmitted = null;
      let grokUpSeq = 0;
      globalThis.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.endsWith("/account/ai/uploads")) {
          assert.equal((init.headers || {})["X-API-Key"], "nov_test_grok_pass_key");
          grokUpSeq += 1;
          return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/phim-${spec.serverId}-${grokUpSeq}.jpg` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith("/v1/generations")) {
          assert.equal((init.headers || {})["X-API-Key"], "nov_test_grok_pass_key");
          grokSubmitted = JSON.parse(String(init.body || "{}"));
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
          return new Response(Buffer.alloc(40_000, 5), { status: 200, headers: { "Content-Type": "video/mp4" } });
        }
        throw new Error(`Unexpected fetch in ${spec.serverId} test: ${target}`);
      };
      const grokSettings = settings.resolveMediaGenerationSettings({
        videoProvider: "novai",
        videoModel: spec.id,
        videoQuality: "720p",
        videoDurationSec: spec.duration,
      });
      const grokAsset = await provider.generateNovAiGrokVideo(
        `Phim AI ${spec.serverId} test`,
        path.join(tmpDir, `phim-${spec.serverId}.mp4`),
        spec.ratio,
        [tinyImg],
        grokSettings,
        "test-user",
      );
      assert.equal(grokAsset.status, "ready");
      assert.equal(grokSubmitted.model, spec.id);
      assert.equal(grokSubmitted.server_id, spec.serverId);
      assert.equal(grokSubmitted.strict, true);
      assert.equal(grokSubmitted.duration, String(spec.duration));
      assert.equal(grokSubmitted.aspect_ratio, spec.expectedRatio);
      assert.equal(grokSubmitted.resolution, "720p");
      assert.deepEqual(grokSubmitted.image_urls, [`https://files.nov.ai.vn/phim-${spec.serverId}-1.jpg`]);
      assert.equal("mode" in grokSubmitted, false, `${spec.serverId} must not send mode`);
    }

    // 3c. Verify Omni 1.2 Flash SV72 is available in Phim AI catalog and sends expected payload
    const sv72Cat = catalog.videoModels.find((m) => m.id === "omni-flash-1-2-4" && m.provider === "novai");
    assert.ok(
      sv72Cat
      && sv72Cat.qualities.includes("1080p")
      && sv72Cat.minDurationSec === 3
      && sv72Cat.maxDurationSec === 15
      && sv72Cat.maxReferenceImages === 5
      && /\d+đ$/.test(sv72Cat.priceLabel || ""),
      `Expected Omni 1.2 Flash SV72 in catalog, got: ${JSON.stringify(sv72Cat)}`,
    );
    let sv72Submitted = null;
    let sv72UpSeq = 0;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/account/ai/uploads")) {
        sv72UpSeq += 1;
        return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/phim-sv72-${sv72UpSeq}.jpg` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.endsWith("/v1/generations")) {
        sv72Submitted = JSON.parse(String(init.body || "{}"));
        return new Response(JSON.stringify({ id: "gen_sv72" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.endsWith("/v1/generations/gen_sv72")) {
        return new Response(JSON.stringify({
          id: "gen_sv72",
          status: "succeeded",
          output: { files: [{ type: "video", url: "https://cdn.example.com/phim-sv72.mp4" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://cdn.example.com/phim-sv72.mp4") {
        return new Response(Buffer.alloc(40_000, 6), { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      throw new Error(`Unexpected fetch in sv72 test: ${target}`);
    };
    const sv72Settings = settings.resolveMediaGenerationSettings({
      videoProvider: "novai",
      videoModel: "omni-flash-1-2-4",
      videoQuality: "1080p",
      videoDurationSec: 6,
    });
    const sv72Asset = await provider.generateNovAiGrokVideo(
      "Phim AI sv72 test",
      path.join(tmpDir, "phim-sv72.mp4"),
      "16:9",
      [tinyImg],
      sv72Settings,
      "test-user",
    );
    assert.equal(sv72Asset.status, "ready");
    assert.equal(sv72Submitted.model, "omni-flash-1-2-4");
    assert.equal(sv72Submitted.server_id, "sv72");
    assert.equal(sv72Submitted.strict, true);
    assert.equal(sv72Submitted.mode, "ref");
    assert.equal(sv72Submitted.duration, "6");
    assert.equal(sv72Submitted.aspect_ratio, "16:9");
    assert.equal(sv72Submitted.resolution, "1080p");
    assert.deepEqual(sv72Submitted.image_urls, ["https://files.nov.ai.vn/phim-sv72-1.jpg"]);

    // 3d. Verify SV20 H3 Minimax Fast and VIP are available in Phim AI catalog and send expected payloads
    const h3FastCat = catalog.videoModels.find((m) => m.id === "minimax-h3-fast" && m.provider === "novai");
    assert.ok(
      h3FastCat
      && h3FastCat.qualities.includes("720p")
      && h3FastCat.qualities.includes("1080p")
      && h3FastCat.minDurationSec === 10
      && h3FastCat.maxDurationSec === 10
      && h3FastCat.maxReferenceImages === 9
      && /\d+đ$/.test(h3FastCat.priceLabel || ""),
      `Expected H3 Minimax Fast SV20 in catalog, got: ${JSON.stringify(h3FastCat)}`,
    );
    const h3VipCat = catalog.videoModels.find((m) => m.id === "minimax-h3-3" && m.provider === "novai");
    assert.ok(
      h3VipCat
      && h3VipCat.qualities.includes("720p")
      && h3VipCat.qualities.includes("1080p")
      && h3VipCat.minDurationSec === 4
      && h3VipCat.maxDurationSec === 15
      && h3VipCat.maxReferenceImages === 9
      && /\d+đ$/.test(h3VipCat.priceLabel || ""),
      `Expected H3 Minimax VIP SV20 in catalog, got: ${JSON.stringify(h3VipCat)}`,
    );
    for (const spec of [
      { id: "minimax-h3-fast", quality: "1080p", duration: 10, expectMode: "multi-refs", expectRes: "1080p-upscale", expectDuration: undefined, expectAudioMode: undefined },
      { id: "minimax-h3-3", quality: "720p", duration: 8, expectMode: "multimodal", expectRes: "720", expectDuration: "8", expectAudioMode: "native" },
    ]) {
      let submitted = null;
      let upSeq = 0;
      globalThis.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.endsWith("/account/ai/uploads")) {
          assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
          upSeq += 1;
          return new Response(JSON.stringify({ url: `https://files.nov.ai.vn/phim-${spec.id}-${upSeq}.jpg` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith("/v1/generations")) {
          assert.equal((init.headers || {})["X-API-Key"], "cmsnt_test_novai_key");
          submitted = JSON.parse(String(init.body || "{}"));
          return new Response(JSON.stringify({ id: `gen_${spec.id}` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (target.endsWith(`/v1/generations/gen_${spec.id}`)) {
          return new Response(JSON.stringify({
            id: `gen_${spec.id}`,
            status: "succeeded",
            output: { files: [{ type: "video", url: `https://cdn.example.com/phim-${spec.id}.mp4` }] },
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (target === `https://cdn.example.com/phim-${spec.id}.mp4`) {
          return new Response(Buffer.alloc(40_000, 7), { status: 200, headers: { "Content-Type": "video/mp4" } });
        }
        throw new Error(`Unexpected fetch in ${spec.id} test: ${target}`);
      };
      const s = settings.resolveMediaGenerationSettings({
        videoProvider: "novai",
        videoModel: spec.id,
        videoQuality: spec.quality,
        videoDurationSec: spec.duration,
      });
      const asset = await provider.generateNovAiGrokVideo(
        `Phim AI ${spec.id} test`,
        path.join(tmpDir, `phim-${spec.id}.mp4`),
        "16:9",
        [tinyImg],
        s,
        "test-user",
      );
      assert.equal(asset.status, "ready");
      assert.equal(submitted.model, spec.id);
      assert.equal(submitted.server_id, "sv20");
      assert.equal(submitted.strict, true);
      assert.equal(submitted.mode, spec.expectMode);
      assert.equal(submitted.resolution, spec.expectRes);
      if (spec.expectDuration !== undefined) assert.equal(submitted.duration, spec.expectDuration);
      else assert.equal("duration" in submitted, false, "H3 Fast SV20 must not send duration");
      if (spec.expectAudioMode) assert.equal(submitted.audio_mode, spec.expectAudioMode);
      assert.deepEqual(submitted.image_urls, [`https://files.nov.ai.vn/phim-${spec.id}-1.jpg`]);
    }

    // Failed poll with refunded: true appends credit refund confirmation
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
        sv7Settings,
        "test-user",
        "gen_refunded_1",
      ),
      (err) => err instanceof provider.SeedanceGenerationError
        && err.stage === "novai_poll"
        && err.message.includes("Nov AI đã tự hoàn Credit"),
    );
  } finally {
    provider.clearNovAiModelStatusCacheForTests();
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("PASS novai-minimax-h3-models.cjs");
})();
