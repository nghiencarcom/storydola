const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");

function loadTsModule(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(path.resolve(filePath));
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled);
  fn(mod.exports, require, mod, path.resolve(filePath), dir);
  return mod.exports;
}

function run() {
  const { episodeTitleLabel, episodeFilePrefix } = loadTsModule("app/lib/omnivoice.ts");

  assert.equal(episodeTitleLabel(1, "en"), "Episode 01");
  assert.equal(episodeTitleLabel(1, "en-US"), "Episode 01");
  assert.equal(episodeTitleLabel(1, "en-GB"), "Episode 01");
  assert.equal(episodeTitleLabel(1, "English"), "Episode 01");

  assert.equal(episodeTitleLabel(1, "vi"), "Tập 01");
  assert.equal(episodeTitleLabel(1, "vi-VN"), "Tập 01");
  assert.equal(episodeTitleLabel(1, undefined), "Tập 01");

  assert.equal(episodeTitleLabel(2, "ja"), "第2話");
  assert.equal(episodeTitleLabel(3, "fr"), "Épisode 03");

  assert.equal(episodeFilePrefix("en-US"), "episode");
  assert.equal(episodeFilePrefix("en"), "episode");
  assert.equal(episodeFilePrefix("ja"), "episode");
  assert.equal(episodeFilePrefix("vi"), "tap");

  console.log("OK: episode-render-localization tests passed");
}

run();
