const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

function loadModule(name, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "app", "lib", `${name}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    Buffer,
    Promise,
    require: (id) => imports[id] ?? require(id),
  });
  return exports;
}

const {
  COMPRESSION_TIERS,
  FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES,
  FLOW_PER_IMAGE_MAX_ENCODED_BYTES,
  GATEWAY_INLINE_REQUEST_MAX_ENCODED_BYTES,
  MIN_REFERENCE_IMAGE_QUALITY,
  prepareGatewayReferenceImageDataUrls,
  validateGatewayReferenceImageDataUrls,
} = loadModule("gateway-reference-images");

(async () => {
  assert.deepEqual(Array.from(await prepareGatewayReferenceImageDataUrls([], "Muse.ai")), []);

  // Pass through public URLs untouched.
  const urls = ["https://example.com/a.png"];
  assert.deepEqual(Array.from(await prepareGatewayReferenceImageDataUrls(urls, "Muse.ai")), urls);

  // Reject invalid data URIs.
  assert.throws(
    () => validateGatewayReferenceImageDataUrls(["data:text/plain;base64,SGVsbG8="], "Muse.ai"),
    /Muse\.ai: ảnh tham chiếu 1/,
  );

  // Compress large 2K PNGs into JPEG within the per-image budget.
  const width = 2400;
  const height = 1350;
  const rawPixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < rawPixels.length; i += 3) {
    rawPixels[i] = (i * 13) & 255;
    rawPixels[i + 1] = (i * 29) & 255;
    rawPixels[i + 2] = (i * 53) & 255;
  }
  const largePng = await sharp(rawPixels, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const largePngDataUrl = `data:image/png;base64,${largePng.toString("base64")}`;
  assert.ok(largePngDataUrl.length > 10 * 1024 * 1024, "Test fixture PNG should exceed 10 MiB as base64");

  const prepared = await prepareGatewayReferenceImageDataUrls([largePngDataUrl, largePngDataUrl], "Muse.ai");
  assert.equal(prepared.length, 2);
  for (const item of prepared) {
    assert.ok(item.startsWith("data:image/jpeg;base64,"), "Compressed reference should be JPEG Data URI");
    const outMeta = await sharp(Buffer.from(item.split(",")[1], "base64")).metadata();
    assert.equal(outMeta.width, 2400, "Reference must keep its original width");
    assert.equal(outMeta.height, 1350, "Reference must keep its original height");
  }
  const totalBytes = prepared.reduce((sum, item) => sum + item.length, 0);
  assert.ok(totalBytes <= GATEWAY_INLINE_REQUEST_MAX_ENCODED_BYTES, `Total encoded bytes ${totalBytes} should stay within budget`);

  // Multi-image Google Flow batch (5+ high-res references) must compress every image <= 1024px & compact bytes.
  const oversizedJpeg = await sharp({
    create: { width: 2400, height: 2400, channels: 3, background: { r: 220, g: 185, b: 120 } },
  }).jpeg({ quality: 50 }).toBuffer();
  const oversizedJpegDataUrl = `data:image/jpeg;base64,${oversizedJpeg.toString("base64")}`;
  assert.ok(oversizedJpeg.length < 250 * 1024, "Fixture JPEG has small byte size despite 2400x2400 dimensions");

  const flowBatch = await prepareGatewayReferenceImageDataUrls([
    largePngDataUrl,
    largePngDataUrl,
    largePngDataUrl,
    largePngDataUrl,
    oversizedJpegDataUrl,
  ], "Flow");
  assert.equal(flowBatch.length, 5);
  const flowTotalBytes = flowBatch.reduce((sum, item) => sum + item.length, 0);
  assert.ok(flowTotalBytes <= FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES, `Flow 5-image batch ${flowTotalBytes} must stay within ${FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES}`);
  for (const item of flowBatch) {
    assert.ok(item.length <= FLOW_PER_IMAGE_MAX_ENCODED_BYTES, `Each Flow image (${item.length}) must fit per-image budget (${FLOW_PER_IMAGE_MAX_ENCODED_BYTES})`);
    const encoded = item.split(",")[1];
    const meta = await sharp(Buffer.from(encoded, "base64")).metadata();
    assert.equal(meta.format, "jpeg", "Flow must emit JPEG");
    assert.equal(meta.width, 2400, "Flow keeps original width");
  }

  // Small JPEG passed to Flow must always be converted to WebP so ImageN.webp matches payload MIME type.
  const smallJpeg = await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 90, g: 140, b: 190 } },
  }).jpeg({ quality: 60 }).toBuffer();
  const smallJpegDataUrl = `data:image/jpeg;base64,${smallJpeg.toString("base64")}`;
  const flowSmallJpeg = await prepareGatewayReferenceImageDataUrls([smallJpegDataUrl], "Flow");
  assert.equal(flowSmallJpeg.length, 1);
  assert.ok(flowSmallJpeg[0].startsWith("data:image/jpeg;base64,"), "Flow must always emit JPEG data URIs");

  // Adaptive compression should shrink further when budget is tight.
  const tightPrepared = await prepareGatewayReferenceImageDataUrls([largePngDataUrl], "Muse.ai", 300 * 1024);
  assert.ok(tightPrepared[0].length <= 300 * 1024, `Tight budget output ${tightPrepared[0].length} should fit 300 KiB`);

  // All compression tiers must keep quality >= 82% (no 75/78/68 tiers) and >= 896px; shrink dimensions instead.
  assert.equal(MIN_REFERENCE_IMAGE_QUALITY, 82);
  for (const tier of COMPRESSION_TIERS) {
    assert.ok(tier.quality >= 82, `Tier quality ${tier.quality} must be >= 82%`);
    assert.notEqual(tier.quality, 75, "Quality tier 75 must be removed");
    assert.ok(tier.maxDimension >= 896, `Tier maxDimension ${tier.maxDimension} must be >= 896px`);
  }

  // Fail clearly if even maximum compression cannot fit the budget.
  await assert.rejects(
    () => prepareGatewayReferenceImageDataUrls([largePngDataUrl], "Muse.ai", 100),
    /vượt giới hạn/,
  );

  // Every provider must emit JPEG data URIs (even for PNG with alpha).
  const alphaPng = await sharp({
    create: { width: 1400, height: 1400, channels: 4, background: { r: 60, g: 120, b: 180, alpha: 0.5 } },
  }).png().toBuffer();
  const alphaPngDataUrl = `data:image/png;base64,${alphaPng.toString("base64")}`;
  for (const providerName of ["MaiVideo", "Higgsfield", "Muse.ai", "Flow", "Seedance"]) {
    const out = await prepareGatewayReferenceImageDataUrls([alphaPngDataUrl], providerName);
    assert.equal(out.length, 1);
    assert.ok(out[0].startsWith("data:image/jpeg;base64,"), `${providerName} must emit JPEG data URIs`);
  }

  // 16:9, 9:16, and 21:9 MaiVideo images must preserve >= 300px on both edges and aspect ratio in [0.4, 2.5].
  for (const [w, h] of [[2752, 1536], [1536, 2752], [2520, 1080]]) {
    const imgBuf = await sharp({
      create: { width: w, height: h, channels: 3, background: { r: 110, g: 130, b: 150 } },
    }).png().toBuffer();
    const imgUrl = `data:image/png;base64,${imgBuf.toString("base64")}`;
    const preparedImgs = await prepareGatewayReferenceImageDataUrls([imgUrl], "MaiVideo", undefined, {
      outputFormat: "jpeg",
      validateDimensions: true,
    });
    const outMeta = await sharp(Buffer.from(preparedImgs[0].split(",")[1], "base64")).metadata();
    const outRatio = outMeta.width / outMeta.height;
    assert.ok(outMeta.width >= 300 && outMeta.height >= 300, `Output ${outMeta.width}x${outMeta.height} must be >= 300px`);
    assert.ok(outMeta.width <= 6000 && outMeta.height <= 6000, `Output ${outMeta.width}x${outMeta.height} must be <= 6000px`);
    assert.ok(outRatio >= 0.4 && outRatio <= 2.5, `Output aspect ratio ${outRatio} must be within [0.4, 2.5]`);
  }

  // validateDimensions must reject sub-300px images and out-of-range aspect ratios, while passing 1280x720.
  const small200 = `data:image/png;base64,${(await sharp({
    create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 40, b: 60 } },
  }).png().toBuffer()).toString("base64")}`;
  await assert.rejects(
    () => prepareGatewayReferenceImageDataUrls([small200], "MaiVideo", undefined, { outputFormat: "jpeg", validateDimensions: true }),
    /300–6000 px/,
  );

  const wide1800x400 = `data:image/png;base64,${(await sharp({
    create: { width: 1800, height: 400, channels: 3, background: { r: 20, g: 40, b: 60 } },
  }).png().toBuffer()).toString("base64")}`;
  await assert.rejects(
    () => prepareGatewayReferenceImageDataUrls([wide1800x400], "MaiVideo", undefined, { outputFormat: "jpeg", validateDimensions: true }),
    /0\.4–2\.5/,
  );

  const valid1280x720 = `data:image/png;base64,${(await sharp({
    create: { width: 1280, height: 720, channels: 3, background: { r: 20, g: 40, b: 60 } },
  }).png().toBuffer()).toString("base64")}`;
  const validPrepared = await prepareGatewayReferenceImageDataUrls([valid1280x720], "MaiVideo", undefined, {
    outputFormat: "jpeg",
    validateDimensions: true,
  });
  assert.ok(validPrepared[0].startsWith("data:image/jpeg;base64,"));

  // Mislabeled WebP bytes claiming data:image/jpeg must still be re-encoded to actual JPEG for MaiVideo.
  const mislabeledWebp = await sharp({
    create: { width: 400, height: 400, channels: 3, background: { r: 80, g: 110, b: 140 } },
  }).webp({ quality: 60 }).toBuffer();
  const mislabeledDataUrl = `data:image/jpeg;base64,${mislabeledWebp.toString("base64")}`;
  const reencoded = await prepareGatewayReferenceImageDataUrls([mislabeledDataUrl], "MaiVideo", undefined, {
    outputFormat: "jpeg",
    validateDimensions: true,
  });
  assert.ok(reencoded[0].startsWith("data:image/jpeg;base64,"));
  const reencodedMeta = await sharp(Buffer.from(reencoded[0].split(",")[1], "base64")).metadata();
  assert.equal(reencodedMeta.format, "jpeg", "Mislabeled WebP input must be decoded and re-encoded as real JPEG");

  // Nov AI uploads each image on its own, so it reuses the Flow profile (JPEG q95 first, <= 2 MiB each)
  // without the Flow-only total request budget, even for 9 images.
  const novAiBatch = await prepareGatewayReferenceImageDataUrls(
    Array.from({ length: 9 }, () => largePngDataUrl),
    "Nov AI",
    undefined,
    { profile: "flow", perImageBudgetOnly: true },
  );
  assert.equal(novAiBatch.length, 9);
  for (const item of novAiBatch) {
    assert.ok(item.startsWith("data:image/jpeg;base64,"), "Nov AI (Flow profile) must emit JPEG data URIs");
    assert.ok(item.length <= FLOW_PER_IMAGE_MAX_ENCODED_BYTES, `Nov AI image (${item.length}) must fit the Flow per-image budget`);
    const novMeta = await sharp(Buffer.from(item.split(",")[1], "base64")).metadata();
    assert.equal(novMeta.width, 2400, "Nov AI keeps original width");
  }

  // A PNG under 2 MiB becomes JPEG quality 95 at its ORIGINAL dimensions (no downscale, no extra compression).
  const smoothPng = await sharp({
    create: { width: 2048, height: 1152, channels: 3, background: { r: 180, g: 140, b: 100 } },
  }).png().toBuffer();
  const smoothOut = await prepareGatewayReferenceImageDataUrls([`data:image/png;base64,${smoothPng.toString("base64")}`], "Flow");
  assert.ok(smoothOut[0].startsWith("data:image/jpeg;base64,"), "PNG must be converted to JPEG");
  const smoothMeta = await sharp(Buffer.from(smoothOut[0].split(",")[1], "base64")).metadata();
  assert.equal(smoothMeta.width, 2048, "PNG under 2 MiB must keep its original width");
  assert.equal(smoothMeta.height, 1152, "PNG under 2 MiB must keep its original height");

  console.log("Passed gateway reference image validation, Flow multi-image compression, and budget tests.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
