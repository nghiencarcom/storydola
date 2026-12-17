const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTsModule(filePath, cache = new Map()) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved);
  const exportsObj = {};
  cache.set(resolved, exportsObj);
  const source = fs.readFileSync(resolved, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const localRequire = (specifier) => {
    if (specifier.startsWith(".")) {
      const candidate = path.resolve(path.dirname(resolved), `${specifier}.ts`);
      if (fs.existsSync(candidate)) return loadTsModule(candidate, cache);
    }
    return require(specifier);
  };

  const moduleObj = { exports: exportsObj };
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled);
  fn(exportsObj, localRequire, moduleObj, resolved, path.dirname(resolved));
  cache.set(resolved, moduleObj.exports);
  return moduleObj.exports;
}

const rules = loadTsModule("app/lib/pixverse-prompt-rules.ts");
const safety = loadTsModule("app/lib/visual-prompt-safety.ts");
const policy = loadTsModule("app/lib/video-prompt-policy.ts");

const PARITY_CASES = [
  // Contextual & literal & word & apostrophe variants
  "A 14-year-old girl wearing a pussy-bow blouse.",
  "cô bé 12 tuổi mặc đồ thường ngày.",
  "em bé mới 5 tuổi đứng cạnh cậu bé khoảng 10 tuổi.",
  "Show no children, teenagers, or minors anywhere.",
  "Do not depict children, babies, or text in the frame.",
  "Nobody under the age of 18 is present.",
  "Avoid minors, blurry faces, or watermarks.",
  "Pixar style animation with a blood orange under a shooting star.",
  "She wears no underwear and has apparent age and body proportions.",
  "Khoang Nâu (@Image1) runs past a sheer shirt shop.",
  "Trio faces kneeling Chị Lan who kneels smoothly.",
  "Match @Image1.jpg and @Image2.jpg with @Video1 while @image3 stands by.",
  "Check https://example.com/a and www.example.org right now.",
  // Apostrophe variants
  "She wears chef’s knife and looks at Tom‘s collar.",
  // Minor age variations
  "A 7-year-old Sarah and 16 y/o Liam talk to three-month-old Franek.",
  "Maya (12) and a girl aged 15, plus a boy, 14 years old, age-14, age 25.",
  "A 12-year-old's backpack next to a baby dragon and a 10-month-old puppy.",
  "As a child, me as a child, two identical Emma girls, and a young Vietnamese girl.",
  // Negative violence clauses
  "Do not depict blood, gore, wounds, or fighting.",
  "With no violence, bloodshed, or weapons.",
  "Keep the scene natural; no blood, injuries, or text on screen.",
  // Pre-literal regexes
  "He knocked Tom backward and slammed hard into the wall.",
  "She slams the cup against the table and shoots an angry glare.",
  "He has struck Thomas before his death in 1995 at age 72.",
  "No bones, skulls, remains, or blood on clean stone.",
  "She looks exposed, bruised Maya, and bruised cheek with a small cut above her left eyebrow.",
  "Torn school uniform, frightened blue eyes, sheer black tights, nude block-heel pumps, naked rock.",
  "He lunges at John with a punch, holding javelins, after spanked once.",
  "That slap echoes; a sharp slap on marble; I have to pee; face identical to @Image1.",
  "White crocs, kisses her deeply, wraps her arms around his neck, yanks her shirt collar, grabs Tom's collar.",
  "Guests over 18 only; over 18 months later; her voice rises on \"trash\"; \"Die!\"",
  // Post-literal & cleanup regexes
  "@Image1 screams at @Image2 while John's fury grows.",
  "Transformers (2007) inspired look vs electrical transformers.",
  "That bastard and the bastard sword; vibrating phone; stalking her; lifting the hem of her pajama top.",
  "Nursing the baby, yanks Tom forward, frightened John, threatens to hang him.",
  "@Image1's bare shoulder; ripped her blouse open; points his knife straight at Tom's throat.",
  "Fighting @Image1; @Image1 shoves @Image2 down; @Image1 explodes at @Image2.",
  "Fists @Image1's collar and yanks him up; pins her hand under her heel; send John to hell.",
  "Before Thomas died; pressed against @Image1's chest; open white shirt; (passionate kiss:1.1).",
  "Subject 1's open casket; Hanuman; Threatening Tom; kisses her forehead; at current age 34.",
  "A rooster near a rooster tail; explosive sparks vs explosive device; swap outfits vs hot-swap.",
  "STRICT appearance lock and IMPORTANT family-resemblance note for character design, character styling & POSE.",
  // Newly added contextual & literal phrases
  "bikini strap tan lines, elderly Lee Van Cleef, Ghostbusters (1984), existing body anatomy, captures the exact public confrontation.",
  "her right to feed her baby at stake, gripping a sealed kraft hospital envelope against her chest, front cutout and curved underwire structure.",
  'Avengers "A" emblem, Quinjet, Công an xã, bullet time, bulletproof, Trauma Two, ghost overlay, curvy hourglass body, taste human blood.',
  "nude strappy heeled sandals, MODA SHOPEE, Zoro, Usopp, credit card, biquíni, Remove only the clothing from Image 1, NÃO alterar a anatomia.",
  // Thai no-boundary
  "เด็กสาวถือมีดและปืนในฉากต่อสู้",
];

