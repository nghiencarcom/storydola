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
    normalizeThumbnailMovieTitle,
    resolveDefaultThumbnailMovieTitle,
    resolveThumbnailEpisodeNumber,
    formatThumbnailTitleDisplay,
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
  assert.ok(seriesPrompt.includes("đúng 4 concept thumbnail"));
  assert.ok(seriesPrompt.includes("\"thumbnail_movie_title\""));
  assert.ok(seriesPrompt.includes("tối đa 6 từ"));
  assert.ok(seriesPrompt.includes("thumbnails[0] minh họa trực tiếp cho titles[0]"));
  assert.ok(seriesPrompt.includes("thumbnails[3] cho titles[3]"));
  assert.ok(seriesPrompt.includes("\"description\""));
  assert.ok(seriesPrompt.includes("tăng CTR"));
  assert.ok(seriesPrompt.includes("giữ chân người xem"));
  assert.ok(seriesPrompt.includes("tương tác bình luận"));
  assert.ok(seriesPrompt.includes("đúng 3 hashtag chủ đề liên quan"));
  assert.ok(seriesPrompt.includes("\"shorts\""));
  assert.ok(seriesPrompt.includes("\"tts_script\""));
  assert.ok(seriesPrompt.includes("\"outro_video_prompt\""));
  assert.ok(seriesPrompt.includes("KHÔNG tự tạo thêm trường \"short_title\" hay \"short_description\""));
  assert.ok(!seriesPrompt.includes("3 concept thumbnail"));

  // 5. Episode prompt focuses on episode-specific context & references existing series title
  const projectWithSeriesTitle = makeProject({
    characters: [
      { id: "char-clara", name: "Clara Vance", description: "Investigative heir", referenceImagePath: "c1.png", referenceImageName: "c1.png", referenceImageMimeType: "image/png", createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z" },
      { id: "char-victor", name: "Victor Sterling", description: "Ruthless villain scheming for the vault", referenceImagePath: "c2.png", referenceImageName: "c2.png", referenceImageMimeType: "image/png", createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z" },
    ],
    publishingPackage: {
      series: {
        titles: [{ title: "Midnight Inheritance", hook: "h0", angle: "a0" }],
        thumbnails: [{ concept: "c0", prompt: "p0", overlayText: "HEIRS", layoutNote: "l0" }],
      },
    },
  });
  const epPrompt = buildProjectPublishingPrompt(projectWithSeriesTitle, "A01", [{ episode: "A01", summary: "Clara opens the study." }], "9:16", "en-US");
  assert.ok(epPrompt.includes("NGỮ CẢNH TỪNG TẬP"));
  assert.ok(epPrompt.includes("Midnight Inheritance"));
  assert.ok(epPrompt.includes("The Locked Study"));
  assert.ok(epPrompt.includes("\"thumbnail_movie_title\""));
  assert.ok(epPrompt.includes("tối đa 6 từ"));
  assert.ok(epPrompt.includes("đúng 4 concept thumbnail"));
  assert.ok(epPrompt.includes("thumbnails[0] minh họa trực tiếp cho titles[0]"));
  assert.ok(epPrompt.includes("đúng 3 hashtag chủ đề liên quan"));
  assert.ok(epPrompt.includes("\"shorts\""));
  assert.ok(epPrompt.includes("\"tts_script\""));
  assert.ok(epPrompt.includes("\"outro_video_prompt\""));
  assert.ok(epPrompt.includes("US English"));
  assert.ok(epPrompt.includes("Victor Sterling"));
  assert.ok(epPrompt.includes("tránh lặp 2 lần CTA"));
  assert.ok(epPrompt.includes("nói tiếp liền mạch"));
  assert.ok(epPrompt.includes("KHÔNG tự tạo thêm trường \"short_title\" hay \"short_description\""));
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

  // 7. Normalization preserves 4 matched title + thumbnail pairs in order & normalizes description + 3 hashtags
  const normalizedFourPairs = normalizeProjectPublishingSet({
    titles: [
      {
        title: "Title 1",
        description: "Bức di chúc thứ hai biến mất ngay trong đêm mưa. Bạn nghĩ ai đã đốt nó trước khi luật sư đến?\n\n#BiMatGiaToc #PhimTamLy #KichTinh",
        hook: "Hook 1",
        angle: "Angle 1",
      },
      {
        title: "Title 2",
        description: "Cảnh sát phong tỏa phòng làm việc nhưng không thấy dấu vết đột nhập.",
        hashtags: ["bíMật", "#phimTâmLý", "pháÁn", "#extraTag4"],
        hook: "Hook 2",
        angle: "Angle 2",
      },
      { title: "Title 3", hook: "Hook 3", angle: "Angle 3" },
      { title: "Title 4", hook: "Hook 4", angle: "Angle 4" },
    ],
    thumbnails: [
      { concept: "Concept 1", prompt: "Prompt 1", overlay_text: "TEXT 1", layout_note: "Note 1" },
      { concept: "Concept 2", prompt: "Prompt 2", overlay_text: "TEXT 2", layout_note: "Note 2" },
      { concept: "Concept 3", prompt: "Prompt 3", overlay_text: "TEXT 3", layout_note: "Note 3" },
      { concept: "Concept 4", prompt: "Prompt 4", overlay_text: "TEXT 4", layout_note: "Note 4" },
    ],
  });
  assert.ok(normalizedFourPairs);
  assert.equal(normalizedFourPairs.titles.length, 4);
  assert.equal(normalizedFourPairs.thumbnails.length, 4);
  assert.equal(
    normalizedFourPairs.titles[0].description,
    "Bức di chúc thứ hai biến mất ngay trong đêm mưa. Bạn nghĩ ai đã đốt nó trước khi luật sư đến?\n\n#BiMatGiaToc #PhimTamLy #KichTinh",
  );
  assert.equal(
    normalizedFourPairs.titles[1].description,
    "Cảnh sát phong tỏa phòng làm việc nhưng không thấy dấu vết đột nhập.\n\n#bíMật #phimTâmLý #pháÁn",
  );
  assert.equal(normalizedFourPairs.titles[2].description, undefined);
  assert.equal(normalizedFourPairs.thumbnails[3].concept, "Concept 4");
  assert.equal(normalizedFourPairs.thumbnails[3].overlayText, "TEXT 4");

  // 8. Episode Shorts normalization validates sceneIds, filters invalid IDs, resolves villain character, and reuses Title/Description without shortTitle
  const normalizedWithShorts = normalizeProjectPublishingSet({
    titles: [
      { title: "Title 1", description: "Desc 1\n\n#A #B #C", hook: "Hook 1", angle: "Angle 1" },
      { title: "Title 2", description: "Desc 2\n\n#D #E #F", hook: "Hook 2", angle: "Angle 2" },
    ],
    thumbnails: [
      { concept: "C1", prompt: "P1", overlay_text: "T1" },
      { concept: "C2", prompt: "P2", overlay_text: "T2" },
    ],
    shorts: [
      {
        scene_ids: ["s002", "S999_INVALID", "S003"],
        estimated_duration_sec: 38,
        highlight_reason: "Cao trào mở két sắt",
        tts_script: "At midnight, Clara opened the locked safe and froze...",
        outro_character_name: "Victor Sterling",
        outro_video_prompt: "Vertical 9:16 5s shot of Victor smirking directly at camera and pointing down to the link.",
        outro_cta_line: "Want to see what was inside? Tap the link below.",
      },
      {
        scene_ids: ["INVALID_ONLY"],
        tts_script: "Backup highlight clip narration.",
        outro_video_prompt: "Villain stares at camera and points downward.",
      },
    ],
  }, {
    validSceneIds: ["S001", "S002", "S003", "S004"],
    fallbackSceneIds: ["S002", "S003"],
    characters: projectWithSeriesTitle.characters,
  });
  assert.ok(normalizedWithShorts);
  assert.equal(normalizedWithShorts.shorts.length, 2);
  assert.deepEqual(normalizedWithShorts.shorts[0].sceneIds, ["S002", "S003"]);
  assert.equal(normalizedWithShorts.shorts[0].outroCharacterId, "char-victor");
  assert.equal(normalizedWithShorts.shorts[0].outroCharacterName, "Victor Sterling");
  assert.equal(normalizedWithShorts.shorts[0].estimatedDurationSec, 38);
  assert.equal("shortTitle" in normalizedWithShorts.shorts[0], false);
  assert.equal("shortDescription" in normalizedWithShorts.shorts[0], false);
  assert.deepEqual(normalizedWithShorts.shorts[1].sceneIds, ["S002", "S003"]);

  // 9. Thumbnail movie title (<= 6 words) & ordinal episode number helpers + prompt field normalization
  assert.equal(normalizeThumbnailMovieTitle("Vượt Ranh Làng Bên Quá Sáu Từ Nữa"), "Vượt Ranh Làng Bên Quá Sáu");
  assert.equal(normalizeThumbnailMovieTitle("Vượt Ranh Làng Bên - Tập 1"), "Vượt Ranh Làng Bên");
  assert.equal(normalizeThumbnailMovieTitle("Midnight Vault Ep. 3"), "Midnight Vault");
  assert.equal(normalizeThumbnailMovieTitle("Midnight Vault Episode 2"), "Midnight Vault");
  assert.equal(normalizeThumbnailMovieTitle("Midnight Vault #4"), "Midnight Vault");
  assert.equal(
    resolveDefaultThumbnailMovieTitle({
      title: "Đặt tên phim",
      dramaPlan: { videoTitle: "Vượt Ranh Làng Bên Tập 1" },
      publishingPackage: {},
    }),
    "Vượt Ranh Làng Bên",
  );
  assert.equal(resolveThumbnailEpisodeNumber(partialProject, "series"), undefined);
  assert.equal(resolveThumbnailEpisodeNumber(partialProject, "A01"), 1);
  assert.equal(resolveThumbnailEpisodeNumber(partialProject, "A02"), 2);
  assert.equal(formatThumbnailTitleDisplay("Vượt Ranh Làng Bên", 2), "Vượt Ranh Làng Bên 2");
  assert.equal(formatThumbnailTitleDisplay("Vượt Ranh Làng Bên", undefined), "Vượt Ranh Làng Bên");
  assert.equal(formatThumbnailTitleDisplay("Mùa 1", 1), "Mùa 1");

  const normalizedWithMovieTitle = normalizeProjectPublishingSet({
    thumbnail_movie_title: "Bí Mật Gia Tộc Đêm Mưa Dài Tập 1",
    titles: [{ title: "Title 1", hook: "Hook 1", angle: "Angle 1" }],
    thumbnails: [{ concept: "C1", prompt: "P1", overlay_text: "T1" }],
  });
  assert.ok(normalizedWithMovieTitle);
  assert.equal(normalizedWithMovieTitle.thumbnailMovieTitle, "Bí Mật Gia Tộc Đêm Mưa");

  console.log("OK: project-publishing-package tests passed");
}

run();
