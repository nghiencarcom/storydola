import { genreLocationStagingGuidance } from "./content-genres";
import type { PropCategory } from "./project-types";

export const PROFILE_REFERENCE_ASPECT_RATIO = "16:9";

export type CharacterReferenceKind = "human" | "natural_creature" | "dressed_creature" | "construct";

export type CharacterReferencePromptOptions = {
  imageStyle?: string;
  kind?: CharacterReferenceKind;
};

export type PropReferencePromptOptions = {
  imageStyle?: string;
  category?: PropCategory;
  scaleNote?: string;
};

function isPhotorealImageStyle(imageStyle?: string) {
  const style = imageStyle?.trim() || "";
  return !style || /^photorealistic$/i.test(style);
}

function referenceFrameInstruction(aspectRatio: string) {
  return `OUTPUT FRAME: Render the complete contact sheet in exactly ${aspectRatio}. This required reference frame overrides any different aspect ratio or orientation mentioned earlier. Fit every required view cleanly inside the frame without cropping.`;
}

export function stripManagedCharacterBlock(prompt: string) {
  return prompt
    .replace(/\n?\s*CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS[\s\S]*$/i, "")
    .replace(/\n?\s*CHARACTER REFERENCE SHEET — REQUIRED THREE CAMERA VIEWS[\s\S]*$/i, "")
    .replace(/\n?\s*OUTPUT FRAME:\s*Render the complete (?:reference image|contact sheet) in exactly [\s\S]*$/i, "")
    .trim();
}

export function stripManagedPropBlock(prompt: string) {
  return prompt
    .replace(/\n?\s*PROP REFERENCE CONTACT SHEET — REQUIRED THREE VIEWS[\s\S]*$/i, "")
    .replace(/\n?\s*OUTPUT FRAME:\s*Render the complete (?:reference image|contact sheet) in exactly [\s\S]*$/i, "")
    .trim();
}

function hasExplicitThreeViewCastingLayout(prompt: string) {
  return /\bLAYOUT\s*:/i.test(prompt)
    && /\bLEFT\s*:/i.test(prompt)
    && /\bCENTER\s*:/i.test(prompt)
    && /\bRIGHT\s*:/i.test(prompt);
}

