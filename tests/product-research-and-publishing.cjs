const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const sharp = require("sharp");
const ts = require("typescript");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-product-research-"));
process.env.STORYAI_DATA_DIR = root;

function loadTs(relPath, extraDeps = {}) {
  const fullPath = path.join(__dirname, "..", relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    require: (id) => extraDeps[id] ?? require(id),
    process,
    Buffer,
    URL,
    AbortSignal,
    console,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
  };
  vm.runInNewContext(outputText, context);
  return mod.exports;
}

(async () => {
  const dataDir = loadTs("app/lib/data-directory.ts");
  const storage = loadTs("app/lib/product-research-storage.ts", {
    "./data-directory": dataDir,
  });
  const templates = loadTs("app/lib/sales-video-templates.ts", {
    "./media-generation-settings": {
      isHiggsfieldMagi2Model: () => false,
      isHiggsfieldSeedanceModel: () => false,
      isHiggsfieldWanModel: () => false,
    },
  });
  const publishing = loadTs("app/lib/publishing-package.ts", {
    "./sales-video-templates": templates,
  });
  const overlayFonts = loadTs("app/lib/overlay-fonts.ts");
  const thumbnailOverlay = loadTs("app/lib/thumbnail-overlay.ts", {
    "./overlay-fonts": overlayFonts,
  });

  // 1. Test Presenter Profile CRUD & WebP normalization
  const userId = "test-user-aff";
  const samplePng = await sharp({
    create: { width: 120, height: 160, channels: 3, background: { r: 220, g: 200, b: 180 } },
  }).png().toBuffer();

  const profileId = "11111111-1111-4111-8111-111111111111";
  const now = new Date().toISOString();
  const savedProfile = await storage.savePresenterProfile(
    userId,
    {
      id: profileId,
      name: "Minh Anh",
      isDefault: true,
      targetAudience: "office_women",
      hookStyle: "pain",
      notes: "Áo sơ mi trắng",
      createdAt: now,
      updatedAt: now,
    },
    samplePng,
  );
  assert.equal(savedProfile.isDefault, true);
  const profiles = await storage.listPresenterProfiles(userId);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].id, profileId);
  assert(fs.existsSync(storage.presenterImagePath(userId, profileId)));

  // 2. Test Research Job CRUD, getLatestPendingResearchJob & product image saving
  const jobId = "22222222-2222-4222-8222-222222222222";
  const prodId = "33333333-3333-4333-8333-333333333333";
  await storage.saveProductResearchJob(userId, {
    id: jobId,
    title: "Test Research",
    status: "pending",
    config: {
      sources: ["shopee_analytics"],
      shopeeUrl: "https://www.shopeeanalytics.com/vn/search/trends?time=7d&cat=100017",
      tiktokUrl: "https://shop.tiktok.com",
      categoryHint: "Gia dụng",
      maxProducts: 5,
      criteria: "Tăng trưởng nhanh",
      defaultVideoSettings: {
        ratio: "9:16",
        duration: 15,
        language: "Tiếng Việt",
        model: "maivideo:seedance-2.0-fast",
        postProcessTextOverlayEnabled: true,
      },
    },
    products: [],
    createdAt: now,
    updatedAt: now,
  });

  const pending = await storage.getLatestPendingResearchJob(userId);
  assert.equal(pending?.id, jobId);

  const savedImgPath = await storage.saveResearchProductImage(userId, jobId, prodId, 0, samplePng);
  const savedMeta = await sharp(savedImgPath).metadata();
  assert.equal(savedMeta.format, "webp");

  // Path traversal / invalid UUID guard
  assert.throws(() => storage.researchProductImagePath(userId, "../bad", prodId, 0));
  assert.throws(() => storage.researchProductImagePath(userId, jobId, prodId, 99));

  // 3. Test PhimAI Publishing Prompt & Normalization
  const prompt = publishing.buildSalesVideoPublishingPrompt({
    id: "44444444-4444-4444-8444-444444444444",
    title: "Máy hút bụi mini",
    template: "Gia dụng",
    model: "Seedance 2.0",
    createdAt: now,
    status: "ready",
    details: {
      templateId: "home",
      product: "Máy hút bụi cầm tay mini 2 trong 1",
      facts: "Hút bụi bàn phím và khe cửa sổ",
      painPoint: "Bụi kẹt khe bàn phím lau mãi không sạch",
      heroBenefit: "Đầu hút dẹt gom sạch vụn bánh trong 5 giây",
      ratio: "9:16",
      language: "Tiếng Việt",
      claimCategory: "general",
    },
  });
  assert.match(prompt, /PHIM AI PUBLISHING STANDARD/i);
  assert.match(prompt, /4 PHƯƠNG ÁN THUMBNAIL/i);
  assert.ok(prompt.includes("thumbnails[3] cho titles[3]"));
  assert.match(prompt, /≤60 ký tự/);
  assert.match(prompt, /9:16/);

  const normalized = publishing.normalizeSalesVideoPublishingSet({
    key_keyword: "hút bụi mini",
    titles: [
      { title: "Hút bụi mini này có đáng tiền?", hook: "Test thực tế khe bàn phím", angle: "Nghi ngờ" },
      { title: "Bụi bàn phím sạch bay sau 5s?", hook: "Demo trực diện", angle: "Tốc độ" },
      { title: "Đừng mua máy hút bụi nếu chưa xem", hook: "Cảnh báo chọn nhầm", angle: "Cảnh báo" },
      { title: "So kè máy hút bụi mini 200k", hook: "Test lực hút", angle: "So sánh" },
      { title: "Extra capped 5th", hook: "Hook 5", angle: "Extra" },
      { title: "Extra dropped 6th", hook: "Hook 6", angle: "Drop" },
    ],
    thumbnails: [
      { concept: "C1", prompt: "Presenter shocked holding vacuum @Image1 @Image2", overlay_text: "SẠCH TRONG 5S?", layout_note: "Phía trên trống" },
      { concept: "C2", prompt: "Macro dust suction", overlay_text: "ĐÁNG TIỀN?", layout_note: "Phía dưới mảng nền đỏ" },
      { concept: "C3", prompt: "Side by side clean", overlay_text: "ĐỪNG MUA VỘI", layout_note: "Phía trên" },
      { concept: "C4", prompt: "Price comparison close up", overlay_text: "200K ĐÁNG KHÔNG?", layout_note: "Phía trên" },
    ],
    caption: "Test thử em hút bụi mini gọn nhẹ cho góc làm việc.",
    hashtags: ["hutbuimini", "#reviewgiadung"],
  });
  assert(normalized);
  assert.equal(normalized.titles.length, 5);
  assert.equal(normalized.thumbnails.length, 4);
  assert.deepEqual(normalized.hashtags, ["#hutbuimini", "#reviewgiadung"]);
  assert.equal(publishing.normalizeSalesVideoPublishingSet({ titles: [] }), undefined);

  // 4. Test Vertical (9:16) and Horizontal (16:9) Thumbnail Overlay Rendering
  const portraitBase = path.join(root, "portrait-base.png");
  const portraitOut = path.join(root, "portrait-out.png");
  await sharp({
    create: { width: 720, height: 1280, channels: 3, background: { r: 24, g: 30, b: 48 } },
  }).png().toFile(portraitBase);
  await thumbnailOverlay.renderThumbnailOverlay({
    baseImagePath: portraitBase,
    outputPath: portraitOut,
    overlayText: "ĐÁNG TIỀN KHÔNG?",
    layoutNote: "Đặt chữ phía trên mảng nền đỏ",
    prompt: "Vertical 9:16 portrait",
  });
  const portraitMeta = await sharp(portraitOut).metadata();
  assert.equal(portraitMeta.width, 720);
  assert.equal(portraitMeta.height, 1280);

  const landscapeBase = path.join(root, "landscape-base.png");
  const landscapeOut = path.join(root, "landscape-out.png");
  await sharp({
    create: { width: 1280, height: 720, channels: 3, background: { r: 24, g: 30, b: 48 } },
  }).png().toFile(landscapeBase);
  await thumbnailOverlay.renderThumbnailOverlay({
    baseImagePath: landscapeBase,
    outputPath: landscapeOut,
    overlayText: "SỰ THẬT BẤT NGỜ",
    layoutNote: "Bên phải trống",
  });
  const landscapeMeta = await sharp(landscapeOut).metadata();
  assert.equal(landscapeMeta.width, 1280);
  assert.equal(landscapeMeta.height, 720);

  // 5. Test Crawler helpers (login/CAPTCHA gate detection + HTML candidate extraction)
  const crawler = loadTs("app/lib/product-research-crawler.ts", {
    "playwright-core": { chromium: {} },
    "./motion-video-ingest": { resolveCreateVideoBrowser: async () => undefined },
    "./public-product-page": {
      isPublicIp: () => true,
      readPublicProductPage: async () => "",
      validatePublicHttpsUrl: async (u) => new URL(u),
    },
  });

  const captchaGate = crawler.detectResearchGate("Verify you are human", "Please complete Cloudflare Turnstile captcha", 0, 0);
  assert.equal(captchaGate.blocked, true);
  const loginGate = crawler.detectResearchGate("Sign in - TikTok Shop Affiliate", "Log in to continue", 0, 0);
  assert.equal(loginGate.blocked, true);
  const okGate = crawler.detectResearchGate("Shopee Analytics Trends", "Top trending products list", 5, 1);
  assert.equal(okGate.blocked, false);

  const htmlCandidates = crawler.extractHtmlSummaryCandidates(
    `<div><a href="/product/mini-fan"><img src="/img/fan.jpg"/>Quạt mini cầm tay siêu mát 159.000đ</a></div>`,
    "https://www.shopeeanalytics.com/vn/search/trends",
    "shopee_analytics",
  );
  assert.equal(htmlCandidates.length, 1);
  assert.equal(htmlCandidates[0].productUrl, "https://www.shopeeanalytics.com/product/mini-fan");
  assert.deepEqual(Array.from(htmlCandidates[0].imageUrls), ["https://www.shopeeanalytics.com/img/fan.jpg"]);

  // 6. Test Code Agent CLI Research Worker prompt & schema validation
  const worker = loadTs("app/lib/product-research-worker.ts", {
    "./coding-agent-cli": { generateWithCodingAgent: async () => ({}) },
    "./product-research-crawler": crawler,
    "./product-research-service": { applyAgentResearchResults: async () => ({ job: {}, imageWarnings: [] }) },
    "./product-research-storage": storage,
    "./sales-video-templates": templates,
    "./script-provider": { resolveConfiguredCodingAgent: async () => undefined },
  });

  const researchPrompt = worker.buildCodeAgentResearchPrompt(
    {
      id: jobId,
      title: "Test Research",
      status: "in_progress",
      config: {
        sources: ["shopee_analytics"],
        shopeeUrl: "https://www.shopeeanalytics.com/vn/search/trends?time=7d&cat=100017",
        tiktokUrl: "https://shop.tiktok.com",
        categoryHint: "Đồ gia dụng",
        maxProducts: 5,
        criteria: "Dễ demo 15s",
        defaultVideoSettings: {
          ratio: "9:16",
          duration: 15,
          language: "Tiếng Việt",
          model: "maivideo:seedance-2.0-fast",
          postProcessTextOverlayEnabled: true,
        },
      },
      products: [],
      createdAt: now,
      updatedAt: now,
    },
    [
      {
        source: "shopee_analytics",
        url: "https://www.shopeeanalytics.com/vn/search/trends?time=7d&cat=100017",
        status: "ok",
        note: "OK",
        pageTitle: "Trends",
        pageText: "Quạt mini cầm tay bán chạy",
        candidates: htmlCandidates,
        jsonSnippets: [],
      },
    ],
  );
  assert.match(researchPrompt, /<crawled_source_data>/);
  assert.match(researchPrompt, /Quạt mini cầm tay/);

  const parsedWorkerOut = worker.agentResearchResponseSchema.safeParse({
    agentNote: "Tìm thấy 1 sản phẩm phù hợp",
    products: [
      {
        candidateId: "S1",
        source: "shopee_analytics",
        name: "Quạt mini cầm tay",
        productUrl: "https://www.shopeeanalytics.com/product/mini-fan",
        templateId: "home",
        painPoint: "Ra đường trời nắng nóng bí bách",
        heroBenefit: "Gió mạnh 3 cấp độ bỏ túi gọn nhẹ",
        imageUrls: ["https://www.shopeeanalytics.com/img/fan.jpg"],
      },
    ],
  });
  assert.equal(parsedWorkerOut.success, true);

  // 7. Test Shopee image upgrade, TikTok JSON extraction, and candidate reconciliation backfill
  const upgraded = crawler.upgradeShopeeImageUrl("https://down-bs-vn.img.susercontent.com/vn-11134207-abc_tn");
  assert.equal(upgraded.primary, "https://down-bs-vn.img.susercontent.com/vn-11134207-abc");
  assert.equal(upgraded.fallback, "https://down-bs-vn.img.susercontent.com/vn-11134207-abc_tn");

  const tiktokJson = JSON.stringify({
    code: 0,
    data: {
      productList: [
        {
          product_id: "1729498396167015159",
          title: "Kem Rửa Mặt Hada Labo 80g",
          image: {
            url_list: [
              "https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1",
              "https://p19-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1",
            ],
          },
          product_price_info: {
            sale_price_format: "89.000",
            origin_price_format: "110.000",
            currency_symbol: "₫",
            discount_format: "19%",
          },
          sold_info: { format_sold_count: "12.5K" },
          rate_info: { score: 4.9 },
        },
      ],
    },
  });
  const tiktokExtracted = crawler.extractTikTokProductsFromJson(tiktokJson);
  assert.equal(tiktokExtracted.length, 1);
  assert.equal(tiktokExtracted[0].productUrl, "https://shop.tiktok.com/vn/pdp/1729498396167015159");
  assert.equal(tiktokExtracted[0].imageUrls[0], "https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1");
  assert.equal(tiktokExtracted[0].imageFallbackUrls[0], "https://p19-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1");

  const reconciled = worker.reconcileProductsWithCandidates(
    [
      {
        candidateId: "T1",
        source: "tiktok_shop",
        name: "Kem Rửa Mặt Hada Labo 80g",
        productUrl: "",
        affiliateUrl: "",
        priceText: "",
        salesMetric: "",
        trendReason: "Bán chạy",
        templateId: "beauty",
        targetAudience: "office_women",
        hookStyle: "pain",
        facts: "80g",
        painPoint: "Da dầu dễ bít tắc",
        heroBenefit: "Làm sạch dịu nhẹ",
        minorFlaw: "",
        imageUrls: [],
      },
    ],
    [
      {
        source: "tiktok_shop",
        url: "https://shop.tiktok.com",
        status: "ok",
        note: "ok",
        pageTitle: "TikTok Shop",
        pageText: "",
        candidates: [{ ...tiktokExtracted[0], candidateId: "T1" }],
        jsonSnippets: [],
      },
    ],
  );
  assert.equal(reconciled[0].productUrl, "https://shop.tiktok.com/vn/pdp/1729498396167015159");
  assert.equal(reconciled[0].affiliateUrl, "https://shop.tiktok.com/vn/pdp/1729498396167015159");
  assert.equal(reconciled[0].imageUrls[0], "https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1");
  assert.equal(reconciled[0].imageFallbackUrls[0], "https://p19-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img1.webp?dr=1");

  // 8. Test deeply nested TikTok __MODERN_ROUTER_DATA__ (>8 levels deep)
  const deepNestedJson = JSON.stringify({
    loaderData: {
      route: {
        page: {
          sections: [
            {
              blocks: [
                {
                  content: {
                    data: {
                      productList: [
                        {
                          product_base: {
                            product_id: "1732803806086924044",
                            title: "Miếng dán vùng bụng nâng cấp",
                            image: {
                              url_list: ["https://p16-oec-sg.ibyteimg.com/deep-img.webp"],
                            },
                            product_price_info: {
                              sale_price_format: "142.526",
                              currency_symbol: "₫",
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  });
  const deepExtracted = crawler.extractTikTokProductsFromJson(deepNestedJson);
  assert.equal(deepExtracted.length, 1);
  assert.equal(deepExtracted[0].productUrl, "https://shop.tiktok.com/vn/pdp/1732803806086924044");
  assert.equal(deepExtracted[0].imageUrls[0], "https://p16-oec-sg.ibyteimg.com/deep-img.webp");

  // 9. Test multi-image query builder, Bing image extraction, and primary image swap
  const builtQuery = crawler.buildProductImageSearchQuery(
    "[FREESHIP] Quần Tất BT10 BEBECHIC Tàng Hình (0D/5D) | Mall Chính Hãng",
    "shopee_analytics",
  );
  assert.equal(builtQuery, "Quần Tất BT10 BEBECHIC Tàng Hình shopee");

  const fakeBingHtml = [
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://example.com/other.jpg&quot;}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://down-vn.img.susercontent.com/file/vn-11134207-abc_tn&quot;}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://down-vn.img.susercontent.com/file/vn-11134207-abc&quot;}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://i.ytimg.com/vi/skip/hqdefault.jpg&quot;}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://cdn.site/favicon.svg&quot;}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://p16-oec-sg.ibyteimg.com/tos-img2.webp&amp;dr=1&quot;}"></a>`,
  ].join("\n");
  const bingExtracted = Array.from(crawler.extractBingImageUrls(fakeBingHtml));
  assert.deepEqual(bingExtracted, [
    "https://down-vn.img.susercontent.com/file/vn-11134207-abc",
    "https://p16-oec-sg.ibyteimg.com/tos-img2.webp&dr=1",
    "https://example.com/other.jpg",
  ]);

  const redPng = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 20, b: 20 } },
  }).png().toBuffer();
  const bluePng = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 60, b: 220 } },
  }).png().toBuffer();

  const swapProductId = "00000000-0000-4000-8000-000000000999";
  const savedZeroPath = await storage.saveResearchProductImage(userId, jobId, swapProductId, 0, redPng);
  const savedOnePath = await storage.saveResearchProductImage(userId, jobId, swapProductId, 1, bluePng);
  const beforeZero = fs.readFileSync(savedZeroPath);
  const beforeOne = fs.readFileSync(savedOnePath);
  assert.notEqual(Buffer.compare(beforeZero, beforeOne), 0);

  await storage.swapResearchProductPrimaryImage(userId, jobId, swapProductId, 1);
  const afterZero = fs.readFileSync(savedZeroPath);
  const afterOne = fs.readFileSync(savedOnePath);
  assert.equal(Buffer.compare(afterZero, beforeOne), 0);
  assert.equal(Buffer.compare(afterOne, beforeZero), 0);

  console.log("Passed product-research storage, crawler, worker, multi-image helpers, PhimAI publishing package, and 9:16/16:9 thumbnail overlay tests.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(root, { recursive: true, force: true }));