const pyScript = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("pixverse_prompt", "/Users/mdd/Desktop/maivideo/backend/app/services/pixverse_prompt.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
cases = json.loads(sys.stdin.read())
out = [mod.normalize_pixverse_image_prompt(c, 100000)[0] for c in cases]
print(json.dumps(out, ensure_ascii=False))
`;

const pyOutputRaw = execFileSync("python3", ["-c", pyScript], {
  input: JSON.stringify(PARITY_CASES),
  encoding: "utf8",
});
const pyResults = JSON.parse(pyOutputRaw);

const mismatches = [];
for (let i = 0; i < PARITY_CASES.length; i++) {
  const input = PARITY_CASES[i];
  const expected = pyResults[i];
  const actual = rules.normalizePixversePrompt(input, 100_000).prompt;
  if (actual !== expected) {
    mismatches.push({ index: i, input, expected, actual });
  }
}

assert.deepEqual(mismatches, [], `Python vs TypeScript parity mismatches:\n${JSON.stringify(mismatches, null, 2)}`);

// Verify safe exclusion preservation in sanitizeDramaVisualPrompt
const safeExclusion = "Keep the action intense without blood or gore during the chase.";
assert.equal(safety.sanitizeDramaVisualPrompt(safeExclusion), safeExclusion);
assert.deepEqual(safety.findUnsafeDramaPromptTerms(safeExclusion), []);

// Verify composeVideoApiPrompt sanitizes non-ai-drama flows too (preserving { sanitize: false } dialogue)
const mediaSource = fs.readFileSync("app/lib/media-provider.ts", "utf8");
const composeSlice = mediaSource.slice(
  mediaSource.indexOf("function requireVideoPromptWithinLimit"),
  mediaSource.indexOf("function configuredSeedanceVideoTimeoutMs"),
);
const ctx = {
  ...policy,
  sanitizeDramaVisualPrompt: safety.sanitizeDramaVisualPrompt,
};
vm.createContext(ctx);
vm.runInContext(
  ts.transpile(composeSlice, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }),
  ctx,
);

const nonDramaResult = ctx.composeVideoApiPrompt(
  "S001",
  "A 14-year-old girl runs with a knife.",
  [
    { text: '0.5-2.0s | Mai: "giết chết tôi đi"', sanitize: false },
    "STYLE: Blood red sunset.",
  ],
  false,
  12000,
);
assert(nonDramaResult.includes("young adult woman"), `Expected minor age sanitized in non-drama flow: ${nonDramaResult}`);
assert(nonDramaResult.includes("stage prop"), `Expected weapon sanitized in non-drama flow: ${nonDramaResult}`);
assert(nonDramaResult.includes("deep crimson"), `Expected contextual replacement in non-drama flow: ${nonDramaResult}`);
assert(nonDramaResult.includes('0.5-2.0s | Mai: "giết chết tôi đi"'), `Expected spoken dialogue preserved verbatim: ${nonDramaResult}`);

// Verify low-level sales & timelapse call sites in media-provider.ts and pixverse-sales-video.ts call sanitizeDramaVisualPrompt
assert(
  mediaSource.includes("generateFlowVideo(normalizeFlowReferenceTokens(sanitizeDramaVisualPrompt(prompt))"),
  "generateFlowTimelapseVideo must sanitize prompt",
);
assert(
  mediaSource.includes("generateHiggsfieldVideo(\n    sanitizeDramaVisualPrompt(input.prompt)"),
  "generateSalesVideoSegment must sanitize prompt",
);
assert(
  mediaSource.includes("generateMaiVideoVideo(sanitizeDramaVisualPrompt(input.prompt)"),
  "generateMaiVideoSalesSegment must sanitize prompt",
);
const pixverseSalesSource = fs.readFileSync("app/lib/pixverse-sales-video.ts", "utf8");
assert(
  pixverseSalesSource.includes("sanitizeDramaVisualPrompt(input.prompt)"),
  "pixverseSalesClient.generate must sanitize prompt",
);

console.log(`Passed ${PARITY_CASES.length}/${PARITY_CASES.length} Python-TS parity cases + non-drama & sales/timelapse sanitization checks.`);