export function classifyCharacterReferenceKind(prompt: string): CharacterReferenceKind {
  const cleaned = stripManagedCharacterBlock(prompt);
  if (!cleaned) return "human";

  const isConstruct = /\b(?:robot|robotic\s+(?:unit|chassis|hound|drone|guardian|sentinel)|mecha|mech\s+(?:suit|unit|warrior|frame)|automaton|clockwork\s+(?:automaton|construct|guardian)|battle\s+droid|droid|autonomous\s+drone|hover\s+drone|golem|stone\s+golem|iron\s+golem|crystal\s+golem|elemental\s+(?:construct|entity|guardian|golem)|mechanical\s+(?:construct|sentinel|unit|guardian)|synthetic\s+android\s+chassis|người\s+máy|cỗ\s+máy\s+tự\s+hành|khôi\s+lỗi)\b/iu.test(cleaned)
    && !/\b(?:human\s+(?:pilot|driver|boy|girl|woman|man)|person\s+wearing)\b/iu.test(cleaned);
  if (isConstruct) return "construct";

  const explicitHuman = /\b(?:human|person|adult|woman|man|girl|boy|lady|gentleman|teenager|elderly|grandmother|grandfather|mother|father|sister|brother|wife|husband|ceo|chef|courier|detective|officer|doctor|nurse|teacher|student|villager|emperor|empress|prince|princess|scholar|monk|warrior|knight|samurai|swordsman|swordswoman|cultivator|mage|sorcerer|witch|astronaut|người|phụ nữ|đàn ông|cô gái|chàng trai|bà cụ|ông cụ|thiếu nữ|thiếu niên)\b/iu.test(cleaned)
    && !/\b(?:without\s+(?:any\s+)?(?:human\s+)?(?:clothes|clothing)|no\s+(?:human\s+)?(?:clothes|clothing)|non-?human|natural\s+\w+\s+anatomy|standing\s+(?:naturally\s+)?on\s+four\s+paws|quadruped(?:al)?|anthropomorphic\s+(?:animal|dog|cat|fox|wolf|rabbit|bear|bird|creature|squirrel|mouse|frog|pig|tiger|lion|monkey|panda))\b/iu.test(cleaned);
  if (explicitHuman) return "human";

  const isCreatureSpecies = /\b(?:anthropomorphic|natural\s+\w+\s+anatomy|standing\s+(?:naturally\s+)?on\s+four\s+paws|on\s+all\s+fours|quadruped(?:al)?|bipedal\s+(?:creature|dinosaur|reptile|beast|monster|animal|dog|cat|fox|wolf|rabbit|bear|squirrel)|canine|feline|felid|equine|bovine|ursine|ceratopsian|proboscidean|theropod|sauropod|crustacean|dinosaur|t-?rex|tyrannosaurus|triceratops|spinosaurus|velociraptor|raptor|ankylosaurus|stegosaurus|brachiosaurus|allosaurus|pterosaur|mammoth|mastodon|smilodon|megalodon|mosasaurus|plesiosaur|kaiju|monster|beast|dragon|wyvern|griffin|phoenix|unicorn|qilin|kitsune|fenrir|hydra|kraken|chimera|werewolf|creature|tiger|lion|leopard|panther|jaguar|cheetah|sabertooth|gorilla|orangutan|gigantopithecus|ape|chimp|mandrill|baboon|monkey|bear|grizzly|polar\s+bear|panda|wolf|hound|dog|puppy|bulldog|bull\s+terrier|rottweiler|retriever|samoyed|husky|malamute|shepherd|mastiff|doberman|terrier|beagle|poodle|corgi|shiba|akita|chihuahua|pug|dachshund|dalmatian|collie|spaniel|shar[- ]?pei|greyhound|mutt|ridgeback|cat|kitten|tabby|calico|siamese|fox|squirrel|mouse|rat|hamster|rabbit|hare|raccoon|badger|otter|beaver|hedgehog|boar|warthog|pig|hog|bull|buffalo|bison|rhino|elephant|hippo|horse|stallion|pony|donkey|deer|stag|moose|elk|camel|goat|sheep|ram|kangaroo|koala|sloth|pangolin|crocodile|alligator|lizard|gecko|chameleon|turtle|tortoise|frog|toad|serpent|snake|cobra|python|shark|whale|orca|dolphin|seal|walrus|octopus|crab|lobster|scorpion|spider|mantis|beetle|eagle|hawk|falcon|owl|crow|raven|parrot|penguin|swan|farm[- ]?bird|bird|rooster|chicken|hen|duck|goose|khủng\s+long|voi\s+ma\s+mút|quái\s+thú|cự\s+thú|mãnh\s+thú|rồng|phượng\s+hoàng|kỳ\s+lân|hồ\s+ly|hổ|sư\s+tử|báo|khỉ\s+đột|đười\s+ươi|gấu|sói|chó|cún|mèo|sóc|thỏ|chuột|ngựa|trâu|bò|voi|cá\s+sấu|cá\s+mập|cua|tôm\s+hùm|bọ\s+cạp|đại\s+bàng)\b/iu.test(cleaned);
  if (!isCreatureSpecies) return "human";

  const explicitlyUnclad = /\b(?:without\s+(?:any\s+)?(?:human\s+)?(?:clothes|clothing|garments|outfits?|harness)|no\s+(?:human\s+)?(?:clothes|clothing|garments|outfits?)|unclad|unclothed|không\s+mặc\s+(?:quần\s+áo|đồ))\b/iu.test(cleaned);
  const hasExplicitOutfit = !explicitlyUnclad && /\b(?:anthropomorphic|dressed\s+in|clothed\s+in|outfitted\s+in|wearing\s+(?:a\s+|an\s+|his\s+|her\s+|its\s+|tiny\s+|small\s+|fitted\s+|tailored\s+|vintage\s+|studded\s+|pastel\s+|dark\s+|black\s+|red\s+|blue\s+|white\s+|pink\s+|green\s+|brown\s+|golden\s+|silver\s+|brass\s+|leather\s+|denim\s+|silk\s+|lace\s+|wool\s+|linen\s+)?(?:jacket|coat|shirt|t-?shirt|blouse|vest|waistcoat|sweater|hoodie|jeans|trousers|pants|shorts|overalls|dress|skirt|gown|robe|hanfu|ao\s+dai|kimono|tunic|armor|suit|tuxedo|uniform|apron|cape|cloak|scarf|hat|cap|helmet|crown|glasses|spectacles|sunglasses|goggles|wig|toupee|boots|shoes|sneakers|backpack)|biker\s+jacket|leather\s+jacket|denim\s+jeans|lace\s+dress|silk\s+robe|plate\s+armor|flight\s+suit|space\s+suit|aviator\s+goggles|toupee|hairpiece|wig|dyed\s+(?:\w+\s+){0,2}(?:mohawk|bangs|crest|wig)|mặc\s+(?:áo|quần|váy|giáp|trường\s+bào)|đội\s+(?:mũ|nón|tóc\s+giả|mái\s+giả)|đeo\s+kính)\b/iu.test(cleaned);

  return hasExplicitOutfit ? "dressed_creature" : "natural_creature";
}

