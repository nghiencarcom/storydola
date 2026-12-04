import net from "node:net";
import { chromium } from "playwright-core";
import { resolveCreateVideoBrowser } from "./motion-video-ingest";
import { isPublicIp, readPublicProductPage, validatePublicHttpsUrl } from "./public-product-page";

export type CrawledCandidate = {
  candidateId?: string;
  source: "shopee_analytics" | "tiktok_shop";
  name: string;
  productUrl: string;
  priceText: string;
  salesMetric: string;
  imageUrls: string[];
  imageFallbackUrls?: string[];
  snippet: string;
};

export type SourceCrawlResult = {
  source: "shopee_analytics" | "tiktok_shop";
  url: string;
  status: "ok" | "blocked" | "error";
  note: string;
  pageTitle: string;
  pageText: string;
  candidates: CrawledCandidate[];
  jsonSnippets: string[];
};

const MAX_JSON_SNIPPETS = 8;
const MAX_JSON_BYTES = 2_000_000;
const MAX_PAGE_TEXT = 12_000;

export function upgradeShopeeImageUrl(rawUrl: string): { primary: string; fallback?: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { primary: "" };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" && /susercontent\.com$/i.test(parsed.hostname) && /_tn$/i.test(parsed.pathname)) {
      const fullUrl = new URL(parsed.toString());
      fullUrl.pathname = fullUrl.pathname.replace(/_tn$/i, "");
      return { primary: fullUrl.toString(), fallback: trimmed };
    }
  } catch {
    // Keep raw URL if unparseable.
  }
  return { primary: trimmed };
}

function collectProductLists(node: unknown, out: Array<Record<string, unknown>>, depth = 0) {
  if (!node || typeof node !== "object" || depth > 18 || out.length >= 100) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        const inner = (rec.product_base && typeof rec.product_base === "object" ? rec.product_base : rec.product_info && typeof rec.product_info === "object" ? rec.product_info : rec) as Record<string, unknown>;
        if ((typeof inner.product_id === "string" || typeof inner.product_id === "number") && typeof inner.title === "string") {
          out.push(inner);
          continue;
        }
        if ((typeof rec.product_id === "string" || typeof rec.product_id === "number") && typeof rec.title === "string") {
          out.push(rec);
          continue;
        }
      }
      collectProductLists(item, out, depth + 1);
    }
    return;
  }
  for (const value of Object.values(node as Record<string, unknown>)) {
    collectProductLists(value, out, depth + 1);
  }
}

