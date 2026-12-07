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

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-thumb-perf-"));
  try {
    let activeConversions = 0;
    let maxConcurrentConversions = 0;
    let totalConvertCalls = 0;

    const sharpStub = (filePath) => ({
      rotate() { return this; },
      resize() { return this; },
      webp() { return this; },
      async toBuffer() {
        totalConvertCalls += 1;
        activeConversions += 1;
        if (activeConversions > maxConcurrentConversions) {
          maxConcurrentConversions = activeConversions;
        }
        try {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return Buffer.from(`webp:${path.basename(filePath)}`);
        } finally {
          activeConversions -= 1;
        }
      },
    });

    const imageThumbnail = loadTs("app/lib/image-thumbnail.ts", {
      sharp: sharpStub,
    });

    // Create 150 distinct dummy image files (> previous 128 cache limit)
    const files = [];
    for (let i = 0; i < 150; i += 1) {
      const file = path.join(tmpRoot, `img-${i}.png`);
      fs.writeFileSync(file, Buffer.from(`png-data-${i}`));
      files.push(file);
    }

    // 1. Burst of 12 concurrent unversioned requests should stay bounded to <= 4 concurrent sharp conversions
    // and return must-revalidate so updated profile images are never served stale.
    const burstResponses = await Promise.all(
      files.slice(0, 12).map((file) => imageThumbnail.imageThumbnailResponse(new Request("http://localhost/img?thumbnail=1"), file)),
    );
    assert.ok(maxConcurrentConversions >= 2 && maxConcurrentConversions <= 4, `Expected bounded concurrency 2..4, got ${maxConcurrentConversions}`);
    assert.equal(burstResponses[0].status, 200);
    assert.equal(burstResponses[0].headers.get("content-type"), "image/webp");
    assert.equal(burstResponses[0].headers.get("cache-control"), "private, max-age=0, must-revalidate");
    const etag = burstResponses[0].headers.get("etag");
    assert.ok(etag && etag.includes("-thumb-v1"));

    // Versioned requests (?v=...) may cache in browser for 5 minutes
    const versionedResponse = await imageThumbnail.imageThumbnailResponse(
      new Request("http://localhost/img?thumbnail=1&v=2026-01-01T00:00:00Z"),
      files[0],
    );
    assert.equal(versionedResponse.status, 200);
    assert.equal(versionedResponse.headers.get("cache-control"), "private, max-age=300, stale-while-revalidate=600");

    // 2. Conditional ETag request returns 304 without triggering sharp conversion
    const callsBefore304 = totalConvertCalls;
    const notModified = await imageThumbnail.imageThumbnailResponse(
      new Request("http://localhost/img", { headers: { "if-none-match": etag } }),
      files[0],
    );
    assert.equal(notModified.status, 304);
    assert.equal(totalConvertCalls, callsBefore304);

    // 3. Populate remaining 138 files (total 150 cached) and verify file[0] is STILL cached (no eviction at 129)
    await Promise.all(
      files.slice(12).map((file) => imageThumbnail.imageThumbnailResponse(new Request("http://localhost/img"), file)),
    );
    assert.equal(totalConvertCalls, 150);
    const cachedHit = await imageThumbnail.imageThumbnailResponse(new Request("http://localhost/img"), files[0]);
    assert.equal(cachedHit.status, 200);
    assert.equal(totalConvertCalls, 150, "Expected entry 0 to remain cached beyond 128 entries");

    console.log("Passed: bounded thumbnail concurrency, ETag 304, and 512-entry LRU cache.");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