export function isNaturalCreatureCharacterPrompt(prompt: string) {
  return classifyCharacterReferenceKind(prompt) === "natural_creature";
}

function characterViewBlock(
  aspectRatio: string,
  kind: CharacterReferenceKind = "human",
  options?: CharacterReferencePromptOptions,
) {
  const [width, height] = aspectRatio.split(":").map(Number);
  const isPhotoreal = isPhotorealImageStyle(options?.imageStyle);
  const imageFormatLabel = width > height
    ? "One landscape image"
    : width < height
      ? "One vertical image"
      : "One square image";
  const arrangementLabel = width < height
    ? "stacked vertically from top to bottom"
    : "arranged horizontally from left to right";
  const viewUnit = isPhotoreal ? "photographs" : "views";
  const fullBodyUnit = isPhotoreal ? "photograph" : "view";
  const lightingBlock = isPhotoreal
    ? `PHOTOGRAPHY:
Unretouched photographic realism. Soft window-like side light with weaker ambient fill. Natural shadows, real skin texture, fine pores, individual hairs and subtle photographic grain.
Use normal portrait-lens perspective and consistent exposure, white balance and light direction across the sheet. Frame each photograph independently so the full-body view includes the entire figure without stretching or cropping.`
    : `RENDERING & LIGHTING:
Apply the selected project rendering medium consistently across all three views. Soft directional studio side light with weaker ambient fill, natural form shadows, readable silhouettes and consistent color calibration and light direction across the sheet. Frame each view independently so the full-body view includes the entire figure without stretching or cropping.`;
  const nonHumanLightingBlock = isPhotoreal
    ? `LIGHTING & PERSPECTIVE:
Soft window-like studio side light with weaker ambient fill, believable surface texture, natural shadows and subtle photographic grain. Use normal lens perspective with consistent exposure, white balance and light direction across all three views. Frame each view independently so the full-body view includes the entire subject without stretching or cropping.`
    : `RENDERING & LIGHTING:
Apply the selected project rendering medium consistently across all three views. Soft directional studio side light with weaker ambient fill, readable silhouettes, consistent color calibration and light direction across the sheet. Frame each view independently so the full-body view includes the entire subject without stretching or cropping.`;

  if (kind === "natural_creature") {
    return `CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.
LAYOUT:
${imageFormatLabel} with three separate ${viewUnit}, ${arrangementLabel}, on the same plain light-gray paper studio backdrop. Show the exact same creature/animal subject in all three views:
LEFT: front head-and-neck close-up portrait showing snout/jaw, eyes, horns/ears and head markings clearly.
CENTER: three-quarter upper-body and side-profile view showing head turn, shoulder/torso musculature, dorsal markings and surface texture.
RIGHT: full-body front/three-quarter view showing complete species anatomy from head to paws/claws/tail in a grounded natural stance.
Match exact species anatomy, head structure, fur/scale/hide texture, color pattern, markings, body proportions and any explicitly specified collar or gear across all three views. Do NOT anthropomorphize into a human or add human clothing, shirts, pants or footwear unless explicitly stated in the character description. No text, labels, watermarks or unrequested props.

${nonHumanLightingBlock}

EXCLUDE:
Identity drift between views, extra subjects, duplicated figures within a view, cropped limbs or tail in the full-body view, distorted species anatomy, unrequested human clothes, scene backdrop, text, labels, logos or watermark.
${referenceFrameInstruction(aspectRatio)}`;
  }
  if (kind === "dressed_creature") {
    return `CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.
LAYOUT:
${imageFormatLabel} with three separate ${viewUnit}, ${arrangementLabel}, on the same plain light-gray paper studio backdrop. Show the exact same dressed/stylized animal or creature character in all three views:
LEFT: front head-and-shoulders portrait showing muzzle/snout, eyes, ears/hairpiece and collar/neckwear clearly.
CENTER: waist-up three-quarter portrait showing species head turn, facial structure, upper garment fit and accessories.
RIGHT: full-body front ${fullBodyUnit} showing complete species anatomy, posture (quadrupedal or bipedal as described), full signature outfit and paws/footwear clearly.
Match exact species facial structure, fur/scale pattern, body proportions, garment construction, seam lines, fastenings, footwear and accessories across all three views. Do NOT replace the animal/creature head with a human face or alter its outfit between views. No text, labels, watermarks or handheld props.

${nonHumanLightingBlock}

EXCLUDE:
Identity drift between views, extra characters, duplicated figures within a view, cropped paws/feet or tail in the full-body view, distorted anatomy, human face replacement, scene backdrop, text, labels, logos or watermark.
${referenceFrameInstruction(aspectRatio)}`;
  }
  if (kind === "construct") {
    return `CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.
LAYOUT:
${imageFormatLabel} with three separate ${viewUnit}, ${arrangementLabel}, on the same plain light-gray paper studio backdrop. Show the exact same mechanical or elemental construct character in all three views:
LEFT: front head/visor/core close-up portrait and upper collar plating.
CENTER: waist-up three-quarter view showing chassis contours, joint articulation, armor/stone/energy surface finish and torso insignia.
RIGHT: full-body front ${fullBodyUnit} showing the entire chassis from head/sensor unit to base/feet in a balanced neutral stance.
Match exact chassis geometry, armor/stone/energy surface materials, joint articulation, optical sensors/runes, weathered markings and proportions across all three views. Do NOT replace mechanical or elemental parts with human skin, hair or unrequested fabric clothing. No text, labels, watermarks or handheld props.

${nonHumanLightingBlock}

EXCLUDE:
Identity drift between views, extra characters, duplicated figures within a view, cropped base or feet in the full-body view, distorted mechanical proportions, unrequested human anatomy or clothing, scene backdrop, text, labels, logos or watermark.
${referenceFrameInstruction(aspectRatio)}`;
  }
  const humanExclude = isPhotoreal
    ? "Identity drift between views, extra characters, duplicated figures within a view, cropped hands or feet in the full-body view, distorted anatomy, CGI, 3D rendering, mannequin appearance, waxy or porcelain skin and heavy beauty-filter smoothing."
    : "Identity drift between views, extra characters, duplicated figures within a view, cropped hands or feet in the full-body view, distorted anatomy, inconsistent rendering style between views, scene backdrop, text, labels, logos or watermark.";
  return `CHARACTER CASTING CONTACT SHEET — REQUIRED THREE VIEWS.
LAYOUT:
${imageFormatLabel} with three separate ${viewUnit}, ${arrangementLabel}:
LEFT: front head-and-shoulders portrait.
CENTER: waist-up three-quarter portrait.
RIGHT: full-body front ${fullBodyUnit}, including both hands and both feet, with the entire footwear visible.
Show the exact same character in all three views. Match face, apparent maturity, skin tone, hairstyle, body proportions and garment construction, down to seam lines, fastenings and accessories. Use the same plain light-gray paper studio backdrop. Keep a natural, repeatable casting pose with relaxed, visible hands in the full-body view, opaque well-lined coverage and natural fabric folds. No text, labels, watermarks or handheld props.

${lightingBlock}

EXCLUDE:
${humanExclude}
${referenceFrameInstruction(aspectRatio)}`;
}

