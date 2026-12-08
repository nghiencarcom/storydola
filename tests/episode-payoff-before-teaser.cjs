const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function createTsLoader() {
  const cache = new Map();
  return function loadTs(filePath) {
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
        if (id.startsWith(".")) {
          const tsCandidate = path.resolve(dir, `${id}.ts`);
          if (fs.existsSync(tsCandidate)) return loadTs(tsCandidate);
        }
        return require(id);
      },
      module,
      resolved,
      dir,
    );
    cache.set(resolved, module.exports);
    return module.exports;
  };
}

function run() {
  const load = createTsLoader();
  const { normalizeDramaPlan, dramaPlanSourceText, buildDramaChunkSourceText } = load("app/lib/drama-plan.ts");
  const { createEpisodeScriptTemplate } = load("app/lib/project-script-templates.ts");

  // 1. Legacy plans without episodePayoff normalize cleanly without error
  const legacyPlan = normalizeDramaPlan({
    videoTitle: "Legacy Series",
    logline: "Logline",
    synopsis: "Synopsis",
    characters: [{ name: "Lan", description: "Lead" }],
    locations: [{ name: "Office", description: "Glass room" }],
    episodes: [
      { title: "Ep 1", summary: "Summary 1", openingHook: "Open 1", turningPoint: "Turn 1", endHook: "End 1" },
      { title: "Ep 2", summary: "Summary 2", openingHook: "Open 2", turningPoint: "Turn 2", endHook: "End 2" },
    ],
    continuityRules: "Keep costume",
  }, 2);
  assert.equal(legacyPlan.episodes.length, 2);
  assert.equal(legacyPlan.episodes[0].episodePayoff, undefined);

  // 2. Plans with episodePayoff preserve it cleanly across normalization & source serialization
  const newPlan = normalizeDramaPlan({
    videoTitle: "Modern Series",
    logline: "Logline",
    synopsis: "Full story and resolution",
    characters: [{ name: "Minh", description: "Detective" }],
    locations: [{ name: "Harbor", description: "Night dock" }],
    episodes: [
      {
        title: "The Ledger",
        summary: "Minh corners the broker.",
        openingHook: "Warehouse alarm rings",
        turningPoint: "Broker drops the fake key",
        episodePayoff: "Minh unlocks the ledger and proves the broker framed him.",
        endHook: "A phone inside the ledger rings with an unknown caller ID.",
      },
      {
        title: "Final Harbor",
        summary: "Minh confronts the mastermind.",
        openingHook: "Unknown caller names the dock",
        turningPoint: "Coast guard arrives",
        episodePayoff: "Mastermind is arrested and Minh clears his name.",
        endHook: "Dawn breaks over the quiet harbor.",
      },
    ],
    continuityRules: "Keep props consistent",
  }, 2);
  assert.equal(newPlan.episodes[0].episodePayoff, "Minh unlocks the ledger and proves the broker framed him.");

  const sourceText = dramaPlanSourceText(newPlan, {
    projectTitle: "Modern Series",
    brief: "Detective clears his name.",
    durationMinutes: 4,
    chunkSize: 4,
    language: "en-US",
  });
  assert.ok(sourceText.includes("Episode payoff: Minh unlocks the ledger"));
  assert.ok(sourceText.includes("Episode Payoff/Resolution"));

  // 3. Non-final chunk enforces Two-Beat Ending (Payoff BEFORE Teaser); final chunk closes cleanly without fake teaser
  const ep1Source = buildDramaChunkSourceText({ sourceText, plan: newPlan, chunkIndex: 0 });
  assert.ok(ep1Source.includes("TWO-BEAT ENDING RULE (MANDATORY)"));
  assert.ok(ep1Source.includes("Episode payoff: Minh unlocks the ledger"));

  const ep2Source = buildDramaChunkSourceText({ sourceText, plan: newPlan, chunkIndex: 1 });
  assert.ok(ep2Source.includes("DRAMA CRAFT (FINAL EPISODE)"));
  assert.ok(ep2Source.includes("do NOT open a teaser or forced cliffhanger"));

  // 4. Template includes episode_payoff & penultimate Episode payoff / resolution scene
  const epTemplate = JSON.parse(createEpisodeScriptTemplate("A01", 1, 4, 0, { language: "en-US" }));
  assert.ok(typeof epTemplate.episode_hooks.episode_payoff === "string" && epTemplate.episode_hooks.episode_payoff.length > 0);
  assert.equal(epTemplate.scenes[2].act, "Episode payoff / resolution");
  assert.equal(epTemplate.scenes[3].act, "Episode payoff & next-episode teaser");

  const finalTemplate = JSON.parse(createEpisodeScriptTemplate("A02", 5, 8, 60, { language: "en-US", is_final_episode: true }));
  assert.equal(finalTemplate.scenes[2].act, "Episode payoff / resolution");
  assert.equal(finalTemplate.scenes[3].act, "Series finale payoff");

  console.log("OK: episode-payoff-before-teaser tests passed");
}

run();
