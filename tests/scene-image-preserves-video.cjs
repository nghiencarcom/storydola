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

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-preserve-video-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  const prevDataDir = process.env.STORYAI_DATA_DIR;
  process.env.STORYAI_DATA_DIR = tmpDataDir;

  try {
    const slug = "preserve-video-proj";
    const chunkId = "A01";
    const videoLocalPath = `data/media/${slug}/${chunkId}/S001-maivideo-video.mp4`;
    const image1LocalPath = `data/media/${slug}/${chunkId}/S001-maivideo-image.png`;
    const image2LocalPath = `data/media/${slug}/${chunkId}/S001-maivideo-image-v2.png`;
    const image3LocalPath = `data/media/${slug}/${chunkId}/S001-maivideo-image-v3.png`;

    const existingVideoMedia = {
      kind: "video",
      provider: "maivideo-video",
      status: "ready",
      localPath: videoLocalPath,
      sourceUrl: "https://maivideo.top/files/video.mp4",
      query: "prompt video",
      model: "v6",
      quality: "720p",
      durationSec: 10,
      generatedAt: "2026-12-07T10:00:00.000Z",
    };

    const existingAiReview = {
      status: "passed",
      score: 96,
      summary: "Video khớp kịch bản.",
      issues: [],
      checks: { audio: "ok" },
    };

    let chunkPayload;
    let storeData;

    const resetFixture = (extraSceneFields = {}) => {
      chunkPayload = {
        schema: "scene-script.v1",
        chunk_id: chunkId,
        scenes: [
          {
            id: "S001",
            sceneIndex: 0,
            start_sec: 0,
            end_sec: 10,
            duration_sec: 10,
            video_prompt: "Two cats running in a sunlit garden.",
            review_status: "approved",
            review_note: "OK video",
            ai_review: structuredClone(existingAiReview),
            media: structuredClone(existingVideoMedia),
            ...extraSceneFields,
          },
        ],
        media_summary: {
          source: "maivideo-video",
          requested: 1,
          ready: 1,
          failed: 0,
          fallback: 0,
        },
      };

      storeData = {
        projects: [
          {
            id: "p1",
            slug,
            title: "Preserve Video Test",
            presetId: "ai-drama",
            language: "vi",
            aspectRatio: "16:9",
            sceneDurationSec: 10,
            render: { status: "completed", stale: false, outputPath: "data/renders/p1.mp4", updatedAt: "2026-12-07T10:05:00.000Z" },
            chunks: [
              {
                id: chunkId,
                sceneStart: 1,
                sceneEnd: 1,
                generatedScenes: 1,
                status: "completed",
                outputPath: `data/outputs/${slug}/${chunkId}.json`,
                render: { status: "completed", stale: false, outputPath: "data/renders/a01.mp4", updatedAt: "2026-12-07T10:05:00.000Z" },
                updatedAt: "2026-12-07T10:05:00.000Z",
              },
            ],
            sceneMediaJobs: [],
            characters: [],
            locations: [],
            updatedAt: "2026-12-07T10:05:00.000Z",
          },
        ],
        activities: [],
      };
    };

    const projectTypes = createTsLoader()("app/lib/project-types.ts");
    const mediaSettings = createTsLoader({ "./project-types": projectTypes })("app/lib/media-generation-settings.ts");
    const dataDirectory = createTsLoader()("app/lib/data-directory.ts");
    const readiness = createTsLoader({ "./project-types": projectTypes })("app/lib/ai-drama-video-readiness.ts");

    const baseServerStoreStub = {
      getProjectOrThrow: (data, targetSlug) => {
        const project = data.projects.find((item) => item.slug === targetSlug);
        if (!project) throw new Error("PROJECT_NOT_FOUND");
        return project;
      },
      makeActivity: (activity) => ({ id: "act-1", createdAt: "2026-12-07T10:10:00.000Z", ...activity }),
      markRenderStale: (render) => (render ? { ...render, stale: true } : render),
      now: () => "2026-12-07T10:10:00.000Z",
      readChunkOutput: async () => structuredClone(chunkPayload),
      saveChunkOutput: async (_slug, _chunkId, nextPayload) => {
        chunkPayload = structuredClone(nextPayload);
        return `data/outputs/${slug}/${chunkId}.json`;
      },
      updateData: async (mutator) => mutator(storeData),
      updateDataForUser: async (_userId, mutator) => mutator(storeData),
    };

    const sceneStore = createTsLoader({
      "./project-types": projectTypes,
      "./media-generation-settings": mediaSettings,
      "./story-presets": { isFlowStoryOnlyPreset: () => false },
      "./server-store": baseServerStoreStub,
    })("app/lib/scene-store.ts");

    const sceneMediaOutput = createTsLoader({
      "./project-types": projectTypes,
      "./media-generation-settings": mediaSettings,
      "./scene-store": sceneStore,
      "./server-store": baseServerStoreStub,
    })("app/lib/scene-media-output.ts");

    const mediaGenSettings = mediaSettings.resolveMediaGenerationSettings({
      imageModel: "gemini-nano-banana-2.1",
      videoProvider: "maivideo",
      videoModel: "v6",
    });

    // Test 1: Scene has completed video, no reference image -> saveGeneratedSceneMedia(kind: "image") preserves ready video
    resetFixture({ video_reference_image: { kind: "image", status: "ready", localPath: "legacy.png" } });
    const res1 = await sceneMediaOutput.saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/img1.png",
        query: "prompt image",
        model: "gemini-nano-banana-2.1",
        quality: "1080p",
      },
      mediaGeneration: mediaGenSettings,
      userId: "u1",
    });
    assert.equal(chunkPayload.scenes[0].media.kind, "video");
    assert.equal(chunkPayload.scenes[0].media.status, "ready");
    assert.equal(chunkPayload.scenes[0].media.localPath, videoLocalPath);
    assert.notEqual(chunkPayload.scenes[0].media.stale, true);
    assert.equal(chunkPayload.scenes[0].videoReferenceImage.kind, "image");
    assert.equal(chunkPayload.scenes[0].videoReferenceImage.localPath, image1LocalPath);
    assert.equal("video_reference_image" in chunkPayload.scenes[0], false);
    assert.equal(storeData.projects[0].chunks[0].render.stale, false);
    assert.equal(storeData.projects[0].render.stale, false);
    assert.equal(chunkPayload.media_summary.ready, 1);
    assert.equal(chunkPayload.media_summary.source, "maivideo-video");
    assert.equal(chunkPayload.scenes[0].review_status, "approved");
    assert.equal(chunkPayload.scenes[0].review_note, "OK video");
    assert.equal(chunkPayload.scenes[0].ai_review.status, "passed");
    assert.equal(res1.scene.media.kind, "video");
    assert.equal(res1.scene.media.localPath, videoLocalPath);
    assert.ok(res1.scene.previewUrl.includes("/media?v=") && !res1.scene.previewUrl.includes("kind=reference"));
    assert.ok(res1.scene.referenceImagePreviewUrl.includes("kind=reference"));
    console.log("OK: Test 1 - saveGeneratedSceneMedia(image) preserves existing completed video and render readiness");

    // Test 2: Scene has completed video + existing videoReferenceImage -> regenerating image updates videoReferenceImage without touching video
    const res2 = await sceneMediaOutput.saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image2LocalPath,
        sourceUrl: "https://maivideo.top/files/img2.png",
        query: "prompt image 2",
        model: "gemini-nano-banana-2.1",
        quality: "1080p",
      },
      mediaGeneration: mediaGenSettings,
      userId: "u1",
    });
    assert.equal(chunkPayload.scenes[0].media.kind, "video");
    assert.equal(chunkPayload.scenes[0].media.localPath, videoLocalPath);
    assert.equal(chunkPayload.scenes[0].videoReferenceImage.localPath, image2LocalPath);
    assert.equal(res2.scene.media.localPath, videoLocalPath);
    console.log("OK: Test 2 - Regenerating scene image updates videoReferenceImage while preserving completed video");

    // Test 3: Scene has NO video (or failed video) -> saveGeneratedSceneMedia(image) updates both media & videoReferenceImage and marks render stale
    resetFixture({
      media: { kind: "video", provider: "maivideo-video", status: "failed", error: "failed earlier", query: "" },
    });
    const res3 = await sceneMediaOutput.saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/img1.png",
        query: "prompt image",
      },
      mediaGeneration: mediaGenSettings,
    });
    assert.equal(chunkPayload.scenes[0].media.kind, "image");
    assert.equal(chunkPayload.scenes[0].media.localPath, image1LocalPath);
    assert.equal(chunkPayload.scenes[0].videoReferenceImage.localPath, image1LocalPath);
    assert.equal(chunkPayload.scenes[0].review_status, "unreviewed");
    assert.equal(storeData.projects[0].chunks[0].render.stale, true);
    assert.equal(storeData.projects[0].render.stale, true);
    assert.equal(res3.scene.media.kind, "image");
    console.log("OK: Test 3 - Without ready video, saving image sets media + videoReferenceImage and marks render stale");

    // Test 4: saveGeneratedSceneReferenceImage preserves existing ready video without marking stale and returns both preview URLs
    resetFixture();
    const res4 = await sceneMediaOutput.saveGeneratedSceneReferenceImage({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image3LocalPath,
        sourceUrl: "https://maivideo.top/files/img3.png",
        query: "prompt image 3",
      },
      mediaGeneration: mediaGenSettings,
    });
    assert.equal(chunkPayload.scenes[0].media.kind, "video");
    assert.equal(chunkPayload.scenes[0].media.localPath, videoLocalPath);
    assert.notEqual(chunkPayload.scenes[0].media.stale, true);
    assert.equal(chunkPayload.scenes[0].videoReferenceImage.localPath, image3LocalPath);
    assert.equal(storeData.projects[0].chunks[0].render.stale, false);
    assert.equal(storeData.projects[0].render.stale, false);
    assert.equal(chunkPayload.scenes[0].review_status, "approved");
    assert.ok(res4.scene.previewUrl.includes("/media?v=") && !res4.scene.previewUrl.includes("kind=reference"));
    assert.ok(res4.scene.referenceImagePreviewUrl.includes("kind=reference"));
    console.log("OK: Test 4 - saveGeneratedSceneReferenceImage preserves existing ready video and returns both URLs");

    // Test 5: After creating scene image on top of completed video, evaluateAiDramaEpisodeReadiness still reports ready === true
    const storedScenes = await sceneStore.readProjectScenes(storeData.projects[0]);
    const episodeReadiness = readiness.evaluateAiDramaEpisodeReadiness(
      storeData.projects[0],
      storeData.projects[0].chunks[0],
      storedScenes,
    );
    assert.equal(episodeReadiness.ready, true);
    assert.equal(episodeReadiness.readyVideoCount, 1);
    assert.equal(episodeReadiness.expectedCount, 1);
    console.log("OK: Test 5 - Episode readiness stays ready after generating scene image with completed video");

    // Test 6: Regenerating single-scene image overwriting the exact same localPath busts preview URL (?v= changes)
    resetFixture({
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/old.png",
        generatedAt: "2026-12-08T01:00:00.000Z",
        generatedFromJobId: "job-old",
        query: "old prompt",
      },
      videoReferenceImage: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/old.png",
        generatedAt: "2026-12-08T01:00:00.000Z",
        generatedFromJobId: "job-old",
        query: "old prompt",
      },
    });
    const firstSave = await sceneMediaOutput.saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/gen1.png",
        query: "prompt 1",
      },
      mediaGeneration: mediaGenSettings,
      jobId: "job-1",
      userId: "u1",
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    const secondSave = await sceneMediaOutput.saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: {
        kind: "image",
        provider: "maivideo-image",
        status: "ready",
        localPath: image1LocalPath,
        sourceUrl: "https://maivideo.top/files/gen2.png",
        query: "prompt 2",
      },
      mediaGeneration: mediaGenSettings,
      jobId: "job-2",
      userId: "u1",
    });
    assert.equal(chunkPayload.scenes[0].media.localPath, image1LocalPath);
    assert.equal(chunkPayload.scenes[0].media.generatedFromJobId, "job-2");
    assert.notEqual(
      firstSave.scene.previewUrl,
      secondSave.scene.previewUrl,
      "Regenerating on same localPath must produce a new cache-busted previewUrl",
    );
    assert.notEqual(
      firstSave.scene.referenceImagePreviewUrl,
      secondSave.scene.referenceImagePreviewUrl,
      "Regenerating on same localPath must produce a new cache-busted referenceImagePreviewUrl",
    );
    const urlV1 = sceneStore.sceneMediaPreviewUrl(
      slug,
      "S001",
      image1LocalPath,
      "reference",
      sceneStore.sceneMediaVersionToken(chunkPayload.scenes[0].videoReferenceImage, "1000:512"),
    );
    const urlV2 = sceneStore.sceneMediaPreviewUrl(
      slug,
      "S001",
      image1LocalPath,
      "reference",
      sceneStore.sceneMediaVersionToken(chunkPayload.scenes[0].videoReferenceImage, "2000:768"),
    );
    assert.notEqual(urlV1, urlV2, "File mtime/size changes must also bust ?v= hash");
    console.log("OK: Test 6 - Same-path image regeneration busts previewUrl and referenceImagePreviewUrl");

    // Silence unused warning if dataDirectory helper wasn't needed
    assert.equal(typeof dataDirectory.resolveStoredDataPath, "function");
    console.log("Passed: all scene image preserves completed video tests.");
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
