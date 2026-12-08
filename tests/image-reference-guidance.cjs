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

const {
  PROFILE_REFERENCE_ASPECT_RATIO,
  buildLocationRenderGuidance,
  characterReferencePrompt,
  classifyCharacterReferenceKind,
  locationReferencePrompt,
  stripManagedCharacterBlock,
} = load('app/lib/ai-drama-reference-prompts.ts');
const {sanitizeDramaVisualPrompt, rewriteKineticActionPromptSafely} = load('app/lib/visual-prompt-safety.ts');
const {AI_DRAMA_JSON_TEMPLATE} = load('app/lib/project-script-templates.ts');
assert.equal(PROFILE_REFERENCE_ASPECT_RATIO, '16:9', 'Character contact sheet default aspect ratio must be 16:9');
const character = characterReferencePrompt('Mai', 'Mai, Vietnamese woman in her early 30s, blue blouse, black shoes.');
assert.equal(characterReferencePrompt('Mai', character), character, 'Managed instructions must not accumulate');
assert(character.includes('CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.'));
assert(character.includes('plain light-gray paper studio backdrop'));
assert(character.includes('LEFT: front head-and-shoulders portrait.'));
assert(character.includes('CENTER: waist-up three-quarter portrait.'));
assert(character.includes('RIGHT: full-body front photograph, including both hands and both feet, with the entire footwear visible.'));
assert(character.includes('Unretouched photographic realism. Soft window-like side light with weaker ambient fill.'));
assert(character.includes('CGI, 3D rendering, mannequin appearance, waxy or porcelain skin'));
assert(character.includes('OUTPUT FRAME: Render the complete contact sheet in exactly 16:9.'));
const sanitizedCharacter = sanitizeDramaVisualPrompt(character);
assert(!sanitizedCharacter.includes('warm personal'), 'Managed sheet block must not trigger intimate -> warm personal rewrite');
assert(!sanitizedCharacter.includes('character styling'), 'Managed sheet block must not trigger bare age -> character styling rewrite');

const stylizedCharacter = characterReferencePrompt('Mai', 'Mai, young woman in a blue coat.', undefined, { imageStyle: '2D anime' });
assert.equal(characterReferencePrompt('Mai', stylizedCharacter, undefined, { imageStyle: '2D anime' }), stylizedCharacter, 'Stylized character sheet must be idempotent');
assert(stylizedCharacter.includes('RENDERING & LIGHTING:'), 'Non-photoreal style must use RENDERING & LIGHTING block');
assert(!stylizedCharacter.includes('Unretouched photographic realism'), 'Non-photoreal style must not inject photographic realism');
assert(!stylizedCharacter.includes('CGI, 3D rendering'), 'Non-photoreal style must not forbid CGI/3D');

const legacyCharacter = `Mai, Vietnamese woman in her early 30s.\n\nCHARACTER REFERENCE SHEET — REQUIRED THREE CAMERA VIEWS.\nCreate one clean reference sheet on a plain white or neutral background...\nOUTPUT FRAME: Render the complete reference image in exactly 1:1.`;
assert.equal(stripManagedCharacterBlock(legacyCharacter), 'Mai, Vietnamese woman in her early 30s.', 'Legacy character sheet block must be stripped cleanly');
assert(characterReferencePrompt('Mai', legacyCharacter).includes('CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.'));
assert(!characterReferencePrompt('Mai', legacyCharacter).includes('CHARACTER REFERENCE SHEET — REQUIRED THREE CAMERA VIEWS.'));

const manualCastingSheet = `Create a photographic casting contact sheet of ONE original fictional Vietnamese ADULT woman, 32 years old.\n\nLAYOUT:\nOne landscape image with three separate photographs, arranged from left to right:\nLEFT: front head-and-shoulders portrait.\nCENTER: waist-up three-quarter portrait.\nRIGHT: full-body front photograph, including both hands and both feet.\n\nFACE:\nOval face, warm skin tone.`;
const normalizedManual = characterReferencePrompt('Lan', manualCastingSheet);
assert(!normalizedManual.includes('CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.'), 'Explicit manual 3-view casting sheet must not duplicate managed LAYOUT block');
assert(normalizedManual.includes('OUTPUT FRAME: Render the complete contact sheet in exactly 16:9.'));
assert.equal(characterReferencePrompt('Lan', normalizedManual), normalizedManual, 'Manual casting sheet normalization must be idempotent');

assert.equal(
  classifyCharacterReferenceKind('ONE original fictional Vietnamese ADULT wearing cat-eye glasses and a dragon-embroidered silk ao dai.'),
  'human',
  'Adult human wearing animal-motif accessories/prints must classify as human',
);
const sciFiCreatureWithHumanGenreNotes = characterReferencePrompt(
  'Raptor',
  'STORY GENRES: Science-fiction storytelling grounded in human choices shaped by that world.\n\nFeathered velociraptor dinosaur, emerald scales.',
  undefined,
  { imageStyle: 'Photorealistic', kind: 'natural_creature' },
);
assert(sciFiCreatureWithHumanGenreNotes.includes('same creature/animal subject in all three views'), 'Explicit kind override must prevent styleNotes human keywords from misclassifying creatures');

