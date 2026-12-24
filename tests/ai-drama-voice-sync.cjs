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
    "./data-directory": dataDirectory,
    "./project-types": projectTypes,
    "./wav-duration": wavDuration,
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

  // Standalone & arbitrary cwd fallback: resolves existing script or falls back via DATA_DIR/..
  const standaloneDir = path.join(process.cwd(), ".next", "standalone");
  const prevCwd = process.cwd();
  const repoDataDir = path.resolve(prevCwd, "data");
  const fwStandalone = loadTs("app/lib/faster-whisper.ts", {
    "./data-directory": { DATA_DIR: repoDataDir },
  });
  if (fs.existsSync(standaloneDir)) {
    process.chdir(standaloneDir);
    try {
      const resolvedFromStandalone = fwStandalone.fasterWhisperScriptPath();
      assert.ok(fs.existsSync(resolvedFromStandalone));
      assert.ok(resolvedFromStandalone.endsWith(path.join("scripts", "faster_whisper_transcribe.py")));
    } finally {
      process.chdir(prevCwd);
    }
  }
  process.chdir(os.tmpdir());
  try {
    const resolvedFromTmp = fwStandalone.fasterWhisperScriptPath();
    assert.equal(resolvedFromTmp, path.resolve(prevCwd, "scripts", "faster_whisper_transcribe.py"));
  } finally {
    process.chdir(prevCwd);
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

  // 5. PCM onset snap refinement (removing Silero-VAD pre-padding drift)
  const prePaddedWav = makePcm16Wav({ sampleRate: 16000, leadSilenceMs: 360, speechMs: 1200, tailSilenceMs: 200 });
  const snappedOnset = wavDuration.findFirstActiveSpeechMsInRange(prePaddedWav, 0, 1760);
  assert.ok(snappedOnset && snappedOnset >= 325 && snappedOnset <= 355, `expected onset ~335ms, got ${snappedOnset}`);
  // When speech is already active at startMs, should return undefined
  assert.equal(wavDuration.findFirstActiveSpeechMsInRange(prePaddedWav, 400, 1760), undefined);

  const refinedSegments = syncMod.refineSegmentOnsetsFromWavBuffer(
    [{ id: "line-1", text: "Test", startMs: 0, endMs: 1760 }],
    prePaddedWav,
    2000,
  );
  assert.ok(refinedSegments[0].startMs >= 325 && refinedSegments[0].startMs <= 355);

  // 5b. Decay tail + trailing silence onset/offset snapping
  const wavWithSegs = (sampleRate, totalMs, intervals) => {
    const buf = makePcm16Wav({ sampleRate, speechMs: totalMs, amplitude: 0 });
    for (const [sMs, eMs] of intervals) {
      const sF = Math.round((sMs * sampleRate) / 1000);
      const eF = Math.round((eMs * sampleRate) / 1000);
      for (let f = sF; f < eF; f += 1) {
        const sample = Math.round(8000 * Math.sin((2 * Math.PI * 440 * f) / sampleRate));
        buf.writeInt16LE(sample, 44 + f * 2);
      }
    }
    return buf;
  };
  // Previous word decay tail [0..35ms], click [120..135ms], real speech [420..1250ms], trailing silence to 1700ms
  const decayAndTailWav = wavWithSegs(16000, 1700, [[0, 35], [120, 135], [420, 1250]]);
  const snappedAfterDecay = wavDuration.findFirstActiveSpeechMsInRange(decayAndTailWav, 0, 1700);
  assert.ok(snappedAfterDecay && snappedAfterDecay >= 385 && snappedAfterDecay <= 415, `expected onset ~395ms after decay+click, got ${snappedAfterDecay}`);
  const snappedOffset = wavDuration.findLastActiveSpeechMsInRange(decayAndTailWav, 395, 1700);
  assert.ok(snappedOffset && snappedOffset >= 1275 && snappedOffset <= 1320, `expected offset ~1290ms, got ${snappedOffset}`);

  // 5c. Stutter / repeated phrase alignment locks to contiguous pre-pause occurrence
  const alignedStutter = syncMod.alignSegmentsToWhisperWords({
    existingSegments: [
      { id: "c1", text: "cầm điện thoại rung lắc,", startMs: 0, endMs: 2500 },
      { id: "c2", text: "còn vác máy ảnh cơ thì lại quá nặng nề.", startMs: 2500, endMs: 5800 },
      { id: "c3", text: "Nhưng cầm máy nhỏ xíu này rất êm.", startMs: 6000, endMs: 10000 },
    ],
    words: [
      { text: "cầm", startMs: 200, endMs: 500 },
      { text: "điện", startMs: 500, endMs: 800 },
      { text: "thoại", startMs: 800, endMs: 1100 },
      { text: "rung", startMs: 1100, endMs: 1400 },
      { text: "lắc", startMs: 1400, endMs: 1800 },
      { text: "còn", startMs: 1850, endMs: 2100 },
      { text: "vác", startMs: 2100, endMs: 2400 },
      { text: "máy", startMs: 2400, endMs: 2700 },
      { text: "ảnh", startMs: 2700, endMs: 3000 },
      { text: "cơ", startMs: 3000, endMs: 3300 },
      { text: "thì", startMs: 3300, endMs: 3600 },
      { text: "lại", startMs: 3600, endMs: 3900 },
      { text: "quá", startMs: 3900, endMs: 4200 },
      { text: "nặng", startMs: 4200, endMs: 4500 },
      { text: "nề", startMs: 4500, endMs: 4850 },
      { text: "thì", startMs: 5400, endMs: 5700 },
      { text: "lại", startMs: 5700, endMs: 6000 },
      { text: "quá", startMs: 6000, endMs: 6300 },
      { text: "nặng", startMs: 6300, endMs: 6600 },
      { text: "nề", startMs: 6600, endMs: 6900 },
      { text: "nhưng", startMs: 7500, endMs: 7800 },
      { text: "cầm", startMs: 7800, endMs: 8100 },
      { text: "máy", startMs: 8100, endMs: 8400 },
      { text: "nhỏ", startMs: 8400, endMs: 8700 },
      { text: "xíu", startMs: 8700, endMs: 9000 },
      { text: "này", startMs: 9000, endMs: 9300 },
      { text: "rất", startMs: 9300, endMs: 9600 },
      { text: "êm", startMs: 9600, endMs: 9900 },
    ],
    durationMs: 11000,
  });
  assert.equal(alignedStutter.segments[1].startMs, 1850);
  assert.equal(alignedStutter.segments[1].endMs, 4850);
  assert.equal(alignedStutter.segments[2].startMs, 7500);

  // 6. sales-video voice sync helpers
  const salesStorage = loadTs("app/lib/sales-video-storage.ts", { "./data-directory": dataDirectory });
  assert.ok(salesStorage.salesVideoOriginalAudioPath("u1", "p1").endsWith("original-audio.wav"));

  const salesVoice = loadTs("app/lib/sales-video-voice.ts", {
    "./omnivoice-tts-server": { synthesizeOmniVoice: async () => {}, synthesizeOmniVoiceFromSrt: async () => "" },
    "./project-types": projectTypes,
    "./render-service": renderService,
    "./sales-video-storage": salesStorage,
    "./scene-video-srt-sync": {
      syncDialogueSegmentsFromSceneVideo: async ({ existingSegments }) => ({
        segments: existingSegments.map((s, i) => ({
          ...s,
          startMs: i === 0 ? 100 : 8600,
          endMs: i === 0 ? 7300 : 13700,
        })),
        matchedCount: existingSegments.length,
        srt: "",
        backend: "faster-whisper",
      }),
    },
    "./wav-duration": wavDuration,
  });
  assert.equal(salesVoice.normalizeSalesVideoLanguageCode("Tiếng Việt"), "vi");
  assert.equal(salesVoice.normalizeSalesVideoLanguageCode("English"), "en");
  assert.equal(salesVoice.normalizeSalesVideoLanguageCode("Tiếng Nhật"), "ja");

  assert.deepEqual(
    salesVoice.splitSalesCueTextIntoClauses("Người giới thiệu: Lưu ý, máy không kháng nước sẵn, nên nhớ dùng ốp nha."),
    ["Người giới thiệu: Lưu ý, máy không kháng nước sẵn,", "nên nhớ dùng ốp nha."],
  );
  assert.deepEqual(
    salesVoice.splitSalesCueTextIntoClauses("Thật ra, chiếc máy nhỏ xíu này rất êm."),
    ["Thật ra, chiếc máy nhỏ xíu này rất êm."],
  );

  // Also test clause splitting + smart-merge keeping long pause separate while merging tiny gap
  const salesVoicePauseSplit = loadTs("app/lib/sales-video-voice.ts", {
    "./omnivoice-tts-server": { synthesizeOmniVoice: async () => {}, synthesizeOmniVoiceFromSrt: async () => "" },
    "./project-types": projectTypes,
    "./render-service": renderService,
    "./sales-video-storage": salesStorage,
    "./scene-video-srt-sync": {
      syncDialogueSegmentsFromSceneVideo: async ({ existingSegments }) => {
        const timings = [
          [245, 3880],
          [3950, 5900],
          [8075, 10180],
          [11200, 14020],
        ];
        return {
          segments: existingSegments.map((s, i) => ({
            ...s,
            startMs: timings[i]?.[0] ?? s.startMs,
            endMs: timings[i]?.[1] ?? s.endMs,
          })),
          matchedCount: existingSegments.length,
          srt: "",
          backend: "faster-whisper",
        };
      },
    },
    "./wav-duration": wavDuration,
  });
  const splitSampleSrt = [
    "1",
    "00:00:00,350 --> 00:00:08,000",
    "Đi du lịch muốn quay mượt mà, mà cầm điện thoại bị rung.",
    "",
    "2",
    "00:00:08,500 --> 00:00:14,500",
    "Nhưng từ lúc cầm chiếc máy nhỏ xíu này, mọi cảnh bước đi đều êm ru khó tin.",
  ].join("\n");
  const splitSynced = await salesVoicePauseSplit.syncSalesVideoSrtWithAudio({
    audioSourcePath: "/tmp/dummy.mp4",
    srt: splitSampleSrt,
    durationSec: 15,
    language: "Tiếng Việt",
  });
  // Cue 1 had 70ms gap + 12 words? Actually cue 1 clauses total span 5655ms >= 4500ms so kept split; Cue 2 has 1020ms pause so MUST stay split
  assert.ok(splitSynced.cues.some((c) => Math.abs(c.start - 11.2) < 0.01), "second clause after 1.02s pause must stay split");
  const parsedSplit = salesVoicePauseSplit.parseSalesVideoSrt(splitSynced.srt, 15);
  assert.equal(parsedSplit.length, splitSynced.cues.length);
  const splitSyncedPass2 = await salesVoicePauseSplit.syncSalesVideoSrtWithAudio({
    audioSourcePath: "/tmp/dummy.mp4",
    srt: splitSynced.srt,
    durationSec: 15,
    language: "Tiếng Việt",
  });
  assert.equal(splitSyncedPass2.srt, splitSynced.srt, "syncSalesVideoSrtWithAudio must be idempotent across runs");

  const sampleSrt = [
    "1",
    "00:00:00,350 --> 00:00:08,364",
    "Người trả lời: Đi du lịch muốn quay vlog mượt mà.",
    "",
    "2",
    "00:00:08,714 --> 00:00:14,650",
    "Nhưng từ lúc cầm chiếc máy nhỏ xíu này.",
  ].join("\n");
  const syncedSales = await salesVoice.syncSalesVideoSrtWithAudio({
    audioSourcePath: "/tmp/dummy.mp4",
    srt: sampleSrt,
    durationSec: 30,
    language: "Tiếng Việt",
  });
  assert.equal(syncedSales.synced, true);
  assert.equal(syncedSales.backend, "faster-whisper");
  assert.equal(syncedSales.cues[0].start, 0.1);
  assert.equal(syncedSales.cues[0].end, 7.3);
  assert.equal(syncedSales.cues[0].text, "Người trả lời: Đi du lịch muốn quay vlog mượt mà.");
  assert.ok(syncedSales.srt.includes("00:00:00,100 --> 00:00:07,300"));
  assert.ok(syncedSales.srt.includes("00:00:08,600 --> 00:00:13,700"));

  // 7. Dialogue addressee (who the speaker looks at) is parsed, matched to characters and kept through copies
  const dialogueSegmentsMod = loadTs("app/lib/dialogue-segments.ts");
  const castForAddressee = [{ id: "c1", name: "Mai Lan" }, { id: "c2", name: "Binh" }];
  const sample = "“Mơ gặm đùi gà hay giò heo hả? Kể lẹ coi!” Haizz... Đâu có.";
  const clean = "Mơ gặm đùi gà hay giò heo hả. Kể lẹ coi. Haizz. Đâu có.";
  const source = { dialogue_segments: [{ text: sample, translations: { en: "Wait… what?!", vi: "Ừ, 3,5 kg." } }] };
  const [spoken] = dialogueSegmentsMod.readDialogueSegments(source);
  assert.equal(spoken.text, clean);
  assert.equal(spoken.translations.en, "Wait. what.");
  assert.equal(spoken.translations.vi, "Ừ, 3,5 kg.");
  assert.equal(dialogueSegmentsMod.readDialogueSegments(source, [], { preserveDraft: true })[0].text, sample);
  assert.equal(dialogueSegmentsMod.readDialogueSegments({ voiceover: sample })[0].text, clean);
  assert.equal(dialogueSegmentsMod.normalizeDialogueText("?!…"), "");
  assert.equal(dialogueSegmentsMod.normalizeDialogueText(clean), clean);
  const parsedAddressee = dialogueSegmentsMod.readDialogueSegments({
    dialogue_segments: [
      { speaker_character: "Mai Lan", addressee_character: "Binh", text: "Hello", start_sec: 0, end_sec: 1 },
      { speaker_character: "Binh", addressee: "NONE", text: "Hi", start_sec: 1, end_sec: 2 },
      { speaker_character: "Binh", addresseeName: "Unknown Guy", text: "Bye", start_sec: 2, end_sec: 3 },
    ],
  }, castForAddressee);
  assert.equal(parsedAddressee[0].addresseeCharacterId, "c2");
  assert.equal(parsedAddressee[0].addresseeName, "Binh");
  assert.equal(parsedAddressee[1].addresseeCharacterId, undefined);
  assert.equal(parsedAddressee[1].addresseeName, undefined);
  assert.equal(parsedAddressee[2].addresseeName, "Unknown Guy");
  assert.equal({ ...parsedAddressee[0], startMs: 5 }.addresseeCharacterId, "c2", "addressee survives segment copies");

  // Addressee kinds: nobody / camera / group / off-screen or object / self-talk
  const kinds = dialogueSegmentsMod.readDialogueSegments({
    dialogue_segments: [
      { speaker_character: "Mai Lan", addressee_character: "NONE", text: "a", start_sec: 0, end_sec: 1 },
      { speaker_character: "Mai Lan", addressee_character: "Camera", text: "b", start_sec: 1, end_sec: 2 },
      { speaker_character: "Mai Lan", addressee_character: "Mọi người", text: "c", start_sec: 2, end_sec: 3 },
      { speaker_character: "Mai Lan", addressee_character: "Mẹ (điện thoại)", text: "d", start_sec: 3, end_sec: 4 },
      { speaker_character: "Mai Lan", addressee_character: "Mai Lan", text: "e", start_sec: 4, end_sec: 5 },
      { speaker_character: "Mai Lan", addressee_kind: "group", text: "f", start_sec: 5, end_sec: 6 },
      { speaker_character: "NARRATOR", addressee_character: "Binh", text: "g", start_sec: 6, end_sec: 7 },
    ],
  }, castForAddressee);
  assert.equal(kinds[0].addresseeKind, "none");
  assert.equal(kinds[1].addresseeKind, "camera");
  assert.equal(kinds[2].addresseeKind, "group");
  assert.equal(kinds[3].addresseeKind, "other");
  assert.equal(kinds[3].addresseeName, "Mẹ (điện thoại)");
  assert.equal(kinds[4].addresseeKind, "none", "speaking to himself must become no-listener");
  assert.equal(kinds[5].addresseeKind, "group");
  assert.equal(parsedAddressee[0].addresseeKind, "character");


  console.log("ai-drama-voice-sync tests passed");
})();
