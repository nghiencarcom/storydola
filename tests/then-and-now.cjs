const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

class MockNextResponse extends Response {
  static json(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new MockNextResponse(JSON.stringify(data), { ...init, headers });
  }
}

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
    File,
    FormData,
    URL,
    URLSearchParams,
    Headers,
    Request,
    Response,
    fetch: mocks.fetch || fetch,
    AbortSignal,
    Date,
    process,
    console,
    require: (id) => {
      if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
      return require(id);
    },
  });
  return module.exports;
}

let mockAuthCookie = "";
let mockApiKey = "";
let mockBaseUrl = "https://maivideo.top";

class MockMaiVideoLibraryError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const proxyModule = loadTsModule("app/lib/maivideo-then-and-now-proxy.ts", {
  "next/server": { NextResponse: MockNextResponse },
  "./maivideo-api-keys": {
    getMaiVideoApiBaseUrl: () => mockBaseUrl,
    getMaiVideoApiKey: async () => mockApiKey,
  },
  "./maivideo-auth-shared": {
    readMaiVideoAuthCookie: () => mockAuthCookie,
  },
  "./maivideo-media-library": {
    MaiVideoLibraryError: MockMaiVideoLibraryError,
    listMaiVideoLibraryImages: async () => [
      {
        id: "lib_1",
        name: "Library Sample",
        fileName: "sample.png",
        previewUrl: "/api/maivideo/media-library/preview?id=lib_1",
        fileUrl: "/static/uploads/sample.png",
        source: "uploads",
      },
    ],
  },
});

const utilsModule = loadTsModule("app/lib/then-and-now-utils.ts");

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0XQAAAAASUVORK5CYII=";
const SAMPLE_PNG_BASE64_B =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;
const SAMPLE_PNG_DATA_URL_B = `data:image/png;base64,${SAMPLE_PNG_BASE64_B}`;

