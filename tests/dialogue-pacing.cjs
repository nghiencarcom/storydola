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
  const context = { exports, require: name => load(path.resolve(path.dirname(file), `${name}.ts`)) };
  vm.createContext(context);
  vm.runInContext(ts.transpile(fs.readFileSync(file, 'utf8'), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }), context);
  return exports;
}
const { validateDialoguePacing: check, validateDialogueBoundary: boundary } = load('app/lib/dialogue-pacing.ts');
const text = n => Array(n).fill('từ').join(' ');
const scene = (n, start, end) => ({dialogue_segments: [{text: text(n), start_sec: start, end_sec: end}]});
let result = check(scene(28, 2, 12), 15);
assert.equal(result.errors.length, 0);
assert.equal(result.silenceSec, 5);
assert.equal(result.warnings.length, 0);
result = check({dialogue_segments: [{text: 'untimed line', end_sec: 10}]}, 10);
assert.equal(result.silenceSec, 10, 'A cue without a start time must not establish speech coverage.');
assert(result.warnings.some(e => e.includes('thiếu start time')));
result = check({dialogue_segments: [{text: 'turn two', start_sec: 4, end_sec: 6}, {text: 'turn one', start_sec: 1, end_sec: 3}]}, 10);
assert(result.warnings.some(e => e.includes('không theo thứ tự thời gian')));
// Fast speech (high word density) does not create warnings; only sparse cue windows do.
result = check({dialogue_segments: [{text: text(30), start_sec: 0.5, end_sec: 2.5}, {text: text(12), start_sec: 3, end_sec: 9}]}, 10);
assert.equal(result.errors.length, 0);
assert.equal(result.warnings.length, 0);
// Continuous silence limit is 4s; total silence limit is 5s per 10s scene and 6.5s per 15s scene.
assert(check(scene(28, 0.5, 10.4), 15).errors.some(e => e.includes('liên tục')));
assert(check(scene(28, 3, 13), 15).errors.length === 0);
assert(check(scene(28, 4.01, 14.5), 15).errors.some(e => e.includes('liên tục')));
assert(check(scene(28, 4, 14.5), 15).errors.every(e => !e.includes('liên tục')));
assert(check(scene(20, 1, 8), 10).errors.length === 0);
assert(check(scene(20, 2, 7.9), 10).errors.length === 0, 'Total silence 4.1s is now allowed in a 10s scene (limit 5s).');
assert(check(scene(20, 2.5, 7), 10).errors.some(e => e.includes('tổng nghỉ')));
assert(check({dialogue_segments: [{text: text(14), start_sec: 2, end_sec: 6}, {text: text(14), start_sec: 8.1, end_sec: 12}]}, 15).errors.some(e => e.includes('tổng nghỉ')));
// Sparse dialogue (10 words per cue) must NOT be forced to stretch its cue windows: total-silence overrun becomes advice.
result = check({dialogue_segments: [{text: text(10), start_sec: 2, end_sec: 6}, {text: text(10), start_sec: 8.1, end_sec: 12}]}, 15);
assert.equal(result.errors.length, 0);
assert(result.warnings.some(e => e.includes('thoại thưa')), 'Sparse dialogue should get advice instead of a blocking error.');
// A real S013-like scene: 26 words in 15s with natural windows is acceptable without stretching.
result = check({dialogue_segments: [{text: text(4), start_sec: 0.6, end_sec: 2.0}, {text: text(6), start_sec: 3.5, end_sec: 5.8}, {text: text(13), start_sec: 8, end_sec: 12.3}]}, 15);
assert.equal(result.errors.length, 0);
assert(check({dialogue_segments: []}, 15).errors.length > 0);
for (const mode of ['visual_led', 'silent', 'intentional_silence']) assert.equal(check({dialogue_mode: mode, dialogue_segments: []}, 15).errors.length, 0);
// Overlapping coverage is counted once.
assert.equal(check({dialogue_segments: [{text: 'a', start_sec: 2, end_sec: 8}, {text: 'b', start_sec: 6, end_sec: 12}]}, 15).silenceSec, 5);
console.log('Passed: mandatory continuous/total silence boundaries, exemptions and merged coverage without word-rate targets.');

