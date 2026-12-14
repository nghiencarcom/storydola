const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

process.env.STORYAI_DISABLE_OS_OPEN = "1";

const cache = new Map();
function loadTs(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const customRequire = (name) => {
    if (name.startsWith("./") || name.startsWith("../")) {
      return loadTs(path.resolve(path.dirname(file), `${name}.ts`));
    }
    if (name === "next/server") {
      return {
        NextResponse: {
          json(body, init) {
            return new Response(JSON.stringify(body), {
              ...init,
              headers: {
                "content-type": "application/json",
                ...(init && init.headers ? init.headers : {}),
              },
            });
          },
        },
      };
    }
    return require(name);
  };
  const context = {
    exports,
    require: customRequire,
    process,
    URL,
    Buffer,
    console,
  };
  vm.createContext(context);
  vm.runInContext(
    ts.transpile(fs.readFileSync(file, "utf8"), {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    }),
    context,
  );
  return exports;
}

const { isLocalRevealRequest, revealLocalPathResponse } = loadTs("app/lib/local-file-reveal.ts");
const { DATA_DIR } = loadTs("app/lib/data-directory.ts");

async function main() {
  // 1. isLocalRevealRequest checks header & ?reveal=...
  assert.equal(isLocalRevealRequest(new Request("http://localhost:3012/api/test?reveal=1")), null);
  assert.equal(isLocalRevealRequest(new Request("http://localhost:3012/api/test", {
    headers: { "X-StoryAI-Local-Action": "reveal" },
  })), null);
  assert.equal(isLocalRevealRequest(new Request("http://localhost:3012/api/test?reveal=1", {
    headers: { "X-StoryAI-Local-Action": "reveal" },
  })), "file");
  assert.equal(isLocalRevealRequest(new Request("http://localhost:3012/api/test?reveal=file", {
    headers: { "X-StoryAI-Local-Action": "reveal" },
  })), "file");
  assert.equal(isLocalRevealRequest(new Request("http://localhost:3012/api/test?reveal=dir", {
    headers: { "X-StoryAI-Local-Action": "reveal" },
  })), "dir");

  // 2. Rejects path outside DATA_DIR with 403
  const outsideResp = await revealLocalPathResponse("/etc/passwd", "file");
  assert.equal(outsideResp.status, 403);

  // 3. Returns 404 for missing file inside DATA_DIR
  const missingResp = await revealLocalPathResponse(path.join(DATA_DIR, "__missing_reveal_test__.mp4"), "file", "Missing test file");
  assert.equal(missingResp.status, 404);
  const missingJson = await missingResp.json();
  assert.equal(missingJson.message, "Missing test file");

  // 4. Returns 200 { ok: true, path, directory } for existing file inside DATA_DIR
  const tempDir = fs.mkdtempSync(path.join(DATA_DIR, "__reveal-test-"));
  const tempFile = path.join(tempDir, "sample.mp4");
  fs.writeFileSync(tempFile, "ok");
  try {
    const okResp = await revealLocalPathResponse(tempFile, "file");
    assert.equal(okResp.status, 200);
    const okJson = await okResp.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.path, path.resolve(tempFile));
    assert.equal(okJson.directory, path.resolve(tempDir));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log("tests/local-file-reveal.cjs passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