(async () => {
  const {
    isAllowedThenAndNowApiRequest,
    sanitizeStaticPathSegments,
    parseDataUrlImage,
    buildV1ImagePayload,
    buildV1VideoPayload,
    normalizeV1ImageModelsStatus,
    normalizeV1VideoModelsStatus,
    isBlockedPrivateIp,
    proxyMaiVideoThenAndNowApi,
    proxyMaiVideoThenAndNowStatic,
  } = proxyModule;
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

  assert.equal(isAllowedThenAndNowApiRequest("DELETE", ["image-generation", "bulk", "job_123"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("POST", ["image-generation", "status"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk", ".."]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["image-generation", "bulk", "bad/id"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["auth", "me"]), false);
  assert.equal(isAllowedThenAndNowApiRequest("GET", ["admin", "users"]), false);

  // 2. Static path sanitization & SSRF IP guards
  assert.deepEqual(Array.from(sanitizeStaticPathSegments(["uploads", "user_1", "img.png"])), ["uploads", "user_1", "img.png"]);
  assert.equal(sanitizeStaticPathSegments([]), null);
  assert.equal(sanitizeStaticPathSegments([".."]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "..", "secret"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", ".", "img.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a\\b.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a/b.png"]), null);
  assert.equal(sanitizeStaticPathSegments(["uploads", "a\x00b.png"]), null);

  assert.equal(isBlockedPrivateIp("127.0.0.1"), true);
  assert.equal(isBlockedPrivateIp("10.0.0.5"), true);
  assert.equal(isBlockedPrivateIp("172.16.1.1"), true);
  assert.equal(isBlockedPrivateIp("192.168.1.10"), true);
  assert.equal(isBlockedPrivateIp("169.254.169.254"), true);
  assert.equal(isBlockedPrivateIp("::1"), true);
  assert.equal(isBlockedPrivateIp("fc00::1"), true);
  assert.equal(isBlockedPrivateIp("::ffff:127.0.0.1"), true);
  assert.equal(isBlockedPrivateIp("8.8.8.8"), false);
  assert.equal(isBlockedPrivateIp("2606:4700:4700::1111"), false);

  // 3. Pure v1 payload & status normalizer helpers
  const parsedImg = parseDataUrlImage(SAMPLE_PNG_DATA_URL, "avatar");
  assert.ok(parsedImg);
  assert.equal(parsedImg.mimeType, "image/png");
  assert.equal(parsedImg.filename, "avatar.png");
  assert.ok(parsedImg.bytes.length > 10);
  assert.equal(parseDataUrlImage("https://example.com/a.png", "a.png"), null);
  assert.equal(parseDataUrlImage("data:image/svg+xml;base64,PHN2Zz4=", "a.svg"), null);

  const v1ImagePayload = buildV1ImagePayload({
    prompts: ["Restore vintage actor photo"],
    model: "gpt-image-2.5-flare",
    resolution: "1440p",
    detail_level: "high",
    aspect_ratio: "9:16",
    relax_mode: true,
    reference_images: [
      { name: "actor-then.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL },
      { name: "actor-now.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL_B },
    ],
  });
  assert.equal(v1ImagePayload.prompt, "Restore vintage actor photo");
  assert.equal(v1ImagePayload.model, "gpt-image-2.5-flare");
  assert.equal(v1ImagePayload.resolution, "1440p");
  assert.equal(v1ImagePayload.detail_level, "high");
  assert.equal(v1ImagePayload.aspect_ratio, "9:16");
  assert.equal(v1ImagePayload.n, 1);
  assert.equal(v1ImagePayload.reference_image_urls.length, 2);
  assert.equal(v1ImagePayload.reference_image_urls[0].filename, "actor-then.png");

  const v1VideoPayload = buildV1VideoPayload({
    prompt: "Smooth morph transition",
    model: "pixverse-c1",
    quality: "1080p",
    duration: 6,
    count: 1,
    audio: true,
    off_peak: true,
    seed: 1053703096,
    images: [
      { name: "frame1.png", data_url: SAMPLE_PNG_DATA_URL },
      { name: "frame2.png", data_url: SAMPLE_PNG_DATA_URL_B },
    ],
  });
  assert.equal(v1VideoPayload.prompt, "Smooth morph transition");
  assert.equal(v1VideoPayload.model, "pixverse-c1");
  assert.equal(v1VideoPayload.quality, "1080p");
  assert.equal(v1VideoPayload.duration, 6);
  assert.equal(v1VideoPayload.off_peak, true);
  assert.equal(v1VideoPayload.audio, true);
  assert.equal(v1VideoPayload.reference_image_urls.length, 2);
  assert.equal(v1VideoPayload.reference_image_urls[0].filename, "frame1.png");
  assert.equal(v1VideoPayload.reference_image_urls[1].filename, "frame2.png");

  const normImgStatus = normalizeV1ImageModelsStatus({
    models: { "gpt-image-2.5-flare": "GPT Image 2.5 Flare" },
    max_prompt_length: 20000,
    quota: { enforced: true, remaining: 999 },
  });
  assert.equal(normImgStatus.auth_mode, "api_key");
  assert.equal(normImgStatus.prompt_max_length, 20000);
  assert.equal(normImgStatus.image_quota.remaining, 999);

  const normVidStatus = normalizeV1VideoModelsStatus({
    models: { "pixverse-c1": { label: "PixVerse C1", qualities: ["720p", "1080p"] } },
    prompt_max_length: 5000,
    quota: { enabled: true, enforced: false },
  });
  assert.equal(normVidStatus.auth_mode, "api_key");
  assert.equal(normVidStatus.prompt_max_length, 5000);
  assert.equal(normVidStatus.video_quota.enabled, true);

  // 4. Proxy integration tests asserting 100% Pure MaiVideo Public API v1 routing
  const upstreamLog = [];
  const mockServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuf = Buffer.concat(chunks);
    const entry = {
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
      bodyText: bodyBuf.toString("utf8"),
    };
    upstreamLog.push(entry);

    // Explicitly forbid MaiVideo internal web routes and non-transition video-generation routes!
    if (
      req.url.startsWith("/api/image-generation")
      || req.url.startsWith("/api/pixverse-transition")
      || req.url.startsWith("/api/v1/video-generation")
    ) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: `Forbidden MaiVideo route hit: ${req.url}` }));
      return;
    }

    if (req.url === "/api/v1/image-generation/models" && req.method === "GET") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        models: {
          "gpt-image-2.5-flare": "GPT Image 2.5 Flare (Fast)",
          "gpt-image-2.6-flare": "GPT Image 2.6 Flare",
        },
        max_prompt_length: 20000,
        quota: { enabled: true, enforced: false, plan: "admin", remaining: null, available: null },
      }));
      return;
    }

    if (req.url === "/api/v1/image-generation" && req.method === "POST") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      assert.match(req.headers["content-type"] || "", /application\/json/i);
      const parsed = JSON.parse(entry.bodyText);
      assert.equal(parsed.model, "gpt-image-2.5-flare");
      assert.equal(parsed.resolution, "1440p");
      assert.equal(parsed.detail_level, "high");
      assert.equal(parsed.aspect_ratio, "9:16");
      assert.equal(parsed.reference_image_urls.length, 2);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, job: { id: "v1_img_1", status: "queued" } }));
      return;
    }

    if (req.url === "/api/v1/image-generation/v1_img_1" && req.method === "GET") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      assert.equal(req.headers["x-auth-token"], undefined);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        job: { id: "v1_img_1", status: "completed", items: [{ index: 0, status: "done", result: { file_url: "/static/out/img1.png" } }] },
      }));
      return;
    }

    if (req.url === "/api/v1/image-generation/v1_img_1/cancel" && req.method === "POST") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, job: { id: "v1_img_1", status: "canceled" } }));
      return;
    }

    if (req.url === "/api/v1/video-transition/models" && req.method === "GET") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        models: {
          "pixverse-c1": { label: "PixVerse C1", qualities: ["720p", "1080p"], min_duration: 1, max_duration: 15, supports_audio: true },
        },
        prompt_max_length: 5000,
        quota: { enabled: true, enforced: false },
      }));
      return;
    }

    if (req.url === "/api/v1/video-transition" && req.method === "POST") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      assert.match(req.headers["content-type"] || "", /application\/json/i);
      const parsed = JSON.parse(entry.bodyText);
      assert.equal(parsed.model, "pixverse-c1");
      assert.equal(parsed.quality, "1080p");
      assert.equal(parsed.duration, 6);
      assert.equal(parsed.off_peak, true);
      assert.equal(parsed.reference_image_urls.length, 2);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, job: { id: "v1_vid_1", status: "queued", model_label: "PixVerse C1" } }));
      return;
    }

    if ((req.url.startsWith("/api/v1/video-transition/status?") || req.url.startsWith("/api/v1/image-generation/status?")) && req.method === "GET") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      const ids = new URL(req.url, mockBaseUrl).searchParams.getAll("job_ids");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        jobs: ids.filter(id => !["missing", "omitted"].includes(id)).reverse().map(id => ({
          job_id: id, job: { id, status: "running", items: [{ status: "running" }] },
        })),
        missing_job_ids: ids.filter(id => id === "missing"),
      }));
      return;
    }

    if (req.url === "/api/v1/video-transition/v1_vid_1" && req.method === "GET") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        job: { id: "v1_vid_1", status: "completed", items: [{ status: "done", result: { file_url: "/static/exports/v1_vid_1.mp4" } }] },
      }));
      return;
    }

    if (req.url === "/api/v1/video-transition/v1_vid_1/cancel" && req.method === "POST") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, job: { id: "v1_vid_1", status: "canceled" } }));
      return;
    }

    if (req.url === "/static/out/img1.png") {
      assert.equal(req.headers["x-api-key"], "sk_live_test_key");
      assert.equal(req.headers["x-auth-token"], undefined);
      assert.equal(req.headers["authorization"], undefined);
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from(SAMPLE_PNG_BASE64, "base64"));
      return;
    }

    if (req.url === "/static/uploads/cookie-only.png") {
      if (!req.headers["x-auth-token"]) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "Owned by cookie session" }));
        return;
      }
      assert.equal(req.headers["x-auth-token"], "cookie-token-1");
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from(SAMPLE_PNG_BASE64_B, "base64"));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Not found" }));
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address();
  mockBaseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 4a. Missing API key -> 400 MAIVIDEO_API_KEY_REQUIRED (does NOT call upstream)
    mockApiKey = "";
    mockAuthCookie = "cookie-token-1";
    const missingKeyRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/status"),
      ["image-generation", "status"],
    );
    assert.equal(missingKeyRes.status, 400);
    const missingKeyJson = await missingKeyRes.json();
    assert.equal(missingKeyJson.code, "MAIVIDEO_API_KEY_REQUIRED");

    // 4b. With API key configured (no cookie needed!), all image & video calls route strictly via /api/v1/*
    mockApiKey = "sk_live_test_key";
    mockAuthCookie = "";

    const imgStatusRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/status"),
      ["image-generation", "status"],
    );
    assert.equal(imgStatusRes.status, 200);
    const imgStatusJson = await imgStatusRes.json();
    assert.equal(imgStatusJson.auth_mode, "api_key");
    assert.equal(imgStatusJson.image_quota.plan, "admin");
    assert.ok(imgStatusJson.models["gpt-image-2.6-flare"]);

    const vidStatusRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/status"),
      ["pixverse-transition", "status"],
    );
    assert.equal(vidStatusRes.status, 200);
    const vidStatusJson = await vidStatusRes.json();
    assert.equal(vidStatusJson.auth_mode, "api_key");
    assert.ok(vidStatusJson.models["pixverse-c1"]);

    // 4c. Image create/poll/cancel via JSON
    const imgCreateRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompts: ["Aged portrait"],
          model: "gpt-image-2.5-flare",
          resolution: "1440p",
          detail_level: "high",
          aspect_ratio: "9:16",
          relax_mode: true,
          reference_images: [
            { name: "ref-1.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL },
            { name: "ref-2.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL_B },
          ],
        }),
      }),
      ["image-generation", "bulk"],
    );
    assert.equal(imgCreateRes.status, 200);
    assert.equal((await imgCreateRes.json()).job.id, "v1_img_1");

    // 4d. Image create via multipart fallback also converts to /api/v1/image-generation JSON
    const imgMultipart = new FormData();
    imgMultipart.append("prompts", JSON.stringify(["Aged portrait multipart"]));
    imgMultipart.append("model", "gpt-image-2.5-flare");
    imgMultipart.append("resolution", "1440p");
    imgMultipart.append("detail_level", "high");
    imgMultipart.append("aspect_ratio", "9:16");
    imgMultipart.append("reference_image_urls", new Blob([Buffer.from(SAMPLE_PNG_BASE64, "base64")], { type: "image/png" }), "r1.png");
    imgMultipart.append("reference_image_urls", new Blob([Buffer.from(SAMPLE_PNG_BASE64_B, "base64")], { type: "image/png" }), "r2.png");
    const imgMpRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/bulk", {
        method: "POST",
        body: imgMultipart,
      }),
      ["image-generation", "bulk"],
    );
    assert.equal(imgMpRes.status, 200);
    assert.equal((await imgMpRes.json()).job.id, "v1_img_1");

    const imgPollRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/bulk/v1_img_1"),
      ["image-generation", "bulk", "v1_img_1"],
    );
    assert.equal(imgPollRes.status, 200);
    assert.equal((await imgPollRes.json()).job.status, "completed");

    const imgCancelRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/bulk/v1_img_1/cancel", { method: "POST" }),
      ["image-generation", "bulk", "v1_img_1", "cancel"],
    );
    assert.equal(imgCancelRes.status, 200);

    // 4e. Video create (JSON & multipart), poll, cancel strictly via /api/v1/video-transition
    const vidCreateRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Seamless time morph",
          model: "pixverse-c1",
          quality: "1080p",
          duration: 6,
          count: 1,
          audio: true,
          off_peak: true,
          seed: 1053703096,
          images: [
            { name: "then.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL },
            { name: "now.png", type: "image/png", data_url: SAMPLE_PNG_DATA_URL_B },
          ],
        }),
      }),
      ["pixverse-transition", "bulk"],
    );
    assert.equal(vidCreateRes.status, 200);
    assert.equal((await vidCreateRes.json()).job.id, "v1_vid_1");

    const vidMultipart = new FormData();
    vidMultipart.append("prompt", "Seamless morph multipart");
    vidMultipart.append("model", "pixverse-c1");
    vidMultipart.append("quality", "1080p");
    vidMultipart.append("duration", "6");
    vidMultipart.append("off_peak", "true");
    vidMultipart.append("images", new Blob([Buffer.from(SAMPLE_PNG_BASE64, "base64")], { type: "image/png" }), "t.png");
    vidMultipart.append("images", new Blob([Buffer.from(SAMPLE_PNG_BASE64_B, "base64")], { type: "image/png" }), "n.png");
    const vidMpRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/bulk", {
        method: "POST",
        body: vidMultipart,
      }),
      ["pixverse-transition", "bulk"],
    );
    assert.equal(vidMpRes.status, 200);
    assert.equal((await vidMpRes.json()).job.id, "v1_vid_1");

    const vidPollRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/bulk/v1_vid_1"),
      ["pixverse-transition", "bulk", "v1_vid_1"],
    );
    assert.equal(vidPollRes.status, 200);
    assert.equal((await vidPollRes.json()).job.status, "completed");

    const client = loadTsModule("app/lib/then-and-now-utils.ts", {
      fetch: (url, options) => proxyMaiVideoThenAndNowApi(
        new Request(url, options), ["pixverse-transition", "bulk", "status"],
      ),
    });
    assert.equal(client.IMAGE_POLL_INTERVAL_MS, 20_000);
    assert.equal(client.TRANSITION_POLL_INTERVAL_MS, 60_000);
    const ids = Array.from({ length: 100 }, (_, i) => "pixtrans_" + i);
    const before = upstreamLog.length;
    const batches = [];
    for await (const updates of client.fetchTransitionStatuses(
      "http://localhost:3012/api/maivideo/then-and-now",
      [...ids, "missing", "omitted", ids[0]], new AbortController().signal,
    )) batches.push(updates);
    assert.equal(upstreamLog.length - before, 2);
    assert.equal(batches[0].size, 100);
    for (const id of ids) assert.equal(batches[0].get(id).id, id);
    assert.equal(batches[1].get("missing"), null);
    assert.equal(batches[1].has("omitted"), false);
    const invalidBatch = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/bulk/status?job_ids=../bad"),
      ["pixverse-transition", "bulk", "status"],
    );
    assert.equal(invalidBatch.status, 400);
    assert.equal(upstreamLog.length - before, 2);

    const images = loadTsModule("app/lib/then-and-now-utils.ts", {
      fetch: (url, options) => proxyMaiVideoThenAndNowApi(
        new Request(url, options), ["image-generation", "bulk", "status"],
      ),
    });
    const imageUpdates = [];
    for await (const updates of images.fetchImageStatuses(
      "http://localhost:3012/api/maivideo/then-and-now",
      [...ids, "missing", "omitted", ids[0]], new AbortController().signal,
    )) imageUpdates.push(updates);
    assert.equal(upstreamLog.length - before, 4);
    assert.equal(imageUpdates[0].size, 100);
    assert.equal(imageUpdates[1].get("missing"), null);
    assert.equal(imageUpdates[1].has("omitted"), false);
    let busyCalls = 0;
    const busy = loadTsModule("app/lib/then-and-now-utils.ts", {
      fetch: async () => { busyCalls++; return new Response(null, { status: 503 }); },
    });
    for await (const updates of busy.fetchImageStatuses("", [...ids, "extra"], new AbortController().signal)) {
      assert.fail("An outage must not end any jobs: " + updates.size);
    }
    assert.equal(busyCalls, 1);

    const vidCancelRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/pixverse-transition/bulk/v1_vid_1/cancel", { method: "POST" }),
      ["pixverse-transition", "bulk", "v1_vid_1", "cancel"],
    );
    assert.equal(vidCancelRes.status, 200);

    // 4f. Static serves via X-API-Key first (even when cookie is absent or present) and falls back to cookie if 403
    mockAuthCookie = "cookie-token-1";
    const staticV1Res = await proxyMaiVideoThenAndNowStatic(
      new Request("http://localhost:3012/api/maivideo/then-and-now/static/out/img1.png"),
      ["out", "img1.png"],
    );
    assert.equal(staticV1Res.status, 200);
    assert.equal(Buffer.from(await staticV1Res.arrayBuffer()).toString("base64"), SAMPLE_PNG_BASE64);

    const staticCookieFallbackRes = await proxyMaiVideoThenAndNowStatic(
      new Request("http://localhost:3012/api/maivideo/then-and-now/static/uploads/cookie-only.png"),
      ["uploads", "cookie-only.png"],
    );
    assert.equal(staticCookieFallbackRes.status, 200);
    assert.equal(Buffer.from(await staticCookieFallbackRes.arrayBuffer()).toString("base64"), SAMPLE_PNG_BASE64_B);

    // 4g. Confirm ZERO internal MaiVideo image/transition or non-transition video-generation routes were called
    assert.equal(
      upstreamLog.some((u) => (
        u.url.startsWith("/api/image-generation")
        || u.url.startsWith("/api/pixverse-transition")
        || u.url.startsWith("/api/v1/video-generation")
      )),
      false,
      `Expected only /api/v1/image-generation and /api/v1/video-transition calls, saw: ${upstreamLog.map((u) => u.url).join(", ")}`,
    );

    // 4h. Private IP SSRF guard on import-reference-url returns 400 before any network fetch
    const ssrfRes = await proxyMaiVideoThenAndNowApi(
      new Request("http://localhost:3012/api/maivideo/then-and-now/api/image-generation/import-reference-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "http://127.0.0.1:8080/secret.png" }),
      }),
      ["image-generation", "import-reference-url"],
    );
    assert.equal(ssrfRes.status, 400);
  } finally {
    mockAuthCookie = "";
    mockApiKey = "";
    mockBaseUrl = "https://maivideo.top";
    await new Promise((resolve) => mockServer.close(resolve));
  }

  // 5. buildAuthenticatedStaticUrl checks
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

  // 6. createStoredZip produces valid PKZIP local header + EOCD
  const zipBlob = await createStoredZip([
    { name: "thenandnow1.mp4", blob: new Blob([Buffer.from("video-1-bytes")]) },
    { name: "thenandnow2.mp4", blob: new Blob([Buffer.from("video-2-bytes")]) },
  ]);
  const zipBytes = Buffer.from(await zipBlob.arrayBuffer());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, "Expected PKZIP local file header signature");
  assert.ok(zipBytes.includes(Buffer.from("thenandnow1.mp4")), "ZIP should include first filename");
  assert.ok(zipBytes.includes(Buffer.from("thenandnow2.mp4")), "ZIP should include second filename");
  assert.equal(zipBytes.readUInt32LE(zipBytes.length - 22), 0x06054b50, "Expected PKZIP end-of-central-directory signature");

  // 7. getPixVerseQueueSummary checks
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

  // 8. Static audit: all Tailwind class tokens in then-and-now-tab.tsx exist in then-and-now.css,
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

  // 9. Unit tests for list-style project management store (app/lib/then-and-now-projects.ts)
  const projectsModule = loadTsModule("app/lib/then-and-now-projects.ts");
  const {
    createThenAndNowProject,
    deleteThenAndNowProjects,
    duplicateThenAndNowProject,
    getLegacyWorkflowKeys,
    loadThenAndNowProjects,
    renameThenAndNowProject,
    summarizeWorkflowSnapshot,
    updateThenAndNowProjectSummary,
  } = projectsModule;
  const plain = (value) => JSON.parse(JSON.stringify(value));

  const createMemoryStorage = () => {
    const map = new Map();
    return {
      map,
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => { map.set(key, String(value)); },
      removeItem: (key) => { map.delete(key); },
    };
  };

  // Empty legacy storage does NOT create a phantom legacy project.
  const emptyStore = createMemoryStorage();
  assert.deepEqual(plain(loadThenAndNowProjects("then-and-now", "userA", emptyStore)), []);

  // Meaningful legacy snapshot auto-migrates once preserving exact legacy keys & DB name.
  const legacyStore = createMemoryStorage();
  const legacyKeys = getLegacyWorkflowKeys("then-and-now", "userA");
  legacyStore.setItem(legacyKeys.storageKey, JSON.stringify({
    version: 1,
    sources: [
      {
        id: "src_1",
        slotIndex: 0,
        fileKey: "source:src_1",
        then: { status: "done", fileKey: "output:src_1:then" },
        now: { status: "running", jobId: "img_1" },
      },
      {
        id: "src_2",
        slotIndex: 1,
        fileKey: "source:src_2",
        reference2: { fileKey: "source:src_2:reference:2" },
        then: { status: "idle" },
        now: { status: "idle" },
      },
    ],
    videoStates: {
      "src_1::src_2": { status: "ready", fileKey: "video:src_1::src_2" },
      "cross-0": { status: "queued", jobId: "vid_q" },
    },
    settings: { imageModel: "gpt-image-2.6-flare", videoModel: "pixverse-c1" },
  }));

  const migratedList = loadThenAndNowProjects("then-and-now", "userA", legacyStore);
  assert.equal(migratedList.length, 1);
  assert.equal(migratedList[0].id, "legacy-default");
  assert.equal(migratedList[0].isLegacy, true);
  assert.equal(migratedList[0].storageKey, legacyKeys.storageKey);
  assert.equal(migratedList[0].databaseName, legacyKeys.databaseName);
  assert.deepEqual(plain(migratedList[0].summary), {
    sourceCount: 2,
    referenceCount: 3,
    pairCount: 1,
    readyImageCount: 1,
    readyVideoCount: 1,
    activeJobCount: 2,
    imageModel: "gpt-image-2.6-flare",
    videoModel: "pixverse-c1",
  });

  // Independent per-workflow and per-user isolation: then-and-now-2 & userB stay untouched.
  assert.deepEqual(plain(loadThenAndNowProjects("then-and-now-2", "userA", legacyStore)), []);
  assert.deepEqual(plain(loadThenAndNowProjects("then-and-now", "userB", legacyStore)), []);

  // Deleting migrated project removes index entry + legacy data and does NOT re-migrate on next load.
  const deletedDbs = [];
  const delLegacyRes = await deleteThenAndNowProjects("then-and-now", "userA", ["legacy-default"], {
    storage: legacyStore,
    deleteDatabase: async (dbName) => { deletedDbs.push(dbName); },
  });
  assert.deepEqual(plain(delLegacyRes.deletedIds), ["legacy-default"]);
  assert.deepEqual(deletedDbs, [legacyKeys.databaseName]);
  assert.equal(legacyStore.getItem(legacyKeys.storageKey), null);
  assert.deepEqual(plain(loadThenAndNowProjects("then-and-now", "userA", legacyStore)), []);

  // Create, populate snapshot, rename, duplicate (copies prompts/settings, clears media), bulk delete.
  const created1 = createThenAndNowProject({ workflowId: "then-and-now-2", userScope: "userA", name: "  Hollywood   Top 30  " }, legacyStore);
  assert.equal(created1.project.name, "Hollywood Top 30");
  legacyStore.setItem(created1.project.storageKey, JSON.stringify({
    version: 1,
    sources: [{ id: "s1", slotIndex: 0, fileKey: "source:s1", then: { status: "idle" }, now: { status: "idle" } }],
    thenPrompt: "vintage portrait 1950",
    nowPrompt: "modern portrait 2026",
    transitionPrompt: "smooth age morph",
    crossTransitionPrompt: "dissolve",
    videoStates: { "s1::s2": { status: "ready", fileUrl: "/static/v.mp4" } },
    settings: { imageModel: "seedream-5.5", videoModel: "v6" },
  }));
  const refreshedSummary = summarizeWorkflowSnapshot(JSON.parse(legacyStore.getItem(created1.project.storageKey)));
  const updatedList = updateThenAndNowProjectSummary("then-and-now-2", "userA", created1.project.id, refreshedSummary, legacyStore);
  assert.equal(updatedList[0].summary.sourceCount, 1);
  assert.equal(updatedList[0].summary.readyVideoCount, 1);

  const renamedList = renameThenAndNowProject("then-and-now-2", "userA", created1.project.id, "Hollywood Updated", legacyStore);
  assert.equal(renamedList[0].name, "Hollywood Updated");

  const dup = duplicateThenAndNowProject("then-and-now-2", "userA", created1.project.id, legacyStore);
  assert.ok(dup.project);
  assert.equal(dup.project.name, "Hollywood Updated (Bản sao)");
  assert.notEqual(dup.project.storageKey, created1.project.storageKey);
  assert.notEqual(dup.project.databaseName, created1.project.databaseName);
  const dupSnapshot = JSON.parse(legacyStore.getItem(dup.project.storageKey));
  assert.equal(dupSnapshot.thenPrompt, "vintage portrait 1950");
  assert.equal(dupSnapshot.settings.imageModel, "seedream-5.5");
  assert.deepEqual(dupSnapshot.sources, []);
  assert.deepEqual(dupSnapshot.videoStates, {});

  const created2 = createThenAndNowProject({ workflowId: "then-and-now-2", userScope: "userA", name: "" }, legacyStore);
  assert.equal(created2.project.name, "Then And Now 2 #3");

  const deletedBatchDbs = [];
  const delBatch = await deleteThenAndNowProjects("then-and-now-2", "userA", [created1.project.id, dup.project.id], {
    storage: legacyStore,
    deleteDatabase: async (dbName) => { deletedBatchDbs.push(dbName); },
  });
  assert.equal(delBatch.deletedIds.length, 2);
  assert.equal(deletedBatchDbs.length, 2);
  assert.equal(delBatch.projects.length, 1);
  assert.equal(delBatch.projects[0].id, created2.project.id);

  console.log(`then-and-now.cjs: ALL PASSED (${checked.size} CSS tokens + 100% Public API v1 proxy + project list tests verified)`);
})();