export function extractTikTokProductsFromJson(rawJson: string): CrawledCandidate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const rawItems: Array<Record<string, unknown>> = [];
  collectProductLists(parsed, rawItems);
  if (!rawItems.length) return [];

  const seenIds = new Set<string>();
  const candidates: CrawledCandidate[] = [];
  for (const item of rawItems) {
    if (candidates.length >= 40) break;
    const productId = String(item.product_id || "").trim();
    const title = typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim() : "";
    if (!productId || !title || seenIds.has(productId)) continue;
    seenIds.add(productId);

    const seoSlug = typeof item.seo_url === "string" && item.seo_url.trim()
      ? item.seo_url.trim().replace(/^\/+|\/+$/g, "")
      : "";
    const productUrl = seoSlug
      ? `https://shop.tiktok.com/vn/pdp/${encodeURIComponent(seoSlug)}/${encodeURIComponent(productId)}`
      : `https://shop.tiktok.com/vn/pdp/${encodeURIComponent(productId)}`;

    const imageObj = item.image && typeof item.image === "object"
      ? (item.image as Record<string, unknown>)
      : Array.isArray(item.images) && item.images[0] && typeof item.images[0] === "object"
        ? (item.images[0] as Record<string, unknown>)
        : undefined;
    const urlList = Array.isArray(imageObj?.url_list)
      ? imageObj.url_list.map((u) => String(u || "").trim()).filter((u) => /^https:\/\//i.test(u))
      : [];

    const priceInfo = item.product_price_info && typeof item.product_price_info === "object"
      ? (item.product_price_info as Record<string, unknown>)
      : undefined;
    const saleFormatted = typeof priceInfo?.sale_price_format === "string" ? priceInfo.sale_price_format : "";
    const symbol = typeof priceInfo?.currency_symbol === "string" ? priceInfo.currency_symbol : "₫";
    const discount = typeof priceInfo?.discount_format === "string" ? priceInfo.discount_format : "";
    const originFormatted = typeof priceInfo?.origin_price_format === "string" ? priceInfo.origin_price_format : "";
    const priceText = saleFormatted
      ? `${saleFormatted}${symbol}${discount ? ` (-${discount.replace(/^-/, "")})` : ""}${originFormatted ? ` (giá gốc ${originFormatted}${symbol})` : ""}`
      : "";

    const soldInfo = item.sold_info && typeof item.sold_info === "object"
      ? (item.sold_info as Record<string, unknown>)
      : undefined;
    const soldText = typeof soldInfo?.format_sold_count === "string"
      ? soldInfo.format_sold_count
      : typeof soldInfo?.sold_count === "number" || typeof soldInfo?.sold_count === "string"
        ? String(soldInfo.sold_count)
        : "";
    const rateInfo = item.rate_info && typeof item.rate_info === "object"
      ? (item.rate_info as Record<string, unknown>)
      : undefined;
    const rating = typeof rateInfo?.score === "number" || typeof rateInfo?.score === "string" ? String(rateInfo.score) : "";
    const salesMetric = [soldText ? `${soldText} đã bán` : "", rating ? `★ ${rating}` : ""].filter(Boolean).join(" · ");

    candidates.push({
      source: "tiktok_shop",
      name: title.slice(0, 220),
      productUrl,
      priceText: priceText.slice(0, 120),
      salesMetric: salesMetric.slice(0, 160),
      imageUrls: urlList.length ? [urlList[0]] : [],
      ...(urlList.length > 1 ? { imageFallbackUrls: urlList.slice(1, 4) } : {}),
      snippet: [title, priceText, salesMetric].filter(Boolean).join(" | ").slice(0, 320),
    });
  }
  return candidates;
}

export function detectResearchGate(
  pageTitle: string,
  pageText: string,
  candidateCount: number,
  jsonSnippetCount: number,
): { blocked: boolean; reason: string } {
  const combined = `${pageTitle}\n${pageText.slice(0, 2500)}`.toLowerCase();
  const hasRealContent = candidateCount >= 2 || jsonSnippetCount >= 1 || pageText.trim().length > 1500;

  if (
    /(?:captcha|verify you are human|verify to continue|cloudflare|turnstile|recaptcha|hcaptcha|arkose|robot check|security verification|xác minh bạn là con người|kéo thanh trượt)/i.test(
      combined,
    )
  ) {
    if (!hasRealContent) {
      return {
        blocked: true,
        reason: "Trang đang yêu cầu xác minh chống bot / CAPTCHA. StoryAI không tự vượt xác minh này.",
      };
    }
  }

  if (/(?:sign in|log in|đăng nhập|login to continue|seller center|tiktok shop affiliate)/i.test(combined) && !hasRealContent) {
    return {
      blocked: true,
      reason: "Trang yêu cầu đăng nhập tài khoản để xem bảng xếp hạng sản phẩm.",
    };
  }

  return { blocked: false, reason: "" };
}

