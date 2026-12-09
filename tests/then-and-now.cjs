const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTsModule(relativePath, mocks = {}) {
  const fullPath = path.join(__dirname, "..", relativePath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const exports = {};
  const module = { exports };
  vm.runInNewContext(outputText, {
    exports,
    module,
    Buffer,
    Promise,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    Blob,
    URL,
    URLSearchParams,
    Headers,
    AbortSignal,
    Date,
    require: (id) => {
      if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
      return require(id);
    },
  });
  return module.exports;
}

const proxyModule = loadTsModule("app/lib/maivideo-then-and-now-proxy.ts", {
  "next/server": { NextResponse: { json: () => ({}) } },
  "./maivideo-auth-shared": {
    readMaiVideoAuthCookie: () => "",
    resolveMaiVideoAuthBaseUrl: () => "https://maivideo.top",
  },
});

const utilsModule = loadTsModule("app/lib/then-and-now-utils.ts");

(async () => {
  const { isAllowedThenAndNowApiRequest, sanitizeStaticPathSegments } = proxyModule;
  const {
    buildAuthenticatedStaticUrl,
    createStoredZip,
    getPixVerseQueueSummary,
  } = utilsModule;

  // 1. Proxy API allowlist checks
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "status"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["image-generation", "bulk"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk", "job_123-abc.1"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["image-generation", "bulk", "job_123", "cancel"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["image-generation", "import-reference-url"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["pixverse-transition", "status"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["pixverse-transition", "bulk"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["pixverse-transition", "bulk", "pv_999"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["pixverse-transition", "bulk", "pv_999", "cancel"]), true);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["media", "images"]), true);

  // Reject disallowed methods, endpoints, traversal, and invalid jobIds
  assert.equal(isAllowedThenAndNowApiRequest("DELETE", ["image-generation", "bulk", "job_123"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["image-generation", "status"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk", ".."]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk", "bad/id"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["auth", "me"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["admin", "users"]), false);

  // 2. Static path sanitization checks
  assert.deepEqual(Array.from(sanitizeStaticPathSegments(["uploads", "user_1", "img.png"])), ["uploads", "user_1", "img.png"]);
  assert.equal(sanitizeStaticPathSegments([]), null);
  assert.equal(sanitizeStaticPathSegments([".."]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "..", "secret"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", ".", "img.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a\\b.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a/b.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a\x00b.png"]), null);

  // 3. buildAuthenticatedStaticUrl checks
  const base = "/api/maivideo/then-and-now";
  assert.equal(buildAuthenticatedStaticUrl(base, ""), "");
  assert.equal(buildAuthenticatedStaticUrl(base, "data:image/png;base64,abc"), "data:image/png;base64,abc");
  assert.equal(buildAuthenticatedStaticUrl(base, "blob:http://localhost:3012/123"), "blob:http://localhost:3012/123");
  assert.equal(
    buildAuthenticatedStaticUrl(base, "/api/maivideo/then-and-now/static/uploads/test.png"),
    "/api/maivideo/then-and-now/static/uploads/test.png",
  );
  assert.equal(
    buildAuthenticatedStaticUrl(base, "/static/uploads/my file.png?session_id=abc&thumb=1"),
    "/api/maivideo/then-and-now/static/uploads/my%20file.png?thumb=1",
  );
  assert.equal(
    buildAuthenticatedStaticUrl(base, "https://maivideo.top/static/exports/out.mp4?auth_token=secret&download=1"),
    "/api/maivideo/then-and-now/static/exports/out.mp4?download=1",
  );
  assert.equal(
    buildAuthenticatedStaticUrl(base, "http://127.0.0.1:8000/static/uploads/a.png"),
    "/api/maivideo/then-and-now/static/uploads/a.png",
  );

  // 4. createStoredZip produces valid PKZIP local header + EOCD
  const zipBlob = await createStoredZip([
    { name: "thenandnow1.mp4", blob: new Blob([Buffer.from("video-1-bytes")]) },
    { name: "thenandnow2.mp4", blob: new Blob([Buffer.from("video-2-bytes")]) },
  ]);
  const zipBytes = Buffer.from(await zipBlob.arrayBuffer());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, "Expected PKZIP local file header signature");
  assert.ok(zipBytes.includes(Buffer.from("thenandnow1.mp4")), "ZIP should include first filename");
  assert.ok(zipBytes.includes(Buffer.from("thenandnow2.mp4")), "ZIP should include second filename");
  assert.equal(zipBytes.readUInt32LE(zipBytes.length - 22), 0x06054b50, "Expected PKZIP end-of-central-directory signature");

  // 5. getPixVerseQueueSummary checks
  const queued = getPixVerseQueueSummary({
    status: "queued",
    display_phase: "provider_queue",
    provider_queue: {
      status: "queued",
      queue_count: 14,
      estimated_total_seconds: 240,
      slow_queue: true,
      reason: "daily_limit_exceeded",
    },
  });
  assert.ok(queued);
  assert.equal(queued.isQueued, true);
  assert.equal(queued.isGenerating, false);
  assert.match(queued.compactText, /Hàng đợi #14/);
  assert.match(queued.compactText, /~4 phút/);
  assert.match(queued.reasonLabel, /vượt hạn mức ngày/);

  const doneSummary = getPixVerseQueueSummary({ status: "done" });
  assert.equal(doneSummary, null);

  // 6. Static audit: all Tailwind class tokens in then-and-now-tab.tsx exist in then-and-now.css,
  // and then-and-now.css has no unscoped :root or @layer rules.
  const cssPath = path.join(__dirname, "..", "app", "components", "then-and-now.css");
  const tsxPath = path.join(__dirname, "..", "app", "components", "then-and-now-tab.tsx");
  const css = fs.readFileSync(cssPath, "utf8");
  const tsx = fs.readFileSync(tsxPath, "utf8");

  assert.equal(/:root\b/.test(css), false, "then-and-now.css must not declare global :root rules");
  assert.equal(/@layer\b/.test(css), false, "then-and-now.css must unwrap @layer rules to beat StoryAI unlayered globals.css");

  const sourceFile = ts.createSourceFile("then-and-now-tab.tsx", tsx, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const checked = new Set();
  const escapeCssClass = (tok) => {
    const body = tok.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1");
    return /^[0-9]/.test(body) ? `\\3${body[0]} ${body.slice(1)}` : body;
  };
  function collectClassStrings(node) {
    if (!node) return;
    if (ts.isConditionalExpression(node)) {
      collectClassStrings(node.whenTrue);
      collectClassStrings(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      collectClassStrings(node.right);
      return;
    }
    if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      return;
    }
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const tok of node.text.split(/\s+/)) {
        if (!tok || checked.has(tok) || tok === "then-and-now-scope" || tok === "group") continue;
        checked.add(tok);
        const escaped = escapeCssClass(tok);
        assert.ok(css.includes(`.then-and-now-scope .${escaped}`), `Missing scoped Tailwind CSS utility for class "${tok}"`);
      }
      return;
    }
    ts.forEachChild(node, collectClassStrings);
  }
  function visitAst(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === "className" && node.initializer) {
      collectClassStrings(node.initializer);
    } else if (ts.isPropertyAssignment(node) && node.name.getText(sourceFile) === "iconWrapClass") {
      collectClassStrings(node.initializer);
    } else if (ts.isFunctionDeclaration(node) && node.name?.text === "statusClass" && node.body) {
      for (const stmt of node.body.statements) {
        if (ts.isReturnStatement(stmt) && stmt.expression) collectClassStrings(stmt.expression);
      }
    }
    ts.forEachChild(node, visitAst);
  }
  visitAst(sourceFile);

  for (const requiredGridClass of [
    "md:grid-cols-[minmax(0,1fr)_104px_112px_104px_78px]",
    "md:grid-cols-[minmax(0,1fr)_104px_104px_78px]",
    "md:grid-cols-[minmax(0,1fr)_116px_112px_92px]",
    "md:grid-cols-[minmax(0,1fr)_116px_112px]",
    "xl:grid-cols-[minmax(180px,0.9fr)_minmax(0,1.1fr)]",
    "2xl:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)]",
    "2xl:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,4fr)]",
  ]) {
    const escaped = escapeCssClass(requiredGridClass);
    assert.ok(css.includes(`.then-and-now-scope .${escaped}`), `Missing responsive grid selector for "${requiredGridClass}"`);
  }
  assert.ok(checked.size > 300, `Expected >300 checked class tokens, got ${checked.size}`);

  console.log(`then-and-now.cjs: ALL PASSED (${checked.size} CSS tokens verified)`);
})();
