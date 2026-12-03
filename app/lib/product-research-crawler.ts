import net from "node:net";
import { chromium } from "playwright-core";
import { resolveCreateVideoBrowser } from "./motion-video-ingest";
import { isPublicIp, readPublicProductPage, validatePublicHttpsUrl } from "./public-product-page";

export type CrawledCandidate = {
  source: "shopee_analytics" | "tiktok_shop";
  name: string;
  productUrl: string;
  priceText: string;
  salesMetric: string;
  imageUrls: string[];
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

const MAX_JSON_SNIPPETS = 6;
const MAX_JSON_BYTES = 120_000;
const MAX_PAGE_TEXT = 12_000;

export function detectResearchGate(
  pageTitle: string,
  pageText: string,
  candidateCount: number,
  jsonSnippetCount: number,
): { blocked: boolean; reason: string } {
  const combined = `${pageTitle}\n${pageText.slice(0, 2500)}`.toLowerCase();
  const hasRealContent = candidateCount >= 2 || jsonSnippetCount >= 1 || pageText.trim().length > 1500;

  if (/(?:captcha|verify you are human|verify to continue|cloudflare|turnstile|recaptcha|hcaptcha|arkose|robot check|security verification|xác minh bạn là con người|kéo thanh trượt)/i.test(combined)) {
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
        note: text.length > 80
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
      if (jsonSnippets.length >= MAX_JSON_SNIPPETS) return;
      try {
        if (response.status() !== 200) return;
        const ct = (response.headers()["content-type"] || "").toLowerCase();
        if (!ct.includes("application/json")) return;
        const raw = await response.text().catch(() => "");
        if (!raw || raw.length > MAX_JSON_BYTES || raw.length < 40) return;
        if (/"(?:items|products|trends|keywords|data|list|goods|top_products|rankings)"/i.test(raw)) {
          jsonSnippets.push(raw.slice(0, 12_000));
        }
      } catch {
        // Ignore streaming / aborted response reads.
      }
    });

    await page.goto(safeUrl.toString(), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForTimeout(2_500);
    await page.evaluate(() => window.scrollBy(0, 900)).catch(() => undefined);
    await page.waitForTimeout(1_000);

    const extracted = await page.evaluate((srcType) => {
      const title = document.title || "";
      const bodyText = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
      const blocks = Array.from(
        document.querySelectorAll("tr, article, [class*='product' i], [class*='card' i], [class*='item' i], [class*='trend' i], a[href]"),
      );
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

      for (const el of blocks) {
        if (out.length >= 35) break;
        const text = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 8 || text.length > 480) continue;

        const imgs = Array.from(el.querySelectorAll("img"))
          .map((img) => {
            const rect = img.getBoundingClientRect();
            const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "";
            if (!src || src.startsWith("data:")) return "";
            if (rect.width > 0 && rect.width < 60 && rect.height > 0 && rect.height < 60) return "";
            return src;
          })
          .filter(Boolean);

        const anchor = el.tagName === "A" ? (el as HTMLAnchorElement) : (el.querySelector("a[href]") as HTMLAnchorElement | null);
        const href = anchor ? anchor.href : "";
        if (!href && !imgs.length && !/(?:₫|đ|vnd|\d+k|\d+,\d+|bán|sold|trend)/i.test(text)) continue;

        const heading = el.querySelector("h1,h2,h3,h4,[class*='title' i],[class*='name' i]")?.textContent?.replace(/\s+/g, " ").trim()
          || text.slice(0, 120);
        const key = `${heading.toLowerCase()}|${href}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const priceMatch = text.match(/(?:\d{1,3}(?:[.,]\d{3})+\s*(?:₫|đ|vnđ|vnd)|₫\s*\d{1,3}(?:[.,]\d{3})+)/i);
        const salesMatch = text.match(/(?:đã bán|sold|lượt bán|tăng|growth|volume|search)[^.,;\n]{0,40}/i);

        out.push({
          source: srcType,
          name: heading.slice(0, 180),
          productUrl: href && /^https:\/\//i.test(href) ? href : "",
          priceText: priceMatch?.[0] || "",
          salesMetric: salesMatch?.[0]?.trim() || "",
          imageUrls: [...new Set(imgs)].slice(0, 4),
          snippet: text.slice(0, 280),
        });
      }

      return { title, bodyText: bodyText.slice(0, 12_000), candidates: out };
    }, source);

    const gate = detectResearchGate(extracted.title, extracted.bodyText, extracted.candidates.length, jsonSnippets.length);
    if (gate.blocked) {
      return {
        source,
        url: safeUrl.toString(),
        status: "blocked",
        note: `${label}: ${gate.reason}`,
        pageTitle: extracted.title,
        pageText: extracted.bodyText,
        candidates: extracted.candidates,
        jsonSnippets,
      };
    }

    const hasData = extracted.candidates.length > 0 || jsonSnippets.length > 0 || extracted.bodyText.length > 150;
    return {
      source,
      url: safeUrl.toString(),
      status: hasData ? "ok" : "error",
      note: hasData
        ? `${label}: Thu thập được ${extracted.candidates.length} mục ứng viên${jsonSnippets.length ? ` và ${jsonSnippets.length} gói dữ liệu JSON` : ""}.`
        : `${label}: Trang không trả về dữ liệu sản phẩm công khai.`,
      pageTitle: extracted.title,
      pageText: extracted.bodyText,
      candidates: extracted.candidates,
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