export function extractHtmlSummaryCandidates(
  html: string,
  baseUrl: string,
  source: "shopee_analytics" | "tiktok_shop",
): CrawledCandidate[] {
  const candidates: CrawledCandidate[] = [];
  const seen = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(html)) && candidates.length < 30) {
    const rawHref = match[1] || "";
    const inner = (match[2] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (inner.length < 6 || inner.length > 220) continue;
    let absHref = "";
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== "https:") continue;
      absHref = resolved.toString();
    } catch {
      continue;
    }
    const key = `${inner.toLowerCase()}|${absHref}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const imgMatch = match[2].match(/<img\b[^>]*(?:src|data-src)=["']([^"']+)["']/i);
    let imageUrls: string[] = [];
    if (imgMatch?.[1]) {
      try {
        const imgUrl = new URL(imgMatch[1], baseUrl);
        if (imgUrl.protocol === "https:") imageUrls = [imgUrl.toString()];
      } catch {
        // Skip invalid image URL.
      }
    }

    candidates.push({
      source,
      name: inner.slice(0, 180),
      productUrl: absHref,
      priceText: "",
      salesMetric: "",
      imageUrls,
      snippet: inner,
    });
  }

  return candidates;
}

async function crawlSingleSource(
  source: "shopee_analytics" | "tiktok_shop",
  rawUrl: string,
  signal?: AbortSignal,
): Promise<SourceCrawlResult> {
  const label = source === "shopee_analytics" ? "Shopee Analytics" : "TikTok Shop";
  let safeUrl: URL;
  try {
    safeUrl = await validatePublicHttpsUrl(rawUrl);
  } catch (cause) {
    return {
      source,
      url: rawUrl,
      status: "error",
      note: `${label}: URL không hợp lệ hoặc không công khai (${cause instanceof Error ? cause.message : "lỗi"}).`,
      pageTitle: "",
      pageText: "",
      candidates: [],
      jsonSnippets: [],
    };
  }

  const executablePath = await resolveCreateVideoBrowser().catch(() => undefined);
  if (!executablePath) {
    try {
      const text = await readPublicProductPage(safeUrl.toString(), signal || AbortSignal.timeout(15_000));
      const gate = detectResearchGate("", text, 0, 0);
      if (gate.blocked) {
        return {
          source,
          url: safeUrl.toString(),
          status: "blocked",
          note: `${label}: ${gate.reason}`,
          pageTitle: "",
          pageText: text.slice(0, MAX_PAGE_TEXT),
          candidates: [],
          jsonSnippets: [],
        };
      }
      return {
        source,
        url: safeUrl.toString(),
        status: text.length > 80 ? "ok" : "error",
        note:
          text.length > 80
            ? `${label}: Đã đọc nội dung HTML công khai (không có Chromium để render JS).`
            : `${label}: Trang trả về quá ít dữ liệu HTML tĩnh.`,
        pageTitle: "",
        pageText: text.slice(0, MAX_PAGE_TEXT),
        candidates: [],
        jsonSnippets: [],
      };
    } catch (cause) {
      return {
        source,
        url: safeUrl.toString(),
        status: "error",
        note: `${label}: Không truy cập được trang (${cause instanceof Error ? cause.message : "lỗi mạng"}).`,
        pageTitle: "",
        pageText: "",
        candidates: [],
        jsonSnippets: [],
      };
    }
  }

  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const jsonSnippets: string[] = [];
  const apiCandidates: CrawledCandidate[] = [];
  const seenApiUrls = new Set<string>();

  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars"],
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "vi-VN",
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    });

    await context.route("**/*", async (route) => {
      try {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.protocol !== "https:" && reqUrl.protocol !== "http:") {
          await route.abort();
          return;
        }
        const host = reqUrl.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
        if (
          host === "localhost"
          || host.endsWith(".localhost")
          || host.endsWith(".local")
          || host.endsWith(".internal")
          || (net.isIP(host) && !isPublicIp(host))
        ) {
          await route.abort();
          return;
        }
        await route.continue();
      } catch {
        await route.abort();
      }
    });

    const page = await context.newPage();
    page.on("response", async (response) => {
      try {
        if (response.status() !== 200) return;
        const ct = (response.headers()["content-type"] || "").toLowerCase();
        if (!ct.includes("application/json")) return;
        const raw = await response.text().catch(() => "");
        if (!raw || raw.length > MAX_JSON_BYTES || raw.length < 40) return;

        if (source === "tiktok_shop" && /"(?:productList|product_id)"/i.test(raw)) {
          for (const item of extractTikTokProductsFromJson(raw)) {
            if (apiCandidates.length >= 40) break;
            if (!seenApiUrls.has(item.productUrl)) {
              seenApiUrls.add(item.productUrl);
              apiCandidates.push(item);
            }
          }
        }

        if (jsonSnippets.length < MAX_JSON_SNIPPETS && /"(?:items|products|trends|keywords|data|list|goods|top_products|rankings)"/i.test(raw)) {
          jsonSnippets.push(raw.slice(0, 12_000));
        }
      } catch {
        // Ignore streaming / aborted response reads.
      }
    });

    await page.goto(safeUrl.toString(), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForTimeout(2_500);
    await page.evaluate(() => window.scrollBy(0, 1200)).catch(() => undefined);
    await page.waitForTimeout(2_000);

    if (source === "tiktok_shop") {
      const ssrScripts = await page.evaluate(() => {
        return Array.from(document.querySelectorAll("script"))
          .map((s) => ({ id: s.id || "", text: s.textContent || "" }))
          .filter((s) => s.text.length > 100 && s.text.length < 2_500_000 && (s.id === "__MODERN_ROUTER_DATA__" || s.text.includes("product_id")))
          .slice(0, 4)
          .map((s) => s.text);
      }).catch(() => []);
      for (const scriptText of ssrScripts) {
        const jsonStart = scriptText.indexOf("{");
        const jsonEnd = scriptText.lastIndexOf("}");
        if (jsonStart >= 0 && jsonEnd > jsonStart) {
          for (const item of extractTikTokProductsFromJson(scriptText.slice(jsonStart, jsonEnd + 1))) {
            if (apiCandidates.length >= 40) break;
            if (!seenApiUrls.has(item.productUrl)) {
              seenApiUrls.add(item.productUrl);
              apiCandidates.push(item);
            }
          }
        }
      }
    }

    const extracted = await page.evaluate((srcType) => {
      const title = document.title || "";
      const bodyText = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
      const seen = new Set<string>();
      const out: Array<{
        source: "shopee_analytics" | "tiktok_shop";
        name: string;
        productUrl: string;
        priceText: string;
        salesMetric: string;
        imageUrls: string[];
        snippet: string;
      }> = [];

      const isNavOrHeader = (el: Element) => Boolean(el.closest("header, nav, footer, aside"));
      const isBadImage = (src: string) =>
        !src
        || src.startsWith("data:")
        || /tts_logo|favicon|avatar|sprite|emoji|badge|icon|400745901ab4428eb7c3b3e8f77befd8|resize-png:300:300/i.test(src);

      // Priority 1: Table rows (used heavily by Shopee Analytics trends/rankings)
      const rows = Array.from(document.querySelectorAll("table tbody tr"));
      for (const tr of rows) {
        if (out.length >= 35) break;
        const text = (tr.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 8) continue;

        const anchors = Array.from(tr.querySelectorAll("a[href]")) as HTMLAnchorElement[];
        const shopeeAnchor = anchors.find((a) => /shopee\.vn\/product\//i.test(a.href))
          || anchors.find((a) => /shopee\.vn\//i.test(a.href) && !/expected-price/i.test(a.href))
          || anchors.find((a) => /^https:\/\//i.test(a.href) && !/expected-price|search\/market|search\/keyword|\/shop\//i.test(a.href));
        const href = shopeeAnchor?.href || "";
        const imgs = Array.from(tr.querySelectorAll("img"))
          .map((img) => img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "")
          .filter((src) => !isBadImage(src) && /^https:\/\//i.test(src));

        const titleFromAnchor = shopeeAnchor?.textContent?.replace(/\s+/g, " ").trim() || "";
        const heading = (titleFromAnchor.length >= 6 ? titleFromAnchor : text)
          .replace(/^\d+\s*[–\-▲▼]\s*\d*\s*/, "")
          .slice(0, 200);
        const key = `${heading.toLowerCase()}|${href}`;
        if (!heading || seen.has(key)) continue;
        seen.add(key);

        const priceMatch = text.match(/(?:\d{1,3}(?:[.,]\d{3})+\s*(?:₫|đ|vnđ|vnd)|₫\s*\d{1,3}(?:[.,]\d{3})+)/i);
        const salesMatch = text.match(/(?:\+\d[\d.,]*|đã bán[^.,;\n]{0,30}|tổng\s*[\d.,kKmM]+|\d+(?:[.,]\d+)?[kKmM]\s*đã bán)/i);

        out.push({
          source: srcType,
          name: heading,
          productUrl: href,
          priceText: priceMatch?.[0] || "",
          salesMetric: salesMatch?.[0]?.trim() || "",
          imageUrls: [...new Set(imgs)].slice(0, 4),
          snippet: text.slice(0, 320),
        });
      }

      // Priority 2: Product links & cards outside header/nav (TikTok Shop PDP links or general product cards)
      const cardBlocks = Array.from(
        document.querySelectorAll(
          "a[href*='/pdp/'], a[href*='/product/'], a[href*='/view/product'], article, [class*='product' i], [class*='card' i]",
        ),
      );
      for (const el of cardBlocks) {
        if (out.length >= 35) break;
        if (isNavOrHeader(el)) continue;

        let container: Element = el;
        if (el.tagName === "A") {
          let parent = el.parentElement;
          for (let step = 0; step < 4 && parent; step += 1) {
            if (isNavOrHeader(parent)) break;
            const hasProductImg = Array.from(parent.querySelectorAll("img")).some((img) => {
              const rect = img.getBoundingClientRect();
              const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "";
              return !isBadImage(src) && /^https:\/\//i.test(src) && (rect.width >= 48 || rect.height >= 48);
            });
            const parentTextLen = (parent.textContent || "").length;
            if (hasProductImg && parentTextLen <= 650) {
              container = parent;
              break;
            }
            if (parentTextLen > 650) break;
            parent = parent.parentElement;
          }
        }

        const text = (container.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 8 || text.length > 650) continue;

        const anchor = el.tagName === "A"
          ? (el as HTMLAnchorElement)
          : (container.querySelector("a[href*='/pdp/'], a[href*='/product/'], a[href]") as HTMLAnchorElement | null);
        const href = anchor && /^https:\/\//i.test(anchor.href) ? anchor.href : "";
        if (!href) continue;

        const imgs = Array.from(container.querySelectorAll("img"))
          .map((img) => {
            const rect = img.getBoundingClientRect();
            const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "";
            if (isBadImage(src) || !/^https:\/\//i.test(src)) return "";
            if (rect.width > 0 && (rect.width <= 36 || rect.height <= 36)) return "";
            return src;
          })
          .filter(Boolean)
          .sort((a, b) => Number(/ibyteimg\.com/i.test(b)) - Number(/ibyteimg\.com/i.test(a)));

        if (!imgs.length && !/(?:\/pdp\/|\/product\/|₫|đ|vnd)/i.test(href + " " + text)) continue;

        const heading = anchor?.textContent?.replace(/\s+/g, " ").trim()
          || container.querySelector("h1,h2,h3,h4,[class*='title' i],[class*='name' i]")?.textContent?.replace(/\s+/g, " ").trim()
          || text.slice(0, 180);
        const key = `${heading.toLowerCase()}|${href}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const priceMatch = text.match(/(?:\d{1,3}(?:[.,]\d{3})+\s*(?:₫|đ|vnđ|vnd)|₫\s*\d{1,3}(?:[.,]\d{3})+)/i);
        const salesMatch = text.match(/(?:\d+(?:[.,]\d+)?[kKmM]?\s*đã bán|(?:đã bán|sold|lượt bán|tăng|growth)[^.,;\n]{0,40})/i);

        out.push({
          source: srcType,
          name: heading.slice(0, 180),
          productUrl: href,
          priceText: priceMatch?.[0] || "",
          salesMetric: salesMatch?.[0]?.trim() || "",
          imageUrls: [...new Set(imgs)].slice(0, 4),
          snippet: text.slice(0, 280),
        });
      }

      return { title, bodyText: bodyText.slice(0, 12_000), candidates: out };
    }, source);

    const prefix = source === "shopee_analytics" ? "S" : "T";
    const mergedRaw: CrawledCandidate[] = source === "tiktok_shop" && apiCandidates.length > 0
      ? [
          ...apiCandidates,
          ...extracted.candidates.filter((domItem) => !seenApiUrls.has(domItem.productUrl)),
        ]
      : extracted.candidates;

    const finalCandidates: CrawledCandidate[] = mergedRaw.slice(0, 35).map((item, idx) => {
      if (source === "shopee_analytics" && item.imageUrls.length > 0) {
        const upgraded: string[] = [];
        const fallbacks: string[] = [...(item.imageFallbackUrls || [])];
        for (const rawImg of item.imageUrls) {
          const { primary, fallback } = upgradeShopeeImageUrl(rawImg);
          if (primary) upgraded.push(primary);
          if (fallback) fallbacks.push(fallback);
        }
        return {
          ...item,
          candidateId: `${prefix}${idx + 1}`,
          imageUrls: upgraded,
          ...(fallbacks.length ? { imageFallbackUrls: [...new Set(fallbacks)] } : {}),
        };
      }
      return {
        ...item,
        candidateId: `${prefix}${idx + 1}`,
      };
    });

    const gate = detectResearchGate(
      extracted.title,
      extracted.bodyText,
      finalCandidates.length,
      jsonSnippets.length + apiCandidates.length,
    );
    if (gate.blocked) {
      return {
        source,
        url: safeUrl.toString(),
        status: "blocked",
        note: `${label}: ${gate.reason}`,
        pageTitle: extracted.title,
        pageText: extracted.bodyText,
        candidates: finalCandidates,
        jsonSnippets,
      };
    }

    const hasData = finalCandidates.length > 0 || jsonSnippets.length > 0 || extracted.bodyText.length > 150;
    const withImagesCount = finalCandidates.filter((c) => c.imageUrls.length > 0).length;
    return {
      source,
      url: safeUrl.toString(),
      status: hasData ? "ok" : "error",
      note: hasData
        ? `${label}: Thu thập được ${finalCandidates.length} sản phẩm (${withImagesCount} có ảnh & link).`
        : `${label}: Trang không trả về dữ liệu sản phẩm công khai.`,
      pageTitle: extracted.title,
      pageText: extracted.bodyText,
      candidates: finalCandidates,
      jsonSnippets,
    };
  } catch (cause) {
    return {
      source,
      url: safeUrl.toString(),
      status: "error",
      note: `${label}: Lỗi trình duyệt khi đọc trang (${cause instanceof Error ? cause.message : "timeout"}).`,
      pageTitle: "",
      pageText: "",
      candidates: [],
      jsonSnippets,
    };
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

export async function crawlResearchSources(
  config: { sources: Array<"shopee_analytics" | "tiktok_shop">; shopeeUrl: string; tiktokUrl: string },
  signal?: AbortSignal,
): Promise<SourceCrawlResult[]> {
  const tasks = config.sources.map((source) =>
    crawlSingleSource(source, source === "shopee_analytics" ? config.shopeeUrl : config.tiktokUrl, signal),
  );
  return Promise.all(tasks);
}

const IMAGE_SEARCH_EXCLUDED_HOSTS = [
  "ytimg.com",
  "vimeocdn.com",
  "bing.net",
  "bing.com",
  "gstatic.com",
  "googleusercontent.com",
];

const IMAGE_SEARCH_PREFERRED_HOSTS = [
  "susercontent.com",
  "ibyteimg.com",
  "tikicdn.com",
  "lazcdn.com",
  "cf.shopee",
];

export function buildProductImageSearchQuery(name: string, source: string): string {
  const cleaned = name
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/【[^】]*】/g, " ")
    .split(/[|–—,]/)
    .map((part) => part.trim())
    .find((part) => part.length > 0) || name;

  const words = cleaned
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 8);

  const base = words.join(" ").trim();
  if (!base) return "";
  if (source === "shopee_analytics" && !/\bshopee\b/i.test(base)) {
    return `${base} shopee`;
  }
  return base;
}

