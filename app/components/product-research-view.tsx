"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { SALES_VIDEO_GATEWAY_VIDEO_MODEL_OPTIONS } from "../lib/media-generation-settings";
import type {
  AffiliatePresenterProfile,
  ProductResearchItem,
  ProductResearchJob,
} from "../lib/product-research-storage";
import type { VideoGenerationModelOption } from "../lib/project-types";
import type { SalesVideoProject } from "../lib/sales-video-storage";
import {
  salesVideoDurations,
  salesVideoHookStyles,
  salesVideoLanguages,
  salesVideoRatios,
  salesVideoTargetAudiences,
  salesVideoTemplates,
  salesVideoTvcStyles,
} from "../lib/sales-video-templates";
import { SalesPublishingPanel } from "./sales-publishing-panel";
import { Icon } from "./ui-icon";

const DEFAULT_SHOPEE_URL = "https://www.shopeeanalytics.com/vn/search/trends?time=7d&cat=100017";
const DEFAULT_TIKTOK_URL = "https://shop.tiktok.com";

type CodingAgentSummary = {
  id: string;
  label: string;
  model: string;
  quality?: string;
  speed?: string;
  available: boolean;
} | null;

const jobStatusLabels: Record<ProductResearchJob["status"], string> = {
  pending: "Chờ chạy",
  in_progress: "Đang chạy tự động",
  completed: "Đã có kết quả",
  failed: "Thất bại",
};

const phaseLabels: Record<NonNullable<ProductResearchJob["phase"]>, string> = {
  crawling: "Đang mở Shopee Analytics & TikTok Shop thu thập dữ liệu sản phẩm…",
  analyzing: "Code Agent CLI đang phân tích sản phẩm bán chạy & viết hook bán hàng…",
  downloading_images: "Đang tải và chuẩn hóa ảnh sản phẩm sạch (@Image2)…",
};

const sourceLabels: Record<ProductResearchItem["source"], string> = {
  shopee_analytics: "Shopee Analytics",
  tiktok_shop: "TikTok Shop",
  manual: "Thêm trực tiếp",
};

const reportStatusLabels: Record<"ok" | "blocked" | "error", string> = {
  ok: "Đọc được dữ liệu",
  blocked: "Cần đăng nhập / xác minh",
  error: "Không đọc được",
};

const salesVideoStatusLabels: Record<SalesVideoProject["status"], string> = {
  processing: "Đang xử lý",
  draft: "Chờ duyệt kịch bản",
  ready: "Video đã xong",
  failed: "Tạo video lỗi",
};

