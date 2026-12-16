const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const context = {
    exports,
    Intl,
    require: name => load(path.resolve(path.dirname(file), `${name}.ts`)),
  };
  vm.createContext(context);
  vm.runInContext(
    ts.transpile(fs.readFileSync(file, 'utf8'), {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    }),
    context,
  );
  return exports;
}

const {
  LANGUAGE_MAX_ALOUD_RATES,
  normalizeSpeechLanguage,
  getLanguageMaxAloudRate,
  countSpokenUnits,
  evaluateDialogueSpeechRate,
} = load('app/lib/speech-rate.ts');

// Vietnamese screenshot cues
const cue1 = evaluateDialogueSpeechRate(
  'Hai hôm nay đầu tao cứ lâng lâng mãi vì cái giấc mơ hôm bữa.',
  3.9,
  'vi',
);
assert.equal(cue1.code, 'vi');
assert.equal(cue1.units, 15);
assert.equal(cue1.maxRate, 3.8);
assert.equal(cue1.unitLabel, 'chữ');
assert(Math.abs(cue1.rate - 15 / 3.9) < 1e-6);
assert.equal(cue1.isOverLimit, true);

const cue2 = evaluateDialogueSpeechRate(
  'Mơ gặm đùi gà hay giò heo hả? Kể lẹ coi!',
  3.0,
  'vi',
);
assert.equal(cue2.units, 11);
assert(Math.abs(cue2.rate - 11 / 3.0) < 1e-6);
assert.equal(cue2.isOverLimit, false);

const cue3 = evaluateDialogueSpeechRate(
  'Haizz... Đâu có. Tao mơ thấy một nàng thơ, tên là Ánh Nguyệt.',
  5.2,
  'vi',
);
assert.equal(cue3.units, 13);
assert.equal(cue3.isOverLimit, false);

// English (en-GB, en-US)
assert.equal(normalizeSpeechLanguage('en-GB'), 'en');
assert.equal(normalizeSpeechLanguage('en_US'), 'en');
assert.equal(normalizeSpeechLanguage('Tiếng Việt'), 'vi');

const enAtLimit = evaluateDialogueSpeechRate(
  'One two three four five six seven eight nine ten eleven twelve thirteen fourteen',
  4.0,
  'en-GB',
);
assert.equal(enAtLimit.code, 'en');
assert.equal(enAtLimit.units, 14);
assert.equal(enAtLimit.rate, 3.5);
assert.equal(enAtLimit.maxRate, 3.5);
assert.equal(enAtLimit.isOverLimit, false);

const enOver = evaluateDialogueSpeechRate(
  'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen',
  4.0,
  'en-GB',
);
assert.equal(enOver.units, 15);
assert.equal(enOver.rate, 3.75);
assert.equal(enOver.isOverLimit, true);

const enUnder = evaluateDialogueSpeechRate(
  "My head's been in the clouds for two days because of that dream.",
  3.9,
  'en-US',
);
assert.equal(enUnder.units, 13);
assert.equal(enUnder.isOverLimit, false);

// Chinese, Japanese, Korean, Thai, German
const zhEval = evaluateDialogueSpeechRate('今天天气真的很好我们走吧', 2.0, 'zh-CN');
assert.equal(zhEval.code, 'zh');
assert.equal(zhEval.units, 12);
assert.equal(zhEval.maxRate, 4.5);
assert.equal(zhEval.unitLabel, 'chữ');
assert.equal(zhEval.isOverLimit, true);

const zhOk = evaluateDialogueSpeechRate('今天天气很好', 2.0, 'zh');
assert.equal(zhOk.units, 6);
assert.equal(zhOk.isOverLimit, false);

const jaEval = evaluateDialogueSpeechRate('今日は本当にいい天気ですね', 2.5, 'ja');
assert.equal(jaEval.code, 'ja');
assert.equal(jaEval.units, 13);
assert.equal(jaEval.maxRate, 4.5);
assert.equal(jaEval.unitLabel, 'ký tự');
assert.equal(jaEval.isOverLimit, true);

const koEval = evaluateDialogueSpeechRate('오늘 날씨가 정말 좋네요', 2.0, 'ko');
assert.equal(koEval.code, 'ko');
assert.equal(koEval.units, 10);
assert.equal(koEval.maxRate, 4.5);
assert.equal(koEval.unitLabel, 'âm tiết');
assert.equal(koEval.isOverLimit, true);

const thWords = countSpokenUnits('วันนี้อากาศดีมากเลยนะ', 'th');
assert(thWords >= 4, `Expected Thai word segmentation count >= 4, got ${thWords}`);
const thEval = evaluateDialogueSpeechRate('วันนี้อากาศดีมากเลยนะไปเดินเล่นกันไหม', 2.0, 'th');
assert.equal(thEval.code, 'th');
assert.equal(thEval.maxRate, 3.5);
assert.equal(thEval.isOverLimit, true);

const deEval = evaluateDialogueSpeechRate('Das ist wirklich eine sehr gute Idee', 2.5, 'de');
assert.equal(deEval.code, 'de');
assert.equal(deEval.units, 7);
assert.equal(deEval.maxRate, 2.6);
assert.equal(deEval.isOverLimit, true);

const deOk = evaluateDialogueSpeechRate('Das ist eine gute Idee', 2.5, 'de');
assert.equal(deOk.units, 5);
assert.equal(deOk.isOverLimit, false);

// Empty text / zero duration
assert.equal(evaluateDialogueSpeechRate('   ', 3.0, 'vi').isOverLimit, false);
assert.equal(evaluateDialogueSpeechRate('', 0, 'vi').isOverLimit, false);
assert.equal(evaluateDialogueSpeechRate('Xin chào bạn', 0, 'vi').isOverLimit, false);
assert.equal(evaluateDialogueSpeechRate('Xin chào bạn', -1, 'vi').rate, 0);

// All 16 base languages present
for (const code of ['vi', 'en', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'id', 'hi', 'ar', 'th', 'it', 'ru', 'tr']) {
  assert(LANGUAGE_MAX_ALOUD_RATES[code], `Missing rate config for ${code}`);
  assert.equal(getLanguageMaxAloudRate(code).code, code);
}

console.log('Passed: per-language max aloud speech rate unit counts, thresholds, and warning checks.');
