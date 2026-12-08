const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(relPath, stubs = {}, cache = new Map()) {
  const resolved = path.resolve(relPath);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} };
  cache.set(resolved, mod.exports);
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
    mod.exports,
    (id) => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.startsWith(".")) {
        const tsCandidate = path.resolve(dir, `${id}.ts`);
        if (fs.existsSync(tsCandidate)) return loadTs(tsCandidate, stubs, cache);
      }
      return require(id);
    },
    mod,
    resolved,
    dir,
  );
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

(async () => {
  // 1. Direct render-lock unit tests
  const lock = loadTs("app/lib/render-lock.ts");
  assert.equal(lock.claimEpisodeRender("proj-1", "A01"), true);
  assert.equal(lock.claimEpisodeRender("proj-1", "A02"), true, "Different episodes can render concurrently");
  assert.equal(lock.claimEpisodeRender("proj-1", "A01", "en-US"), true, "Localized variant can render concurrently with base episode");
  assert.equal(lock.claimEpisodeRender("proj-1", "A01"), false, "Same episode cannot double-claim");
  assert.equal(lock.claimEpisodeRender("proj-1", "A01", "EN-US"), false, "Case-insensitive language lock matches");
  assert.equal(lock.isProjectRenderActive("proj-1"), true);
  assert.equal(lock.claimProjectRender("proj-1"), false, "Full-project render waits until all episode locks release");

  lock.releaseEpisodeRender("proj-1", "A01");
  assert.equal(lock.isEpisodeRenderActive("proj-1", "A01"), false);
  assert.equal(lock.isEpisodeRenderActive("proj-1", "A02"), true);
  assert.equal(lock.isProjectRenderActive("proj-1"), true);
  assert.equal(lock.claimEpisodeRender("proj-1", "A01"), true, "Released episode can re-claim while others remain active");

  lock.releaseEpisodeRender("proj-1", "A01");
  lock.releaseEpisodeRender("proj-1", "A02");
  lock.releaseEpisodeRender("proj-1", "A01", "en-US");
  assert.equal(lock.isProjectRenderActive("proj-1"), false);

  assert.equal(lock.claimProjectRender("proj-1"), true);
  assert.equal(lock.claimEpisodeRender("proj-1", "A01"), false, "Full-project render blocks new episode renders");
  assert.equal(lock.isEpisodeRenderActive("proj-1", "A02"), true);
  lock.releaseProjectRender("proj-1");
  assert.equal(lock.claimEpisodeRender("proj-1", "A01"), true);
  lock.releaseEpisodeRender("proj-1", "A01");

  // 2. Route-level concurrent POST overlap test on chunks/[chunkId]/render/route.ts
  const projectState = {
    id: "p1",
    slug: "proj-concurrent",
    title: "Test Drama",
    presetId: "ai-drama",
    language: "vi",
    aspectRatio: "16:9",
    chunks: [
      { id: "A01", title: "Tập 1", sceneStart: 1, sceneEnd: 1, outputPath: "outputs/A01.json", status: "completed" },
      { id: "A02", title: "Tập 2", sceneStart: 2, sceneEnd: 2, outputPath: "outputs/A02.json", status: "completed" },
    ],
  };

  const gates = new Map();
  const startedTargets = [];
  const nextResponse = {
    NextResponse: {
      json(body, init = {}) {
        return { status: init.status || 200, body };
      },
    },
  };

  const route = loadTs("app/api/projects/[slug]/chunks/[chunkId]/render/route.ts", {
    "next/server": nextResponse,
    "../../../../../../lib/render-lock": lock,
    "../../../../../../lib/tts-lock": { isProjectTtsActive: () => false },
    "../../../../../../lib/project-types": loadTs("app/lib/project-types.ts"),
    "../../../../../../lib/render-effects": loadTs("app/lib/render-effects.ts"),
    "../../../../../../lib/omnivoice": {
      episodeFilePrefix: () => "tap",
      episodeTitleLabel: (n) => `Tập ${String(n).padStart(2, "0")}`,
      FALLBACK_VIDEO_LANGUAGES: ["vi", "en-US"],
      voiceLanguageLabel: (code) => code,
    },
    "../../../../../../lib/render-service": {
      RenderMediaPreflightError: class RenderMediaPreflightError extends Error {},
      assertAiDramaVideosReady: async () => {},
      buildRenderManifest: async (_project, scenes) => ({
        schema: "storyai-render.v1",
        projectSlug: "proj-concurrent",
        title: "Test Drama",
        generatedAt: new Date().toISOString(),
        durationSec: 5,
        width: 1920,
        height: 1080,
        fps: 30,
        audio: { ready: true, available: true, note: "ok" },
        missingMedia: 0,
        scenes: scenes.map((s, index) => ({ index, sceneId: s.id, chunkId: s.chunkId, durationSec: 5 })),
      }),
      calculateRenderDuration: () => 5,
      writeRenderArtifacts: async (_p, _m, _s, target) => ({
        manifestPath: `outputs/${target.chunkId}/manifest.json`,
        subtitlePath: `outputs/${target.chunkId}/sub.srt`,
      }),
      renderProjectVideo: async (_project, _manifest, _settings, target) => {
        startedTargets.push(target.chunkId);
        const gate = gates.get(target.chunkId);
        if (gate) await gate.promise;
        return `outputs/${target.chunkId}/tap-${String(target.episodeNumber).padStart(2, "0")}.mp4`;
      },
    },
    "../../../../../../lib/server-store": {
      getProjectOrThrow: () => projectState,
      makeActivity: (x) => x,
      now: () => "2026-12-09T00:00:00.000Z",
      readData: async () => ({ projects: [projectState], activities: [] }),
      updateData: async (fn) => fn({ projects: [projectState], activities: [] }),
    },
    "../../../../../../lib/scene-store": {
      readProjectScenes: async () => [
        { id: "S001", chunkId: "A01", duration_sec: 5, media: { kind: "video", status: "ready" } },
        { id: "S002", chunkId: "A02", duration_sec: 5, media: { kind: "video", status: "ready" } },
      ],
    },
  });

  const gateA01 = deferred();
  const gateA02 = deferred();
  gates.set("A01", gateA01);
  gates.set("A02", gateA02);

  const makeReq = () => ({ json: async () => ({}) });
  const pendingA01 = route.POST(makeReq(), { params: Promise.resolve({ slug: "proj-concurrent", chunkId: "A01" }) });
  // Wait until A01 enters renderProjectVideo
  for (let i = 0; i < 50 && !startedTargets.includes("A01"); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(startedTargets.includes("A01"));

  // Same episode while A01 is running -> 409
  const duplicateA01 = await route.POST(makeReq(), { params: Promise.resolve({ slug: "proj-concurrent", chunkId: "A01" }) });
  assert.equal(duplicateA01.status, 409);
  assert.equal(duplicateA01.body.code, "RENDER_ALREADY_RUNNING");

  // Another episode A02 while A01 is STILL running -> starts concurrently and overlaps!
  const pendingA02 = route.POST(makeReq(), { params: Promise.resolve({ slug: "proj-concurrent", chunkId: "A02" }) });
  for (let i = 0; i < 50 && !startedTargets.includes("A02"); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(startedTargets.includes("A02"), "A02 must enter renderProjectVideo while A01 is still in flight");

  gateA01.resolve();
  gateA02.resolve();
  const [resA01, resA02] = await Promise.all([pendingA01, pendingA02]);
  assert.equal(resA01.status, 200);
  assert.equal(resA02.status, 200);

  // Clean release allows rendering A01 again immediately
  gates.delete("A01");
  const rerunA01 = await route.POST(makeReq(), { params: Promise.resolve({ slug: "proj-concurrent", chunkId: "A01" }) });
  assert.equal(rerunA01.status, 200);

  console.log("Passed: concurrent per-episode render locks & overlapping episode renders.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