const creature = characterReferencePrompt('Thiết Giáp', 'Photorealistic 3D creature design of a massive horned triceratops dinosaur, mossy slate-green armored hide, natural animal anatomy without human clothes.');
assert.equal(characterReferencePrompt('Thiết Giáp', creature), creature, 'Creature reference instructions must be idempotent');
assert(creature.includes('plain light-gray paper studio backdrop'));
assert(creature.includes('same creature/animal subject in all three views'));
assert(creature.includes('Do NOT anthropomorphize into a human or add human clothing'));
assert(!creature.includes('garment construction, seam lines'));
for (const [breedName, breedPrompt] of [
  ['Xám Phệ', 'Photorealistic full-body portrait of a stocky slate-grey English Bulldog standing naturally on four paws, natural canine anatomy without clothes, plain clean white studio background.'],
  ['Hổ Đen', 'Photorealistic full-body portrait of a large muscular black-and-tan Rottweiler standing naturally on four paws, natural canine anatomy without clothes, plain clean white studio background.'],
  ['Ánh Kim', 'Photorealistic full-body portrait of a sturdy Golden Retriever standing naturally on four paws, natural canine anatomy without clothes, plain clean white studio background.'],
  ['Thiết Tượng Mamut', 'Photorealistic full-body creature design of a towering prehistoric woolly mammoth, natural proboscidean anatomy without harness or clothes, plain clean white studio background.'],
]) {
  const ref = characterReferencePrompt(breedName, breedPrompt);
  assert(ref.includes('same creature/animal subject in all three views'), `${breedName} must use creature/animal sheet template`);
  assert(!ref.includes('garment construction, seam lines'), `${breedName} must NOT use human casting sheet template`);
}
const location = locationReferencePrompt('Shop', 'Shop. Door on north wall, window on east wall. Physical label OPEN on the counter.');
assert(!location.includes('LOCATION REFERENCE SHEET — REQUIRED FOUR CAMERA DIRECTIONS'), 'Location prompt must not append mandatory 4-direction sheet');
assert(!location.includes('upper-left NORTH, upper-right EAST, lower-left SOUTH, lower-right WEST'), 'Location prompt must not force 2x2 cardinal grid');
assert(location.includes('Door on north wall'));
assert(location.includes('Physical label OPEN on the counter.'));
assert.equal(locationReferencePrompt('Shop', location), location);
const legacyLocation = `Sunbaked amber desert dunes, golden midday sun.\n\nLOCATION REFERENCE SHEET — REQUIRED FOUR CAMERA DIRECTIONS.\nCreate one environment reference sheet as a clean 2×2 grid...\nOUTPUT FRAME: Render the complete reference image in exactly 1:1.`;
assert.equal(
  locationReferencePrompt('Sunbaked Amber Dunes', legacyLocation),
  'Sunbaked amber desert dunes, golden midday sun.',
  'Legacy saved 4-direction managed block must be stripped automatically',
);
assert.equal(
  locationReferencePrompt('Shop', 'Single wide establishing shot of the wooden tea shop, no grid or panels.'),
  'Single wide establishing shot of the wooden tea shop, no grid or panels.',
  'User framing preferences in location prompts must be preserved verbatim',
);
assert.equal(locationReferencePrompt('Shop', 'x'.repeat(15000)).length, 15000);
assert.throws(() => locationReferencePrompt('Shop', 'x'.repeat(20001)), /REFERENCE_PROMPT_TOO_LONG/);
const photorealDramaGuidance = buildLocationRenderGuidance({
  basePrompt: 'Modest home dining corner in evening with three chairs around a small table.',
  aspectRatio: '16:9',
  imageStyle: 'Photorealistic',
  contentGenre: 'drama',
});
assert(photorealDramaGuidance.includes('Create ONE realistic camera photograph, landscape 16:9, empty of people, characters, animals, or creatures.'));
assert(photorealDramaGuidance.includes('DRAMA / DIALOGUE STAGING:'));
assert(photorealDramaGuidance.includes('Real material texture and natural light variation; no artificial plastic CGI look.'));
assert(photorealDramaGuidance.includes('open unobstructed foreground for cameras'));
assert(photorealDramaGuidance.includes('no unrequested clutter, extra furniture, collage, split-screen, grid, panels'));
assert(photorealDramaGuidance.includes('Do not use a neutral studio background or turn the room into an isolated miniature'));

