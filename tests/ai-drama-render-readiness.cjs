const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(filePath, stubs = {}, cache = new Map()) {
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
        if (fs.existsSync(tsCandidate)) return loadTs(tsCandidate, stubs, cache);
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

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-drama-readiness-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  const slug = "drama-readiness-test";
  const outputDir = path.join(tmpDataDir, "outputs", slug);
  fs.mkdirSync(outputDir, { recursive: true });

  const prevDataDir = process.env.STORYAI_DATA_DIR;
  process.env.STORYAI_DATA_DIR = tmpDataDir;

  try {
    const dataDirectory = loadTs("app/lib/data-directory.ts");
    const projectTypes = loadTs("app/lib/project-types.ts");
    const mediaSettings = loadTs("app/lib/media-generation-settings.ts", { "./project-types": projectTypes });
    const readiness = loadTs("app/lib/ai-drama-video-readiness.ts", { "./project-types": projectTypes });

    const makeVideoFile = (chunkId, name, bytes = Buffer.from("fake-mp4-video-content")) => {
      const dir = path.join(tmpDataDir, "media", slug, chunkId);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, name);
      fs.writeFileSync(file, bytes);
      return `../../data/media/${slug}/${chunkId}/${name}`;
    };

    const ep1Video = makeVideoFile("A01", "S001.mp4");
    const ep3Video = makeVideoFile("A03", "S003.mp4");
    const ep4Video = makeVideoFile("A04", "S004.mp4");
    const ep5Video = makeVideoFile("A05", "S005.mp4");
    const emptyVideo = makeVideoFile("A06", "S006-empty.mp4", Buffer.alloc(0));
    const pngVideo = makeVideoFile("A07", "S007.png", Buffer.from("fake-png-bytes"));
    const staleVideo = makeVideoFile("A08", "S008.mp4");

    const chunks = [
      { id: "A01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A01.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
      { id: "A02", sceneStart: 2, sceneEnd: 2, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A02.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
      { id: "A03", sceneStart: 3, sceneEnd: 3, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A03.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
      { id: "A04", sceneStart: 4, sceneEnd: 4, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A04.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
      { id: "A05", sceneStart: 5, sceneEnd: 5, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A05.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
    ];

    const sceneList = [
      {
        id: "S001",
        chunkId: "A01",
        sceneIndex: 0,
        start_sec: 0,
        end_sec: 10,
        duration_sec: 10,
        video_prompt: "Hero opens the door.",
        media: {
          kind: "video",
          provider: "maxh3-video",
          status: "ready",
          generatedFromJobId: "job-ep1-done",
          generatedAt: "2026-12-07T01:00:00.000Z",
          localPath: ep1Video,
        },
      },
      {
        id: "S002",
        chunkId: "A02",
        sceneIndex: 0,
        start_sec: 10,
        end_sec: 20,
        duration_sec: 10,
        video_prompt: "Image only scene.",
        media: { kind: "image", provider: "maivideo-image", status: "ready", localPath: `../../data/media/${slug}/A02/S002.png` },
      },
      {
        id: "S003",
        chunkId: "A03",
        sceneIndex: 0,
        start_sec: 20,
        end_sec: 30,
        duration_sec: 10,
        video_prompt: "Scene with active regeneration job.",
        media: {
          kind: "video",
          provider: "maivideo-video",
          status: "ready",
          generatedAt: "2026-12-07T00:30:00.000Z",
          localPath: ep3Video,
        },
      },
      {
        id: "S004",
        chunkId: "A04",
        sceneIndex: 0,
        start_sec: 30,
        end_sec: 40,
        duration_sec: 10,
        video_prompt: "Scene with queued videoQueue job.",
        media: { kind: "video", provider: "flow-video", status: "ready", localPath: ep4Video },
      },
      {
        id: "S005",
        chunkId: "A05",
        sceneIndex: 0,
        start_sec: 40,
        end_sec: 50,
        duration_sec: 10,
        video_prompt: "Scene using stock fallback video.",
        mediaFallback: true,
        media: { kind: "video", provider: "pexels-video", status: "ready", localPath: ep5Video },
      },
    ];

    const project = {
      id: "p-drama",
      slug,
      title: "Drama Readiness Test",
      presetId: "ai-drama",
      language: "vi",
      aspectRatio: "16:9",
      sceneDurationSec: 10,
      totalScenes: 5,
      chunks,
      characters: [],
      locations: [],
      sceneMediaJobs: [
        // Superseded active job for S001 (media generatedFromJobId / newer timestamp)
        {
          id: "job-ep1-old",
          sceneId: "S001",
          chunkId: "A01",
          sceneIndex: 0,
          kind: "video",
          status: "running",
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-12-07T00:10:00.000Z",
          updatedAt: "2026-12-07T00:10:00.000Z",
        },
        {
          id: "job-ep1-done",
          sceneId: "S001",
          chunkId: "A01",
          sceneIndex: 0,
          kind: "video",
          status: "completed",
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-12-07T00:50:00.000Z",
          updatedAt: "2026-12-07T01:00:00.000Z",
        },
        // Non-superseded running job for S003
        {
          id: "job-ep3-running",
          sceneId: "S003",
          chunkId: "A03",
          sceneIndex: 0,
          kind: "video",
          status: "running",
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-12-07T01:10:00.000Z",
          updatedAt: "2026-12-07T01:10:00.000Z",
        },
      ],
      videoQueue: {
        status: "idle",
        concurrency: 0,
        updatedAt: "2026-12-07T01:15:00.000Z",
        jobs: [
          {
            id: "vq-ep4",
            sceneId: "S004",
            chunkId: "A04",
            sceneIndex: 0,
            status: "queued",
            attempt: 0,
            maxAttempts: 3,
            createdAt: "2026-12-07T01:15:00.000Z",
            updatedAt: "2026-12-07T01:15:00.000Z",
          },
        ],
      },
    };

    // 1. evaluateAiDramaEpisodeReadiness: ONLY A01 is ready; A02-A05 must be blocked
    const r1 = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[0], [sceneList[0]]);
    assert.equal(r1.ready, true, `Expected A01 ready, got issues: ${r1.issues.join("; ")}`);
    assert.equal(r1.readyVideoCount, 1);
    assert.equal(r1.activeJobCount, 0);

    const r2 = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[1], [sceneList[1]]);
    assert.equal(r2.ready, false);
    assert.equal(r2.readyVideoCount, 0);

    const r3 = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[2], [sceneList[2]]);
    assert.equal(r3.ready, false);
    assert.equal(r3.activeJobCount, 1);

    const r4 = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[3], [sceneList[3]]);
    assert.equal(r4.ready, false);
    assert.equal(r4.activeJobCount, 1);

    const r5 = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[4], [sceneList[4]]);
    assert.equal(r5.ready, false);
    assert.equal(r5.readyVideoCount, 0);

    // 2. Server preflight assertAiDramaVideosReady
    const renderService = loadTs("app/lib/render-service.ts", {
      "./data-directory": dataDirectory,
      "./project-types": projectTypes,
      "./server-store": {},
      "./media-generation-settings": mediaSettings,
      "./story-presets": { isFlowStoryOnlyPreset: () => false },
      "./ai-drama-video-readiness": readiness,
    });

    // Episode 1 passes (including superseded active job)
    await renderService.assertAiDramaVideosReady(project, [sceneList[0]], 1, { chunkId: "A01" });

    // Episode 3 fails due to active sceneMediaJobs
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(project, [sceneList[2]], 1, { chunkId: "A03" }),
      (err) => err instanceof renderService.RenderMediaPreflightError && err.issues.some((i) => i.includes("video đang tạo chưa hoàn thành")),
    );

    // Episode 4 fails due to active videoQueue job
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(project, [sceneList[3]], 1, { chunkId: "A04" }),
      (err) => err instanceof renderService.RenderMediaPreflightError && err.issues.some((i) => i.includes("video trong hàng đợi chưa hoàn thành")),
    );

    // Episode 5 fails due to stock/fallback video
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(project, [sceneList[4]], 1, { chunkId: "A05" }),
      (err) => err instanceof renderService.RenderMediaPreflightError && err.issues.some((i) => i.includes("video dự phòng/stock")),
    );

    // Full-project render fails when any episode is incomplete or missing script
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(project, sceneList, 5),
      renderService.RenderMediaPreflightError,
    );

    // 0-byte video file rejected
    const singleChunkProject = {
      ...project,
      totalScenes: 1,
      chunks: [{ id: "A06", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A06.json`, updatedAt: "2026-12-07T00:00:00.000Z" }],
      sceneMediaJobs: [],
      videoQueue: undefined,
    };
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(singleChunkProject, [{
        id: "S006",
        chunkId: "A06",
        sceneIndex: 0,
        video_prompt: "Zero byte video.",
        media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: emptyVideo },
      }], 1, { chunkId: "A06" }),
      renderService.RenderMediaPreflightError,
    );

    // Image extension with kind="video" rejected
    const pngChunkProject = {
      ...singleChunkProject,
      chunks: [{ id: "A07", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A07.json`, updatedAt: "2026-12-07T00:00:00.000Z" }],
    };
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(pngChunkProject, [{
        id: "S007",
        chunkId: "A07",
        sceneIndex: 0,
        video_prompt: "PNG masquerading as video.",
        media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: pngVideo },
      }], 1, { chunkId: "A07" }),
      renderService.RenderMediaPreflightError,
    );

    // Stale ready video WITHOUT active jobs passes
    const staleChunkProject = {
      ...singleChunkProject,
      chunks: [{ id: "A08", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A08.json`, updatedAt: "2026-12-07T00:00:00.000Z" }],
    };
    await renderService.assertAiDramaVideosReady(staleChunkProject, [{
      id: "S008",
      chunkId: "A08",
      sceneIndex: 0,
      video_prompt: "Stale video with no active jobs.",
      media: { kind: "video", provider: "maxh3-video", status: "ready", stale: true, localPath: staleVideo },
    }], 1, { chunkId: "A08" });

    // Full-project render fails when second chunk lacks outputPath even if first chunk is ready
    const missingChunkProject = {
      ...project,
      totalScenes: 2,
      sceneMediaJobs: [],
      videoQueue: undefined,
      chunks: [
        { id: "A01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/A01.json`, updatedAt: "2026-12-07T00:00:00.000Z" },
        { id: "A02", sceneStart: 2, sceneEnd: 2, generatedScenes: 0, status: "queued", updatedAt: "2026-12-07T00:00:00.000Z" },
      ],
    };
    await assert.rejects(
      () => renderService.assertAiDramaVideosReady(missingChunkProject, [sceneList[0]], 2),
      (err) => err instanceof renderService.RenderMediaPreflightError && err.issues.some((i) => i.includes("Tập 02 (A02): chưa có kịch bản cảnh")),
    );

    // 3. mediaFileReady: false causes getAiDramaSceneVideoIssue and evaluateAiDramaEpisodeReadiness to reject
    const missingFileScene = { ...sceneList[0], mediaFileReady: false };
    assert.ok(readiness.getAiDramaSceneVideoIssue(missingFileScene, project)?.includes("không tìm thấy file video hợp lệ"));
    const rMissingFile = readiness.evaluateAiDramaEpisodeReadiness(project, chunks[0], [missingFileScene]);
    assert.equal(rMissingFile.ready, false);

    // 4. Duplicate scene IDs cause evaluateAiDramaEpisodeReadiness to reject
    const dupChunk = { id: "A09", sceneStart: 1, sceneEnd: 2, generatedScenes: 2, status: "completed", outputPath: `../../data/outputs/${slug}/A09.json`, updatedAt: "2026-12-07T00:00:00.000Z" };
    const dupScenes = [
      { ...sceneList[0], id: "S001", chunkId: "A09", mediaFileReady: true },
      { ...sceneList[0], id: "S001", chunkId: "A09", sceneIndex: 1, mediaFileReady: true },
    ];
    const rDup = readiness.evaluateAiDramaEpisodeReadiness({ ...project, sceneMediaJobs: [], videoQueue: undefined }, dupChunk, dupScenes);
    assert.equal(rDup.ready, false);
    assert.ok(rDup.issues.some((i) => i.includes("trùng ID")));

    // 5. selectBatchRenderableEpisodes filters strictly to completed unrendered & stale-rendered episodes
    const batchChunks = [
      { id: "B01", sceneStart: 1, sceneEnd: 1, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B01.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // completed unrendered -> READY
      { id: "B02", sceneStart: 2, sceneEnd: 2, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B02.json`, render: { status: "completed", outputPath: "ok.mp4", updatedAt: "2026-12-07T00:00:00.000Z" }, updatedAt: "2026-12-07T00:00:00.000Z" }, // already rendered -> NOT pending
      { id: "B03", sceneStart: 3, sceneEnd: 3, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B03.json`, render: { status: "idle", stale: true, outputPath: "old.mp4", updatedAt: "2026-12-07T00:00:00.000Z" }, updatedAt: "2026-12-07T00:00:00.000Z" }, // stale render & ready videos -> READY
      { id: "B04", sceneStart: 4, sceneEnd: 4, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B04.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // image-only -> SKIP
      { id: "B05", sceneStart: 5, sceneEnd: 5, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B05.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // active sceneMediaJobs -> SKIP
      { id: "B06", sceneStart: 6, sceneEnd: 6, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B06.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // active videoQueue -> SKIP
      { id: "B07", sceneStart: 7, sceneEnd: 7, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B07.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // mediaFileReady: false -> SKIP
      { id: "B08", sceneStart: 8, sceneEnd: 8, generatedScenes: 1, status: "completed", outputPath: `../../data/outputs/${slug}/B08.json`, updatedAt: "2026-12-07T00:00:00.000Z" }, // stock fallback -> SKIP
    ];
    const batchScenes = [
      { id: "SB01", chunkId: "B01", sceneIndex: 0, video_prompt: "Ready 1", mediaFileReady: true, media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: ep1Video } },
      { id: "SB02", chunkId: "B02", sceneIndex: 0, video_prompt: "Ready 2", mediaFileReady: true, media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: ep1Video } },
      { id: "SB03", chunkId: "B03", sceneIndex: 0, video_prompt: "Ready 3", mediaFileReady: true, media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: ep1Video } },
      { id: "SB04", chunkId: "B04", sceneIndex: 0, video_prompt: "Image 4", mediaFileReady: true, media: { kind: "image", provider: "maivideo-image", status: "ready", localPath: `../../data/media/${slug}/B04/S.png` } },
      { id: "SB05", chunkId: "B05", sceneIndex: 0, video_prompt: "Active job 5", mediaFileReady: true, media: { kind: "video", provider: "maivideo-video", status: "ready", localPath: ep3Video } },
      { id: "SB06", chunkId: "B06", sceneIndex: 0, video_prompt: "Queue job 6", mediaFileReady: true, media: { kind: "video", provider: "flow-video", status: "ready", localPath: ep4Video } },
      { id: "SB07", chunkId: "B07", sceneIndex: 0, video_prompt: "Missing file 7", mediaFileReady: false, media: { kind: "video", provider: "maxh3-video", status: "ready", localPath: ep1Video } },
      { id: "SB08", chunkId: "B08", sceneIndex: 0, video_prompt: "Stock fallback 8", mediaFileReady: true, mediaFallback: true, media: { kind: "video", provider: "pexels-video", status: "ready", localPath: ep5Video } },
    ];
    const batchProject = {
      presetId: "ai-drama",
      chunks: batchChunks,
      sceneMediaJobs: [
        { id: "bjob-5", sceneId: "SB05", chunkId: "B05", sceneIndex: 0, kind: "video", status: "running", attempt: 1, maxAttempts: 3, createdAt: "2026-12-07T01:10:00.000Z", updatedAt: "2026-12-07T01:10:00.000Z" },
      ],
      videoQueue: {
        status: "idle",
        concurrency: 0,
        updatedAt: "2026-12-07T01:15:00.000Z",
        jobs: [
          { id: "bvq-6", sceneId: "SB06", chunkId: "B06", sceneIndex: 0, status: "queued", attempt: 0, maxAttempts: 3, createdAt: "2026-12-07T01:15:00.000Z", updatedAt: "2026-12-07T01:15:00.000Z" },
        ],
      },
    };
    const selection = readiness.selectBatchRenderableEpisodes(batchProject, batchScenes);
    assert.deepEqual(selection.readyChunks.map((c) => c.id), ["B01", "B03"]);
    assert.deepEqual(selection.skippedIncompleteChunks.map((item) => item.chunk.id), ["B04", "B05", "B06", "B07", "B08"]);

    console.log("Passed: AI drama episode & full-project render video readiness checks.");
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
