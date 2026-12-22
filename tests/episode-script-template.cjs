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
const { AI_DRAMA_JSON_TEMPLATE, AI_DRAMA_SOURCE_SCRIPT_TEMPLATE, createEpisodeScriptTemplate } = load('app/lib/project-script-templates.ts');
assert(AI_DRAMA_SOURCE_SCRIPT_TEMPLATE.includes('explicit gender + distinct vocal timbre/pitch'));
const initial = JSON.parse(AI_DRAMA_JSON_TEMPLATE);
const episode = JSON.parse(createEpisodeScriptTemplate('a03', 81, 83, 640, { contentGenre: 'comedy', secondaryGenres: ['drama'], language: 'vi', imageStyle: 'Photorealistic' }));
assert.deepEqual(initial.prompt_guidance, episode.prompt_guidance, 'New-project JSON and episode modal must carry the same complete instructions');
assert.deepEqual(initial, JSON.parse(createEpisodeScriptTemplate('A01', 1, 1)), 'Both entry points must use the same instruction-only skeleton');
assert(!/paper boat|puddle|raindrop|thuyền giấy/i.test(JSON.stringify(initial)), 'No fixed sample story in new-project JSON');
assert(!/paper boat|puddle|raindrop|thuyền giấy/i.test(JSON.stringify(episode)), 'No fixed sample story in episode JSON');
assert(initial.scenes[0].video_prompt.includes('['));
assert(initial.scenes[0].video_prompt.includes('end on an earned turn'));
assert.equal(episode.chunk_id, 'A03');
assert.deepEqual(episode.scenes.map(s => s.id), ['S081', 'S082', 'S083']);
assert.equal(episode.scenes[0].start_sec, 640);
assert.equal(episode.project_context.contentGenre, 'comedy');
assert.equal(episode.project_context.language, 'vi');
assert(episode.project_context.genre_priority.includes('SCRIPT PRIORITY (COMEDY / FUNNY)'));
for (const template of [initial, episode]) {
  const guide = template.prompt_guidance;
  assert(guide.dialogue.includes('EACH continuous gap must be <=4s'));
  assert(guide.dialogue.includes('TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene'));
  assert(guide.dialogue.includes('do not impose a words-per-second cap or target word count'));
  assert(!guide.dialogue.includes('scene-level target is at most 3 words per second'));
  assert(guide.episode_locations.includes('never to meet a count'));
  assert(guide.episode_locations.includes('top-level location_bible'));
  assert(guide.episode_locations.includes('without auto-generating images on import'));
  assert(guide.natural_timing.includes('not equal divisions'));
  assert(guide.natural_timing.includes('do not randomize timestamps arbitrarily'));
  assert(guide.camera_precision.includes('one concrete target'));
  assert(guide.action_and_visibility.includes('visible in the chosen framing'));
  assert(guide.prop_continuity.includes('exact ending state'));
  assert(guide.prop_continuity.includes('explicit prop origin'));
  assert(guide.prop_continuity.includes('impermeable containers/apertures'));
  assert(guide.video_prompt.includes('twin fixed upright posts planted 1 m apart'));
  assert(guide.video_prompt.includes('lock corridor/obstacle-parting camera axis'));
  assert(guide.video_prompt.includes('physical shoreline/treeline/ridge/doorway boundary'));
  assert(guide.video_prompt.includes('Complete') || guide.video_prompt.includes('finishing the full obstacle landing'));
  assert(guide.character_voice_signatures.includes('explicit gender + distinct vocal timbre/pitch clause'));
  assert(guide.character_voice_signatures.includes('same-gender speakers'));
  assert(guide.sound_and_vfx.includes('never blanket-replace them with none'));
  assert(guide.reference_rules.includes('Character images bind face, apparent age'));
  assert(guide.reference_rules.includes('Location images bind layout'));
  assert(guide.prompt_budget.includes('below 5000'));
  for (const scene of template.scenes) {
    assert(!/\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?s/.test(scene.video_prompt), 'No fixed example beat ranges in copied scene instructions');
    assert(!scene.video_prompt.includes('hold its composition for the first 0.5'));
    assert.equal(scene.end_sec - scene.start_sec, scene.duration_sec);
  }
}
console.log('Passed: shared full guidance for new-project and episode JSON, variable natural timing, camera/action/prop/VFX/reference constraints, project context, IDs and timeline anchor.');

const { validateEpisode } = load('app/lib/episode-script-validation.ts');
let cursor = 0;
const flexible = {
  ...initial, chunk_summary: 'Flexible timing', continuity_state: {},
  scenes: Array.from({ length: 11 }, (_, i) => {
    const duration = i + 5;
    const start = cursor;
    cursor += duration;
    return {
      ...initial.scenes[0], id: 'S' + String(i + 1).padStart(3, '0'),
      start_sec: start, end_sec: cursor, duration_sec: duration, voiceover_target_sec: 0,
      dialogue_mode: 'visual_led', dialogue_segments: [], media_type: 'video', risk_flags: [],
    };
  }),
};
const imported = validateEpisode(flexible, true);
assert.ok(imported.episode, imported.message);
for (const duration of [4, 7.5, 16]) {
  const scene = { ...flexible.scenes[0], end_sec: duration, duration_sec: duration };
  assert.ok(validateEpisode({ ...flexible, scenes: [scene] }, true).message);
}
