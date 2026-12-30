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
const assignments = loadTs("app/lib/scene-reference-assignments.ts");
const policy = loadTs("app/lib/video-prompt-policy.ts");
const safety = loadTs("app/lib/visual-prompt-safety.ts");
const salesTemplates = loadTs("app/lib/sales-video-templates.ts");

(async () => {
  // 1. Muse 15s duration support
  assert.equal(settings.MUSE_VIDEO_MODEL_OPTION.maxDurationSec, 15);
  assert.deepEqual(Array.from(settings.MUSE_VIDEO_MODEL_OPTION.supportedDurationsSec), [5, 10, 15]);
  assert.deepEqual(Array.from(settings.videoDurationOptions(settings.MUSE_VIDEO_MODEL_OPTION)), [5, 10, 15]);
  assert.deepEqual(settings.videoDurationBoundsForModel(settings.MUSE_VIDEO_MODEL_OPTION), { min: 5, max: 15 });
  assert.equal(settings.resolveMediaGenerationSettings({ videoProvider: "muse", videoDurationSec: 15 }).videoDurationSec, 15);
  assert.equal(settings.resolveMediaGenerationSettings({ videoProvider: "muse", videoDurationSec: 10 }).videoDurationSec, 10);
  assert.equal(settings.resolveMediaGenerationSettings({ videoProvider: "muse", videoDurationSec: 5 }).videoDurationSec, 5);

  // 2. Character @ImageN / @imageN injection + allOccurrences + idempotence + safety
  const rawShot = "Khoang Nâu shifts paws while Mực Đen listens and Bánh Bao watches. Khoang Nâu later grins at Mực Đen.";
  const boundFirst = provider.injectCharacterImageTokensIntoPrompt(rawShot, [
    { name: "Khoang Nâu", token: "@Image2" },
    { name: "Mực Đen", token: "@Image3" },
    { name: "Bánh Bao", token: "@Image4" },
  ]);
  assert.equal(
    boundFirst,
    "Khoang Nâu (@Image2) shifts paws while Mực Đen (@Image3) listens and Bánh Bao (@Image4) watches. Khoang Nâu later grins at Mực Đen.",
  );
  // 2b. Names with spaces written glued together (@TwoStar / @Sixteen_Oz) must still receive their @ImageN binding
  const gluedBound = provider.injectCharacterImageTokensIntoPrompt(
    "CHARACTER LOCK: @TwoStar faces @SixteenOz. Later Two Star nods and @Sixteen_Oz steps back.",
    [{ name: "Two Star", token: "@Image1" }, { name: "Sixteen Oz", token: "@Image2" }],
    { allOccurrences: true },
  );
  assert.equal(
    gluedBound,
    "CHARACTER LOCK: @TwoStar (@Image1) faces @SixteenOz (@Image2). Later Two Star (@Image1) nods and @Sixteen_Oz (@Image2) steps back.",
  );

  const boundAll = provider.injectCharacterImageTokensIntoPrompt(rawShot, [
    { name: "Khoang Nâu", token: "@image2" },
    { name: "Mực Đen", token: "@image3" },
    { name: "Bánh Bao", token: "@image4" },
  ], { allOccurrences: true });
  assert.equal(
    boundAll,
    "Khoang Nâu (@image2) shifts paws while Mực Đen (@image3) listens and Bánh Bao (@image4) watches. Khoang Nâu (@image2) later grins at Mực Đen (@image3).",
  );
  assert.equal(
    provider.injectCharacterImageTokensIntoPrompt(boundAll, [
      { name: "Khoang Nâu", token: "@image2" },
      { name: "Mực Đen", token: "@image3" },
      { name: "Bánh Bao", token: "@image4" },
    ], { allOccurrences: true }),
    boundAll,
    "allOccurrences token injection must be idempotent",
  );
  assert.equal(policy.requireReferenceIdentityOnly(boundAll, ["Khoang Nâu", "Mực Đen", "Bánh Bao"]), boundAll);

  // 3. Voice cue extraction without leaking age/appearance prose
  assert.equal(
    provider.extractCharacterVoiceCue("Male, earnest youthful voice. Cheerful, lovesick tan-and-white dog."),
    "Male, earnest youthful voice",
  );
  assert.equal(
    provider.extractCharacterVoiceCue("Male, gruff deadpan low baritone voice. Stocky wrinkly gray bulldog mix."),
    "Male, gruff deadpan low baritone voice",
  );
  assert.equal(
    provider.extractCharacterVoiceCue("26-year-old woman; warm friendly voice. Wearing burgundy cardigan."),
    "warm friendly voice",
  );
  assert.equal(provider.extractCharacterVoiceCue("Silent background prop."), "");
  assert.equal(
    provider.extractCharacterVoiceCue("Female, sharp authoritative elderly alto voice. Strict mother-in-law."),
    "Female, sharp authoritative elderly alto voice",
  );
  assert.equal(
    provider.extractCharacterVoiceCue("Female, calm clear youthful contralto timbre. Composed daughter-in-law."),
    "Female, calm clear youthful contralto timbre",
  );
  assert.equal(
    provider.extractCharacterVoiceCue("Male, deep gruff baritone pitch. Family patriarch."),
    "Male, deep gruff baritone pitch",
  );

  // 4. Filter off-screen dialogue-mentioned characters unless explicitly overridden
  const characters = [
    { id: "char-ai-1", name: "Khoang Nâu", description: "Male, earnest youthful voice. Tan-and-white village dog.", referenceImagePath: "chars/1.png" },
    { id: "char-ai-2", name: "Mực Đen", description: "Male, cautious steady mid-range voice. Sleek black dog.", referenceImagePath: "chars/2.png" },
    { id: "char-ai-3", name: "Bánh Bao", description: "Male, gruff deadpan low baritone voice. Gray bulldog.", referenceImagePath: "chars/3.png" },
    { id: "char-ai-9", name: "Thảo Mây", description: "Female, soft warm gentle voice. Golden-cream dog.", referenceImagePath: "chars/9.png" },
  ];
  const s001 = {
    id: "S001",
    start_sec: 0,
    end_sec: 15,
    duration_sec: 15,
    characters: ["Khoang Nâu", "Mực Đen", "Bánh Bao"],
    character_ids: ["char-ai-1", "char-ai-2", "char-ai-3", "char-ai-9"],
    location_id: "loc-1",
    video_prompt: "Khoang Nâu speaks to Mực Đen while Bánh Bao watches silently.",
    dialogue_segments: [
      { speaker_character: "Khoang Nâu", speaker_character_id: "char-ai-1", text: "Tớ mơ thấy một nàng cún tên Thảo Mây.", start_sec: 0.8, end_sec: 4.0 },
      { speaker_character: "Mực Đen", speaker_character_id: "char-ai-2", text: "Mơ thấy món gì ngon hả?", start_sec: 5.0, end_sec: 7.6 },
    ],
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scene/S001.png" },
  };
  const filteredImplicit = provider.filterImplicitOnScreenSceneCharacters(s001, characters, false);
  assert.deepEqual(filteredImplicit.map((c) => c.id), ["char-ai-1", "char-ai-2", "char-ai-3"]);
  const keptExplicit = provider.filterImplicitOnScreenSceneCharacters(s001, characters, true);
  assert.deepEqual(keptExplicit.map((c) => c.id), ["char-ai-1", "char-ai-2", "char-ai-3", "char-ai-9"]);
  assert.deepEqual(assignments.effectiveSceneReferenceCharacterIds(s001, "image", characters), ["char-ai-1", "char-ai-2", "char-ai-3"]);
  assert.deepEqual(
    assignments.effectiveSceneReferenceCharacterIds({ ...s001, image_reference_character_ids: ["char-ai-1", "char-ai-9"] }, "image", characters),
    ["char-ai-1", "char-ai-9"],
  );

  // 5. Preview prompt across Muse, Seedance, Flow, and MaiVideo
  const locations = [
    { id: "loc-1", name: "Haystack Field Ridge", description: "Golden dry hay mound beside green crop fields.", referenceImagePath: "locs/1.png" },
  ];
  const prevScene = {
    id: "S000",
    location_id: "loc-1",
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scene/S000.png" },
  };
  const continuityReference = { sceneId: "S000", image: prevScene.videoReferenceImage, persisted: true };
  for (const videoProvider of ["muse", "seedance", "flow", "maivideo"]) {
    const videoModel = videoProvider === "muse"
      ? "muse-video"
      : videoProvider === "seedance"
        ? "seedance-2.5"
        : videoProvider === "flow"
          ? "flow-omni-1.2-flash"
          : "minimax-h3";
    const composedRefs = [];
    const composed = await provider.previewMaiVideoVideoPromptForScene({
      projectSlug: "test-project",
      chunkId: "A01",
      scene: s001,
      projectScenes: [prevScene, s001],
      characters,
      locations,
      sceneIndex: 1,
      aspectRatio: "16:9",
      presetId: "ai-drama",
      videoSpokenLanguage: "vi",
      continuityReference,
      onVideoReferencesComposed: async (refs) => {
        composedRefs.push(...refs);
      },
      mediaGeneration: {
        videoProvider,
        videoModel,
        videoDurationMode: "scene",
        videoUseSceneImageReference: true,
        videoUseCharacterReferences: true,
        videoUseLocationReferences: true,
      },
    });
    const isMaiVideo = videoProvider === "maivideo";
    const isFlow = videoProvider === "flow";
    const tok = (index) => (isFlow ? `@Image${index}.jpg` : `${isMaiVideo ? "@image" : "@Image"}${index}`);
    // When Scene Frame is active, Previous scene is omitted across ALL providers so character indices start at 2.
    const khoangToken = tok(2);
    const mucToken = tok(3);
    const banhBaoToken = tok(4);
    assert(!composed.includes("PREVIOUS SCENE S000"), `${videoProvider} scene-anchored mode must skip Previous scene reference`);
    assert(!composedRefs.some((r) => r.name.includes("Previous scene")), `${videoProvider} must not attach Previous scene image`);
    if (isFlow) {
      assert(composedRefs[0]?.name.startsWith("Image1.jpg ("), "Flow composed reference names must include Image1.jpg");
      assert(!/(^|[^\w])@Image[1-9]\d*(?!\.jpg\b)/i.test(composed), "Flow preview prompt must not contain bare @ImageN without .jpg");
    }
    if (videoProvider === "muse") {
      assert(
        composed.startsWith("SCENE VIDEO PROMPT (action and timing):\n") && !composed.startsWith("SCENE VIDEO PROMPT (action and timing):\nDURATION:"),
        "Muse must omit redundant header DURATION prefix while keeping MUSE OUTPUT REQUIREMENT",
      );
      assert(
        composed.includes("MUSE OUTPUT REQUIREMENT: Render one complete 15-second final video artifact (16:9, exact 15s runtime; never output a shorter 5s or 10s draft clip)."),
        "Muse prompt must enforce exact 15s output requirement",
      );
      assert(
        composed.includes("Platform-safe non-graphic motion: perform clean choreography"),
        "Muse prompt must use clean non-graphic cast guidance",
      );
    }
    assert(composed.includes(`Khoang Nâu (${khoangToken})`), `${videoProvider} shot description should bind ${khoangToken}`);
    assert(composed.includes(`Mực Đen (${mucToken})`), `${videoProvider} shot description should bind ${mucToken}`);
    assert(composed.includes(`Bánh Bao (${banhBaoToken})`), `${videoProvider} shot description should bind ${banhBaoToken}`);
    assert(!composed.includes("CHARACTER Thảo Mây"), `${videoProvider} must not attach off-screen Thảo Mây reference`);
    assert(
      composed.includes(`Khoang Nâu [${khoangToken}] (Male, earnest youthful voice; on-camera; animate mouth/muzzle speech ONLY on ${khoangToken}; keep Mực Đen (${mucToken}), Bánh Bao (${banhBaoToken}) mouths/muzzles strictly closed`),
      `${videoProvider} missing explicit named silence lock for Khoang Nâu cue`,
    );
    assert(
      composed.includes(`Mực Đen [${mucToken}] (Male, cautious steady mid-range voice; on-camera; animate mouth/muzzle speech ONLY on ${mucToken}; keep Khoang Nâu (${khoangToken}), Bánh Bao (${banhBaoToken}) mouths/muzzles strictly closed`),
      `${videoProvider} missing explicit named silence lock for Mực Đen cue`,
    );
    assert(composed.includes("speaker's eyes and head stay on that person's position"), `${videoProvider} 3+ character cue must lock the speaker's eyeline on the named listener`);
    assert(composed.includes("language: vi"));
    const expectedMapEntry = videoProvider === "seedance" ? `${khoangToken}: CHARACTER Khoang Nâu` : `${khoangToken} (Image 2): CHARACTER Khoang Nâu`;
    assert(composed.includes(expectedMapEntry), `${videoProvider} visual reference map entry missing`);
  }

  // 5b. Off-camera & distant-background cues on MaiVideo (S015 / S028 patterns) + kneel parity
  const s015AndS028Scene = {
    id: "S015",
    start_sec: 0,
    end_sec: 10,
    duration_sec: 10,
    characters: ["Khoang Nâu", "Mực Đen", "Bánh Bao"],
    character_ids: ["char-ai-1", "char-ai-2", "char-ai-3"],
    location_id: "loc-1",
    video_prompt: "0.0-4.6s: Bánh Bao speaks cheerfully (0.5-2.0s) while Khoang Nâu listens. 4.6-7.2s: Camera pushes in rapidly to a tight close-up of Khoang Nâu as Bánh Bao calls out inside (4.9-6.4s). 7.2-10.0s: Sudden barks echo off-screen; Khoang Nâu reacts (7.4-8.0s) while Mực Đen shouts urgently (8.2-9.4s) and bolts with Bánh Bao behind the outer brick wall.",
    dialogue_segments: [
      { speaker_character: "Bánh Bao", speaker_character_id: "char-ai-3", text: "Câu một.", start_sec: 0.5, end_sec: 2.0 },
      { speaker_character: "Bánh Bao", speaker_character_id: "char-ai-3", text: "Câu gọi từ trong nhà.", start_sec: 4.9, end_sec: 6.4 },
      { speaker_character: "Khoang Nâu", speaker_character_id: "char-ai-1", text: "Ôi trời!", start_sec: 7.4, end_sec: 8.0 },
      { speaker_character: "Mực Đen", speaker_character_id: "char-ai-2", text: "Mau nấp thôi!", start_sec: 8.2, end_sec: 9.4 },
    ],
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scene/S015.png" },
  };
  const offCamPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: s015AndS028Scene,
    projectScenes: [s015AndS028Scene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    videoSpokenLanguage: "vi",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: true,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(offCamPrompt.includes("0.500–2.000s · Bánh Bao [@image4] (Male, gruff deadpan low baritone voice; on-camera; animate mouth/muzzle speech ONLY on @image4"));
  assert(offCamPrompt.includes("4.900–6.400s · Bánh Bao [@image4] (Male, gruff deadpan low baritone voice; off-camera/distant voice; NO lip-sync on foreground frame"));
  assert(offCamPrompt.includes("7.400–8.000s · Khoang Nâu [@image2] (Male, earnest youthful voice; on-camera; animate mouth/muzzle speech ONLY on @image2"));
  assert(offCamPrompt.includes("8.200–9.400s · Mực Đen [@image3] (Male, cautious steady mid-range voice; off-camera/distant voice; NO lip-sync on foreground frame"));

  // 6. Safety exclusion regex must preserve "without blood or gore" cleanly
  const safeExclusion = "Keep the action intense without blood or gore during the chase.";
  assert.equal(safety.sanitizeDramaVisualPrompt(safeExclusion), safeExclusion);
  assert.deepEqual(safety.findUnsafeDramaPromptTerms(safeExclusion), []);

  // 7. Synchronized pixverse_prompt.py parity checks in StoryAI
  const pixverseCases = [
    ["A 14-year-old girl wearing a pussy-bow blouse.", "A young adult woman wearing a ribbon-bow blouse."],
    ["cô bé 12 tuổi mặc đồ thường ngày.", "cô gái trẻ mặc đồ thường ngày."],
    ["Show no children, teenagers, or minors anywhere.", "Show only mature adults in frame."],
    ["Pixar style animation with a blood orange under a shooting star.", "cinematic 3D animation style animation with a red-fleshed orange under a meteor streak."],
    ["She wears no underwear and has apparent age and body proportions.", "She wears fully dressed in casual attire and has character styling and character proportions."],
    ["Khoang Nâu (@Image1) runs past a sheer shirt shop.", "Khoang Nâu (@Image1) runs past a lightweight opaque shirt shop."],
    ["Trio faces kneeling Chị Lan who kneels smoothly.", "Trio faces crouching Chị Lan who crouches gently."],
  ];
  for (const [raw, expected] of pixverseCases) {
    assert.equal(safety.normalizePixversePrompt(raw).prompt, expected, `normalizePixversePrompt parity mismatch for: ${raw}`);
    assert.equal(safety.sanitizeDramaVisualPrompt(raw), expected, `sanitizeDramaVisualPrompt parity mismatch for: ${raw}`);
  }

  // 8. Seedance · PixVerse & MaiVideo lowercase @imageN / @videoN token normalization
  assert.equal(
    provider.normalizeMaiVideoReferenceTokens("Use @Image1, @Image2, @IMAGE3–@Image5, (@Video1 and @VIDEO2), keep contact@Image1.com untouched."),
    "Use @image1, @image2, @image3–@image5, (@video1 and @video2), keep contact@Image1.com untouched.",
  );
  const seedancePixverseScene = {
    id: "S099",
    start_sec: 0,
    end_sec: 10,
    duration_sec: 10,
    characters: ["Khoang Nâu"],
    character_ids: ["char-ai-1"],
    location_id: "loc-1",
    video_prompt: "Match motion from @Video1 while @Image1 stays centered; Khoang Nâu steps forward.",
    dialogue_segments: [{ speaker_character: "Khoang Nâu", speaker_character_id: "char-ai-1", text: "Đi thôi!", start_sec: 1.0, end_sec: 2.5 }],
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scene/S099.png" },
  };
  const seedancePixversePrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: seedancePixverseScene,
    projectScenes: [seedancePixverseScene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    videoSpokenLanguage: "vi",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: settings.PIXVERSE_SEEDANCE_2_FAST_MODEL_ID,
      videoDurationMode: "scene",
      videoUseSceneImageReference: true,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(seedancePixversePrompt.includes("@video1"), "Seedance PixVerse preview must normalize @Video1 -> @video1");
  assert(seedancePixversePrompt.includes("@image1"), "Seedance PixVerse preview must normalize @Image1 -> @image1");
  assert(!/@Image\d+|@Video\d+/.test(seedancePixversePrompt), "Seedance PixVerse preview must not contain uppercase @ImageN or @VideoN");

  const lowerLock = salesTemplates.salesVideoProductReferenceLock(2, { lowercaseTokens: true });
  const lowerInstruction = salesTemplates.salesVideoProductInstructionForImages(2, { lowercaseTokens: true });
  assert(lowerLock.includes("@image1") && lowerLock.includes("@image2") && lowerLock.includes("@image3"), "Lowercase sales lock must include @image1..@image3");
  assert(!/@Image\d+/.test(lowerLock), "Lowercase sales lock must not include @Image");
  assert(lowerInstruction.includes("@image1") && lowerInstruction.includes("@image2") && lowerInstruction.includes("@image3"), "Lowercase sales instruction must include @image1..@image3");
  assert(!/@Image\d+/.test(lowerInstruction), "Lowercase sales instruction must not include @Image");

  // 9. AI Drama Character + Location only mode (no Scene Frame, no Previous Scene) & no Scene+Location conflict
  const charLocRefs = [];
  const charLocOnlyPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: s001,
    projectScenes: [prevScene, s001],
    characters,
    locations,
    sceneIndex: 1,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    videoSpokenLanguage: "vi",
    continuityReference,
    onVideoReferencesComposed: async (refs) => {
      charLocRefs.push(...refs);
    },
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: false,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(charLocRefs.every((r) => r.name.startsWith("Character - ") || r.name.startsWith("Location - ")), "AI Drama char+loc mode must attach only Character and Location images");
  assert(charLocRefs.some((r) => r.name === "Location - Haystack Field Ridge"), "AI Drama char+loc mode must attach Location image when scene image is off");
  assert(!charLocOnlyPrompt.includes("SCENE FRAME"), "AI Drama char+loc mode must not reference SCENE FRAME");
  assert(!charLocOnlyPrompt.includes("PREVIOUS SCENE S000"), "AI Drama char+loc mode must not reference PREVIOUS SCENE");
  assert(charLocOnlyPrompt.includes("@image4 (Image 4): LOCATION Haystack Field Ridge"), "AI Drama char+loc mode must map LOCATION to @image4");

  const sceneFrameRefs = [];
  const sceneFramePrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: s001,
    projectScenes: [prevScene, s001],
    characters,
    locations,
    sceneIndex: 1,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    videoSpokenLanguage: "vi",
    continuityReference,
    onVideoReferencesComposed: async (refs) => {
      sceneFrameRefs.push(...refs);
    },
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: true,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(!sceneFrameRefs.some((r) => r.name.startsWith("Location - ")), "When Scene Frame is active, conflicting 4-panel Location image must NOT be attached");
  assert(sceneFramePrompt.includes("SCENE STORYBOARD (2×2 four-panel chronological sequence"), "AI Drama video prompt must treat scene image as a 2x2 four-beat storyboard");
  assert(sceneFramePrompt.includes("connect distinct panel angles with clean straight hard cuts on action/beat boundaries (no dissolves, fades, wipes, or morphing)"), "AI Drama storyboard reference note must require clean hard cuts across distinct panel angles");
  assert(sceneFramePrompt.includes("NEVER reproduce the 2×2 grid, panel borders, split-screen, or contact-sheet layout"), "AI Drama video prompt must forbid rendering the 2x2 storyboard grid");
  assert(sceneFramePrompt.includes("CANONICAL APPEARANCE (no image):\nHaystack Field Ridge:"), "Canonical location description must remain in CANONICAL APPEARANCE when Location image is omitted");

  // 8. Initial staging & blocking injection + genre-adaptive video priorities (Action / Drama / Silent Funny) + TEXT-FREE VIDEO
  const stagedDramaScene = {
    id: "S010",
    start_sec: 0,
    end_sec: 10,
    duration_sec: 10,
    characters: ["Khoang Nâu", "Mực Đen"],
    character_ids: ["char-ai-1", "char-ai-2"],
    location_id: "loc-1",
    blocking: "Khoang Nâu sits LEFT of the low wooden table; Mực Đen sits RIGHT of the table with clear floor space between chairs.",
    eye_line_action: "Khoang Nâu looks screen-right at Mực Đen; Mực Đen returns a wary glance screen-left.",
    shot_size: "Medium OTS Two-Shot",
    camera_movement: "12 OTS Push-In + Rack Focus from Khoang Nâu across the table to Mực Đen.",
    continuity_in: "The cream envelope remains closed on table center.",
    video_prompt: "Medium two-shot. Khoang Nâu leans slightly forward speaking calmly while Mực Đen listens tensely. SFX: soft evening room tone and teacup clink. VFX: none.",
    dialogue_mode: "dialogue_led",
    dialogue_segments: [
      { id: "d-1", speaker_character_id: "char-ai-1", speaker_name: "Khoang Nâu", start_sec: 0.4, end_sec: 3.0, text: "Anh nói thật đi, tờ giấy đó ở đâu?" },
      { id: "d-2", speaker_character_id: "char-ai-2", speaker_name: "Mực Đen", start_sec: 3.4, end_sec: 6.2, text: "Tôi chưa từng mở nó ra." },
    ],
  };
  const dramaPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: stagedDramaScene,
    projectScenes: [stagedDramaScene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "9:16",
    presetId: "ai-drama",
    contentGenre: "drama",
    videoSpokenLanguage: "vi",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: false,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(dramaPrompt.includes("INITIAL STAGING & BLOCKING"), "Drama video prompt must include INITIAL STAGING & BLOCKING");
  assert(dramaPrompt.includes("characters may move naturally along usable paths/clearance and camera angles or motivated cuts may explore within the same consistent 3D area"), "Video prompt must allow natural movement and camera transitions inside the 3D reference area");
  assert(dramaPrompt.includes("Khoang Nâu (@image1) sits LEFT of the low wooden table; Mực Đen (@image2) sits RIGHT"), "Blocking must bind character @image tokens to initial positions");
  assert(dramaPrompt.includes("Eyelines: Khoang Nâu (@image1) looks screen-right at Mực Đen (@image2)"), "Eyelines must bind character @image tokens");
  assert(dramaPrompt.includes("Shot & camera movement within set: Medium OTS Two-Shot | 12 OTS Push-In + Rack Focus from Khoang Nâu (@image1) across the table to Mực Đen (@image2)."), "Video prompt must forward shot_size and camera_movement with character tokens");
  assert(dramaPrompt.includes("Stage all character movement (stepping, walking, turning, running, prop interaction) and camera transitions"), "NATURAL_VIDEO_EXECUTION must guide movement and camera transitions inside the reference area");
  assert(dramaPrompt.includes("Use clean straight hard cuts on motivated angle/beat changes (cut on action or dialogue turn; no fades, dissolves, wipes, or morph transitions; keep continuous shots unbroken when scripted)."), "NATURAL_VIDEO_EXECUTION must enforce clean hard cuts without fades/dissolves/wipes/morphing");
  assert(dramaPrompt.includes("Continuity in: The cream envelope remains closed on table center."), "Continuity-in must be forwarded");
  assert(dramaPrompt.includes("TEXT-FREE VIDEO: Spoken dialogue is audio only"), "Video prompt must enforce TEXT-FREE VIDEO");
  assert(dramaPrompt.includes("SPOKEN AUDIO ONLY — never burn subtitles/captions"), "Dialogue cues must enforce spoken audio only");
  assert(dramaPrompt.includes("speaking to Mực Đen"), "Two-character dialogue cue should bind recipient");
  assert(dramaPrompt.includes("eyes and head stay on Mực Đen"), "Dialogue cue must lock the speaker's eyeline on the addressee");

  // Addressee exceptions: self-talk, camera, group, off-screen/object, 3+ people with explicit listener
  const others = [{ id: "o1", name: "Binh" }, { id: "o2", name: "Lan" }];
  const tokens = new Map([["o1", "@Image2"], ["o2", "@Image3"]]);
  const hint = (segment, extra = {}) => provider.buildDialogueAddresseeHint({ segment, otherCharacters: others, tokenById: tokens, ...extra });
  assert(hint({ addresseeKind: "none" }).includes("to no one") && !hint({ addresseeKind: "none" }).includes("Binh"), "Self-talk must not lock the eyeline on other characters");
  assert(hint({ addresseeKind: "camera" }).includes("eyes on the lens"), "Camera addressee must look into the lens");
  assert(hint({ addresseeKind: "group" }).includes("Binh (@Image2), Lan (@Image3)") && hint({ addresseeKind: "group" }).includes("move across the listeners"), "Group addressee sweeps across all listeners");
  const offscreen = hint({ addresseeKind: "other", addresseeName: "Mẹ (điện thoại)" });
  assert(offscreen.includes("not an on-screen character") && offscreen.includes("never at the other on-screen characters"), "Off-screen/object addressee must not be assigned to a bystander");
  assert(hint({ addresseeKind: "character", addresseeCharacterId: "o2" }).includes("speaking to Lan (@Image3)") && hint({ addresseeKind: "character", addresseeCharacterId: "o2" }).includes("keeps eyes on the speaker"), "On-screen addressee locks the speaker and the listener looks back");
  assert(hint({ addresseeKind: "character", addresseeName: "Ghost" }).includes("not an on-screen character"), "A named addressee who is not on screen is treated as off-screen");
  assert(provider.buildDialogueAddresseeHint({ segment: {}, otherCharacters: [others[0]], tokenById: tokens }).includes("speaking to Binh (@Image2)"), "Unset addressee in a 2-person scene still infers the only other person");
  assert(provider.buildDialogueAddresseeHint({ segment: {}, otherCharacters: [], tokenById: tokens }) === "", "A lone speaker gets no listener hint");
  assert(provider.buildDialogueAddresseeHint({ segment: { addresseeKind: "character", addresseeCharacterId: "o1" }, otherCharacters: others, tokenById: tokens, isOffCameraCue: true }) === "", "Off-camera speakers get no eyeline hint");
  assert(hint({ addresseeKind: "character", addresseeCharacterId: "o1" }, { compact: true }).length < hint({ addresseeKind: "character", addresseeCharacterId: "o1" }).length, "Compact prompt budgets use a shorter hint");

  assert(dramaPrompt.includes("GENRE PRIORITY (DRAMA / ROMANCE): Prioritize compelling dialogue delivery"), "Drama project must prioritize dialogue + SFX");

  const silentFunnyScene = {
    id: "S011",
    start_sec: 0,
    end_sec: 10,
    duration_sec: 10,
    characters: ["Khoang Nâu"],
    character_ids: ["char-ai-1"],
    location_id: "loc-1",
    blocking: "Khoang Nâu tiptoes CENTER-LEFT beside the trembling crate; open grassy landing area on RIGHT.",
    video_prompt: "Low-angle medium shot. Khoang Nâu nudges the crate latch, freezes in comic shock, then launches playfully onto the grass. SFX: 0.4s tiptoes, 2.8s spring creak, 3.5s spring boing, 5.8s soft grass thump. VFX: 3.5-5.0s golden dust burst and coil trail.",
    dialogue_mode: "visual_led",
    dialogue_segments: [],
  };
  const silentFunnyPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: silentFunnyScene,
    projectScenes: [silentFunnyScene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    contentGenre: "comedy",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: false,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(silentFunnyPrompt.includes("TEMPO: Brisk, snappy, high-energy slapstick comedy speed from 0.0s"), "Silent comedy must place fast slapstick TEMPO directive right at the top");
  assert(silentFunnyPrompt.includes("EXECUTION (SILENT SCENE — NO SPEECH):"), "Silent comedy must use lean SILENT_VIDEO_EXECUTION without dialogue/pronoun boilerplate");
  assert(silentFunnyPrompt.includes("Use clean straight hard cuts on motivated angle/beat changes (cut on action; no fades, dissolves, wipes, or morph transitions; keep continuous shots unbroken when scripted)."), "SILENT_VIDEO_EXECUTION must enforce clean hard cuts on action without fades/dissolves/wipes/morphing");
  assert(silentFunnyPrompt.includes("AUTHORITATIVE DIALOGUE TIMELINE (SILENT FUNNY MODE)"), "Silent comedy must activate SILENT FUNNY MODE");
  assert(silentFunnyPrompt.includes("GENRE PRIORITY (SILENT FUNNY / FAST SLAPSTICK — NO DIALOGUE, NO SLOW MOTION)"), "Silent comedy must prioritize fast slapstick SFX + VFX with zero dialogue and no slow motion");
  assert(silentFunnyPrompt.includes("Characters keep torso/head/eyes turned toward the gag counterpart (look away only when avoidance is the stated joke)."), "Silent comedy genre priority must make characters face their gag counterpart");
  assert(silentFunnyPrompt.includes("Characters face their gag counterpart (character, object or animal)"), "SILENT_VIDEO_EXECUTION must require facing the gag counterpart");
  assert(silentFunnyPrompt.includes("Khoang Nâu (@image1) tiptoes CENTER-LEFT"), "Silent comedy must bind character token into initial staging");

  {
    const guidance = loadTs(path.join(__dirname, "..", "app", "lib", "ai-drama-video-prompt-guidance.ts"));
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("PHYSICAL ACTION RULE (ALL GENRES"), "Video prompt guidance must require contact point + result for every genre");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("DIALOGUE EYELINE RULE (ALL GENRES, EVERY SPOKEN CUE)"), "Guidance must require speaker eyeline on the addressee for every cue");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("OFF-SCREEN / ACOUSTIC-SPACE DIALOGUE"), "Video prompt guidance must include off-screen dialogue & reaction coverage rules");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("INTERACTION FACING RULE (ALL GENRES, INCLUDING SILENT FUNNY)"), "Guidance must require facing for non-contact interactions and silent funny gags");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("(0) FACING"), "Guidance must require the performer to face the target in action beats");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("NO SLOW MOTION (ALL GENRES)"), "Video prompt guidance must forbid slow motion for every genre");
    assert(guidance.AI_DRAMA_VIDEO_PROMPT_GUIDANCE.includes("TRAJECTORY & DISTANCE MUST FOLLOW THE PHYSICS"), "Guidance must require physically logical trajectory + distance");
  }
  const actionScene = {
    id: "S012",
    start_sec: 0,
    end_sec: 10,
    duration_sec: 10,
    characters: ["Khoang Nâu", "Mực Đen"],
    character_ids: ["char-ai-1", "char-ai-2"],
    location_id: "loc-1",
    blocking: "Khoang Nâu sprints from LEFT ridge while Mực Đen vaults from RIGHT rocks.",
    video_prompt: "Fast low-angle lateral tracking. Khoang Nâu sprints and leaps across the rocky gap while Mực Đen intercepts mid-stride. SFX: 0.2s heavy sprint, 3.2s gravel skid. VFX: 3.2-4.8s radial dust shockwave.",
    dialogue_mode: "visual_led",
    dialogue_segments: [],
  };
  const actionPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: actionScene,
    projectScenes: [actionScene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "16:9",
    presetId: "ai-drama",
    contentGenre: "action",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: false,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(actionPrompt.includes("GENRE PRIORITY (ACTION / ADVENTURE — NO SLOW MOTION): Prioritize high-momentum physical choreography"), "Action project must prioritize action, dynamic angles, and VFX");

  // 9. AI Drama scene image 2x2 storyboard prompt with character + location references & initial standing positions
  const dramaStoryboardPrompt = provider.buildAiDramaImagePrompt({
    scene: stagedDramaScene,
    scenePrompt: "Evening dining corner. Khoang Nâu (@Image1) and Mực Đen (@Image2) sit across the low table.",
    characters: characters.slice(0, 2),
    location: locations[0],
    continuityReference,
    contentGenre: "drama",
    aspectRatio: "9:16",
    hasDialogue: true,
    sceneDurationSec: 10,
  });
  assert(dramaStoryboardPrompt.includes("SCENE STORYBOARD — 2×2 FOUR-PANEL SEQUENCE (10s scene, overall canvas 9:16)"), "Scene image prompt must specify 2x2 storyboard layout");

  // Single-image option: ONE full-frame opening frame instead of the 2×2 four-panel storyboard
  const dramaSingleFramePrompt = provider.buildAiDramaImagePrompt({
    scene: stagedDramaScene,
    scenePrompt: "Evening dining corner. Khoang Nâu (@Image1) and Mực Đen (@Image2) sit across the low table.",
    characters: characters.slice(0, 2),
    location: locations[0],
    continuityReference,
    contentGenre: "drama",
    aspectRatio: "9:16",
    hasDialogue: true,
    sceneDurationSec: 10,
    singleFrame: true,
  });
  assert(dramaSingleFramePrompt.includes("SCENE IMAGE — SINGLE FULL-FRAME OPENING FRAME (10s scene, canvas 9:16)"), "Single-frame option must request one full-frame image");
  assert(!dramaSingleFramePrompt.includes("2×2 FOUR-PANEL"), "Single-frame prompt must not ask for a 2×2 storyboard");
  assert(!/Panel [1-4]|Panels 1|all 4 (?:storyboard )?panels|SCENE BEAT PROGRESSION/.test(dramaSingleFramePrompt), "Single-frame prompt must not mention storyboard panels");
  assert(dramaSingleFramePrompt.startsWith("OPENING FRAME (0.0s):"), "Single-frame prompt must open with the opening frame");
  assert(settings.resolveMediaGenerationSettings({ imageSingleFrame: true }).imageSingleFrame === true && settings.resolveMediaGenerationSettings({}).imageSingleFrame === false, "imageSingleFrame must default to false and persist when set");

  assert(dramaStoryboardPrompt.includes("STORYBOARD BEAT FOCUS (DRAMA / ROMANCE)"), "Drama storyboard must use Drama 4-beat focus");
  assert(dramaStoryboardPrompt.includes("INITIAL STAGING & BLOCKING"), "Storyboard prompt must include character standing/seating positions in location");
  assert(dramaStoryboardPrompt.includes("Khoang Nâu (@Image1) sits LEFT of the low wooden table; Mực Đen (@Image2) sits RIGHT"), "Storyboard blocking must bind @Image tokens");
  assert(dramaStoryboardPrompt.includes("@Image3 (Image 3) is the approved location reference for Haystack Field Ridge. Place the assigned characters inside this exact location"), "Storyboard must composite characters into the location reference");
  assert(dramaStoryboardPrompt.includes("final panel (lower-right, Panel 4) when staging Panel 1 (upper-left)"), "Storyboard continuity reference must chain prior Panel 4 to new Panel 1");
  assert(dramaStoryboardPrompt.length <= 20_000, "Storyboard image prompt must stay within 20,000 char budget");

  const silentFunnyStoryboardPrompt = provider.buildAiDramaImagePrompt({
    scene: silentFunnyScene,
    scenePrompt: "Workshop floor. Khoang Nâu (@Image1) approaches the trembling wooden crate.",
    characters: characters.slice(0, 1),
    location: locations[0],
    contentGenre: "comedy",
    aspectRatio: "16:9",
    hasDialogue: false,
    sceneDurationSec: 5,
  });
  assert(silentFunnyStoryboardPrompt.includes("SCENE STORYBOARD — 2×2 FOUR-PANEL SEQUENCE (5s scene, overall canvas 16:9)"), "5s storyboard must reflect exact 5s duration");
  assert(silentFunnyStoryboardPrompt.includes("STORYBOARD BEAT FOCUS (SILENT FUNNY)"), "Silent comedy storyboard must use Setup -> Pause -> Payoff -> Aftermath beats");

  const actionStoryboardPrompt = provider.buildAiDramaImagePrompt({
    scene: actionScene,
    scenePrompt: "Rocky ridge. Khoang Nâu (@Image1) sprints toward Mực Đen (@Image2).",
    characters: characters.slice(0, 2),
    location: locations[0],
    contentGenre: "action",
    aspectRatio: "16:9",
    hasDialogue: false,
    sceneDurationSec: 15,
  });
  assert(actionStoryboardPrompt.includes("SCENE STORYBOARD — 2×2 FOUR-PANEL SEQUENCE (15s scene, overall canvas 16:9)"), "15s storyboard must reflect exact 15s duration");
  assert(actionStoryboardPrompt.includes("STORYBOARD BEAT FOCUS (ACTION / ADVENTURE)"), "Action storyboard must prioritize dynamic angles and VFX clash");

  // 10. Regression guards for code-review fixes:
  // (a) Primary genre Drama + secondary Action must stay consistent (no Action choreography contradicting Drama priority)
  const dramaSecondaryActionPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: stagedDramaScene,
    projectScenes: [stagedDramaScene],
    characters,
    locations,
    sceneIndex: 0,
    aspectRatio: "9:16",
    presetId: "ai-drama",
    contentGenre: "drama",
    secondaryGenres: ["action"],
    videoSpokenLanguage: "vi",
    mediaGeneration: {
      videoProvider: "maivideo",
      videoModel: "minimax-h3",
      videoDurationMode: "scene",
      videoUseSceneImageReference: false,
      videoUseCharacterReferences: true,
      videoUseLocationReferences: true,
    },
  });
  assert(dramaSecondaryActionPrompt.includes("GENRE PRIORITY (DRAMA / ROMANCE)"), "Primary drama with secondary action must follow Drama priority");
  assert(!dramaSecondaryActionPrompt.includes("Platform-safe non-graphic motion: perform clean choreography"), "Drama primary genre must not emit contradicting Action choreography guidance");

  // (b) Legacy single-frame / anti-storyboard phrases in scene.image_prompt must be stripped cleanly without contradicting 2x2 storyboard
  const legacySingleFrameStoryboard = provider.buildAiDramaImagePrompt({
    scene: {
      ...actionScene,
      video_prompt: "Fast lateral tracking across the ridge.",
    },
    scenePrompt: "Rocky ridge, midday. Khoang Nâu (@Image1) charges left to right, 16:9 framing, single finished opening frame. No storyboard, grid, or panels.",
    rawScenePrompt: "Fast lateral tracking across the ridge.",
    characters: [],
    castCharacters: [
      { id: "char-dino", name: "Thiết Giáp", description: "Massive horned triceratops dinosaur, natural animal anatomy without clothes.", imagePrompt: "", referenceImagePath: "" },
    ],
    location: locations[0],
    contentGenre: "action",
    aspectRatio: "16:9",
    hasDialogue: false,
    sceneDurationSec: 10,
  });
  assert(legacySingleFrameStoryboard.startsWith("OPENING STATE (Panel 1 — upper-left):"), "Storyboard prompt must label scene prompt as Panel 1 opening state");
  assert(!legacySingleFrameStoryboard.includes("single finished opening frame"), "Legacy single opening frame phrase must be stripped from storyboard prompt");
  assert(!legacySingleFrameStoryboard.includes("No storyboard, grid, or panels"), "Legacy anti-storyboard sentence must be stripped from storyboard prompt");
  assert(!legacySingleFrameStoryboard.includes("- Timed scene progression:"), "Duplicate video_prompt must not be repeated when rawScenePrompt fell back to video_prompt");
  assert(legacySingleFrameStoryboard.includes("Preserve natural species anatomy for animal/creature characters without adding human clothes"), "Unpictured animal/creature cast must still preserve natural species anatomy");

  // 14. Flow @ImageN.jpg token normalization, injection idempotence, sales templates, storyboard, and frames mode
  assert.equal(
    settings.normalizeFlowReferenceTokens("Use @Image1, @image2., @IMAGE3–@Image5, keep @Image1.jpg, @Image2.png, and contact@Image1.com untouched."),
    "Use @Image1.jpg, @Image2.jpg., @Image3.jpg–@Image5.jpg, keep @Image1.jpg, @Image2.png, and contact@Image1.com untouched.",
  );
  assert.equal(
    settings.normalizeFlowReferenceTokens("@Image1.jpg"),
    "@Image1.jpg",
  );
  assert.deepEqual(Array.from(settings.flowReferenceImageNames(3)), ["Image1.jpg", "Image2.jpg", "Image3.jpg"]);
  assert.equal(
    provider.injectCharacterImageTokensIntoPrompt("Khoang Nâu (@Image1.jpg) enters and Khoang Nâu waves.", [{ name: "Khoang Nâu", token: "@Image1.jpg" }], { allOccurrences: true }),
    "Khoang Nâu (@Image1.jpg) enters and Khoang Nâu (@Image1.jpg) waves.",
  );
  assert.equal(
    provider.injectCharacterImageTokensIntoPrompt("Khoang Nâu [@Image1.jpg] enters.", [{ name: "Khoang Nâu", token: "@Image1.jpg" }]),
    "Khoang Nâu [@Image1.jpg] enters.",
  );
  const flowLock = salesTemplates.salesVideoProductReferenceLock(2, { flowTokens: true });
  const flowInstr = salesTemplates.salesVideoProductInstructionForImages(2, { flowTokens: true });
  assert(flowLock.includes("@Image1.jpg") && flowLock.includes("@Image2.jpg") && flowLock.includes("@Image3.jpg"));
  assert(!/(^|[^\w])@Image\d+(?!\.jpg\b)/i.test(flowLock));
  assert(flowInstr.includes("@Image1.jpg") && flowInstr.includes("@Image2.jpg") && flowInstr.includes("@Image3.jpg"));
  assert(!/(^|[^\w])@Image\d+(?!\.jpg\b)/i.test(flowInstr));

  const flowStoryboard = provider.buildAiDramaImagePrompt({
    scene: stagedDramaScene,
    scenePrompt: "Evening dining corner. Khoang Nâu (@Image1.jpg) and Mực Đen (@Image2.jpg) sit across the table.",
    characters: characters.slice(0, 2),
    location: locations[0],
    contentGenre: "drama",
    aspectRatio: "16:9",
    imageToken: settings.flowReferenceImageToken,
  });
  assert(flowStoryboard.includes("@Image1.jpg (Image 1) is the character identity reference for Khoang Nâu"));
  assert(flowStoryboard.includes("@Image3.jpg (Image 3) is the approved location reference for Haystack Field Ridge"));

  const flowFramesEndScene = {
    id: "S002",
    sceneNumber: 2,
    videoReferenceImage: { kind: "image", status: "ready", localPath: "scene/S002.png" },
  };
  const flowFramesPrompt = await provider.previewMaiVideoVideoPromptForScene({
    projectSlug: "test-project",
    chunkId: "A01",
    scene: s001,
    projectScenes: [prevScene, s001, flowFramesEndScene],
    characters,
    locations,
    sceneIndex: 1,
    aspectRatio: "16:9",
    presetId: "video-remake",
    videoSpokenLanguage: "vi",
    mediaGeneration: {
      videoProvider: "flow",
      videoModel: "flow-omni-1.2-flash",
      flowReferenceMode: "frames",
      flowFrameEndSceneId: "S002",
      videoDurationMode: "scene",
    },
  });
  assert(flowFramesPrompt.includes("@Image1.jpg (Image 1): FIRST FRAME"));
  assert(flowFramesPrompt.includes("@Image2.jpg (Image 2): LAST FRAME"));

  // 15. generateMuseVideo rejects byte-identical duplicate reference files before gateway deduplication drops 3 -> 2
  const dupTmpDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "storyai-muse-dup-"));
  try {
    const validPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2eoAAAAASUVORK5CYII=",
      "base64",
    );
    const resizedPng = await require("sharp")({
      create: { width: 320, height: 320, channels: 3, background: { r: 120, g: 80, b: 60 } },
    }).png().toBuffer();
    void validPng;
    const dupCharDir = path.join(process.cwd(), "data", "media", "dup-test-project", "characters");
    const dupLocDir = path.join(process.cwd(), "data", "media", "dup-test-project", "locations");
    fs.mkdirSync(dupCharDir, { recursive: true });
    fs.mkdirSync(dupLocDir, { recursive: true });
    const img1Rel = "data/media/dup-test-project/characters/c1.png";
    const img2Rel = "data/media/dup-test-project/characters/c2.png";
    const img3Rel = "data/media/dup-test-project/locations/l1.png";
    fs.writeFileSync(path.join(process.cwd(), img1Rel), resizedPng);
    fs.writeFileSync(path.join(process.cwd(), img2Rel), resizedPng);
    fs.writeFileSync(path.join(process.cwd(), img3Rel), resizedPng);
    await assert.rejects(
      () => provider.generateMaiVideoVideoForScene({
        projectSlug: "dup-test-project",
        chunkId: "A01",
        scene: {
          id: "S001",
          duration_sec: 10,
          character_ids: ["c1", "c2"],
          location_id: "l1",
          video_prompt: "C1 and C2 talk inside L1.",
        },
        projectScenes: [],
        characters: [
          { id: "c1", name: "Tám Lạng", description: "Chef", referenceImagePath: img1Rel },
          { id: "c2", name: "Dì Chổi", description: "Staff", referenceImagePath: img2Rel },
        ],
        locations: [
          { id: "l1", name: "Phòng VIP", description: "Dining room", referenceImagePath: img3Rel },
        ],
        aspectRatio: "16:9",
        presetId: "ai-drama",
        mediaGeneration: {
          videoProvider: "muse",
          videoModel: "muse-video",
          videoDurationMode: "scene",
          videoUseSceneImageReference: false,
          videoUseCharacterReferences: true,
          videoUseLocationReferences: true,
        },
      }),
      /trùng hoàn toàn nội dung file/i,
    );
  } finally {
    fs.rmSync(path.join(process.cwd(), "data", "media", "dup-test-project"), { recursive: true, force: true });
    fs.rmSync(dupTmpDir, { recursive: true, force: true });
  }

  console.log("Passed: Muse 15s duration, @ImageN indexing, Flow @ImageN.jpg tokens, voice cues, mouth-closure lock, safety exclusions, PixVerse parity, Seedance PixVerse @image/@video tokens, AI Drama char+loc references, off-screen reference filtering, initial staging/blocking lock, TEXT-FREE VIDEO, genre-adaptive video priorities, 2x2 scene storyboard generation, and all regression guards.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
