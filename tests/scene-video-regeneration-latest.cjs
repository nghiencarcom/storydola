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
        if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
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
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-video-regen-latest-"));
  const tmpDataDir = path.join(tmpRoot, "data");
  const prevDataDir = process.env.STORYAI_DATA_DIR;
  process.env.STORYAI_DATA_DIR = tmpDataDir;

  try {
    const slug = "regen-latest-proj";
    const chunkId = "A01";
    let chunkPayload;
    let storeData;
    let currentTime = "2026-12-08T10:02:00.000Z";

    const createMediaFile = (relPath, body) => {
      const fullPath = path.join(tmpDataDir, relPath.replace(/^data\//, ""));
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, body);
      return fullPath;
    };

    const projectTypes = createTsLoader()("app/lib/project-types.ts");
    const mediaSettings = createTsLoader({ "./project-types": projectTypes })("app/lib/media-generation-settings.ts");
    const dataDirectory = createTsLoader()("app/lib/data-directory.ts");

    const serverStoreStub = {
      getProjectOrThrow: (data, targetSlug) => {
        const project = data.projects.find((item) => item.slug === targetSlug);
        if (!project) throw new Error("PROJECT_NOT_FOUND");
        return project;
      },
      makeActivity: (entry) => ({ id: `act-${Math.random().toString(36).slice(2)}`, ...entry, createdAt: currentTime }),
      markRenderStale: (render) => (render ? { ...render, stale: true } : render),
      now: () => currentTime,
      readChunkOutput: async () => chunkPayload,
      saveChunkOutput: async (_slug, _chunkId, nextPayload) => {
        chunkPayload = nextPayload;
        return `data/outputs/${slug}/${chunkId}.json`;
      },
      updateData: async (mutate) => mutate(storeData),
      updateDataForUser: async (_userId, mutate) => mutate(storeData),
      readDataForUser: async () => storeData,
    };

    const sceneStore = createTsLoader({
      "./project-types": projectTypes,
      "./media-generation-settings": mediaSettings,
      "./story-presets": createTsLoader({ "./project-types": projectTypes })("app/lib/story-presets.ts"),
      "./server-store": serverStoreStub,
    })("app/lib/scene-store.ts");

    const { saveGeneratedSceneMedia } = createTsLoader({
      "./project-types": projectTypes,
      "./data-directory": dataDirectory,
      "./media-generation-settings": mediaSettings,
      "./scene-store": sceneStore,
      "./server-store": serverStoreStub,
    })("app/lib/scene-media-output.ts");

    const { isSceneMediaJobSupersededBySavedVideo } = createTsLoader({
      "./location-reference-generation": {},
      "./provider-submission-checkpoint": {
        withProviderSubmissionCheckpoint: async (_opts, fn) => fn(),
        canSafelyResumeUnsubmittedJob: () => false,
      },
      "./project-types": projectTypes,
      "./media-provider": {
        SeedanceGenerationError: class extends Error {},
        MediaProviderJobPendingError: class extends Error {},
        isSeedancePendingStatusMessage: () => false,
      },
      "./media-generation-settings": mediaSettings,
      "./story-presets": {},
      "./higgsfield-session-store": {},
      "./provider-session-store": {},
      "./scene-store": sceneStore,
      "./scene-media-output": { saveGeneratedSceneMedia },
      "./server-store": serverStoreStub,
      "./scene-reference-assignments": {},
    })("app/lib/scene-media-queue.ts");

    const defaultMediaGen = mediaSettings.resolveMediaGenerationSettings({ videoProvider: "flow", videoModel: "flow-omni-1.2-flash" });

    const setupScenario = (jobs) => {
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
            video_prompt: "Action shot in rain.",
          },
        ],
      };
      storeData = {
        projects: [
          {
            id: "p1",
            slug,
            title: "Video Regen Latest Test",
            presetId: "ai-drama",
            language: "en",
            aspectRatio: "16:9",
            chunks: [{ id: chunkId, sceneStart: 1, sceneEnd: 1, status: "completed", outputPath: `data/outputs/${slug}/${chunkId}.json`, updatedAt: "2026-12-08T10:00:00.000Z" }],
            sceneMediaJobs: jobs,
            characters: [],
            locations: [],
            updatedAt: "2026-12-08T10:00:00.000Z",
          },
        ],
        activities: [],
      };
    };

    // Case 1: Out-of-order completion race
    // job1 (created 10:00) completes at 10:02; job2 (created 10:01) completes at 10:03.
    // job2 is newer by createdAt, so job1 completing at 10:02 must NOT supersede job2!
    const job1 = { id: "mjob-1", sceneId: "S001", chunkId, sceneIndex: 0, kind: "video", status: "running", attempt: 1, createdAt: "2026-12-08T10:00:00.000Z", updatedAt: "2026-12-08T10:00:00.000Z", provider: "flow" };
    const job2 = { id: "mjob-2", sceneId: "S001", chunkId, sceneIndex: 0, kind: "video", status: "running", attempt: 1, createdAt: "2026-12-08T10:01:00.000Z", updatedAt: "2026-12-08T10:01:00.000Z", provider: "flow" };
    setupScenario([job1, job2]);

    const path1 = `data/media/${slug}/${chunkId}/S001-flow-video-mjob-1.mp4`;
    const full1 = createMediaFile(path1, "video-1-bytes");
    currentTime = "2026-12-08T10:02:00.000Z";
    const save1 = await saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: { kind: "video", provider: "flow-video", status: "ready", localPath: path1, sourceUrl: "https://ex/1.mp4", query: "p", model: "flow-omni-1.2-flash" },
      mediaGeneration: defaultMediaGen,
      userId: "u1",
      jobId: job1.id,
      jobCreatedAt: job1.createdAt,
    });
    assert.notEqual(save1.superseded, true);
    job1.status = "completed";
    job1.finishedAt = currentTime;

    assert.equal(
      isSceneMediaJobSupersededBySavedVideo(job2, chunkPayload.scenes[0].media, [job1, job2]),
      false,
      "Newer job2 must NOT be superseded by older job1 even though job1 finished after job2 was created",
    );

    const path2 = `data/media/${slug}/${chunkId}/S001-flow-video-mjob-2.mp4`;
    const full2 = createMediaFile(path2, "video-2-bytes");
    currentTime = "2026-12-08T10:03:00.000Z";
    const save2 = await saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: { kind: "video", provider: "flow-video", status: "ready", localPath: path2, sourceUrl: "https://ex/2.mp4", query: "p", model: "flow-omni-1.2-flash" },
      mediaGeneration: defaultMediaGen,
      userId: "u1",
      jobId: job2.id,
      jobCreatedAt: job2.createdAt,
    });
    assert.notEqual(save2.superseded, true);
    assert.equal(chunkPayload.scenes[0].media.generatedFromJobId, "mjob-2");
    assert.equal(chunkPayload.scenes[0].media.localPath, path2);
    assert.notEqual(save1.scene.previewUrl, save2.scene.previewUrl);
    assert.equal(fs.existsSync(full2), true, "Newest video file should exist");
    assert.equal(fs.existsSync(full1), false, "Replaced old video file should be removed");

    // Case 2: Reverse race - newer job2 saves first, then older job1 tries to save later.
    // job1 must be discarded as superseded and must NOT overwrite or delete job2's file.
    const oldJob = { id: "mjob-old", sceneId: "S001", chunkId, sceneIndex: 0, kind: "video", status: "running", attempt: 1, createdAt: "2026-12-08T10:00:00.000Z", updatedAt: "2026-12-08T10:00:00.000Z", provider: "flow" };
    const newJob = { id: "mjob-new", sceneId: "S001", chunkId, sceneIndex: 0, kind: "video", status: "running", attempt: 1, createdAt: "2026-12-08T10:01:00.000Z", updatedAt: "2026-12-08T10:01:00.000Z", provider: "flow" };
    setupScenario([oldJob, newJob]);

    const newPath = `data/media/${slug}/${chunkId}/S001-flow-video-mjob-new.mp4`;
    const fullNew = createMediaFile(newPath, "new-video");
    currentTime = "2026-12-08T10:02:00.000Z";
    const saveNew = await saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: { kind: "video", provider: "flow-video", status: "ready", localPath: newPath, sourceUrl: "https://ex/new.mp4", query: "p", model: "flow-omni-1.2-flash" },
      mediaGeneration: defaultMediaGen,
      userId: "u1",
      jobId: newJob.id,
      jobCreatedAt: newJob.createdAt,
    });
    assert.notEqual(saveNew.superseded, true);
    newJob.status = "completed";
    newJob.finishedAt = currentTime;

    assert.equal(isSceneMediaJobSupersededBySavedVideo(oldJob, chunkPayload.scenes[0].media, [oldJob, newJob]), true);

    const oldPath = `data/media/${slug}/${chunkId}/S001-flow-video-mjob-old.mp4`;
    const fullOld = createMediaFile(oldPath, "old-video");
    currentTime = "2026-12-08T10:03:00.000Z";
    const saveOld = await saveGeneratedSceneMedia({
      projectSlug: slug,
      sceneId: "S001",
      media: { kind: "video", provider: "flow-video", status: "ready", localPath: oldPath, sourceUrl: "https://ex/old.mp4", query: "p", model: "flow-omni-1.2-flash" },
      mediaGeneration: defaultMediaGen,
      userId: "u1",
      jobId: oldJob.id,
      jobCreatedAt: oldJob.createdAt,
    });
    assert.equal(saveOld.superseded, true);
    assert.equal(chunkPayload.scenes[0].media.generatedFromJobId, "mjob-new");
    assert.equal(chunkPayload.scenes[0].media.localPath, newPath);
    assert.equal(fs.existsSync(fullNew), true);
    assert.equal(fs.existsSync(fullOld), false, "Superseded old video file should be cleaned up");

    // Case 3: Sequential 3x regeneration produces distinct localPath & previewUrl each time
    setupScenario([]);
    const urls = [];
    for (let i = 1; i <= 3; i += 1) {
      const seqJobId = `mjob-seq-${i}`;
      const seqPath = `data/media/${slug}/${chunkId}/S001-flow-video-${seqJobId}.mp4`;
      createMediaFile(seqPath, `seq-${i}`);
      currentTime = `2026-12-08T10:0${i}:00.000Z`;
      const saved = await saveGeneratedSceneMedia({
        projectSlug: slug,
        sceneId: "S001",
        media: { kind: "video", provider: "flow-video", status: "ready", localPath: seqPath, sourceUrl: `https://ex/s${i}.mp4`, query: "p", model: "flow-omni-1.2-flash" },
        mediaGeneration: defaultMediaGen,
        userId: "u1",
        jobId: seqJobId,
        jobCreatedAt: currentTime,
      });
      assert.equal(saved.scene.media.localPath, seqPath);
      assert.equal(saved.scene.media.generatedFromJobId, seqJobId);
      urls.push(saved.scene.previewUrl);
    }
    assert.equal(new Set(urls).size, 3, "Every sequential regeneration must yield a fresh previewUrl");

    // Case 4: Manual upload without generatedFromJobId still supersedes an older job
    const priorJob = { id: "mjob-prior", sceneId: "S001", chunkId, sceneIndex: 0, kind: "video", status: "running", attempt: 1, createdAt: "2026-12-08T10:00:00.000Z", updatedAt: "2026-12-08T10:00:00.000Z", provider: "flow" };
    const uploadedMedia = {
      kind: "video",
      provider: "upload",
      status: "ready",
      localPath: `data/media/${slug}/${chunkId}/S001-upload.mp4`,
      generatedAt: "2026-12-08T10:05:00.000Z",
    };
    assert.equal(isSceneMediaJobSupersededBySavedVideo(priorJob, uploadedMedia, [priorJob]), true);

    console.log("OK: scene-video-regeneration-latest tests passed");
  } finally {
    if (prevDataDir === undefined) delete process.env.STORYAI_DATA_DIR;
    else process.env.STORYAI_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})();