function cleanBasePrompt(prompt: string, kind: "character" | "location" | "prop", name: string) {
  if (kind === "location") {
    return prompt
      .replace(/\n?\s*LOCATION REFERENCE SHEET — REQUIRED FOUR CAMERA DIRECTIONS[\s\S]*$/i, "")
      .replace(/\s*\n\s*\n\s*/g, "\n\n")
      .trim() || `Location reference for ${name}. Preserve a coherent, consistent visual identity.`;
  }
  if (kind === "prop") {
    return stripManagedPropBlock(prompt)
      .replace(/\s*\n\s*\n\s*/g, "\n\n")
      .trim() || `Hero prop reference for ${name}. Preserve exact shape, material, color, and markings.`;
  }
  const promptWithoutManagedBlock = stripManagedCharacterBlock(prompt);
  return promptWithoutManagedBlock
    .trim()
    .replace(/(?:^|[\n.])[^.\n]*(?:\bno\b|\bavoid\b|do not|don't)[^.\n]*(?:contact sheet|reference sheet|multi[- ]?view|collage|grid|panels?)[^.\n]*(?:[.]|$)/gi, "\n")
    .replace(/\s*\n\s*\n\s*/g, "\n\n")
    .trim() || `Character reference for ${name}. Preserve a coherent, consistent visual identity.`;
}

export function characterReferencePrompt(
  name: string,
  prompt: string,
  aspectRatio = PROFILE_REFERENCE_ASPECT_RATIO,
  options?: CharacterReferencePromptOptions,
) {
  const base = cleanBasePrompt(prompt, "character", name);
  if (hasExplicitThreeViewCastingLayout(base)) {
    return checkedReferencePrompt(base, referenceFrameInstruction(aspectRatio));
  }
  const block = characterViewBlock(aspectRatio, options?.kind ?? classifyCharacterReferenceKind(base), options);
  return checkedReferencePrompt(base, block);
}

function aspectOrientationLabel(aspectRatio: string) {
  const [width, height] = aspectRatio.split(":").map(Number);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    if (width > height) return `landscape ${aspectRatio}`;
    if (width < height) return `vertical ${aspectRatio}`;
    return `square ${aspectRatio}`;
  }
  return aspectRatio.trim() || PROFILE_REFERENCE_ASPECT_RATIO;
}

export function buildLocationRenderGuidance(input: {
  basePrompt: string;
  aspectRatio?: string;
  imageStyle?: string;
  contentGenre?: string;
  secondaryGenres?: string[];
}) {
  const ratio = input.aspectRatio?.trim() || PROFILE_REFERENCE_ASPECT_RATIO;
  const orientation = aspectOrientationLabel(ratio);
  const style = input.imageStyle?.trim() || "";
  const isPhotoreal = !style || /^photorealistic$/i.test(style);
  const activeGenres = [input.contentGenre, ...(input.secondaryGenres || [])]
    .map((item) => String(item || "").trim().toLowerCase())
    .filter(Boolean);
  const hasCgiWorldGenre = activeGenres.some((genre) => /^(?:fantasy|cultivation|science-fiction|sci-fi|animal-adventure)$/.test(genre));
  const userRequestedMultiView = /\b(?:2\s*[x×]\s*2|four[- ]?(?:view|angle|panel|direction)|multi[- ]?(?:view|angle)|contact sheet|reference sheet|reference board|grid of|split[- ]?screen)\b/i.test(input.basePrompt);

  const frameHeader = userRequestedMultiView
    ? `Render the requested location reference composition in ${orientation}, empty of people, characters, animals, or creatures.`
    : isPhotoreal && !hasCgiWorldGenre
      ? `Create ONE realistic camera photograph, ${orientation}, empty of people, characters, animals, or creatures.`
      : isPhotoreal
        ? `Create ONE single photorealistic full-frame environment image, ${orientation}, empty of people, characters, animals, or creatures.`
        : `Create ONE single finished full-frame environment image, ${orientation}, empty of people, characters, animals, or creatures.`;

  const renderingNote = isPhotoreal && !hasCgiWorldGenre
    ? "Real material texture and natural light variation; no artificial plastic CGI look."
    : isPhotoreal
      ? "Physically believable material texture, atmospheric depth, and natural light variation."
      : "Apply the selected visual style and rendering medium consistently with cohesive surface texture and motivated lighting.";

  const genreStagingNote = genreLocationStagingGuidance(input.contentGenre, input.secondaryGenres);
  const layoutNote = `${genreStagingNote} Keep key landmarks, architectural openings, terrain zones, and recurring set pieces clearly separated and distinguishable, with clear usable floor/ground space for character blocking and an open unobstructed foreground for cameras.`;
  const propsAndCleanNote = userRequestedMultiView
    ? "Keep only the described fixed setting and recurring props; no unrequested clutter, extra furniture, text overlays, logos, watermark, or unintended readable personal information (physical signage is allowed only when explicitly requested by the prompt). Do not use a neutral studio background or turn the room into an isolated miniature."
    : "Keep only the described fixed setting and recurring props; no unrequested clutter, extra furniture, collage, split-screen, grid, panels, borders, text overlays, logos, watermark, or unintended readable personal information (physical signage is allowed only when explicitly requested by the prompt). Do not use a neutral studio background or turn the room into an isolated miniature.";

  return `${frameHeader} ${renderingNote} ${layoutNote} ${propsAndCleanNote}`;
}

export function locationReferencePrompt(name: string, prompt: string, _aspectRatio = PROFILE_REFERENCE_ASPECT_RATIO) {
  const base = cleanBasePrompt(prompt, "location", name);
  return checkedReferencePrompt(base, "");
}

function propViewBlock(aspectRatio: string, options?: PropReferencePromptOptions) {
  const [width, height] = aspectRatio.split(":").map(Number);
  const isPhotoreal = isPhotorealImageStyle(options?.imageStyle);
  const imageFormatLabel = width > height
    ? "One landscape image"
    : width < height
      ? "One vertical image"
      : "One square image";
  const arrangementLabel = width < height
    ? "stacked vertically from top to bottom"
    : "arranged horizontally from left to right";
  const viewUnit = isPhotoreal ? "photographs" : "views";
  const lightingBlock = isPhotoreal
    ? `PHOTOGRAPHY:
Unretouched product/prop studio photography realism. Soft directional studio side light with clean neutral fill, crisp edge separation, realistic surface grain, scuffs, patina and material reflections. Use normal lens perspective with consistent exposure, white balance and light direction across all three views.`
    : `RENDERING & LIGHTING:
Apply the selected project rendering medium consistently across all three views. Soft directional studio side light with clean neutral fill, readable silhouettes, consistent material finish and color calibration across the sheet.`;
  const scaleLine = options?.scaleNote?.trim()
    ? `REAL-WORLD SCALE NOTE (for proportions only, DO NOT draw rulers or text): ${options.scaleNote.trim()}.`
    : "";
  const categoryLine = options?.category ? `PROP CATEGORY: ${options.category.replace(/_/g, " ")}.` : "";
  return `PROP REFERENCE CONTACT SHEET — REQUIRED THREE VIEWS.
${[categoryLine, scaleLine].filter(Boolean).join("\n")}
LAYOUT:
${imageFormatLabel} with three separate ${viewUnit}, ${arrangementLabel}, on the same plain light-gray paper studio backdrop. Show the exact same isolated object in all three views with NO people, hands, characters or animals touching or holding it:
LEFT: clean front / orthographic primary view showing exact silhouette, proportions, colors and markings.
CENTER: three-quarter hero angle showing 3D volume, depth, thickness, edges and surface craftsmanship.
RIGHT: rear view or close-up material detail view showing back construction, fastenings, wear, patina or key functional mechanism.
Match exact geometry, dimensions, color palette, decals/engraving, materials and weathering identically across all three views. Fit the entire object cleanly inside each view without cropping.

${lightingBlock}

EXCLUDE:
Human hands, people, characters, animals, silhouettes holding the object, rulers, tape measures, scale bars, measurement annotations, text, labels, watermarks, logos, extra unrelated props, duplicate copies inside the same view, cropped edges, dramatic scene backdrop or floating fantasy glow unless inherent to the prop description.
${referenceFrameInstruction(aspectRatio)}`.replace(/\n{3,}/g, "\n\n");
}

export function propReferencePrompt(
  name: string,
  prompt: string,
  aspectRatio = PROFILE_REFERENCE_ASPECT_RATIO,
  options?: PropReferencePromptOptions,
) {
  const base = cleanBasePrompt(prompt, "prop", name);
  if (hasExplicitThreeViewCastingLayout(base)) {
    return checkedReferencePrompt(base, referenceFrameInstruction(aspectRatio));
  }
  const block = propViewBlock(aspectRatio, options);
  return checkedReferencePrompt(base, block);
}

function checkedReferencePrompt(base: string, block: string) {
  const prompt = block ? `${base}\n\n${block}`.trim() : base.trim();
  if (prompt.length > 20_000) throw new Error("REFERENCE_PROMPT_TOO_LONG: rút gọn hướng dẫn lặp; không cắt đặc điểm nhân vật hoặc sơ đồ bối cảnh.");
  return prompt;
}
