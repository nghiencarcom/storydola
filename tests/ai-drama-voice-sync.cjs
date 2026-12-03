const assert = require("node:assert/strict");
const fs = require("node:fs");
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

function makePcm16Wav({ sampleRate = 24000, leadSilenceMs = 0, speechMs = 1000, tailSilenceMs = 0, amplitude = 8000 } = {}) {
  const totalMs = leadSilenceMs + speechMs + tailSilenceMs;
  const totalFrames = Math.round((totalMs * sampleRate) / 1000);
  const leadFrames = Math.round((leadSilenceMs * sampleRate) / 1000);
  const speechEndFrame = leadFrames + Math.round((speechMs * sampleRate) / 1000);
  const pcm = Buffer.alloc(totalFrames * 2);
  for (let frame = 0; frame < totalFrames; frame += 1) {
    let sample = 0;
    if (frame >= leadFrames && frame < speechEndFrame && amplitude > 0) {
      sample = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * frame) / sampleRate));
    }
    pcm.writeInt16LE(sample, frame * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

(async () => {
  const wavDuration = loadTs("app/lib/wav-duration.ts");

  // 1. WAV silence measurement & trimming on synthetic PCM WAVs
  const paddedWav = makePcm16Wav({ leadSilenceMs: 220, speechMs: 1200, tailSilenceMs: 550 });
  const bounds = wavDuration.measureWavSpeechBoundsFromBuffer(paddedWav);
  assert.ok(bounds, "bounds should be measured");
  assert.equal(bounds.totalDurationMs, 1970);
  assert.equal(bounds.hasTrim, true);
  assert.ok(bounds.trimStartMs >= 180 && bounds.trimStartMs <= 210, `expected trimStartMs ~195, got ${bounds.trimStartMs}`);
  assert.ok(bounds.trimEndMs >= 1430 && bounds.trimEndMs <= 1480, `expected trimEndMs ~1460, got ${bounds.trimEndMs}`);

  const trimmed = wavDuration.trimWavSilenceFromBuffer(paddedWav);
  assert.equal(trimmed.changed, true);
  const newDuration = wavDuration.wavDurationMsFromBuffer(trimmed.buffer);
  assert.ok(newDuration && newDuration >= 1220 && newDuration <= 1300, `expected trimmed duration ~1265ms, got ${newDuration}`);
  const afterTrimBounds = wavDuration.measureWavSpeechBoundsFromBuffer(trimmed.buffer);
  assert.equal(afterTrimBounds.hasTrim, false, "already-trimmed WAV should not trim further");

  // Silent-only WAV should not be trimmed
  const silentOnly = makePcm16Wav({ leadSilenceMs: 0, speechMs: 1000, tailSilenceMs: 0, amplitude: 0 });
  const silentBounds = wavDuration.measureWavSpeechBoundsFromBuffer(silentOnly);
  assert.equal(silentBounds.hasTrim, false);
  assert.equal(wavDuration.trimWavSilenceFromBuffer(silentOnly).changed, false);

  // Non-PCM format (IEEE float format=3) should safely skip trimming
  const floatWav = Buffer.from(paddedWav);
  floatWav.writeUInt16LE(3, 20);
  const floatBounds = wavDuration.measureWavSpeechBoundsFromBuffer(floatWav);
  assert.equal(floatBounds.hasTrim, false);
  assert.equal(wavDuration.trimWavSilenceFromBuffer(floatWav).changed, false);

  // Real OmniVoice WAV in data/media if available
  const realWavCandidate = "data/media/test-5-8847a8a7e76d4341acaf1b12099fb74b/tts/A01/S001/line-1.en-US.wav";
  if (fs.existsSync(realWavCandidate)) {
    const realBounds = await wavDuration.measureWavSpeechBoundsFile(realWavCandidate);
    assert.ok(realBounds && realBounds.hasTrim, "real OmniVoice WAV should detect leading/trailing silence");
    assert.ok(realBounds.trimStartMs >= 150, `expected real WAV trimStartMs >= 150ms, got ${realBounds.trimStartMs}`);
    assert.ok(realBounds.totalDurationMs - realBounds.trimEndMs >= 400, "expected real WAV trailing silence >= 400ms");
  }

  // 2. computeDialogueCueMixPlan tests
  const projectTypes = loadTs("app/lib/project-types.ts");
  const dataDirectory = loadTs("app/lib/data-directory.ts");
  const mediaSettings = loadTs("app/lib/media-generation-settings.ts", { "./project-types": projectTypes });
  const renderService = loadTs("app/lib/render-service.ts", {
    "./data-directory": dataDirectory,
    "./project-types": projectTypes,
    "./server-store": {},
    "./media-generation-settings": mediaSettings,
    "./story-presets": { isFlowStoryOnlyPreset: () => false },
    "./wav-duration": wavDuration,
  });

  // 2a: Bounds take precedence over bloated storedDurationMs and trim silence
  const planFromBounds = renderService.computeDialogueCueMixPlan({
    startMs: 500,
    endMs: 3500,
    nextStartMs: 3800,
    sceneDurationMs: 15000,
    storedDurationMs: 4200,
    bounds: { totalDurationMs: 4200, trimStartMs: 200, trimEndMs: 3200, speechDurationMs: 3000, hasTrim: true },
  });
  assert.equal(planFromBounds.delayMs, 500);
  assert.equal(planFromBounds.trimStartSec, 0.2);
  assert.equal(planFromBounds.trimEndSec, 3.2);
  assert.equal(planFromBounds.speechDurationMs, 3000);
  assert.equal(planFromBounds.fitSpeed, 1, "3000ms speech in 3000ms window should stay 1.0x");

  // 2b: Compression when longer than SRT window, bounded by 1.45x (or up to 1.65x if slot cap requires)
  const planCompress = renderService.computeDialogueCueMixPlan({
    startMs: 500,
    endMs: 3500,
    nextStartMs: 4200,
    sceneDurationMs: 15000,
    storedDurationMs: 3900,
  });
  assert.ok(Math.abs(planCompress.fitSpeed - 1.3) < 0.001, `expected 1.3x, got ${planCompress.fitSpeed}`);

  // 2c: Bidirectional gentle stretch downward (>= 0.85x) when speech is shorter than SRT window
  const planStretch = renderService.computeDialogueCueMixPlan({
    startMs: 1000,
    endMs: 4000,
    nextStartMs: 4500,
    sceneDurationMs: 15000,
    storedDurationMs: 2000,
  });
  assert.equal(planStretch.fitSpeed, 0.85, "very short TTS should clamp stretch to >= 0.85x");

  const planMildStretch = renderService.computeDialogueCueMixPlan({
    startMs: 1000,
    endMs: 4000,
    nextStartMs: 4500,
    sceneDurationMs: 15000,
    storedDurationMs: 2700,
  });
  assert.ok(Math.abs(planMildStretch.fitSpeed - 0.9) < 0.001, `expected 0.9x, got ${planMildStretch.fitSpeed}`);

  // 2d: Within [0.92, 1.02] keeps 1.0x
  const planNeutral = renderService.computeDialogueCueMixPlan({
    startMs: 1000,
    endMs: 4000,
    nextStartMs: 4500,
    sceneDurationMs: 15000,
    storedDurationMs: 2850,
  });
  assert.equal(planNeutral.fitSpeed, 1);

  // 2e: Slot cap prevents bleeding into nextStartMs even if endMs is omitted
  const planSlotCap = renderService.computeDialogueCueMixPlan({
    startMs: 1000,
    nextStartMs: 3040,
    sceneDurationMs: 15000,
    storedDurationMs: 2500,
  });
  assert.equal(planSlotCap.maxDurationMs, 2000);
  assert.ok(Math.abs(planSlotCap.fitSpeed - 1.25) < 0.001, `expected 1.25x, got ${planSlotCap.fitSpeed}`);

  // 3. alignSegmentsToWhisperWords tests
  const syncMod = loadTs("app/lib/scene-video-srt-sync.ts", {
    "./auto-edit-media": { transcribeWavWithWhisper: async () => ({ kind: "whisper_words", words: [] }) },
    "./project-types": projectTypes,
  });

  // 3a: Multi-speaker Vietnamese alignment with diacritic tolerance & preservation of speaker/translations/audio
  const existingVi = [
    {
      id: "line-1",
      speakerCharacterId: "char-an",
      speakerName: "An",
      text: "Cậu đi đâu đấy?",
      startMs: 0,
      endMs: 2000,
      translations: { en: "Where are you going?" },
      translatedAudio: { en: { provider: "omnivoice", voiceId: "v1", localPath: "a.wav", textHash: "h1" } },
    },
    {
      id: "line-2",
      speakerCharacterId: "char-binh",
      speakerName: "Bình",
      text: "Tôi đi tìm mèo con.",
      startMs: 2500,
      endMs: 5000,
    },
  ];
  const whisperViWords = [
    { text: "Cau", startMs: 850, endMs: 1100 },
    { text: "di", startMs: 1120, endMs: 1350 },
    { text: "dau", startMs: 1380, endMs: 1620 },
    { text: "day?", startMs: 1650, endMs: 2100 },
    { text: "Toi", startMs: 4200, endMs: 4500 },
    { text: "di", startMs: 4520, endMs: 4700 },
    { text: "tim", startMs: 4720, endMs: 4980 },
    { text: "meo", startMs: 5000, endMs: 5300 },
    { text: "con.", startMs: 5320, endMs: 5800 },
  ];
  const alignedVi = syncMod.alignSegmentsToWhisperWords({
    existingSegments: existingVi,
    words: whisperViWords,
    durationMs: 10000,
  });
  assert.equal(alignedVi.matchedCount, 2);
  assert.equal(alignedVi.segments[0].speakerCharacterId, "char-an");
  assert.equal(alignedVi.segments[0].translations.en, "Where are you going?");
  assert.equal(alignedVi.segments[0].translatedAudio.en.voiceId, "v1");
  assert.equal(alignedVi.segments[0].startMs, 850);
  assert.equal(alignedVi.segments[0].endMs, 2100);
  assert.equal(alignedVi.segments[1].speakerCharacterId, "char-binh");
  assert.equal(alignedVi.segments[1].startMs, 4200);
  assert.equal(alignedVi.segments[1].endMs, 5800);
  assert.ok(alignedVi.srt.includes("00:00:00,850 --> 00:00:02,100"));

  // 3b: Clamping to durationMs & non-overlap enforcement when Whisper overflows
  const alignedClamp = syncMod.alignSegmentsToWhisperWords({
    existingSegments: [
      { id: "l1", text: "Hello world", startMs: 0, endMs: 2000 },
      { id: "l2", text: "Goodbye now", startMs: 2000, endMs: 4000 },
    ],
    words: [
      { text: "Hello", startMs: 1000, endMs: 1500 },
      { text: "world", startMs: 1550, endMs: 2200 },
      { text: "Goodbye", startMs: 2100, endMs: 3000 },
      { text: "now", startMs: 3050, endMs: 5500 },
    ],
    durationMs: 5000,
  });
  assert.ok(alignedClamp.segments[0].endMs <= alignedClamp.segments[1].startMs, "segments must not overlap");
  assert.ok(alignedClamp.segments[1].endMs <= 5000, "endMs must clamp to durationMs");

  // 3c: Empty existingSegments generates grouped SRT cues automatically
  const alignedEmpty = syncMod.alignSegmentsToWhisperWords({
    existingSegments: [],
    words: [
      { text: "One", startMs: 300, endMs: 600 },
      { text: "two.", startMs: 650, endMs: 1300 },
      { text: "Three", startMs: 2200, endMs: 2600 },
      { text: "four.", startMs: 2650, endMs: 3200 },
    ],
    durationMs: 5000,
  });
  assert.equal(alignedEmpty.segments.length, 2);
  assert.equal(alignedEmpty.segments[0].text, "One two.");
  assert.equal(alignedEmpty.segments[0].startMs, 300);
  assert.equal(alignedEmpty.segments[1].text, "Three four.");
  assert.equal(alignedEmpty.segments[1].startMs, 2200);

  // 3d: Paraphrased Seedance S001 regression: unmatched leading line anchored to speech start (1460ms),
  // tightly coupled prefix absorbed into line-2 (4820-8000ms), and trailing paraphrase absorbed into line-3 (10500-13040ms).
  const alignedParaphrased = syncMod.alignSegmentsToWhisperWords({
    existingSegments: [
      { id: "line-1", text: "Quiet, little guy. Grandma is climbing the stairs, and Mom says our apartment can’t keep you.", startMs: 500, endMs: 6100 },
      { id: "line-2", text: "I hear one very guilty paw tapping under that blanket.", startMs: 6100, endMs: 9600 },
      { id: "line-3", text: "Please don’t send him back into the rain. He has nowhere safe to sleep.", startMs: 9600, endMs: 14500 },
    ],
    words: [
      { text: "Shh.", startMs: 1460, endMs: 2160 },
      { text: "It's", startMs: 2800, endMs: 3020 },
      { text: "okay.", startMs: 3040, endMs: 3300 },
      { text: "Don't", startMs: 3660, endMs: 3900 },
      { text: "make", startMs: 3920, endMs: 4100 },
      { text: "a", startMs: 4120, endMs: 4180 },
      { text: "sound.", startMs: 4200, endMs: 4440 },
      { text: "I", startMs: 4820, endMs: 4950 },
      { text: "do", startMs: 4980, endMs: 5120 },
      { text: "believe", startMs: 5140, endMs: 5500 },
      { text: "I", startMs: 5540, endMs: 5700 },
      { text: "just", startMs: 5720, endMs: 6000 },
      { text: "heard", startMs: 6020, endMs: 6400 },
      { text: "a", startMs: 6420, endMs: 6500 },
      { text: "guilty", startMs: 6520, endMs: 7000 },
      { text: "little", startMs: 7020, endMs: 7400 },
      { text: "paw.", startMs: 7420, endMs: 8000 },
      { text: "Please.", startMs: 10500, endMs: 11140 },
      { text: "He's", startMs: 12040, endMs: 12300 },
      { text: "just", startMs: 12320, endMs: 12540 },
      { text: "a", startMs: 12560, endMs: 12650 },
      { text: "baby.", startMs: 12680, endMs: 13040 },
    ],
    durationMs: 15000,
  });
  assert.equal(alignedParaphrased.segments[0].startMs, 1460);
  assert.equal(alignedParaphrased.segments[0].endMs, 4440);
  assert.equal(alignedParaphrased.segments[1].startMs, 4820);
  assert.equal(alignedParaphrased.segments[1].endMs, 8000);
  assert.equal(alignedParaphrased.segments[2].startMs, 10500);
  assert.equal(alignedParaphrased.segments[2].endMs, 13040);

  // 4. faster-whisper helper & JSON schema compatibility with parseWhisperJsonWords
  const fasterWhisper = loadTs("app/lib/faster-whisper.ts", {
    "./data-directory": dataDirectory,
  });
  const expectedVenvPy = fasterWhisper.fasterWhisperVenvPythonPath("/tmp/storyai-data");
  assert.ok(expectedVenvPy.includes(path.join("tools", "faster-whisper")));
  assert.ok(fs.existsSync(fasterWhisper.fasterWhisperScriptPath()), "scripts/faster_whisper_transcribe.py must exist");

  // Standalone cwd fallback: resolve via DATA_DIR/.. even if process.cwd() is .next/standalone
  const standaloneDir = path.join(process.cwd(), ".next", "standalone");
  const prevCwd = process.cwd();
  if (fs.existsSync(standaloneDir)) {
    const repoDataDir = path.resolve(prevCwd, "data");
    const fwStandalone = loadTs("app/lib/faster-whisper.ts", {
      "./data-directory": { DATA_DIR: repoDataDir },
    });
    process.chdir(standaloneDir);
    try {
      const resolvedFromStandalone = fwStandalone.fasterWhisperScriptPath();
      assert.equal(resolvedFromStandalone, path.resolve(prevCwd, "scripts", "faster_whisper_transcribe.py"));
    } finally {
      process.chdir(prevCwd);
    }
  }

  const autoEdit = loadTs("app/lib/auto-edit.ts", {
    "./data-directory": dataDirectory,
    "./sfx-library": { SFX_CATALOG: [], findSfxById: () => undefined },
  });
  const autoEditMedia = loadTs("app/lib/auto-edit-media.ts", {
    "./auto-edit": autoEdit,
    "./video-remake-source": { classifyRemakeSource: () => ({}) },
    "./faster-whisper": fasterWhisper,
    sharp: {},
  });
  const parsedFasterJson = autoEditMedia.parseWhisperJsonWords({
    language: "vi",
    backend: "faster-whisper",
    segments: [
      {
        start: 0.45,
        end: 1.9,
        text: "Xin chào mọi người",
        words: [
          { word: "Xin", start: 0.45, end: 0.8, probability: 0.96 },
          { word: "chào", start: 0.82, end: 1.15, probability: 0.94 },
          { word: "mọi", start: 1.18, end: 1.5, probability: 0.95 },
          { word: "người", start: 1.52, end: 1.9, probability: 0.97 },
        ],
      },
    ],
  }, "clip-1");
  assert.equal(parsedFasterJson.kind, "whisper_words");
  assert.equal(parsedFasterJson.words.length, 4);
  assert.equal(parsedFasterJson.words[0].startMs, 450);
  assert.equal(parsedFasterJson.words[3].endMs, 1900);

  console.log("ai-drama-voice-sync tests passed");
})();