assert.equal(check(scene(20, 1.5, 7.8), 10).errors.length, 0);
assert(Math.abs(check(scene(20, 1.5, 7.8), 10).silenceSec - 3.7) < 0.001);
const timed = (start, a, b, mode = 'dialogue_led') => ({...scene(20, a, b), start_sec: start, end_sec: start + 10, dialogue_mode: mode});
assert.equal(boundary(timed(0, 0, 8), timed(10, 1, 10)).length, 0);
assert(boundary(timed(0, 0, 7.8), timed(10, 1.5, 10)).length > 0);
assert(boundary(timed(0, 0, 8), timed(11, 1, 10)).length > 0);
assert.equal(boundary(timed(0, 0, 7), timed(10, 3, 10, 'visual_led')).length, 0);
assert.equal(boundary(timed(0, 0, 7, 'silent'), timed(10, 3, 10)).length, 0);
console.log('Passed: 1.5–7.8s regression, 4s total/10s, inter-scene 3s boundaries and exemptions.');


// Soft timing warnings: head, tail, sparse windows, long closing line, cramped cues (warnings only, never errors).
const warns = (scn, d) => check(scn, d).warnings.join(' | ');
for (const d of [5, 10, 15]) {
  assert(warns(scene(10, 0, 3), d).includes('cue đầu bắt đầu'), `First cue at 0.0s should warn in a ${d}s scene.`);
  assert(warns(scene(10, 0.19, 3), d).includes('cue đầu bắt đầu'), 'First cue before 0.2s should warn.');
  assert(!warns(scene(10, 0.2, 3), d).includes('cue đầu bắt đầu'), 'First cue at 0.2s is fine.');
  assert(!warns(scene(10, 1.5, 4.5), d).includes('cue đầu bắt đầu'), 'A later first cue is fine.');
}
assert(warns(scene(10, 0.5, 4.8), 5).includes('cue cuối kết thúc sát hết cảnh'), 'A tail under 0.5s should warn.');
assert(!warns(scene(10, 0.5, 4.5), 5).includes('cue cuối kết thúc sát'), 'A 0.5s tail is enough.');
assert(warns(scene(20, 0.5, 9.6), 10).includes('cue cuối kết thúc sát'), 'A tail under 0.5s should warn in a 10s scene.');
assert(!warns(scene(20, 0.5, 9.5), 10).includes('cue cuối kết thúc sát'), 'A 0.5s tail is enough in a 10s scene.');
assert(warns(scene(30, 0.5, 14.6), 15).includes('cue cuối kết thúc sát'), 'A tail under 0.5s should warn in a 15s scene.');
assert(!warns(scene(30, 0.5, 14.5), 15).includes('cue cuối kết thúc sát'), 'A 0.5s tail is enough in a 15s scene.');
assert(warns({dialogue_segments: [{text: text(8), start_sec: 0.5, end_sec: 3.5}, {text: text(14), start_sec: 5, end_sec: 9}]}, 10).includes('câu cuối dài'), 'A long closing line after other turns should warn.');
assert(!warns(scene(20, 0.5, 8.5), 10).includes('câu cuối dài'), 'A single cue is not a closing line.');
assert(warns(scene(13, 0.5, 6.7), 10).includes('~2.1 từ/giây') === false && warns(scene(10, 0.5, 6.7), 10).includes('từ/giây'), 'Cue window of 6.2s for 10 words is too sparse.');
assert(!warns(scene(14, 0.5, 6.5), 10).includes('từ/giây'), '14 words in 6s is fine.');
assert(warns({dialogue_segments: [{text: text(5), start_sec: 0.5, end_sec: 2.5}, {text: text(5), start_sec: 2.6, end_sec: 5}]}, 10).includes('cách nhau chỉ'), 'Cues closer than 0.2s should warn.');
assert.equal(check(scene(10, 0, 3), 5).errors.length, 0, 'Soft warnings never become errors.');
console.log('Passed: relaxed silence limits (4s continuous, 5s/6.5s total) and soft head (>=0.2s)/tail/density/closing-line warnings.');