const stylized3dGuidance = buildLocationRenderGuidance({
  basePrompt: 'Sunbaked golden-orange desert dunes with wind-rippled ridges.',
  aspectRatio: '9:16',
  imageStyle: 'Stylized 3D',
  contentGenre: 'animal-adventure',
});
assert(stylized3dGuidance.includes('Create ONE single finished full-frame environment image, vertical 9:16, empty of people, characters, animals, or creatures.'));
assert(stylized3dGuidance.includes('ACTION / ADVENTURE STAGING:'));
assert(!stylized3dGuidance.includes('realistic camera photograph'), 'Stylized 3D must not force realistic camera photograph');
assert(!stylized3dGuidance.includes('no artificial plastic CGI look'), 'Stylized 3D must not include anti-CGI wording');

const comedyLocationGuidance = buildLocationRenderGuidance({
  basePrompt: 'Small backyard workshop with a spring-loaded wooden crate on the right.',
  aspectRatio: '16:9',
  imageStyle: 'Family 3D animation',
  contentGenre: 'comedy',
});
assert(comedyLocationGuidance.includes('COMEDY STAGING:'));
assert(comedyLocationGuidance.includes('instant-read comedic stage'));

const photorealFantasyGuidance = buildLocationRenderGuidance({
  basePrompt: 'Ancient waterfall stone colosseum.',
  aspectRatio: '16:9',
  imageStyle: 'Photorealistic',
  contentGenre: 'fantasy',
});
assert(photorealFantasyGuidance.includes('Create ONE single photorealistic full-frame environment image, landscape 16:9'));
assert(!photorealFantasyGuidance.includes('no artificial plastic CGI look'), 'Photorealistic fantasy/CGI worlds must not forbid CGI');

const userMultiViewGuidance = buildLocationRenderGuidance({
  basePrompt: 'Create a 2x2 grid showing four angles of the library archive.',
  aspectRatio: '1:1',
  imageStyle: '2D anime',
  contentGenre: 'mystery-thriller',
});
assert(userMultiViewGuidance.includes('Render the requested location reference composition in square 1:1'));
assert(!userMultiViewGuidance.includes('grid, panels'), 'Explicit user multi-view prompt must not be contradicted');
const longBase = 'Original stable appearance. ' + 'Detailed canonical costume. '.repeat(100) + 'Unique silver ring on left hand.';
assert(characterReferencePrompt('Mai', longBase).includes('Unique silver ring on left hand.'), 'Never silently truncate a canonical detail');
const longCharPrompt = characterReferencePrompt('Mai', 'x'.repeat(15000));
assert(longCharPrompt.includes('x'.repeat(15000)) && longCharPrompt.length > 15000 && longCharPrompt.length <= 20000);
assert.throws(() => characterReferencePrompt('Mai', 'x'.repeat(20001)), /REFERENCE_PROMPT_TOO_LONG/);
assert.equal(sanitizeDramaVisualPrompt('No blood, gore. Hit the button.'), 'No blood, gore. Hit the button.');
assert.equal(
  sanitizeDramaVisualPrompt('Tail hits the wet stone pillar; a violent shockwave ripples across the pool.'),
  'Tail hits the wet stone pillar; a violent shockwave ripples across the pool.',
);
assert(!sanitizeDramaVisualPrompt('A violent attack.').includes('violent attack'));
const rewrittenKinetic = rewriteKineticActionPromptSafely('Hổ Vương counterattacks and punches Thiết Giáp violently.');
assert(!rewrittenKinetic.includes('tense non-contact confrontation'));
assert.equal(sanitizeDramaVisualPrompt(rewrittenKinetic), rewrittenKinetic);
const guide = JSON.parse(AI_DRAMA_JSON_TEMPLATE).prompt_guidance;
assert(guide.visual_variety.includes('do not stage every event in the initial room'));
assert(guide.visual_variety.includes('never relabel an existing room'));
assert(guide.visual_variety.includes('do not randomize camera angles'));
const provider = fs.readFileSync('app/lib/media-provider.ts', 'utf8');
assert(provider.includes('buildLocationRenderGuidance('));
assert(provider.includes('SCENE_IMAGE_PROMPT_TOO_LONG'));
assert(provider.includes('Diegetic text on a required prop'));
const store = fs.readFileSync('app/lib/scene-store.ts', 'utf8');
assert(store.includes('previous.chunkId !== scene.chunkId'));
const remakeWorker = fs.readFileSync('app/lib/video-remake-worker.ts', 'utf8');
assert(remakeWorker.includes('Casting Contact Sheet ngang 16:9'), 'Video Remake worker must guide characters toward the 16:9 Casting Contact Sheet');
assert(remakeWorker.includes('SUBJECT/FACE/HAIR/FIGURE/OUTFIT/GARMENT DETAILS/POSTURE/CHARACTER EXCLUDE'), 'Video Remake worker must include structured character prompt sections');
assert(!remakeWorker.includes('plain clean white studio background'), 'Video Remake worker must not instruct conflicting white studio background');
console.log('Passed: reference idempotence, floor-plan views, no detail truncation, safe exclusions, variety guidance and prompt integration.');