function getNormalizedUrlDedupeKey(rawUrl: string): { normalized: string; basename: string } {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    const parts = pathname.split("/").filter(Boolean);
    const basename = (parts[parts.length - 1] || "").toLowerCase();
    return {
      normalized: `${parsed.origin}${pathname}`.toLowerCase(),
      basename,
    };
  } catch {
    return { normalized: trimmed.toLowerCase(), basename: "" };
  }
}

export function extractBingImageUrls(html: string): string[] {
  const seen = new Set<string>();
  const preferred: string[] = [];
  const others: string[] = [];
  const regex = /murl(?:&quot;|"):\s*(?:&quot;|")(https:\/\/(?:(?!&quot;)[^"])+?)(?:&quot;|")/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const decoded = match[1]
      .replace(/&amp;/gi, "&")
      .replace(/\\u0026/gi, "&")
      .replace(/\\\//g, "/")
      .trim();

    if (!decoded.startsWith("https://")) continue;
    const lower = decoded.toLowerCase();
    if (
      lower.endsWith(".svg") ||
      lower.includes(".svg?") ||
      lower.includes("favicon") ||
      lower.includes("logo") ||
      lower.includes("avatar") ||
      lower.includes("icon")
    ) {
      continue;
    }

    let hostname = "";
    try {
      hostname = new URL(decoded).hostname.toLowerCase();
    } catch {
      continue;
    }

    if (IMAGE_SEARCH_EXCLUDED_HOSTS.some((blocked) => hostname === blocked || hostname.endsWith(`.${blocked}`))) {
      continue;
    }

    const upgraded = upgradeShopeeImageUrl(decoded).primary;
    const { normalized } = getNormalizedUrlDedupeKey(upgraded);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);

    if (IMAGE_SEARCH_PREFERRED_HOSTS.some((host) => hostname.includes(host))) {
      preferred.push(upgraded);
    } else {
      others.push(upgraded);
    }
  }

  return [...preferred, ...others];
}

export async function searchAdditionalProductImages(input: {
  name: string;
  source: string;
  existingUrls?: string[];
  needed: number;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (input.needed <= 0) return [];
  const query = buildProductImageSearchQuery(input.name, input.source);
  if (!query) return [];

  const existingNormalized = new Set<string>();
  const existingBasenames = new Set<string>();
  for (const url of input.existingUrls ?? []) {
    const key = getNormalizedUrlDedupeKey(upgradeShopeeImageUrl(url).primary);
    if (key.normalized) existingNormalized.add(key.normalized);
    if (key.basename && key.basename.length >= 8) existingBasenames.add(key.basename);
  }

  const endpoint = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=15&adlt=moderate`;
  const timeoutSignal = AbortSignal.timeout(10000);
  const combinedSignal = input.signal
    ? AbortSignal.any([input.signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      signal: combinedSignal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!response.ok) return [];
    const html = await response.text();
    const candidates = extractBingImageUrls(html);
    const filtered: string[] = [];

    for (const candidate of candidates) {
      const key = getNormalizedUrlDedupeKey(candidate);
      if (!key.normalized || existingNormalized.has(key.normalized)) continue;
      if (key.basename && key.basename.length >= 8 && existingBasenames.has(key.basename)) continue;
      existingNormalized.add(key.normalized);
      if (key.basename && key.basename.length >= 8) existingBasenames.add(key.basename);
      filtered.push(candidate);
      if (filtered.length >= input.needed + 5) break;
    }

    return filtered;
  } catch {
    return [];
  }
}
