const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const cache = new Map();
const stubs = {
  "./sales-video-checkpoint": { videoCheckpoint: async () => ({}) },
  "./provider-submission-checkpoint": { checkpointProviderSubmission: async () => {} },
  "./provider-request-retry": { providerRequestWithRetry: async (_signal, fn) => fn() },
  "./seedance-accounts": {
    getSeedanceApiKey: async () => "test-seedance-key",
    getSeedanceApiSessionToken: async () => "test-session-token",
  },
  "./maivideo-api-keys": { getMaiVideoApiKey: async () => "test-maivideo-key" },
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

async function main() {
  // 1. Default & resolve settings semantics (Hướng A: scene image OFF by default; Character + Location ON)
  const defaults = settings.defaultMediaGenerationSettings();
  assert.equal(defaults.videoUseSceneImageReference, false);
  assert.equal(defaults.videoUseCharacterReferences, true);

  const emptyResolved = settings.resolveMediaGenerationSettings({});
  assert.equal(emptyResolved.videoUseSceneImageReference, false);
  assert.equal(emptyResolved.videoUseCharacterReferences, true);

  const sceneWithCharDefaultResolved = settings.resolveMediaGenerationSettings({ videoUseSceneImageReference: true });
  assert.equal(sceneWithCharDefaultResolved.videoUseSceneImageReference, true);
  assert.equal(sceneWithCharDefaultResolved.videoUseCharacterReferences, true);

  const sceneOnlyResolved = settings.resolveMediaGenerationSettings({
    videoUseSceneImageReference: true,
    videoUseCharacterReferences: false,
  });
  assert.equal(sceneOnlyResolved.videoUseSceneImageReference, true);
  assert.equal(sceneOnlyResolved.videoUseCharacterReferences, false);

  const optInResolved = settings.resolveMediaGenerationSettings({
    videoUseSceneImageReference: true,
    videoUseCharacterReferences: true,
  });
  assert.equal(optInResolved.videoUseSceneImageReference, true);
  assert.equal(optInResolved.videoUseCharacterReferences, true);

  const allOffResolved = settings.resolveMediaGenerationSettings({
    videoUseSceneImageReference: false,
    videoUseCharacterReferences: false,
  });
  assert.equal(allOffResolved.videoUseSceneImageReference, false);
  assert.equal(allOffResolved.videoUseCharacterReferences, false);

  const flowFramesResolved = settings.resolveMediaGenerationSettings({
    videoProvider: "flow",
    flowReferenceMode: "frames",
  });
  assert.equal(flowFramesResolved.videoUseSceneImageReference, true);
  assert.equal(flowFramesResolved.videoUseCharacterReferences, false);

  const flowFramesForceOffResolved = settings.resolveMediaGenerationSettings({
    videoProvider: "flow",
    flowReferenceMode: "frames",
    videoUseCharacterReferences: true,
  });
  assert.equal(flowFramesForceOffResolved.videoUseSceneImageReference, true);
  assert.equal(flowFramesForceOffResolved.videoUseCharacterReferences, false);

  // 1b. Per-scene reference override preservation during batch operations
  const batchMergedPreserved = settings.resolveSceneMediaSettingsWithExplicitBatch(
    { videoUseSceneImageReference: false, videoUseCharacterReferences: true, videoUseLocationReferences: true },
    { videoUseSceneImageReference: true, videoUseCharacterReferences: false },
    { videoProvider: "muse", videoModel: "muse-video", videoUseSceneImageReference: false, videoUseCharacterReferences: true },
    { preserveSceneReferenceOverrides: true },
  );
  assert.equal(batchMergedPreserved.videoProvider, "muse");
  assert.equal(batchMergedPreserved.videoUseSceneImageReference, true);
  assert.equal(batchMergedPreserved.videoUseCharacterReferences, false);

  const batchMergedWithoutPreserve = settings.resolveSceneMediaSettingsWithExplicitBatch(
    { videoUseSceneImageReference: false, videoUseCharacterReferences: true, videoUseLocationReferences: true },
    { videoUseSceneImageReference: true, videoUseCharacterReferences: false },
    { videoUseSceneImageReference: false, videoUseCharacterReferences: true },
    { preserveSceneReferenceOverrides: false },
  );
  assert.equal(batchMergedWithoutPreserve.videoUseSceneImageReference, false);
  assert.equal(batchMergedWithoutPreserve.videoUseCharacterReferences, true);

  const batchFlowFramesOverridesRef = settings.resolveSceneMediaSettingsWithExplicitBatch(
    { videoUseSceneImageReference: false, videoUseCharacterReferences: true },
    { videoUseSceneImageReference: false, videoUseCharacterReferences: true },
    { videoProvider: "flow", flowReferenceMode: "frames", videoUseSceneImageReference: true, videoUseCharacterReferences: false },
    { preserveSceneReferenceOverrides: true },
  );
  assert.equal(batchFlowFramesOverridesRef.videoProvider, "flow");
  assert.equal(batchFlowFramesOverridesRef.flowReferenceMode, "frames");
  assert.equal(batchFlowFramesOverridesRef.videoUseSceneImageReference, true);

  // 2. Preview reference composition across providers
  const characters = [
    {
      id: "char-1",
      name: "Minh",
      description: "Male, calm mid-range voice. Tall detective in dark trench coat.",
      referenceImagePath: "chars/minh.png",
    },
    {
      id: "char-2",
      name: "Lan",
      description: "Female, crisp steady voice. Journalist in cream blazer.",
      referenceImagePath: "chars/lan.png",
    },
  ];
  const locations = [
    {
      id: "loc-1",
      name: "Old Station",
      description: "Rain-slick brick railway platform at dusk.",
      referenceImagePath: "locs/station.png",
    },
  ];
  const prevScene = {
    id: "S000",
    location_id: "loc-1",
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scenes/S000.png" },
  };
  const continuityReference = { sceneId: "S000", image: prevScene.videoReferenceImage, persisted: true };
  const scene = {
    id: "S001",
    duration_sec: 10,
    character_ids: ["char-1", "char-2"],
    location_id: "loc-1",
    video_prompt: "Minh and Lan walk along the platform; Lan turns toward the camera in beat 2 and speaks.",
    dialogue_segments: [
      { speaker_character_id: "char-1", speaker_name: "Minh", start_ms: 500, end_ms: 3500, text: "Đi chậm lại một chút." },
      { speaker_character_id: "char-2", speaker_name: "Lan", start_ms: 4000, end_ms: 7500, text: "Anh nhìn phía sau kìa." },
    ],
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scenes/S001.png" },
  };

  for (const [videoProvider, videoModel] of [
    ["maivideo", "minimax-h3"],
    ["muse", "muse-video"],
    ["flow", "flow-omni-1.2-flash"],
    ["maxh3", "MiniMax-H3-Max"],
  ]) {
    // 2a. Default Hướng A mode: Character + Location only, NO Scene frame, NO Previous scene
    const defaultRefs = [];
    const defaultPrompt = await provider.previewMaiVideoVideoPromptForScene({
      projectSlug: "test-default-huong-a",
      chunkId: "A01",
      scene,
      projectScenes: [prevScene, scene],
      characters,
      locations,
      sceneIndex: 1,
      aspectRatio: "16:9",
      presetId: "ai-drama",
      videoSpokenLanguage: "vi",
      continuityReference,
      onVideoReferencesComposed: async (refs) => {
        defaultRefs.push(...refs);
      },
      mediaGeneration: {
        videoProvider,
        videoModel,
        videoDurationMode: "scene",
      },
    });
    assert(!defaultRefs.some((r) => r.name.includes("Scene frame")), `${videoProvider} Hướng A default must omit Scene frame`);
    assert(!defaultRefs.some((r) => r.name.includes("Previous scene")), `${videoProvider} Hướng A default must omit Previous scene`);
    assert(defaultRefs.some((r) => r.name.includes("Character - Minh")), `${videoProvider} Hướng A default must attach Minh`);
    assert(defaultRefs.some((r) => r.name.includes("Character - Lan")), `${videoProvider} Hướng A default must attach Lan`);
    assert(defaultRefs.some((r) => r.name.includes("Location - Old Station")), `${videoProvider} Hướng A default must attach Location`);
    assert(!defaultPrompt.includes("PREVIOUS SCENE S000"), `${videoProvider} Hướng A default prompt must skip PREVIOUS SCENE`);

    // 2b. Per-scene Scene-Image enabled (`videoUseSceneImageReference: true`, char refs omitted -> stays ON)
    const sceneAndCharsRefs = [];
    const sceneAndCharsPrompt = await provider.previewMaiVideoVideoPromptForScene({
      projectSlug: "test-scene-and-chars-default",
      chunkId: "A01",
      scene,
      projectScenes: [prevScene, scene],
      characters,
      locations,
      sceneIndex: 1,
      aspectRatio: "16:9",
      presetId: "ai-drama",
      videoSpokenLanguage: "vi",
      continuityReference,
      onVideoReferencesComposed: async (refs) => {
        sceneAndCharsRefs.push(...refs);
      },
      mediaGeneration: {
        videoProvider,
        videoModel,
        videoDurationMode: "scene",
        videoUseSceneImageReference: true,
      },
    });
    assert.equal(sceneAndCharsRefs.length, 3, `${videoProvider} Scene-Image + default character refs must attach 3 images (Scene frame + Minh + Lan)`);
    assert.ok(sceneAndCharsRefs[0].name.includes("Scene frame"), `${videoProvider} first ref must be Scene frame`);
    assert(sceneAndCharsRefs.some((r) => r.name.includes("Character - Minh")), `${videoProvider} must keep Minh attached when scene image is enabled`);
    assert(sceneAndCharsRefs.some((r) => r.name.includes("Character - Lan")), `${videoProvider} must keep Lan attached when scene image is enabled`);
    assert(!sceneAndCharsRefs.some((r) => r.name.includes("Previous scene")), `${videoProvider} Scene-Image mode must skip Previous scene`);
    assert(!sceneAndCharsRefs.some((r) => r.name.includes("Location -")), `${videoProvider} Scene-Image mode must omit Location`);
    assert(!sceneAndCharsPrompt.includes("PREVIOUS SCENE S000"), `${videoProvider} Scene-Image mode must skip PREVIOUS SCENE`);
    assert(sceneAndCharsPrompt.includes("CHARACTER Minh"), `${videoProvider} Scene-Image + default char refs must include Minh in visual reference map`);
    assert(sceneAndCharsPrompt.includes("CHARACTER Lan"), `${videoProvider} Scene-Image + default char refs must include Lan in visual reference map`);

    // 2b-optout. Per-scene explicit Scene-Image-Only mode (`videoUseSceneImageReference: true, videoUseCharacterReferences: false`)
    const sceneOnlyRefs = [];
    const sceneOnlyPrompt = await provider.previewMaiVideoVideoPromptForScene({
      projectSlug: "test-scene-only",
      chunkId: "A01",
      scene,
      projectScenes: [prevScene, scene],
      characters,
      locations,
      sceneIndex: 1,
      aspectRatio: "16:9",
      presetId: "ai-drama",
      videoSpokenLanguage: "vi",
      continuityReference,
      onVideoReferencesComposed: async (refs) => {
        sceneOnlyRefs.push(...refs);
      },
      mediaGeneration: {
        videoProvider,
        videoModel,
        videoDurationMode: "scene",
        videoUseSceneImageReference: true,
        videoUseCharacterReferences: false,
      },
    });
    assert.equal(sceneOnlyRefs.length, 1, `${videoProvider} explicit Scene-Image-Only mode must upload strictly 1 image`);
    assert.ok(sceneOnlyRefs[0].name.includes("Scene frame"), `${videoProvider} single ref must be Scene frame`);
    assert(!sceneOnlyPrompt.includes("PREVIOUS SCENE S000"), `${videoProvider} Scene-Image-Only must skip Previous scene`);
    assert(!sceneOnlyPrompt.includes("CHARACTER "), `${videoProvider} Scene-Image-Only must not list CHARACTER sheets in reference map`);
    assert(!sceneOnlyPrompt.includes("Character images bind"), `${videoProvider} Scene-Image-Only REFERENCE RULES must not claim character sheets are attached`);
    assert(sceneOnlyPrompt.includes("The scene image"), `${videoProvider} Scene-Image-Only REFERENCE RULES must anchor to scene image`);
    assert(sceneOnlyPrompt.includes("CANONICAL APPEARANCE (no image):"), `${videoProvider} Scene-Image-Only must keep canonical text appearance notes`);
    assert(
      sceneOnlyPrompt.includes("bind each line strictly to its named speaker in the scene image and voice"),
      `${videoProvider} Scene-Image-Only dialogue cues must bind to named speaker in scene image`,
    );

    // 2c. Per-scene Scene-Image + single obscured Character opt-in (`char-2`), MUST STILL SKIP Previous scene & Location
    const optInRefs = [];
    const optInPrompt = await provider.previewMaiVideoVideoPromptForScene({
      projectSlug: "test-opt-in",
      chunkId: "A01",
      scene: { ...scene, video_reference_character_ids: ["char-2"] },
      projectScenes: [prevScene, scene],
      characters,
      locations,
      sceneIndex: 1,
      aspectRatio: "16:9",
      presetId: "ai-drama",
      videoSpokenLanguage: "vi",
      continuityReference,
      onVideoReferencesComposed: async (refs) => {
        optInRefs.push(...refs);
      },
      mediaGeneration: {
        videoProvider,
        videoModel,
        videoDurationMode: "scene",
        videoUseSceneImageReference: true,
        videoUseCharacterReferences: true,
      },
    });
    assert.equal(optInRefs.length, 2, `${videoProvider} scene+single-char opt-in must attach strictly 2 refs (Scene frame + Lan)`);
    assert(!optInRefs.some((r) => r.name.includes("Previous scene")), `${videoProvider} scene+char opt-in MUST skip Previous scene`);
    assert(!optInPrompt.includes("PREVIOUS SCENE S000"), `${videoProvider} scene+char opt-in prompt MUST skip PREVIOUS SCENE`);
    assert(!optInRefs.some((r) => r.name.includes("Character - Minh")), `${videoProvider} opt-in must exclude unselected char-1`);
    assert(optInRefs.some((r) => r.name.includes("Character - Lan")), `${videoProvider} opt-in must include selected char-2`);
    assert(!optInRefs.some((r) => r.name.includes("Location -")), `${videoProvider} opt-in with scene image still omits location image`);
    assert(optInPrompt.includes("CHARACTER Lan"), `${videoProvider} opt-in must include Lan in visual reference map`);
  }

  console.log("Passed Hướng A video-scene-image-character-ref-default tests across all providers.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