export function ProductResearchView() {
  const searchParams = useSearchParams();
  const requestedJobId = searchParams.get("job")?.trim() || "";
  const requestedProductId = searchParams.get("product")?.trim() || "";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [profiles, setProfiles] = useState<AffiliatePresenterProfile[]>([]);
  const [jobs, setJobs] = useState<ProductResearchJob[]>([]);
  const [salesVideos, setSalesVideos] = useState<Record<string, SalesVideoProject>>({});
  const [selectedJobId, setSelectedJobId] = useState("");
  const [videoModels, setVideoModels] = useState<VideoGenerationModelOption[]>([]);
  const [codingAgent, setCodingAgent] = useState<CodingAgentSummary>(null);

  // Presenter upload state
  const [profileName, setProfileName] = useState("");
  const [profileAudience, setProfileAudience] = useState("general");
  const [profileHook, setProfileHook] = useState("pain");
  const [profileNotes, setProfileNotes] = useState("");
  const [profileDefault, setProfileDefault] = useState(true);
  const [profileFile, setProfileFile] = useState<File | undefined>(undefined);
  const [savingProfile, setSavingProfile] = useState(false);

  // Research job form state
  const [useShopee, setUseShopee] = useState(true);
  const [useTiktok, setUseTiktok] = useState(true);
  const [shopeeUrl, setShopeeUrl] = useState(DEFAULT_SHOPEE_URL);
  const [tiktokUrl, setTiktokUrl] = useState(DEFAULT_TIKTOK_URL);
  const [categoryHint, setCategoryHint] = useState("");
  const [maxProducts, setMaxProducts] = useState(5);
  const [criteria, setCriteria] = useState(
    "Ưu tiên sản phẩm dễ demo trực quan 15 giây, lượt bán 7 ngày tăng mạnh, có ảnh sản phẩm rõ nét.",
  );
  const [selectedPresenterId, setSelectedPresenterId] = useState("");
  const [defaultRatio, setDefaultRatio] = useState<"9:16" | "16:9">("9:16");
  const [defaultDuration, setDefaultDuration] = useState(15);
  const [defaultLanguage, setDefaultLanguage] = useState("Tiếng Việt");
  const [defaultModel, setDefaultModel] = useState("maivideo:seedance-2.0-fast");
  const [defaultOverlay, setDefaultOverlay] = useState(true);
  const [submittingJob, setSubmittingJob] = useState(false);

  // Selected job interactions
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(() => new Set());
  const [pushFormat, setPushFormat] = useState<"ugc" | "tvc">("ugc");
  const [pushTvcStyle, setPushTvcStyle] = useState<string>(salesVideoTvcStyles[0].id);
  const [pushingVideos, setPushingVideos] = useState(false);
  const [rerunningJob, setRerunningJob] = useState(false);
  const [copiedLinkKey, setCopiedLinkKey] = useState("");
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productDraft, setProductDraft] = useState<Partial<ProductResearchItem>>({});
  const [savingProduct, setSavingProduct] = useState(false);
  const [busyImageProductId, setBusyImageProductId] = useState<string | null>(null);

  // Quick-add product fallback state
  const [quickName, setQuickName] = useState("");
  const [quickUrl, setQuickUrl] = useState("");
  const [quickAffiliateUrl, setQuickAffiliateUrl] = useState("");
  const [quickImageUrl, setQuickImageUrl] = useState("");
  const [quickImageFile, setQuickImageFile] = useState<File | undefined>(undefined);
  const [quickTemplateId, setQuickTemplateId] = useState("general");
  const [addingQuickProduct, setAddingQuickProduct] = useState(false);

  async function refreshAll(silent = false) {
    if (!silent) setLoading(true);
    try {
      const response = await fetch("/api/product-research/jobs", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        jobs?: ProductResearchJob[];
        profiles?: AffiliatePresenterProfile[];
        salesVideos?: Record<string, SalesVideoProject>;
        codingAgent?: CodingAgentSummary;
        message?: string;
      };
      if (!response.ok) throw new Error(data.message || "Không tải được dữ liệu Research sản phẩm.");
      const nextJobs = data.jobs || [];
      const nextProfiles = data.profiles || [];
      setJobs(nextJobs);
      setProfiles(nextProfiles);
      setSalesVideos(data.salesVideos || {});
      if (data.codingAgent !== undefined) setCodingAgent(data.codingAgent);
      setSelectedJobId((curr) => {
        if (curr && nextJobs.some((item) => item.id === curr)) return curr;
        if (requestedJobId && nextJobs.some((item) => item.id === requestedJobId)) return requestedJobId;
        return nextJobs[0]?.id || "";
      });
      setSelectedPresenterId((curr) =>
        curr && nextProfiles.some((item) => item.id === curr)
          ? curr
          : nextProfiles.find((item) => item.isDefault)?.id || nextProfiles[0]?.id || "",
      );
      if (!silent) setError("");
    } catch (cause) {
      if (!silent) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu.");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAll();
    void fetch("/api/media-models", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { videoModels?: VideoGenerationModelOption[] };
        const models = Array.isArray(data.videoModels) ? data.videoModels : [];
        const keys = new Set(models.map((item) => `${item.provider || "maivideo"}:${item.id}`));
        const merged = [
          ...models,
          ...SALES_VIDEO_GATEWAY_VIDEO_MODEL_OPTIONS.filter((item) => !keys.has(`${item.provider}:${item.id}`)),
        ];
        setVideoModels(merged);
        if (merged.length) {
          const firstKey = `${merged[0].provider || "maivideo"}:${merged[0].id}`;
          setDefaultModel((curr) =>
            merged.some((m) => `${m.provider || "maivideo"}:${m.id}` === curr) ? curr : firstKey,
          );
        }
      })
      .catch(() => undefined);
  }, []);

  const activeJob = useMemo(
    () => jobs.find((item) => item.id === selectedJobId) || jobs[0],
    [jobs, selectedJobId],
  );
  const defaultPresenterProfile = useMemo(
    () => profiles.find((profile) => profile.isDefault) || profiles[0],
    [profiles],
  );

  const hasActivePolling = useMemo(
    () =>
      jobs.some((job) => job.status === "in_progress")
      || Object.values(salesVideos).some((project) => project.status === "processing"),
    [jobs, salesVideos],
  );

  useEffect(() => {
    if (!hasActivePolling) return;
    const timer = window.setInterval(() => {
      void refreshAll(true);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [hasActivePolling]);

  useEffect(() => {
    if (!requestedProductId || !activeJob?.products.some((p) => p.id === requestedProductId)) return;
    const el = document.getElementById(`research-product-${requestedProductId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeJob, requestedProductId]);

  function syncJobUrl(jobId: string, productId?: string) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("job", jobId);
    if (productId) url.searchParams.set("product", productId);
    else url.searchParams.delete("product");
    window.history.replaceState(null, "", url.toString());
  }

  async function copyLinkText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLinkKey(key);
      window.setTimeout(() => setCopiedLinkKey((curr) => (curr === key ? "" : curr)), 2200);
    } catch {
      setError("Trình duyệt không cho phép copy tự động.");
    }
  }

  async function handleCreateProfile(event: FormEvent) {
    event.preventDefault();
    if (!profileName.trim() || !profileFile) {
      setError("Hãy nhập tên nhân vật và chọn ảnh chân dung/toàn thân rõ nét.");
      return;
    }
    setSavingProfile(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.set("name", profileName.trim());
      form.set("targetAudience", profileAudience);
      form.set("hookStyle", profileHook);
      form.set("notes", profileNotes.trim());
      form.set("isDefault", profileDefault ? "1" : "0");
      form.set("image", profileFile);

      const response = await fetch("/api/product-research/profiles", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        profile?: AffiliatePresenterProfile;
        message?: string;
      };
      if (!response.ok || !data.profile) throw new Error(data.message || "Không lưu được hồ sơ nhân vật.");

      setProfileName("");
      setProfileNotes("");
      setProfileFile(undefined);
      setNotice(`Đã lưu hồ sơ nhân vật "${data.profile.name}".`);
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được hồ sơ nhân vật.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function setDefaultProfile(profileId: string) {
    setError("");
    const response = await fetch(`/api/product-research/profiles/${encodeURIComponent(profileId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: true }),
    });
    if (response.ok) await refreshAll(true);
  }

  async function removeProfile(profileId: string) {
    setError("");
    const response = await fetch(`/api/product-research/profiles/${encodeURIComponent(profileId)}`, {
      method: "DELETE",
    });
    if (response.ok) await refreshAll(true);
  }

  async function handleCreateJob(event: FormEvent) {
    event.preventDefault();
    const sources: Array<"shopee_analytics" | "tiktok_shop"> = [];
    if (useShopee) sources.push("shopee_analytics");
    if (useTiktok) sources.push("tiktok_shop");
    if (!sources.length) {
      setError("Hãy chọn ít nhất 1 nguồn (Shopee Analytics hoặc TikTok Shop).");
      return;
    }
    setSubmittingJob(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/product-research/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sources,
          shopeeUrl: shopeeUrl.trim() || DEFAULT_SHOPEE_URL,
          tiktokUrl: tiktokUrl.trim() || DEFAULT_TIKTOK_URL,
          categoryHint: categoryHint.trim(),
          maxProducts,
          criteria: criteria.trim(),
          runImmediately: true,
          ...(selectedPresenterId ? { presenterProfileId: selectedPresenterId } : {}),
          defaultVideoSettings: {
            ratio: defaultRatio,
            duration: defaultDuration,
            language: defaultLanguage,
            model: defaultModel,
            postProcessTextOverlayEnabled: defaultOverlay,
          },
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { job?: ProductResearchJob; message?: string };
      if (!response.ok || !data.job) throw new Error(data.message || "Không khởi chạy được Research.");

      setSelectedJobId(data.job.id);
      syncJobUrl(data.job.id);
      setSelectedProductIds(new Set());
      setNotice(
        `Đã khởi chạy Research tự động bằng Code Agent CLI (${codingAgent?.label || "Cài đặt"}). Hệ thống đang mở trình duyệt lấy dữ liệu…`,
      );
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không khởi chạy được Research.");
    } finally {
      setSubmittingJob(false);
    }
  }

  async function rerunJobWithCli(jobId: string) {
    setRerunningJob(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(jobId)}/run`, {
        method: "POST",
      });
      const data = (await response.json().catch(() => ({}))) as { job?: ProductResearchJob; message?: string };
      if (!response.ok || !data.job) throw new Error(data.message || "Không chạy lại được bằng Code Agent CLI.");
      setNotice("Đang chạy lại Research tự động bằng Code Agent CLI đã chọn trong Cài đặt…");
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không chạy lại được Research.");
    } finally {
      setRerunningJob(false);
    }
  }

  async function handleQuickAddProduct(event: FormEvent) {
    event.preventDefault();
    if (!activeJob) return;
    if (!quickName.trim() && !quickUrl.trim()) {
      setError("Hãy nhập tên sản phẩm hoặc link sản phẩm HTTPS.");
      return;
    }
    setAddingQuickProduct(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.set("name", quickName.trim());
      form.set("productUrl", quickUrl.trim());
      form.set("affiliateUrl", (quickAffiliateUrl || quickUrl).trim());
      form.set("imageUrl", quickImageUrl.trim());
      form.set("templateId", quickTemplateId);
      form.set("autoAnalyze", "1");
      if (quickImageFile) form.set("image", quickImageFile);

      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}/add-product`, {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as { product?: ProductResearchItem; message?: string };
      if (!response.ok || !data.product) throw new Error(data.message || "Không thêm được sản phẩm.");

      setQuickName("");
      setQuickUrl("");
      setQuickAffiliateUrl("");
      setQuickImageUrl("");
      setQuickImageFile(undefined);
      setNotice(`Đã thêm "${data.product.name}" vào danh sách.`);
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thêm được sản phẩm.");
    } finally {
      setAddingQuickProduct(false);
    }
  }

  async function deleteJob(jobId: string) {
    const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" });
    if (response.ok) {
      setSelectedProductIds(new Set());
      await refreshAll(true);
    }
  }

  function toggleProductSelection(productId: string) {
    setSelectedProductIds((curr) => {
      const next = new Set(curr);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  async function pushToSalesVideo(productIds: string[], formatOverride?: "ugc" | "tvc") {
    if (!activeJob || !productIds.length) return;
    const targetFormat = formatOverride ?? pushFormat;
    const isTvcTarget = targetFormat === "tvc";
    setPushingVideos(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}/create-sales-video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds,
          ...(selectedPresenterId ? { presenterProfileId: selectedPresenterId } : {}),
          model: defaultModel,
          duration: defaultDuration,
          ratio: isTvcTarget ? "16:9" : defaultRatio,
          language: defaultLanguage,
          postProcessTextOverlayEnabled: isTvcTarget ? false : defaultOverlay,
          videoFormat: targetFormat,
          ...(isTvcTarget ? { tvcStyle: pushTvcStyle } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        created?: Array<{ productId: string }>;
        errors?: Array<{ name: string; message: string }>;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(data.message || "Không đẩy được sản phẩm sang /sales-video.");
      }
      const createdCount = data.created?.length || 0;
      const errMsg = data.errors?.length ? ` · Lỗi (${data.errors.map((e) => `${e.name}: ${e.message}`).join("; ")})` : "";
      setNotice(`Đã đẩy ${createdCount} sản phẩm sang /sales-video để Code Agent CLI viết kịch bản ${isTvcTarget ? "TVC" : "UGC"}!${errMsg}`);
      setSelectedProductIds(new Set());
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đẩy được sản phẩm sang /sales-video.");
    } finally {
      setPushingVideos(false);
    }
  }

  async function saveEditedProduct(productId: string) {
    if (!activeJob) return;
    setSavingProduct(true);
    setError("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          productUpdate: productDraft,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message || "Không lưu được thông tin sản phẩm.");
      setEditingProductId(null);
      setProductDraft({});
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được thông tin sản phẩm.");
    } finally {
      setSavingProduct(false);
    }
  }

  async function replaceProductPrimaryImage(productId: string, file: File | undefined) {
    if (!activeJob || !file) return;
    setError("");
    const form = new FormData();
    form.set("productId", productId);
    form.set("index", "0");
    form.set("image", file);
    const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}`, {
      method: "PATCH",
      body: form,
    });
    const data = (await response.json().catch(() => ({}))) as { message?: string };
    if (!response.ok) {
      setError(data.message || "Không thay thế được ảnh sản phẩm.");
      return;
    }
    setNotice("Đã cập nhật ảnh sản phẩm chính (@Image2).");
    await refreshAll(true);
  }

  async function setPrimaryProductImage(productId: string, index: number) {
    if (!activeJob || index < 1) return;
    setBusyImageProductId(productId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, setPrimaryImageIndex: index }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message || "Không đổi được ảnh chính.");
      setNotice("Đã đặt ảnh vừa chọn làm ảnh chính (@Image2).");
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đổi được ảnh chính.");
    } finally {
      setBusyImageProductId(null);
    }
  }

  async function fetchMoreProductImages(productId: string) {
    if (!activeJob) return;
    setBusyImageProductId(productId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, fetchMoreImages: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { addedCount?: number; message?: string };
      if (!response.ok) throw new Error(data.message || "Không tìm thêm được ảnh sản phẩm.");
      const added = data.addedCount ?? 0;
      setNotice(
        added > 0
          ? `Đã tải thêm ${added} ảnh sản phẩm mới.`
          : "Chưa tìm thấy thêm ảnh mới khác cho sản phẩm này.",
      );
      await refreshAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tìm thêm được ảnh sản phẩm.");
    } finally {
      setBusyImageProductId(null);
    }
  }

  return (
    <div className="product-research-page">
      <header className="product-research-hero panel-card">
        <div>
          <span className="section-kicker">KHÁM PHÁ SẢN PHẨM · LÊN Ý TƯỞNG VIDEO</span>
          <h1>Research sản phẩm bán chạy</h1>
          <p>
            Tìm sản phẩm đang lên xu hướng trên Shopee và TikTok Shop, rồi chọn sản phẩm phù hợp để phát triển thành video bán hàng.
          </p>
        </div>
        <div className="product-research-hero-actions">
          <Link
            className={`secondary-button compact product-research-cli-pill${codingAgent?.available ? " is-ready" : " is-missing"}`}
            href="/settings"
          >
            {codingAgent?.available
              ? `Code Agent CLI: ${codingAgent.label}${codingAgent.model ? ` · ${codingAgent.model}` : ""}`
              : "Chưa có Code Agent CLI · Mở Cài đặt"}
          </Link>
          <Link className="secondary-button compact" href="/sales-video">
            Video bán hàng <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>

      {error && <p className="sales-form-error" role="alert">{error}</p>}
      {notice && <p className="product-research-notice" role="status">{notice}</p>}

      <div className="product-research-top-grid">
        {/* Thiết lập nhân vật là tùy chọn; giữ gọn để ưu tiên bước research. */}
        <section className="panel-card product-research-card product-research-profile-card">
          <details className="product-research-profile-settings">
            <summary className="product-research-profile-summary">
              {defaultPresenterProfile ? (
                <img
                  src={`/api/product-research/profiles/${encodeURIComponent(defaultPresenterProfile.id)}/image?v=${encodeURIComponent(defaultPresenterProfile.updatedAt)}`}
                  alt=""
                />
              ) : (
                <span className="product-research-profile-avatar" aria-hidden="true">@1</span>
              )}
              <span className="product-research-profile-summary-copy">
                <strong>Nhân vật video <small>(tùy chọn)</small></strong>
                <span>{defaultPresenterProfile ? `Mặc định: ${defaultPresenterProfile.name}` : "Chưa thêm ảnh · Có thể thiết lập sau"}</span>
              </span>
              <span className="product-research-profile-summary-count">
                {profiles.length ? `${profiles.length} hồ sơ` : "Thiết lập"}
              </span>
              <span className="product-research-details-chevron" aria-hidden="true">⌄</span>
            </summary>

            <div className="product-research-profile-settings-content">
              <div className="product-research-card-head">
                <div>
                  <span className="section-kicker">ẢNH NHÂN VẬT · @IMAGE1</span>
                  <h2>Hồ sơ nhân vật Affiliate</h2>
                </div>
              </div>

              {!profiles.length && (
                <p className="product-research-hint">
                  Thêm ảnh khi bạn sẵn sàng tạo video. Research sản phẩm vẫn chạy bình thường nếu chưa có nhân vật.
                </p>
              )}

              {profiles.length > 0 && (
                <div className="product-research-profile-list">
                  {profiles.map((profile) => (
                    <article
                      key={profile.id}
                      className={`product-research-profile-item${profile.isDefault ? " is-default" : ""}`}
                    >
                      <img
                        src={`/api/product-research/profiles/${encodeURIComponent(profile.id)}/image?v=${encodeURIComponent(profile.updatedAt)}`}
                        alt={profile.name}
                      />
                      <div className="product-research-profile-meta">
                        <div className="product-research-profile-title">
                          <strong>{profile.name}</strong>
                          {profile.isDefault && <span className="product-research-badge">Mặc định</span>}
                        </div>
                        <small>
                          {salesVideoTargetAudiences.find((a) => a.id === profile.targetAudience)?.label || profile.targetAudience}
                          {" · "}
                          {salesVideoHookStyles.find((h) => h.id === profile.hookStyle)?.label || profile.hookStyle}
                        </small>
                        {profile.notes && <small>{profile.notes}</small>}
                      </div>
                      <div className="product-research-profile-actions">
                        {!profile.isDefault && (
                          <button
                            type="button"
                            className="secondary-button compact"
                            onClick={() => void setDefaultProfile(profile.id)}
                          >
                            Đặt mặc định
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary-button compact"
                          onClick={() => void removeProfile(profile.id)}
                          aria-label={`Xóa hồ sơ ${profile.name}`}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              <form className="product-research-form" onSubmit={(event) => void handleCreateProfile(event)}>
                <h3>Thêm ảnh nhân vật</h3>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Tên nhân vật / Outfit</span>
                    <input
                      type="text"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      placeholder="VD: Minh Anh · Áo sơ mi trắng"
                      maxLength={80}
                      required
                    />
                  </label>
                  <label className="form-field">
                    <span>Ảnh nhân vật (JPG/PNG/WebP)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      onChange={(e) => setProfileFile(e.currentTarget.files?.[0])}
                      required
                    />
                  </label>
                </div>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Tệp khán giả & xưng hô mặc định</span>
                    <select value={profileAudience} onChange={(e) => setProfileAudience(e.target.value)}>
                      {salesVideoTargetAudiences.map((item) => (
                        <option key={item.id} value={item.id}>{item.label} ({item.pronoun})</option>
                      ))}
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Kiểu Hook mặc định</span>
                    <select value={profileHook} onChange={(e) => setProfileHook(e.target.value)}>
                      {salesVideoHookStyles.map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="form-field">
                  <span>Ghi chú phong cách (tùy chọn)</span>
                  <input
                    type="text"
                    value={profileNotes}
                    onChange={(e) => setProfileNotes(e.target.value)}
                    placeholder="VD: Giọng review đời thường, quay tại bàn làm việc ánh sáng tự nhiên"
                    maxLength={500}
                  />
                </label>
                <div className="product-research-form-footer">
                  <label className="product-research-checkbox">
                    <input
                      type="checkbox"
                      checked={profileDefault}
                      onChange={(e) => setProfileDefault(e.target.checked)}
                    />
                    <span>Đặt làm nhân vật mặc định</span>
                  </label>
                  <button type="submit" className="primary-button compact" disabled={savingProfile}>
                    <Icon name="upload" size={15} />
                    {savingProfile ? "Đang lưu…" : "Lưu ảnh nhân vật"}
                  </button>
                </div>
              </form>
            </div>
          </details>
        </section>

        {/* Bước 1: tìm sản phẩm trước; các tùy chọn phụ được gom trong cấu hình nâng cao. */}
        <section className="panel-card product-research-card product-research-run-card">
          <div className="product-research-card-head">
            <div>
              <span className="section-kicker">BƯỚC 1 · CHỌN NGUỒN VÀ TỪ KHÓA</span>
              <h2>Tìm sản phẩm đang được quan tâm</h2>
            </div>
          </div>

          <form className="product-research-form" onSubmit={(event) => void handleCreateJob(event)}>
            <div className="product-research-sources">
              <label className="product-research-checkbox product-research-source-option">
                <input type="checkbox" checked={useShopee} onChange={(e) => setUseShopee(e.target.checked)} />
                <span className="product-research-source-option-copy">
                  <strong>Shopee Analytics</strong>
                  <small>Xu hướng bán trong 7 ngày</small>
                </span>
              </label>
              <label className="product-research-checkbox product-research-source-option">
                <input type="checkbox" checked={useTiktok} onChange={(e) => setUseTiktok(e.target.checked)} />
                <span className="product-research-source-option-copy">
                  <strong>TikTok Shop</strong>
                  <small>Sản phẩm phổ biến trên TikTok</small>
                </span>
              </label>
            </div>

            <div className="product-research-form-row">
              <label className="form-field">
                <span>Ngành hàng hoặc từ khóa</span>
                <input
                  type="text"
                  value={categoryHint}
                  onChange={(e) => setCategoryHint(e.target.value)}
                  placeholder="VD: Đồ gia dụng thông minh, phụ kiện tech, skincare..."
                  maxLength={200}
                />
              </label>
              <label className="form-field">
                <span>Số sản phẩm cần lấy</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={maxProducts}
                  onChange={(e) => setMaxProducts(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                />
              </label>
            </div>

            <details className="product-research-advanced">
              <summary>
                <span>
                  <strong>Cấu hình nâng cao</strong>
                  <small>Link nguồn, tiêu chí lọc và thiết lập video</small>
                </span>
                <span className="product-research-details-chevron" aria-hidden="true">⌄</span>
              </summary>
              <div className="product-research-advanced-content">
                {useShopee && (
                  <label className="form-field">
                    <span>Link Shopee Analytics</span>
                    <input
                      type="url"
                      value={shopeeUrl}
                      onChange={(e) => setShopeeUrl(e.target.value)}
                      placeholder={DEFAULT_SHOPEE_URL}
                    />
                  </label>
                )}
                {useTiktok && (
                  <label className="form-field">
                    <span>Link TikTok Shop</span>
                    <input
                      type="url"
                      value={tiktokUrl}
                      onChange={(e) => setTiktokUrl(e.target.value)}
                      placeholder={DEFAULT_TIKTOK_URL}
                    />
                  </label>
                )}
                <label className="form-field">
                  <span>Tiêu chí chọn sản phẩm</span>
                  <textarea
                    rows={2}
                    value={criteria}
                    onChange={(e) => setCriteria(e.target.value)}
                    maxLength={2000}
                  />
                </label>
                <div className="product-research-form-row triple">
                  <label className="form-field">
                    <span>Tỷ lệ video mặc định</span>
                    <select value={defaultRatio} onChange={(e) => setDefaultRatio(e.target.value as "9:16" | "16:9")}>
                      {salesVideoRatios.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Thời lượng</span>
                    <select value={defaultDuration} onChange={(e) => setDefaultDuration(Number(e.target.value))}>
                      {salesVideoDurations.map((sec) => (
                        <option key={sec} value={sec}>{sec} giây</option>
                      ))}
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Ngôn ngữ</span>
                    <select value={defaultLanguage} onChange={(e) => setDefaultLanguage(e.target.value)}>
                      {salesVideoLanguages.map((lang) => (
                        <option key={lang} value={lang}>{lang}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Model video</span>
                    <select value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)}>
                      {videoModels.length ? (
                        videoModels.map((m) => {
                          const key = `${m.provider || "maivideo"}:${m.id}`;
                          return <option key={key} value={key}>{m.label || m.id}</option>;
                        })
                      ) : (
                        <option value="maivideo:seedance-2.0-fast">Seedance 2.0 Fast (Mặc định)</option>
                      )}
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Nhân vật áp dụng</span>
                    <select value={selectedPresenterId} onChange={(e) => setSelectedPresenterId(e.target.value)}>
                      <option value="">Theo nhân vật mặc định</option>
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="product-research-checkbox">
                  <input
                    type="checkbox"
                    checked={defaultOverlay}
                    onChange={(e) => setDefaultOverlay(e.target.checked)}
                  />
                  <span>Bật chữ và emoji phủ tự động trong video</span>
                </label>
              </div>
            </details>

            <div className="product-research-form-footer">
              <div className="product-research-run-note">
                <strong>
                  {maxProducts} sản phẩm · {useShopee && useTiktok ? "2 nguồn" : useShopee || useTiktok ? "1 nguồn" : "Chọn nguồn"}
                </strong>
                {!codingAgent?.available && <small>Thiết lập Code Agent CLI trong Cài đặt để bắt đầu.</small>}
              </div>
              <button
                type="submit"
                className="primary-button"
                disabled={submittingJob || !codingAgent?.available}
                title={!codingAgent?.available ? "Cấu hình Code Agent CLI trong /settings trước" : undefined}
              >
                <Icon name="search" size={16} />
                {submittingJob ? "Đang khởi chạy…" : "Bắt đầu research"}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Khối 3: Danh sách job, tiến trình Code Agent CLI, kết quả SP & Cổng duyệt */}
      <section className="panel-card product-research-results">
        <div className="product-research-results-head">
          <div>
            <span className="section-kicker">BƯỚC 2 · KẾT QUẢ VÀ SẢN PHẨM ĐÃ LƯU</span>
            <h2>Các đợt research <span className="product-research-job-count">{jobs.length}</span></h2>
          </div>
          {jobs.length > 0 && (
            <div className="product-research-job-tabs">
              {jobs.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  className={`product-research-job-tab${activeJob?.id === job.id ? " is-active" : ""}`}
                  aria-pressed={activeJob?.id === job.id}
                  onClick={() => {
                    setSelectedJobId(job.id);
                    syncJobUrl(job.id);
                    setSelectedProductIds(new Set());
                  }}
                >
                  <span>{job.title}</span>
                  <small className={`product-research-status is-${job.status}`}>
                    {jobStatusLabels[job.status]} · {job.products.length} SP
                  </small>
                </button>
              ))}
            </div>
          )}
        </div>

        {loading && <p role="status">Đang tải dữ liệu Research…</p>}

        {!loading && !activeJob && (
          <p className="product-research-empty">
            Chưa có đợt research nào. Hãy bấm <strong>Bắt đầu research</strong> ở trên để tìm sản phẩm đầu tiên.
          </p>
        )}

        {activeJob && (
          <div className="product-research-active-job">
            <div className="product-research-handoff-banner">
              <div className="product-research-handoff-info">
                <div className="product-research-handoff-title">
                  <span className={`product-research-status is-${activeJob.status}`}>
                    {jobStatusLabels[activeJob.status]}
                  </span>
                  <strong>{activeJob.title}</strong>
                  {activeJob.codingAgent && <small>Agent: {activeJob.codingAgent}</small>}
                </div>
                <p>
                  {activeJob.status === "in_progress" && activeJob.phase
                    ? phaseLabels[activeJob.phase]
                    : activeJob.status === "pending"
                      ? "Đợt research đang ở hàng chờ."
                      : activeJob.agentNote || "Đã hoàn thành kiểm tra từ dữ liệu nguồn."}
                </p>

                {activeJob.sourceReports && activeJob.sourceReports.length > 0 && (
                  <div className="product-research-source-reports">
                    {activeJob.sourceReports.map((report) => (
                      <span
                        key={`${report.source}-${report.url}`}
                        className={`product-research-report-pill is-${report.status}`}
                        title={report.note}
                      >
                        <strong>{sourceLabels[report.source]}:</strong> {reportStatusLabels[report.status]}
                        {report.note ? ` · ${report.note}` : ""}
                      </span>
                    ))}
                  </div>
                )}

                {activeJob.error && <p className="sales-form-error">{activeJob.error}</p>}
              </div>
              <div className="product-research-handoff-actions">
                <button
                  type="button"
                  className="primary-button compact"
                  disabled={rerunningJob || activeJob.status === "in_progress" || !codingAgent?.available}
                  onClick={() => void rerunJobWithCli(activeJob.id)}
                >
                  <Icon name="refresh" size={15} />
                  {rerunningJob || activeJob.status === "in_progress"
                    ? "Đang chạy…"
                    : "Chạy lại bằng Code Agent CLI"}
                </button>
                <Link
                  href={`/product-research/${encodeURIComponent(activeJob.id)}`}
                  className="secondary-button compact"
                >
                  Mở trang đợt Research →
                </Link>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() =>
                    void copyLinkText(
                      `job-${activeJob.id}`,
                      `${window.location.origin}/product-research/${encodeURIComponent(activeJob.id)}`,
                    )
                  }
                >
                  <Icon name="link" size={14} />
                  {copiedLinkKey === `job-${activeJob.id}` ? "Đã copy link đợt!" : "Copy link đợt research"}
                </button>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => void refreshAll(false)}
                >
                  Làm mới
                </button>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => void deleteJob(activeJob.id)}
                >
                  <Icon name="trash" size={14} />
                  Xóa đợt này
                </button>
              </div>
            </div>

            <details className="product-research-quick-add">
              <summary>+ Thêm nhanh sản phẩm từ Link / Ảnh (nếu nguồn bị khóa đăng nhập hoặc muốn tự chọn SP)</summary>
              <form className="product-research-form" onSubmit={(event) => void handleQuickAddProduct(event)}>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Tên sản phẩm (tự trích từ link nếu để trống)</span>
                    <input
                      type="text"
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder="VD: Máy hút bụi mini cầm tay..."
                      maxLength={240}
                    />
                  </label>
                  <label className="form-field">
                    <span>Ngành hàng (/sales-video)</span>
                    <select value={quickTemplateId} onChange={(e) => setQuickTemplateId(e.target.value)}>
                      {salesVideoTemplates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Link sản phẩm (HTTPS)</span>
                    <input
                      type="url"
                      value={quickUrl}
                      onChange={(e) => setQuickUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </label>
                  <label className="form-field">
                    <span>Link Affiliate (tùy chọn)</span>
                    <input
                      type="url"
                      value={quickAffiliateUrl}
                      onChange={(e) => setQuickAffiliateUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </label>
                </div>
                <div className="product-research-form-row">
                  <label className="form-field">
                    <span>Ảnh sản phẩm chính (Upload trực tiếp)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      onChange={(e) => setQuickImageFile(e.currentTarget.files?.[0])}
                    />
                  </label>
                  <label className="form-field">
                    <span>Hoặc dán link ảnh sản phẩm (HTTPS)</span>
                    <input
                      type="url"
                      value={quickImageUrl}
                      onChange={(e) => setQuickImageUrl(e.target.value)}
                      placeholder="https://.../product.jpg"
                    />
                  </label>
                </div>
                <div className="product-research-form-footer">
                  <small>Code Agent CLI sẽ tự phân tích link trang để gợi ý Pain point, Hero benefit & Facts.</small>
                  <button type="submit" className="primary-button compact" disabled={addingQuickProduct}>
                    <Icon name="plus" size={14} />
                    {addingQuickProduct ? "Đang thêm…" : "Thêm vào danh sách"}
                  </button>
                </div>
              </form>
            </details>

            {activeJob.products.length > 0 && (
              <>
                <div className="product-research-batch-bar">
                  <div className="product-research-batch-left">
                    <button
                      type="button"
                      className="secondary-button compact"
                      onClick={() =>
                        setSelectedProductIds(
                          selectedProductIds.size === activeJob.products.length
                            ? new Set()
                            : new Set(activeJob.products.map((p) => p.id)),
                        )
                      }
                    >
                      {selectedProductIds.size === activeJob.products.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                    </button>
                    <span>Đã chọn {selectedProductIds.size}/{activeJob.products.length} sản phẩm</span>
                  </div>
                  <div className="product-research-batch-actions">
                    <select
                      className="product-research-batch-select"
                      aria-label="Định dạng video"
                      value={pushFormat}
                      onChange={(e) => setPushFormat(e.target.value === "tvc" ? "tvc" : "ugc")}
                    >
                      <option value="ugc">Video bán hàng UGC</option>
                      <option value="tvc">Video TVC quảng cáo</option>
                    </select>
                    {pushFormat === "tvc" && (
                      <select
                        className="product-research-batch-select"
                        aria-label="Phong cách TVC"
                        value={pushTvcStyle}
                        onChange={(e) => setPushTvcStyle(e.target.value)}
                      >
                        {salesVideoTvcStyles.map((style) => (
                          <option key={style.id} value={style.id}>{style.label}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="primary-button"
                      disabled={pushingVideos || !selectedProductIds.size}
                      onClick={() => void pushToSalesVideo([...selectedProductIds])}
                    >
                      <Icon name="scene" size={16} />
                      {pushingVideos
                        ? "Đang đẩy sang /sales-video…"
                        : `Tạo Video ${pushFormat === "tvc" ? "TVC" : "UGC"} (${selectedProductIds.size} SP)`}
                    </button>
                  </div>
                </div>

                <div className="product-research-products-grid">
                  {activeJob.products.map((item) => {
                    const linkedVideo = item.salesVideoProjectId ? salesVideos[item.salesVideoProjectId] : undefined;
                    const isEditing = editingProductId === item.id;
                    const isChecked = selectedProductIds.has(item.id);
                    const templateName = salesVideoTemplates.find((t) => t.id === item.templateId)?.name || item.templateId;

                    const isFocused = requestedProductId === item.id;
                    const productDetailPath = `/product-research/${encodeURIComponent(activeJob.id)}/${encodeURIComponent(item.id)}`;
                    const projectDeepLink = typeof window !== "undefined"
                      ? `${window.location.origin}${productDetailPath}`
                      : productDetailPath;

                    return (
                      <article
                        id={`research-product-${item.id}`}
                        key={item.id}
                        className={`product-research-product-card${isChecked ? " is-selected" : ""}${isFocused ? " is-focused" : ""}`}
                      >
                        <div className="product-research-product-top">
                          <label className="product-research-checkbox">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleProductSelection(item.id)}
                            />
                            <span className="product-research-source-badge">{sourceLabels[item.source]}</span>
                          </label>
                          <div className="product-research-product-top-actions">
                            <span className={`sales-approval-pill is-${linkedVideo?.approval?.status || item.approvalStatus}`}>
                              {linkedVideo?.approval?.status === "approved" || item.approvalStatus === "approved"
                                ? "Đã duyệt"
                                : linkedVideo?.approval?.status === "rejected" || item.approvalStatus === "rejected"
                                  ? "Cần sửa"
                                  : "Chờ duyệt"}
                            </span>
                            <button
                              type="button"
                              className="secondary-button compact"
                              onClick={() => {
                                if (isEditing) {
                                  setEditingProductId(null);
                                  setProductDraft({});
                                } else {
                                  setEditingProductId(item.id);
                                  setProductDraft({
                                    name: item.name,
                                    templateId: item.templateId,
                                    productUrl: item.productUrl,
                                    affiliateUrl: item.affiliateUrl,
                                    painPoint: item.painPoint,
                                    heroBenefit: item.heroBenefit,
                                    minorFlaw: item.minorFlaw,
                                    facts: item.facts,
                                  });
                                }
                              }}
                            >
                              {isEditing ? "Đóng" : "Sửa thông tin"}
                            </button>
                          </div>
                        </div>

                        <div className="product-research-product-main">
                          <div className="product-research-product-media">
                            {item.imageCount > 0 ? (
                              <div className="product-research-product-thumbs">
                                {Array.from({ length: item.imageCount }, (_, idx) => (
                                  <div
                                    key={idx}
                                    className={`product-research-thumb-tile${idx === 0 ? " is-primary" : ""}`}
                                  >
                                    <img
                                      src={`/api/product-research/jobs/${encodeURIComponent(activeJob.id)}/images/${encodeURIComponent(`${item.id}-${idx}.webp`)}?v=${encodeURIComponent(item.updatedAt)}`}
                                      alt={`${item.name} #${idx + 1}`}
                                      className={idx === 0 ? "is-primary" : "is-secondary"}
                                    />
                                    {idx === 0 ? (
                                      <span className="product-research-thumb-primary-tag">Ảnh chính (@Image2)</span>
                                    ) : (
                                      <button
                                        type="button"
                                        className="secondary-button compact product-research-thumb-pick-btn"
                                        disabled={busyImageProductId === item.id}
                                        onClick={() => void setPrimaryProductImage(item.id, idx)}
                                      >
                                        Chọn làm ảnh chính
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="product-research-no-img">Chưa có ảnh SP</div>
                            )}
                            <label className="secondary-button compact product-research-swap-btn">
                              {item.imageCount > 0 ? "Đổi ảnh chính (@Image2)" : "Tải ảnh chính (@Image2)"}
                              <input
                                type="file"
                                hidden
                                accept="image/png,image/jpeg,image/webp,image/avif"
                                onChange={(e) => {
                                  const f = e.currentTarget.files?.[0];
                                  e.currentTarget.value = "";
                                  void replaceProductPrimaryImage(item.id, f);
                                }}
                              />
                            </label>
                            {item.imageCount < 3 && (
                              <button
                                type="button"
                                className="secondary-button compact product-research-swap-btn"
                                disabled={busyImageProductId === item.id}
                                onClick={() => void fetchMoreProductImages(item.id)}
                              >
                                {busyImageProductId === item.id ? "Đang tìm thêm ảnh…" : "Tìm thêm đủ 3 ảnh"}
                              </button>
                            )}
                          </div>

                          <div className="product-research-product-info">
                            <h3><Link href={productDetailPath}>{item.name}</Link></h3>
                            <div className="product-research-product-metrics">
                              {item.priceText && <strong>{item.priceText}</strong>}
                              {item.salesMetric && <span>{item.salesMetric}</span>}
                              <span>Ngành: {templateName}</span>
                            </div>
                            {item.trendReason && <p className="product-research-trend">{item.trendReason}</p>}
                            <dl className="product-research-dl">
                              {item.painPoint && <div><dt>Pain point (Hook):</dt><dd>{item.painPoint}</dd></div>}
                              {item.heroBenefit && <div><dt>Hero benefit:</dt><dd>{item.heroBenefit}</dd></div>}
                              {item.minorFlaw && <div><dt>Lưu ý / Flaw:</dt><dd>{item.minorFlaw}</dd></div>}
                              {item.facts && <div><dt>Dữ kiện:</dt><dd>{item.facts}</dd></div>}
                            </dl>
                            <div className="product-research-url-box">
                              {item.productUrl ? (
                                <div className="product-research-url-row">
                                  <a href={item.productUrl} target="_blank" rel="noreferrer" className="product-research-ext-link">
                                    <Icon name="external" size={13} />
                                    <span>
                                      {item.source === "shopee_analytics"
                                        ? "Mở SP trên Shopee"
                                        : item.source === "tiktok_shop"
                                          ? "Mở SP trên TikTok Shop"
                                          : "Mở link sản phẩm"}
                                    </span>
                                    <small>{item.productUrl}</small>
                                  </a>
                                  <button
                                    type="button"
                                    className="secondary-button compact"
                                    onClick={() => void copyLinkText(`ext-${item.id}`, item.productUrl)}
                                  >
                                    {copiedLinkKey === `ext-${item.id}` ? "Đã copy" : "Copy link SP"}
                                  </button>
                                </div>
                              ) : (
                                <small className="product-research-url-empty">Chưa có link sản phẩm gốc (bấm Sửa thông tin để dán link).</small>
                              )}
                              <div className="product-research-url-row">
                                <Link
                                  href={productDetailPath}
                                  className="product-research-ext-link"
                                >
                                  <Icon name="link" size={13} />
                                  <span>Mở trang dự án SP</span>
                                  <small>{productDetailPath}</small>
                                </Link>
                                <button
                                  type="button"
                                  className="secondary-button compact"
                                  onClick={() => void copyLinkText(`proj-${item.id}`, projectDeepLink)}
                                >
                                  {copiedLinkKey === `proj-${item.id}` ? "Đã copy" : "Copy link dự án"}
                                </button>
                              </div>
                            </div>
                            <div className="product-research-product-links">
                              {linkedVideo && (
                                <Link
                                  href={`/sales-video?project=${encodeURIComponent(linkedVideo.id)}`}
                                  className="secondary-button compact"
                                >
                                  Mở dự án Video (/sales-video)
                                </Link>
                              )}
                              <button
                                type="button"
                                className="primary-button compact"
                                disabled={pushingVideos || item.imageCount < 1}
                                onClick={() => void pushToSalesVideo([item.id], "ugc")}
                              >
                                <Icon name="scene" size={14} />
                                {linkedVideo ? "Tạo UGC mới" : "Tạo Video UGC"}
                              </button>
                              <button
                                type="button"
                                className="secondary-button compact"
                                disabled={pushingVideos || item.imageCount < 1}
                                onClick={() => void pushToSalesVideo([item.id], "tvc")}
                              >
                                Tạo Video TVC
                              </button>
                            </div>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="product-research-edit-box">
                            <div className="product-research-form-row">
                              <label className="form-field">
                                <span>Tên sản phẩm</span>
                                <input
                                  type="text"
                                  value={productDraft.name || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, name: e.target.value }))}
                                />
                              </label>
                              <label className="form-field">
                                <span>Ngành hàng (/sales-video)</span>
                                <select
                                  value={productDraft.templateId || "general"}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, templateId: e.target.value }))}
                                >
                                  {salesVideoTemplates.map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <div className="product-research-form-row">
                              <label className="form-field">
                                <span>Link sản phẩm gốc (recheck)</span>
                                <input
                                  type="url"
                                  value={productDraft.productUrl || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, productUrl: e.target.value }))}
                                />
                              </label>
                              <label className="form-field">
                                <span>Link Affiliate</span>
                                <input
                                  type="url"
                                  value={productDraft.affiliateUrl || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, affiliateUrl: e.target.value }))}
                                />
                              </label>
                            </div>
                            <div className="product-research-form-row">
                              <label className="form-field">
                                <span>Pain point (Hook)</span>
                                <input
                                  type="text"
                                  value={productDraft.painPoint || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, painPoint: e.target.value }))}
                                />
                              </label>
                              <label className="form-field">
                                <span>Hero benefit</span>
                                <input
                                  type="text"
                                  value={productDraft.heroBenefit || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, heroBenefit: e.target.value }))}
                                />
                              </label>
                            </div>
                            <div className="product-research-form-row">
                              <label className="form-field">
                                <span>Nhược điểm nhỏ (nếu có thật)</span>
                                <input
                                  type="text"
                                  value={productDraft.minorFlaw || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, minorFlaw: e.target.value }))}
                                />
                              </label>
                              <label className="form-field">
                                <span>Dữ kiện xác minh</span>
                                <input
                                  type="text"
                                  value={productDraft.facts || ""}
                                  onChange={(e) => setProductDraft((d) => ({ ...d, facts: e.target.value }))}
                                />
                              </label>
                            </div>
                            <div className="product-research-form-footer">
                              <button
                                type="button"
                                className="primary-button compact"
                                disabled={savingProduct}
                                onClick={() => void saveEditedProduct(item.id)}
                              >
                                {savingProduct ? "Đang lưu…" : "Lưu chỉnh sửa"}
                              </button>
                            </div>
                          </div>
                        )}

                        {linkedVideo && (
                          <div className="product-research-linked-video">
                            <div className="product-research-linked-head">
                              <div>
                                <span className={`sales-project-status is-${linkedVideo.status}`}>
                                  {salesVideoStatusLabels[linkedVideo.status]}
                                </span>
                                <small>{linkedVideo.model}</small>
                              </div>
                              <Link
                                className="secondary-button compact"
                                href={`/sales-video?project=${encodeURIComponent(linkedVideo.id)}`}
                              >
                                Mở trong /sales-video
                              </Link>
                            </div>

                            {linkedVideo.status === "ready" && (
                              <video
                                className="product-research-video-preview"
                                controls
                                playsInline
                                preload="metadata"
                                src={`/api/sales-video/${encodeURIComponent(linkedVideo.id)}?v=${encodeURIComponent(linkedVideo.details?.stitchedAt || linkedVideo.createdAt)}`}
                              />
                            )}

                            {(linkedVideo.status === "ready" || linkedVideo.status === "draft") && (
                              <SalesPublishingPanel
                                compact
                                project={linkedVideo}
                                onProjectUpdated={(updatedProject) =>
                                  setSalesVideos((curr) => ({ ...curr, [updatedProject.id]: updatedProject }))
                                }
                              />
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
