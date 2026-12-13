const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(name, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "app", "lib", `${name}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    console,
    process,
    URL,
    Buffer,
    require: (id) => {
      if (imports[id]) return imports[id];
      if (id.startsWith("./")) {
        const tsCandidate = path.join(__dirname, "..", "app", "lib", `${id.slice(2)}.ts`);
        if (fs.existsSync(tsCandidate)) return load(id.slice(2), imports);
      }
      return require(id);
    },
  });
  return exports;
}

const projectTypes = load("project-types");
const mediaSettings = load("media-generation-settings", {
  "./project-types": projectTypes,
});

// Default new project settings use Nano Banana 2.1 with High image detail level
assert.equal(projectTypes.DEFAULT_MEDIA_GENERATION_SETTINGS.imageModel, "gemini-nano-banana-2.1");
assert.equal(projectTypes.DEFAULT_MEDIA_GENERATION_SETTINGS.imageDetailLevel, "high");
assert.equal(mediaSettings.defaultMediaGenerationSettings().imageDetailLevel, "high");

// GPT Image 2.0 - 2.6 models default to High
const gptDetailLevels = ["low", "medium", "high", "xhigh", "max"];
for (const model of [
  { id: "gpt-image-2.0", label: "GPT Image 2.0", levels: ["low", "medium", "high"] },
  { id: "gpt-image-2.1", label: "GPT Image 2.1", levels: gptDetailLevels },
  { id: "gpt-image-2.4", label: "GPT Image 2.4", levels: gptDetailLevels },
  { id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare (Fast)", levels: gptDetailLevels },
  { id: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst (Quality)", levels: gptDetailLevels },
  { id: "gpt-image-2.6-flare", label: "GPT Image 2.6 Flare", levels: gptDetailLevels },
  { id: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst", levels: gptDetailLevels },
]) {
  assert.equal(mediaSettings.isHighDetailDefaultImageModel(model.id, model.label), true, model.id);
  for (const previous of ["minimal", "low", "medium", "high", "xhigh", "max"]) {
    assert.equal(
      mediaSettings.preferredImageDetailLevel(model.id, previous, model.levels, model.label),
      "high",
      `${model.id} from ${previous}`,
    );
  }
  assert.equal(mediaSettings.resolveMediaGenerationSettings({ imageModel: model.id }).imageDetailLevel, "high");
}

// Nano Banana 2.1 defaults to High
const banana21Levels = ["minimal", "medium", "high"];
assert.equal(mediaSettings.isHighDetailDefaultImageModel("gemini-nano-banana-2.1", "Nano Banana 2.1"), true);
for (const previous of ["minimal", "low", "medium", "high", "xhigh", "max"]) {
  assert.equal(
    mediaSettings.preferredImageDetailLevel("gemini-nano-banana-2.1", previous, banana21Levels, "Nano Banana 2.1"),
    "high",
    `banana 2.1 from ${previous}`,
  );
}
assert.equal(mediaSettings.resolveMediaGenerationSettings({ imageModel: "gemini-nano-banana-2.1" }).imageDetailLevel, "high");

// Explicit user override is preserved by resolveMediaGenerationSettings
assert.equal(
  mediaSettings.resolveMediaGenerationSettings({ imageModel: "gpt-image-2.6-flare", imageDetailLevel: "xhigh" }).imageDetailLevel,
  "xhigh",
);
assert.equal(
  mediaSettings.resolveMediaGenerationSettings({ imageModel: "gemini-nano-banana-2.1", imageDetailLevel: "medium" }).imageDetailLevel,
  "medium",
);

// Non-matching models keep supported level or fall back to first supported level
for (const other of [
  { id: "gpt-image-1.5", label: "GPT Image 1.5" },
  { id: "gpt-image-2.7-flare", label: "GPT Image 2.7 Flare" },
  { id: "gpt-image-2.10", label: "GPT Image 2.10" },
  { id: "gemini-3.1-flash", label: "Nano Banana 2" },
  { id: "gemini-3.0", label: "Nano Banana Pro" },
  { id: "seedream-5.5", label: "Seedream 5.5" },
]) {
  assert.equal(mediaSettings.isHighDetailDefaultImageModel(other.id, other.label), false, other.id);
}
assert.equal(
  mediaSettings.preferredImageDetailLevel("gpt-image-1.5", "medium", ["low", "medium", "high"], "GPT Image 1.5"),
  "medium",
);
assert.equal(
  mediaSettings.preferredImageDetailLevel("gpt-image-1.5", "minimal", ["low", "medium", "high"], "GPT Image 1.5"),
  "low",
);

// New AI Drama project created via server-store defaults to High detail level
const store = load("server-store", {
  "next/headers": { headers: async () => new Map() },
  "./project-types": projectTypes,
  "./media-generation-settings": mediaSettings,
  "./story-presets": { isFlowStoryOnlyPreset: (p) => p === "ai-story" || p === "audio-story" },
  "./script-utils": { getManualScriptMetrics: () => ({ durationSeconds: 60, sceneCount: 4 }) },
  "./story-context": { continuityContextFromOutput: () => undefined },
  "./visual-styles": {
    DEFAULT_IMAGE_STYLE: "Stylized 3D",
    DEFAULT_VISUAL_STYLE: "Cinematic",
    normalizeProjectStyleSettings: (v, i) => ({ visualStyle: v || "Cinematic", imageStyle: i || "Stylized 3D" }),
  },
  "./content-genres": {
    DEFAULT_CONTENT_GENRE: "drama",
    DEFAULT_STORY_SETTING: "modern",
    normalizeContentGenre: (v) => v || "drama",
    normalizeSecondaryGenres: () => [],
    normalizeStorySetting: (v) => v || "modern",
  },
  "./data-directory": { DATA_DIR: "/tmp/storyai-test-data" },
});

const aiDramaProject = store.makeProject({
  title: "Phim AI mới",
  sourceUrl: "",
  sourceText: "",
  presetId: "ai-drama",
  durationMinutes: 1,
  chunkSize: 20,
  language: "vi",
  contentGenre: "drama",
  secondaryGenres: [],
  storySetting: "modern",
  settingNotes: "",
  visualStyle: "Cinematic",
  imageStyle: "Stylized 3D",
  aspectRatio: "16:9",
  voiceProvider: "omnivoice",
  voiceId: "",
  voiceName: "",
  voiceLanguage: "vi",
}, "phim-ai-moi");

assert.equal(aiDramaProject.mediaGeneration.imageModel, "gemini-nano-banana-2.1");
assert.equal(aiDramaProject.mediaGeneration.imageDetailLevel, "high");

// New AI Drama projects default to Nov AI (not MaiVideo) unless a video model is chosen explicitly.
assert.equal(aiDramaProject.mediaGeneration.videoProvider, "novai");
assert.equal(aiDramaProject.mediaGeneration.videoModel, "grok-imagine-video-1.5");
const baseProjectInput = {
  title: "Phim AI chọn tay", sourceUrl: "", sourceText: "", presetId: "ai-drama", durationMinutes: 1, chunkSize: 20, language: "vi",
  contentGenre: "drama", secondaryGenres: [], storySetting: "modern", settingNotes: "", visualStyle: "Cinematic", imageStyle: "Stylized 3D",
  aspectRatio: "16:9", voiceProvider: "omnivoice", voiceId: "", voiceName: "", voiceLanguage: "vi",
};
const explicitMaiVideo = store.makeProject({ ...baseProjectInput, mediaGeneration: { videoProvider: "maivideo", videoModel: "seedance-1.5" } }, "phim-ai-chon-tay");
assert.equal(explicitMaiVideo.mediaGeneration.videoProvider, "maivideo", "An explicit MaiVideo choice must be respected.");
const storyProject = store.makeProject({ ...baseProjectInput, presetId: "ai-story" }, "story-moi");
assert.notEqual(storyProject.mediaGeneration.videoProvider, "novai", "Only AI Drama defaults to Nov AI.");

console.log("Passed image detail level default assertions.");
