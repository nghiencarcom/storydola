const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");

function loadTsModule(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(path.resolve(filePath));
  const customRequire = (specifier) => {
    if (specifier.startsWith(".")) {
      const candidateTs = path.resolve(dir, `${specifier}.ts`);
      if (fs.existsSync(candidateTs)) return loadTsModule(candidateTs);
    }
    return require(specifier);
  };
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled);
  fn(mod.exports, customRequire, mod, path.resolve(filePath), dir);
  return mod.exports;
}

function makeProject(overrides = {}) {
  return {
    id: "proj-1",
    slug: "test-drama",
    title: "The Midnight Inheritance",
    presetId: "ai-drama",
    durationMinutes: 10,
    chunkSize: 10,
    totalChunks: 3,
    completedChunks: 1,
    totalScenes: 30,
    completedScenes: 10,
    reviewCount: 0,
    language: "en-US",
    contentGenre: "mystery",
    secondaryGenres: ["drama"],
    storySetting: "modern",
    settingNotes: "",
    visualStyle: "cinematic",
    imageStyle: "Cinematic Realism",
    aspectRatio: "16:9",
    mediaSource: "ai",
    voiceProvider: "omnivoice",
    voiceId: "v1",
    voiceName: "Aria",
    sourceUrl: "",
    sourceText: "A billionaire leaves his mansion to a stranger.",
    status: "in_progress",
    chunks: [
      { id: "A01", index: 0, sceneStart: 1, sceneEnd: 10, outputPath: "data/chunks/A01.json", status: "completed" },
      { id: "A02", index: 1, sceneStart: 11, sceneEnd: 20, status: "pending" },
      { id: "A03", index: 2, sceneStart: 21, sceneEnd: 30, status: "pending" },
    ],
    dramaPlan: {
      videoTitle: "The Midnight Inheritance",
      logline: "Three heirs fight over a locked vault.",
      synopsis: "Over one stormy night, hidden wills emerge.",
      characters: [],
      locations: [],
      episodes: [
        { title: "The Locked Study", summary: "Clara finds the hidden safe.", openingHook: "Alarm rings", turningPoint: "Key breaks", endHook: "Shadow at the door" },
        { title: "Ash in the Chimney", summary: "The second will burns.", openingHook: "Smoke rises", turningPoint: "Butler confesses", endHook: "Police arrive" },
        { title: "Final Signature", summary: "The real heir signs.", openingHook: "Rain stops", turningPoint: "Vault opens", endHook: "New owner" },
      ],
      continuityRules: "",
    },
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    ...overrides,
  };
}

function run() {
  const {
    selectPublishingTarget,
    normalizeProjectPublishingSet,
    buildProjectPublishingPrompt,
  } = loadTsModule("app/lib/project-publishing-package.ts");

  // 1. Series scope succeeds as soon as at least 1 episode has outputPath
  const partialProject = makeProject();
  const seriesTarget = selectPublishingTarget(partialProject, "series");
  assert.equal(seriesTarget.target, "series");
  assert.equal(seriesTarget.chunks.length, 1);
  assert.equal(seriesTarget.chunks[0].id, "A01");

  // 2. Series scope returns 409 when 0 episodes have outputPath
  const emptyProject = makeProject({
    chunks: [
      { id: "A01", index: 0, sceneStart: 1, sceneEnd: 10, status: "pending" },
      { id: "A02", index: 1, sceneStart: 11, sceneEnd: 20, status: "pending" },
    ],
  });
  const emptyTarget = selectPublishingTarget(emptyProject, "series");
  assert.equal(emptyTarget.status, 409);
  assert.ok(emptyTarget.error.includes("ít nhất 1 tập"));

  // 3. Individual episode selection works independently
  const epTarget = selectPublishingTarget(partialProject, "A01");
  assert.equal(epTarget.target, "A01");
  assert.equal(epTarget.chunks.length, 1);
  const missingEp = selectPublishingTarget(partialProject, "A02");
  assert.equal(missingEp.status, 409);

  // 4. Series prompt focuses on full movie title & includes existing episode titles
  const projectWithEpTitle = makeProject({
    publishingPackage: {
      episodes: {
        A01: {
          titles: [{ title: "The Locked Safe Inside His Study", hook: "h1", angle: "a1" }],
          thumbnails: [{ concept: "c1", prompt: "p1", overlayText: "LOCKED", layoutNote: "l1" }],
        },
      },
    },
  });
  const seriesPrompt = buildProjectPublishingPrompt(projectWithEpTitle, "series", [{ episode: "A01", summary: "Clara opens the study." }]);
  assert.ok(seriesPrompt.includes("ĐẶT TÊN PHIM"));
  assert.ok(seriesPrompt.includes("The Locked Safe Inside His Study"));
  assert.ok(seriesPrompt.includes("KHÔNG gắn nhãn kiểu \"Tập 1\""));

  // 5. Episode prompt focuses on episode-specific context & references existing series title
  const projectWithSeriesTitle = makeProject({
    publishingPackage: {
      series: {
        titles: [{ title: "Midnight Inheritance", hook: "h0", angle: "a0" }],
        thumbnails: [{ concept: "c0", prompt: "p0", overlayText: "HEIRS", layoutNote: "l0" }],
      },
    },
  });
  const epPrompt = buildProjectPublishingPrompt(projectWithSeriesTitle, "A01", [{ episode: "A01", summary: "Clara opens the study." }]);
  assert.ok(epPrompt.includes("NGỮ CẢNH TỪNG TẬP"));
  assert.ok(epPrompt.includes("Midnight Inheritance"));
  assert.ok(epPrompt.includes("The Locked Study"));
  assert.ok(!epPrompt.includes("Không yêu cầu AI render chữ"));
  assert.ok(epPrompt.includes("Model ảnh AI sẽ vẽ trực tiếp overlay_text và điểm nhấn"));

  // 6. Normalization supports standard and fallback aliases
  const normalized = normalizeProjectPublishingSet({
    title_options: [
      { title: "Who Stole the Will?", description: "Heirs turn on each other", rationale: "Mystery" },
    ],
    thumbnail_prompts: [
      { label: "Broken Safe", prompt: "Close-up of cracked vault door", text: "STOLEN WILL", layout_note: "Center text" },
    ],
  });
  assert.ok(normalized);
  assert.equal(normalized.titles[0].hook, "Heirs turn on each other");
  assert.equal(normalized.titles[0].angle, "Mystery");
  assert.equal(normalized.thumbnails[0].concept, "Broken Safe");
  assert.equal(normalized.thumbnails[0].overlayText, "STOLEN WILL");
  assert.equal(normalized.thumbnails[0].layoutNote, "Center text");

  console.log("OK: project-publishing-package tests passed");
}

run();
