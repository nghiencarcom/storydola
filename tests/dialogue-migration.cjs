const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, "../app/lib", name + ".ts"), "utf8");
  const exports = {};
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true });
  new Function("exports", "require", js)(exports, id => id.startsWith(".") ? load(id) : require(id));
  return exports;
}
const { migrateDialoguePunctuation } = load("dialogue-migration");

async function test(root) {
  const project = (slug, presetId = "ai-drama") => ({
    slug, presetId, chunks: [{ id: "A01", outputPath: `../../data/outputs/${slug}/A01.json` }],
  });
  const file = slug => path.join(root, "outputs", slug, "A01.json");
  const old = JSON.stringify({ scenes: [{
    dialogue_or_voiceover: "Hả?!\nSao…", video_prompt: "Zoom!", voiceover_target_sec: 5,
    dialogue_segments: [{ text: "Hả?!", speaker: "A!", start: 2 }],
    dialogueSegments: [{ text: "Sao…", translations: { en: "What?!" }, audio: { path: "a!.wav" } }],
  }] });
  const write = slug => {
    fs.mkdirSync(path.dirname(file(slug)), { recursive: true });
    fs.writeFileSync(file(slug), old);
  };
  const workspace = { userData: {
    a: { projects: [project("one"), project("other", "ai-story")] },
    b: { projects: [project("two"), project("missing")] },
  } };
  fs.writeFileSync(path.join(root, "storyai.json"), JSON.stringify(workspace));
  ["one", "two", "other"].forEach(write);
  assert.deepEqual(await migrateDialoguePunctuation(root), { updated: 2, pending: 1 });
  assert.equal(fs.readFileSync(file("other"), "utf8"), old);
  assert.equal(fs.readFileSync(path.join(root, "backups/dialogue-punctuation-v1/one/A01.json"), "utf8"), old);
  const expected = old.replaceAll("Hả?!", "Hả.").replaceAll("Sao…", "Sao.").replace("What?!", "What.");
  assert.deepEqual(JSON.parse(fs.readFileSync(file("one"))), JSON.parse(expected));
  write("one");
  write("missing");
  assert.deepEqual(await migrateDialoguePunctuation(root), { updated: 1, pending: 0 });
  assert.deepEqual(await migrateDialoguePunctuation(root), { updated: 0, pending: 0 });
  assert.equal(fs.readFileSync(file("one"), "utf8"), old);
  assert.deepEqual(JSON.parse(fs.readFileSync(file("missing"))), JSON.parse(expected));
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dialogue-migration-"));
test(root).finally(() => fs.rmSync(root, { recursive: true, force: true }));
