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

function makeFakePngBuffer(tag) {
  // Valid PNG signature + padded bytes (> 2048 bytes minimum image threshold)
  const buf = Buffer.alloc(4096, 0x41);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  Buffer.from(tag).copy(buf, 16);
  return buf;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-thumb-ratio-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(tmpDataDir, { recursive: true });
  const prevDataDir = process.env.STORYAI_DATA_DIR;
  const prevPoll = process.env.MAIVIDEO_POLL_INTERVAL_MS;
  const originalFetch = global.fetch;

  process.env.STORYAI_DATA_DIR = tmpDataDir;
  process.env.MAIVIDEO_POLL_INTERVAL_MS = "10";

  try {
    // 1. Test generateMaiVideoThumbnailImage with aspectRatio: "9:16" vs "16:9"
    const postedBodies = [];
    global.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith("/api/v1/image-generation/models")) {
        return jsonResponse({
          models: {
            "gemini-nano-banana-2.1": { label: "Nano Banana 2.1", resolutions: ["1080p"] },
          },
        });
      }
      if (target.endsWith("/api/v1/video-generation/models")) {
        return jsonResponse({ models: {} });
      }
      if (target.endsWith("/api/v1/image-generation") && init.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        postedBodies.push(body);
        return jsonResponse({ job: { id: `img_${body.aspect_ratio.replace(":", "x")}_${postedBodies.length}` } });
      }
      if (target.includes("/api/v1/image-generation/img_")) {
        const isPortrait = target.includes("9x16");
        return jsonResponse({
          job: {
            id: isPortrait ? "img_9x16" : "img_16x9",
            status: "completed",
          },
          images: [{ url: `https://maivideo.top/files/thumb-${isPortrait ? "9x16" : "16x9"}.png` }],
        });
      }
      if (target === "https://maivideo.top/files/thumb-9x16.png") {
        return new Response(makeFakePngBuffer("PNG_9X16"), { status: 200, headers: { "Content-Type": "image/png" } });
      }
      if (target === "https://maivideo.top/files/thumb-16x9.png") {
        return new Response(makeFakePngBuffer("PNG_16X9"), { status: 200, headers: { "Content-Type": "image/png" } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const providerLoader = createTsLoader({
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
      "./maxh3-api-keys": { getMaxH3ApiKey: async () => "", getMaxH3ApiBaseUrl: () => "https://api.maxh3.test" },
      "./novai-api-keys": { getNovAiApiKey: async () => "", getNovAiApiBaseUrl: () => "https://api.novai.test" },
      "./seedvis-api-keys": { getSeedvisApiKey: async () => "", getSeedvisApiBaseUrl: () => "https://api.seedvis.test" },
      "./auth-server": { getCurrentUserId: async () => "test-user" },
      "./agent-access-store": { encrypt: (v) => v, decrypt: (v) => v },
      "./sales-video-storage": { saveSalesVideoProject: async () => {}, salesVideoOwnerDirectory: () => tmpDataDir },
    });
    const mediaProvider = providerLoader("app/lib/media-provider.ts");

    const portraitResult = await mediaProvider.generateMaiVideoThumbnailImage({
      projectSlug: "thumb-ratio-proj",
      scope: "series",
      index: 0,
      concept: "Shocking reveal",
      prompt: "Dramatic close-up portrait in rain.",
      layoutNote: "Top bold text, face centered",
      overlayText: "SỰ THẬT!",
      includeOverlayText: true,
      language: "vi",
      aspectRatio: "9:16",
      mediaGeneration: { imageModel: "gemini-nano-banana-2.1", imageQuality: "1080p" },
      userId: "u1",
    });

    const landscapeResult = await mediaProvider.generateMaiVideoThumbnailImage({
      projectSlug: "thumb-ratio-proj",
      scope: "series",
      index: 0,
      concept: "Shocking reveal",
      prompt: "Dramatic close-up portrait in rain.",
      layoutNote: "Top bold text, face centered",
      overlayText: "SỰ THẬT!",
      includeOverlayText: true,
      language: "vi",
      aspectRatio: "16:9",
      mediaGeneration: { imageModel: "gemini-nano-banana-2.1", imageQuality: "1080p" },
      userId: "u1",
    });

    assert.equal(postedBodies.length, 2);
    assert.equal(postedBodies[0].aspect_ratio, "9:16");
    assert.ok(postedBodies[0].prompt.includes("VERTICAL 9:16 REELS/TIKTOK/SHORTS COVER ART DIRECTION"));
    assert.ok(portraitResult.localPath.includes("-9x16-"), `Expected -9x16- in path: ${portraitResult.localPath}`);
    assert.equal(postedBodies[1].aspect_ratio, "16:9");
    assert.ok(postedBodies[1].prompt.includes("YOUTUBE THUMBNAIL ART DIRECTION"));
    assert.ok(landscapeResult.localPath.includes("-16x9-"), `Expected -16x9- in path: ${landscapeResult.localPath}`);
    assert.notEqual(portraitResult.localPath, landscapeResult.localPath);
    console.log("OK: Test 1 - generateMaiVideoThumbnailImage handles 9:16 vertical prompt & separate disk paths");

    // 2, 3, 4. Test POST & GET /api/projects/[slug]/publishing-package/thumbnail with dual-ratio storage
    const slug = "thumb-ratio-proj";
    const legacy16x9Dir = path.join(tmpDataDir, "media", slug, "thumbnails");
    fs.mkdirSync(legacy16x9Dir, { recursive: true });
    const legacy16x9Rel = `data/media/${slug}/thumbnails/series-thumb-1-16x9-maivideo-final.png`;
    fs.writeFileSync(path.join(tmpDataDir, "media", slug, "thumbnails", "series-thumb-1-16x9-maivideo-final.png"), makeFakePngBuffer("LEGACY_16X9_BYTES"));

    const generated9x16Rel = `data/media/${slug}/thumbnails/series-thumb-1-9x16-maivideo-final.png`;
    fs.writeFileSync(path.join(tmpDataDir, "media", slug, "thumbnails", "series-thumb-1-9x16-maivideo-final.png"), makeFakePngBuffer("GENERATED_9X16_BYTES"));

    const storeData = {
      projects: [{
        id: "p1",
        slug,
        title: "Phim AI 16:9",
        aspectRatio: "16:9",
        language: "vi",
        chunks: [],
        characters: [],
        locations: [],
        publishingPackage: {
          series: {
            titles: [{ title: "Tập 1", hook: "Hook" }],
            thumbnails: [{
              concept: "Concept 1",
              prompt: "Dramatic scene",
              overlayText: "BÍ MẬT",
              image: {
                localPath: legacy16x9Rel,
                withOverlay: true,
                provider: "maivideo-image",
                model: "gemini-nano-banana-2.1",
                quality: "1080p",
                aspectRatio: "16:9",
                generatedAt: "2026-12-09T10:00:00.000Z",
              },
            }],
          },
        },
        updatedAt: "2026-12-09T10:00:00.000Z",
      }],
      activities: [],
    };

    const dataDirectory = createTsLoader()("app/lib/data-directory.ts");
    const routeCalls = [];
    const routeInputs = [];
    const thumbBehavior = { mode: "success", gate: null };
    const routeLoader = createTsLoader({
      "next/server": {
        NextResponse: class MockNextResponse {
          constructor(body, init = {}) {
            this.body = body;
            this.status = init.status || 200;
            this.headers = new Map(Object.entries(init.headers || {}));
          }
          static json(data, init = {}) {
            return new this(JSON.stringify(data), { status: init.status || 200, headers: init.headers });
          }
          async json() {
            return JSON.parse(String(this.body));
          }
        },
      },
      "../../../../../lib/data-directory": dataDirectory,
      "../../../../../lib/maivideo-auth-shared": { readMaiVideoAuthCookie: () => "" },
      "../../../../../lib/media-provider": {
        generateMaiVideoThumbnailImage: async (input) => {
          routeCalls.push(input.aspectRatio);
          routeInputs.push(input);
          if (thumbBehavior.gate) await thumbBehavior.gate;
          if (thumbBehavior.mode === "pending") {
            await input.onJobCreated("mv-thumb-job-1");
            const pendingError = new Error("MaiVideo chưa trả trạng thái cuối; sẽ tiếp tục theo dõi job mv-thumb-job-1.");
            pendingError.name = "MediaProviderJobPendingError";
            pendingError.providerJobId = "mv-thumb-job-1";
            throw pendingError;
          }
          if (thumbBehavior.mode === "fail") throw new Error("Provider từ chối prompt");
          return {
            kind: "image",
            provider: "maivideo-image",
            status: "ready",
            localPath: input.aspectRatio === "9:16" ? generated9x16Rel : legacy16x9Rel,
            model: "gemini-nano-banana-2.1",
            quality: "1080p",
          };
        },
      },
      "../../../../../lib/scene-store": { readProjectScenes: async () => [] },
      "../../../../../lib/server-store": {
        makeActivity: (activity) => ({ id: "act-1", createdAt: "2026-12-09T10:15:00.000Z", ...activity }),
        now: () => "2026-12-09T10:15:00.000Z",
        readData: async () => storeData,
        readProjectForMedia: async (targetSlug) => storeData.projects.find((item) => item.slug === targetSlug),
        updateData: async (mutator) => mutator(storeData),
      },
    });

    const routeMod = routeLoader("app/api/projects/[slug]/publishing-package/thumbnail/route.ts");

    // Test 4: Invalid aspectRatio -> HTTP 400
    const badRes = await routeMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "series", index: 0, aspectRatio: "4:3" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(badRes.status, 400);
    console.log("OK: Test 4 - POST rejects unsupported aspectRatio with HTTP 400");

    // Test 2: POST aspectRatio: "9:16" preserves legacy 16:9 image in imagesByAspectRatio["16:9"]
    const postRes = await routeMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "series", index: 0, aspectRatio: "9:16" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.equal(postJson.aspectRatio, "9:16");
    assert.ok(postJson.imageUrl.includes("aspectRatio=9%3A16"));
    assert.deepEqual(routeCalls, ["9:16"]);
    const savedThumb = storeData.projects[0].publishingPackage.series.thumbnails[0];
    assert.equal(savedThumb.imagesByAspectRatio["16:9"].localPath, legacy16x9Rel);
    assert.equal(savedThumb.imagesByAspectRatio["9:16"].localPath, generated9x16Rel);
    assert.equal(savedThumb.image.aspectRatio, "9:16");
    console.log("OK: Test 2 - POST 9:16 migrates legacy 16:9 image and preserves both ratios");

    // Test 3: GET serves distinct files and download filenames for ?aspectRatio=16:9 vs 9:16
    const get16x9 = await routeMod.GET(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail?scope=series&index=0&variant=final&aspectRatio=16%3A9&download=1"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(get16x9.status, 200);
    assert.ok(Buffer.from(get16x9.body).includes("LEGACY_16X9_BYTES"));
    assert.ok(get16x9.headers.get("Content-Disposition").includes("-16x9.png"));

    const get9x16 = await routeMod.GET(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail?scope=series&index=0&variant=final&aspectRatio=9%3A16&download=1"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(get9x16.status, 200);
    assert.ok(Buffer.from(get9x16.body).includes("GENERATED_9X16_BYTES"));
    assert.ok(get9x16.headers.get("Content-Disposition").includes("-9x16.png"));

    const getDefault = await routeMod.GET(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail?scope=series&index=0&variant=final"),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(getDefault.status, 200);
    assert.ok(Buffer.from(getDefault.body).includes("GENERATED_9X16_BYTES"));
    console.log("OK: Test 3 - GET serves correct file and filename per aspectRatio (and backward-compatible default)");

    // Test 5: buildProjectPublishingPrompt respects thumbnailAspectRatio independently of project.aspectRatio
    const projectPublishingPkg = createTsLoader()("app/lib/project-publishing-package.ts");
    const sampleProject = {
      id: "p1",
      slug,
      title: "Phim AI 16:9",
      presetId: "ai-drama",
      language: "vi",
      aspectRatio: "16:9",
      contentGenre: "drama",
      storySetting: "modern",
      imageStyle: "cinematic",
      chunks: [{ id: "A01", sceneStart: 1, sceneEnd: 2, generatedScenes: 2, status: "completed", outputPath: "out.json", updatedAt: "2026-12-09T10:00:00.000Z" }],
    };
    const prompt9x16 = projectPublishingPkg.buildProjectPublishingPrompt(sampleProject, "series", [], "9:16");
    assert.ok(prompt9x16.includes("tỷ lệ khung hình video: 16:9; tỷ lệ khung hình thumbnail cần gợi ý: 9:16 (dọc cho Reels/TikTok/Shorts)"));
    assert.ok(prompt9x16.includes("bố cục dọc portrait 9:16"));
    assert.ok(prompt9x16.includes("vị trí chữ ở phần trên hoặc phần dưới an toàn"));
    const prompt16x9 = projectPublishingPkg.buildProjectPublishingPrompt(sampleProject, "series", [], "16:9");
    assert.ok(prompt16x9.includes("tỷ lệ khung hình thumbnail cần gợi ý: 16:9 (ngang cho YouTube)"));
    assert.ok(prompt16x9.includes("bố cục ngang widescreen 16:9"));
    console.log("OK: Test 5 - buildProjectPublishingPrompt tailors prompt & layout_note to 9:16 vs 16:9 independently of video aspectRatio");

    // Test 6: adaptThumbnailPromptForAspectRatio rewrites conflicting aspect cues
    assert.equal(
      mediaProvider.adaptThumbnailPromptForAspectRatio("16:9 widescreen horizontal composition with landscape format", "9:16"),
      "9:16 vertical portrait vertical composition with vertical portrait format",
    );
    assert.equal(
      mediaProvider.adaptThumbnailPromptForAspectRatio("9:16 vertical composition in portrait orientation", "16:9"),
      "16:9 horizontal composition in horizontal widescreen orientation",
    );
    console.log("OK: Test 6 - adaptThumbnailPromptForAspectRatio converts conflicting aspect ratio phrasing cleanly");

    // Test 7: POST /api/projects/[slug]/publishing-package validates & persists thumbnailAspectRatio
    const pkgStoreData = {
      projects: [{
        ...sampleProject,
        publishingPackage: {},
      }],
      activities: [],
    };
    let capturedPrompt = "";
    const pkgRouteLoader = createTsLoader({
      "next/server": {
        NextResponse: class MockNextResponse {
          constructor(body, init = {}) {
            this.body = body;
            this.status = init.status || 200;
            this.headers = new Map(Object.entries(init.headers || {}));
          }
          static json(data, init = {}) {
            return new this(JSON.stringify(data), { status: init.status || 200, headers: init.headers });
          }
          async json() {
            return JSON.parse(String(this.body));
          }
        },
      },
      "../../../../lib/auth-server": { getCurrentUserId: async () => "u1" },
      "../../../../lib/coding-agent-cli": {
        generateWithCodingAgent: async (_agent, prompt) => {
          capturedPrompt = prompt;
          return {
            model: "codex-test",
            result: {
              thumbnail_movie_title: "Bí Mật Di Chúc Tập 1",
              titles: [
                {
                  title: "Title 1",
                  description: "Cánh cửa mật mở ra đúng nửa đêm nhưng người giữ chìa khóa đã biến mất. Bạn đoán ai là thủ phạm?\n\n#PhimTamLy #BiMat #KichTinh",
                  hook: "Hook 1",
                  angle: "Angle 1",
                },
                {
                  title: "Title 2",
                  description: "Một mảnh giấy cháy dở để lại tên người thừa kế thật sự. Đừng bỏ lỡ giây thứ 45.\n\n#Drama #GiatGan #BiAn",
                  hook: "Hook 2",
                  angle: "Angle 2",
                },
                {
                  title: "Title 3",
                  description: "Tất cả bằng chứng đều chỉ vào người không ai ngờ tới. Nếu là bạn, bạn có tin?\n\n#PhimNgan #TamLy #LatKeo",
                  hook: "Hook 3",
                  angle: "Angle 3",
                },
                {
                  title: "Title 4",
                  description: "Camera hành lang tắt đúng 3 phút định mệnh trước khi vụ việc xảy ra.\n\n#DieuTra #BiMat #CaoTrao",
                  hook: "Hook 4",
                  angle: "Angle 4",
                },
              ],
              thumbnails: [
                { concept: "Concept 1", prompt: "Vertical portrait 9:16 scene 1", overlay_text: "BÍ MẬT", layout_note: "Chữ phía trên" },
                { concept: "Concept 2", prompt: "Vertical portrait 9:16 scene 2", overlay_text: "SỰ THẬT", layout_note: "Chữ phía trên" },
                { concept: "Concept 3", prompt: "Vertical portrait 9:16 scene 3", overlay_text: "QUÁ MUỘN", layout_note: "Chữ phía trên" },
                { concept: "Concept 4", prompt: "Vertical portrait 9:16 scene 4", overlay_text: "AI LÀM?", layout_note: "Chữ phía trên" },
              ],
            },
          };
        },
        getCodingAgentCliStatuses: async () => [],
      },
      "../../../../lib/coding-agent-preferences": { getCodingAgentPreference: async () => undefined },
      "../../../../lib/script-provider": { resolveConfiguredCodingAgent: async () => ({ agent: "codex", model: "", quality: "auto", speed: "standard" }) },
      "../../../../lib/scene-store": { readProjectScenes: async () => [] },
      "../../../../lib/server-store": {
        makeActivity: (activity) => ({ id: "act-pkg", createdAt: "2026-12-09T10:20:00.000Z", ...activity }),
        now: () => "2026-12-09T10:20:00.000Z",
        readChunkOutput: async () => ({}),
        readData: async () => pkgStoreData,
        updateData: async (mutator) => mutator(pkgStoreData),
      },
    });
    const pkgRouteMod = pkgRouteLoader("app/api/projects/[slug]/publishing-package/route.ts");
    const badPkgRes = await pkgRouteMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "series", thumbnailAspectRatio: "4:3" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(badPkgRes.status, 400);

    const goodPkgRes = await pkgRouteMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "series", thumbnailAspectRatio: "9:16" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(goodPkgRes.status, 200);
    const goodPkgJson = await goodPkgRes.json();
    assert.equal(goodPkgJson.ok, true);
    assert.equal(goodPkgJson.thumbnailAspectRatio, "9:16");
    assert.equal(goodPkgJson.package.thumbnailAspectRatio, "9:16");
    assert.equal(goodPkgJson.package.titles.length, 4);
    assert.equal(goodPkgJson.package.thumbnails.length, 4);
    assert.equal(goodPkgJson.package.thumbnailMovieTitle, "Bí Mật Di Chúc");
    assert.equal(pkgStoreData.projects[0].publishingPackage.thumbnailMovieTitle, "Bí Mật Di Chúc");
    assert.ok(goodPkgJson.package.titles[0].description.includes("#PhimTamLy #BiMat #KichTinh"));
    assert.equal(pkgStoreData.projects[0].publishingPackage.series.thumbnailAspectRatio, "9:16");
    assert.ok(pkgStoreData.activities[0].detail.includes("4 title · 4 prompt thumbnail 9:16"));
    assert.ok(capturedPrompt.includes("tỷ lệ khung hình thumbnail cần gợi ý: 9:16"));
    assert.ok(capturedPrompt.includes("đúng 4 concept thumbnail"));
    assert.ok(capturedPrompt.includes("đúng 3 hashtag chủ đề liên quan"));
    console.log("OK: Test 7 - POST /api/projects/[slug]/publishing-package validates, prompts, and stores 4 paired thumbnails & thumbnailAspectRatio");

    // Test 8: composeThumbnailImagePrompt builds clean 1-layer Title+STT vs Series Title vs 2-layer Hook+Title+STT
    const epOneLayerPrompt = mediaProvider.composeThumbnailImagePrompt({
      indexedPrompt: "Dramatic stormy courtyard confrontation.",
      visualRules: [],
      movieTitle: "Vượt Ranh Làng Bên",
      episodeNumber: 2,
      includeHookOverlay: false,
      overlayText: "CHẠY NGAY!",
      aspectRatio: "16:9",
      language: "vi",
    });
    assert.ok(epOneLayerPrompt.includes("\"Vượt Ranh Làng Bên 2\""));
    assert.ok(!epOneLayerPrompt.includes("CHẠY NGAY!"));
    assert.ok(epOneLayerPrompt.includes("Strictly omit prefix words"));
    assert.ok(epOneLayerPrompt.includes("SAFE ZONE (16:9)"));

    const seriesOneLayerPrompt = mediaProvider.composeThumbnailImagePrompt({
      indexedPrompt: "Wide moody portrait key art.",
      visualRules: [],
      movieTitle: "Vượt Ranh Làng Bên",
      episodeNumber: undefined,
      includeHookOverlay: false,
      overlayText: "CHẠY NGAY!",
      aspectRatio: "9:16",
      language: "vi",
    });
    assert.ok(seriesOneLayerPrompt.includes("\"Vượt Ranh Làng Bên\""));
    assert.ok(seriesOneLayerPrompt.includes("do NOT add any episode number"));
    assert.ok(!seriesOneLayerPrompt.includes("CHẠY NGAY!"));
    assert.ok(seriesOneLayerPrompt.includes("SAFE ZONE (9:16)"));

    const twoLayerPrompt = mediaProvider.composeThumbnailImagePrompt({
      indexedPrompt: "Close-up shocked hero.",
      visualRules: [],
      movieTitle: "Vượt Ranh Làng Bên",
      episodeNumber: 2,
      includeHookOverlay: true,
      overlayText: "CHẠY NGAY!",
      aspectRatio: "16:9",
      language: "vi",
    });
    assert.ok(twoLayerPrompt.includes("AI 2-LAYER POSTER TYPOGRAPHY"));
    assert.ok(twoLayerPrompt.includes("\"CHẠY NGAY!\""));
    assert.ok(twoLayerPrompt.includes("\"Vượt Ranh Làng Bên 2\""));
    console.log("OK: Test 8 - composeThumbnailImagePrompt handles 1-layer Title+STT, Series Title without STT, and 2-layer Hook+Title+STT");

    // Test 9: POST /api/projects/[slug]/publishing-package/thumbnail caps title to 6 words, omits STT on series, attaches STT on episodes
    storeData.projects[0].chunks = [
      { id: "A01", index: 0, sceneStart: 1, sceneEnd: 5, status: "completed", outputPath: "data/chunks/A01.json" },
      { id: "A02", index: 1, sceneStart: 6, sceneEnd: 10, status: "completed", outputPath: "data/chunks/A02.json" },
    ];
    storeData.projects[0].publishingPackage.episodes = {
      A02: {
        titles: [{ title: "Tập 2 cao trào", hook: "Hook 2" }],
        thumbnails: [{ concept: "Ep 2 Threat", prompt: "Shadow at the gate", overlayText: "KHÔNG KỊP!" }],
      },
    };
    const seriesTitleThumbRes = await routeMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "series",
          index: 0,
          aspectRatio: "16:9",
          includeOverlayText: true,
          includeMovieTitle: true,
          movieTitle: "Một Hai Ba Bốn Năm Sáu Bảy Tám",
          includeEpisodeNumber: true,
          includeHookOverlay: false,
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(seriesTitleThumbRes.status, 200);
    const seriesTitleJson = await seriesTitleThumbRes.json();
    const seriesGenInput = routeInputs[routeInputs.length - 1];
    assert.equal(seriesGenInput.movieTitle, "Một Hai Ba Bốn Năm Sáu");
    assert.equal(seriesGenInput.episodeNumber, undefined);
    assert.equal(seriesGenInput.includeHookOverlay, false);
    assert.equal(storeData.projects[0].publishingPackage.thumbnailMovieTitle, "Một Hai Ba Bốn Năm Sáu");
    assert.equal(seriesTitleJson.thumbnail.imagesByAspectRatio["16:9"].renderedTitle, "Một Hai Ba Bốn Năm Sáu");

    const ep2TitleThumbRes = await routeMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "A02",
          index: 0,
          aspectRatio: "16:9",
          includeOverlayText: true,
          includeMovieTitle: true,
          includeEpisodeNumber: true,
          includeHookOverlay: false,
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    assert.equal(ep2TitleThumbRes.status, 200);
    const ep2TitleJson = await ep2TitleThumbRes.json();
    const ep2GenInput = routeInputs[routeInputs.length - 1];
    assert.equal(ep2GenInput.movieTitle, "Một Hai Ba Bốn Năm Sáu");
    assert.equal(ep2GenInput.episodeNumber, 2);
    assert.equal(ep2GenInput.includeHookOverlay, false);
    assert.equal(ep2TitleJson.thumbnail.imagesByAspectRatio["16:9"].renderedTitle, "Một Hai Ba Bốn Năm Sáu 2");
    console.log("OK: Test 9 - POST /api/projects/[slug]/publishing-package/thumbnail caps title to 6 words and applies STT only on episode scope");

    // Test 10: Thumbnail job persists provider job id, resumes the SAME job after reload/restart, and never duplicates jobs
    const thumbPost = (payload) => routeMod.POST(
      new Request("http://localhost/api/projects/thumb-ratio-proj/publishing-package/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ slug }) },
    );
    const a02Thumb = () => storeData.projects[0].publishingPackage.episodes.A02.thumbnails[0];

    // 10a) Provider still processing -> 202 pending, job id saved, status running
    thumbBehavior.mode = "pending";
    const pendingThumbRes = await thumbPost({ scope: "A02", index: 0, aspectRatio: "9:16", includeMovieTitle: true, includeEpisodeNumber: true, includeHookOverlay: false });
    assert.equal(pendingThumbRes.status, 202);
    assert.equal((await pendingThumbRes.json()).pending, true);
    assert.equal(a02Thumb().pendingJobs["9:16"].status, "running");
    assert.equal(a02Thumb().pendingJobs["9:16"].providerJobId, "mv-thumb-job-1");

    // 10b) Resume after reload uses the saved job id + saved request (title/STT), then clears the pending job
    thumbBehavior.mode = "success";
    const resumeThumbRes = await thumbPost({ scope: "A02", index: 0, aspectRatio: "9:16", resume: true });
    assert.equal(resumeThumbRes.status, 200);
    const resumedInput = routeInputs[routeInputs.length - 1];
    assert.equal(resumedInput.existingJobId, "mv-thumb-job-1");
    assert.equal(resumedInput.episodeNumber, 2);
    assert.equal(resumedInput.includeHookOverlay, false);
    assert.equal(a02Thumb().pendingJobs, undefined);
    assert.equal(a02Thumb().imagesByAspectRatio["9:16"].renderedTitle, "Một Hai Ba Bốn Năm Sáu 2");

    // 10c) Resume with nothing pending is a no-op
    const callsBeforeIdleThumb = routeInputs.length;
    const idleThumbRes = await thumbPost({ scope: "A02", index: 0, aspectRatio: "9:16", resume: true });
    assert.equal(idleThumbRes.status, 200);
    assert.equal((await idleThumbRes.json()).idle, true);
    assert.equal(routeInputs.length, callsBeforeIdleThumb);

    // 10d) Server restarted before the provider returned a job id -> marked failed instead of silently re-submitting
    a02Thumb().pendingJobs = { "16:9": { jobId: "stale-thumb", status: "running", startedAt: "2026-12-09T10:00:00.000Z", updatedAt: "2026-12-09T10:00:00.000Z", request: {} } };
    const interruptedThumbRes = await thumbPost({ scope: "A02", index: 0, aspectRatio: "16:9", resume: true });
    assert.equal(interruptedThumbRes.status, 409);
    assert.equal(a02Thumb().pendingJobs["16:9"].status, "failed");
    assert.equal(routeInputs.length, callsBeforeIdleThumb);

    // 10e) Real provider failure is persisted as failed with the error so the UI can show it
    thumbBehavior.mode = "fail";
    const failedThumbRes = await thumbPost({ scope: "A02", index: 0, aspectRatio: "16:9" });
    assert.equal(failedThumbRes.status, 502);
    assert.equal(a02Thumb().pendingJobs["16:9"].status, "failed");
    assert.equal(a02Thumb().pendingJobs["16:9"].error, "Provider từ chối prompt");

    // 10f) Concurrent requests for the same thumbnail join a single provider job
    thumbBehavior.mode = "success";
    let releaseThumbGate;
    thumbBehavior.gate = new Promise((resolve) => { releaseThumbGate = resolve; });
    const callsBeforeConcurrentThumb = routeInputs.length;
    const firstThumb = thumbPost({ scope: "A02", index: 0, aspectRatio: "16:9" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const secondThumb = thumbPost({ scope: "A02", index: 0, aspectRatio: "16:9" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseThumbGate();
    const [firstThumbRes, secondThumbRes] = await Promise.all([firstThumb, secondThumb]);
    thumbBehavior.gate = null;
    assert.equal(firstThumbRes.status, 200);
    assert.equal(secondThumbRes.status, 200);
    assert.equal(routeInputs.length, callsBeforeConcurrentThumb + 1);
    assert.equal(a02Thumb().pendingJobs, undefined);
    console.log("OK: Test 10 - Thumbnail job persists provider job id, resumes after reload, records failures, and never duplicates jobs");

    console.log("Passed: all 16:9 / 9:16 publishing thumbnail tests.");
  } finally {
    global.fetch = originalFetch;
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    if (prevPoll === undefined) delete process.env.MAIVIDEO_POLL_INTERVAL_MS;
    else process.env.MAIVIDEO_POLL_INTERVAL_MS = prevPoll;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
