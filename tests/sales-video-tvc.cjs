const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

function load(name, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, "../app/lib", `${name}.ts`), "utf8");
  const context = {
    exports: {},
    require: (mod) => dependencies[mod] ?? require(mod),
    process,
    Buffer,
    URL,
    AbortSignal,
    FormData,
    File,
    Request,
    Response,
  };
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  vm.runInNewContext(outputText, context);
  return context.exports;
}

(async () => {
  const projectTypes = load("project-types");
  const mediaSettings = load("media-generation-settings", { "./project-types": projectTypes });
  const templates = load("sales-video-templates", { "./media-generation-settings": mediaSettings });
  const publishing = load("publishing-package", { "./sales-video-templates": templates });

  // 1. Template resolution & separation from UGC industry list
  assert.equal(templates.isSalesVideoTvcTemplate("tvc"), true);
  assert.equal(templates.isSalesVideoTvcTemplate("general"), false);
  assert.equal(templates.isSalesVideoTvcTemplate(""), false);
  assert.equal(templates.salesVideoTemplates.some((item) => item.id === "tvc"), false);
  const tvcTemplate = templates.findSalesVideoProductTemplate("tvc");
  assert.equal(tvcTemplate?.id, "tvc");
  assert.equal(tvcTemplate?.name, "Video TVC quảng cáo");
  assert.equal(templates.findSalesVideoProductTemplate("beauty")?.id, "beauty");
  assert(templates.salesVideoTvcStyles.length >= 4);
  assert(templates.salesVideoTvcVoiceModes.length === 2);

  // 2. Reference locks for product-only vs brand ambassador TVC
  const productOnlyLock = templates.salesVideoTvcReferenceLock(2, false);
  assert.match(productOnlyLock, /PRODUCT-ONLY TVC/);
  assert.match(productOnlyLock, /@Image1 is the one primary hero product image/);
  assert.match(productOnlyLock, /@Image2 provide secondary details/);
  assert.equal(/presenter|ambassador/i.test(productOnlyLock), false);

  const ambassadorLowerLock = templates.salesVideoTvcReferenceLock(2, true, { lowercaseTokens: true });
  assert.match(ambassadorLowerLock, /BRAND AMBASSADOR TVC/);
  assert.match(ambassadorLowerLock, /@image1 is the only talent\/brand ambassador/);
  assert.match(ambassadorLowerLock, /@image2 is the one primary hero product image/);
  assert.match(ambassadorLowerLock, /@image3/);

  const flowProductOnly = templates.salesVideoTvcInstructionForImages(1, false, { flowTokens: true });
  assert.match(flowProductOnly, /@Image1\.webp/);

  // 3. minImageCount filtering on video model helpers
  const singleRefGatewayModel = {
    id: "single-ref-flow",
    label: "Single Ref Flow",
    provider: "flow",
    qualities: ["720p"],
    aspectRatios: ["16:9", "9:16"],
    minDurationSec: 5,
    maxDurationSec: 15,
    supportedDurationsSec: [10, 15],
    maxReferenceImages: 1,
    supportsAudio: true,
    promptMaxLength: 5000,
  };
  assert.equal(templates.salesVideoGatewayVideoModels([singleRefGatewayModel], undefined, "16:9", true).length, 0);
  assert.equal(templates.salesVideoGatewayVideoModels([singleRefGatewayModel], undefined, "16:9", true, 1).length, 1);

  // 4. Publishing prompt includes TVC brand, style, slogan, CTA, and accurate reference mapping
  const productOnlyPrompt = publishing.buildSalesVideoPublishingPrompt({
    id: "11111111-1111-4111-8111-111111111111",
    title: "Serum Phục Hồi Ban Đêm",
    template: "Video TVC quảng cáo",
    model: "Seedance",
    createdAt: new Date().toISOString(),
    status: "ready",
    details: {
      templateId: "tvc",
      videoFormat: "tvc",
      brandName: "Lumière Lab",
      tvcStyle: "cinematic_luxury",
      tvcSlogan: "Đánh thức làn da rạng rỡ",
      tvcCta: "Khám phá ngay tại cửa hàng chính hãng",
      tvcIndustry: "beauty",
      hasPresenter: false,
      product: "Serum Phục Hồi Ban Đêm 30ml",
      ratio: "16:9",
      language: "Tiếng Việt",
      heroBenefit: "Thẩm thấu nhanh",
      painPoint: "Bình minh trong phòng ngủ tối giản",
      promptSegments: [{ start: 0, duration: 15, prompt: "Cinematic packshot reveal" }],
      script: "Đánh thức làn da rạng rỡ.",
    },
  });
  assert.match(productOnlyPrompt, /Lumière Lab/);
  assert.match(productOnlyPrompt, /Điện ảnh & Cao cấp/);
  assert.match(productOnlyPrompt, /Đánh thức làn da rạng rỡ/);
  assert.match(productOnlyPrompt, /Khám phá ngay tại cửa hàng chính hãng/);
  assert.match(productOnlyPrompt, /sản phẩm chính @Image1/);

  // 5. Guide file and tvc.webp cover asset exist and are valid
  const guidePath = path.join(__dirname, "../prompts/sales-video-tvc-code-agent-guide.md");
  const guideContent = fs.readFileSync(guidePath, "utf8");
  assert(guideContent.includes("PRODUCT-ONLY") || guideContent.includes("Product-Only"));
  assert(guideContent.includes("REFERENCE LOCK"));

  const coverPath = path.join(__dirname, "../public/sales-video/templates/tvc.webp");
  const coverMeta = await sharp(coverPath).metadata();
  assert.equal(coverMeta.format, "webp");
  assert.equal(coverMeta.width, 640);
  assert.equal(coverMeta.height, 360);

  // 6. Product-research handoff supports TVC without requiring presenter profile
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "storyai-tvc-handoff-"));
  try {
    const sampleWebp = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 240, g: 200, b: 140 } },
    }).webp().toBuffer();
    const imgFile = path.join(tmpDir, "product-0.webp");
    fs.writeFileSync(imgFile, sampleWebp);

    const jobId = "44444444-4444-4444-8444-444444444444";
    const productId = "55555555-5555-4555-8555-555555555555";
    const capturedForms = [];
    let savedJob = null;

    const fakeJob = {
      id: jobId,
      title: "Test Job",
      status: "completed",
      config: {
        sources: ["shopee_analytics"],
        shopeeUrl: "https://example.com",
        tiktokUrl: "https://example.com",
        categoryHint: "Mỹ phẩm",
        maxProducts: 5,
        criteria: "test",
        defaultVideoSettings: {
          ratio: "9:16",
          duration: 15,
          language: "Tiếng Việt",
          model: "maivideo:seedance-2.0-fast",
          postProcessTextOverlayEnabled: true,
        },
      },
      products: [
        {
          id: productId,
          source: "shopee_analytics",
          name: "Serum Phục Hồi Ban Đêm 30ml",
          productUrl: "https://shopee.vn/product/1/2",
          affiliateUrl: "",
          priceText: "320.000đ",
          salesMetric: "+500/7d",
          trendReason: "Trending",
          templateId: "beauty",
          targetAudience: "office_women",
          hookStyle: "pain",
          facts: "30ml",
          painPoint: "Da thiếu ẩm ban đêm",
          heroBenefit: "Thẩm thấu nhanh",
          minorFlaw: "",
          imageCount: 1,
          sourceImageUrls: [],
          approvalStatus: "pending",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const researchService = load("product-research-service", {
      "next/server": { NextResponse: Response },
      "../api/sales-video/ugc/route": {
        POST: async (req) => {
          const formData = await req.formData();
          capturedForms.push(formData);
          return new Response(JSON.stringify({
            project: {
              id: "66666666-6666-4666-8666-666666666666",
              title: formData.get("title"),
              template: "Video TVC quảng cáo",
              model: "Seedance",
              createdAt: new Date().toISOString(),
              status: "processing",
            },
          }), { status: 202, headers: { "Content-Type": "application/json" } });
        },
      },
      "./product-research-crawler": { searchAdditionalProductImages: async () => [] },
      "./product-research-storage": {
        getPresenterProfile: async () => undefined,
        getProductResearchJob: async () => fakeJob,
        listPresenterProfiles: async () => [],
        normalizeBufferToWebp: async (buf) => buf,
        presenterImagePath: () => path.join(tmpDir, "missing-presenter.webp"),
        researchProductImagePath: () => imgFile,
        saveProductResearchJob: async (_uid, job) => { savedJob = job; },
        saveResearchProductImage: async () => imgFile,
      },
      "./public-product-page": { downloadPublicImageBuffer: async () => sampleWebp },
      "./sales-video-templates": templates,
    });

    // UGC without presenter fails cleanly with 400
    const ugcWithoutPresenter = await researchService.createSalesVideosFromResearchJob({
      userId: "user-1",
      cookie: "c=1",
      jobId,
      productIds: [productId],
      videoFormat: "ugc",
    });
    assert.equal(ugcWithoutPresenter.status, 400);

    // TVC without presenter succeeds (product-only TVC)
    const tvcResult = await researchService.createSalesVideosFromResearchJob({
      userId: "user-1",
      cookie: "c=1",
      jobId,
      productIds: [productId],
      videoFormat: "tvc",
      tvcStyle: "studio_packshot",
    });
    assert.equal(tvcResult.status, 200);
    assert.equal(tvcResult.created.length, 1);
    assert.equal(capturedForms.length, 1);
    const submitted = capturedForms[0];
    assert.equal(submitted.get("template"), "tvc");
    assert.equal(submitted.get("tvcIndustry"), "beauty");
    assert.equal(submitted.get("tvcStyle"), "studio_packshot");
    assert.equal(submitted.get("tvcVoiceMode"), "voiceover");
    assert.equal(submitted.get("ratio"), "16:9");
    assert.equal(submitted.get("postProcessTextOverlayEnabled"), "0");
    assert.equal(submitted.get("presenter"), null);
    assert(submitted.get("primaryProductImage") instanceof File);
    assert.equal(savedJob?.products?.[0]?.salesVideoProjectId, "66666666-6666-4666-8666-666666666666");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("Passed TVC templates, reference lock, model filter, publishing prompt, product-research handoff, guide, and artwork checks.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
