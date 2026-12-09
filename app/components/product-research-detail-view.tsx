"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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

type Props = {
  jobId: string;
  productId?: string;
};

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

export function ProductResearchDetailView({ jobId, productId }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [job, setJob] = useState<ProductResearchJob | null>(null);
  const [salesVideos, setSalesVideos] = useState<Record<string, SalesVideoProject>>({});
  const [profiles, setProfiles] = useState<AffiliatePresenterProfile[]>([]);
  const [videoModels, setVideoModels] = useState<VideoGenerationModelOption[]>([]);

  const [selectedPresenterId, setSelectedPresenterId] = useState("");
  const [videoModel, setVideoModel] = useState("maivideo:seedance-2.0-fast");
  const [videoDuration, setVideoDuration] = useState(15);
  const [videoRatio, setVideoRatio] = useState<"9:16" | "16:9">("9:16");
  const [videoLanguage, setVideoLanguage] = useState("Tiếng Việt");
  const [videoOverlay, setVideoOverlay] = useState(true);
  const [videoFormat, setVideoFormat] = useState<"ugc" | "tvc">("ugc");
  const [tvcStyle, setTvcStyle] = useState<string>(salesVideoTvcStyles[0].id);

  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(() => new Set());
  const [pushingVideos, setPushingVideos] = useState(false);
  const [rerunningJob, setRerunningJob] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");

  // Single product edit form state
  const [draft, setDraft] = useState<Partial<ProductResearchItem>>({});
  const [savingProduct, setSavingProduct] = useState(false);
  const [busyImageProductId, setBusyImageProductId] = useState<string | null>(null);

  const refreshDetail = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [jobRes, profilesRes] = await Promise.all([
        fetch(`/api/product-research/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" }),
        fetch("/api/product-research/profiles", { cache: "no-store" }),
      ]);
      const jobData = (await jobRes.json().catch(() => ({}))) as {
        job?: ProductResearchJob;
        salesVideos?: Record<string, SalesVideoProject>;
        message?: string;
      };
      if (!jobRes.ok || !jobData.job) {
        throw new Error(jobData.message || "Không tìm thấy đợt research này.");
      }
      const profilesData = (await profilesRes.json().catch(() => ({}))) as {
        profiles?: AffiliatePresenterProfile[];
      };

      setJob(jobData.job);
      setSalesVideos(jobData.salesVideos || {});
      const loadedProfiles = profilesData.profiles || [];
      setProfiles(loadedProfiles);

      const defaults = jobData.job.config.defaultVideoSettings;
      setVideoDuration((curr) => curr || defaults.duration || 15);
      setVideoRatio((curr) => curr || defaults.ratio || "9:16");
      setVideoLanguage((curr) => curr || defaults.language || "Tiếng Việt");
      setSelectedPresenterId((curr) =>
        curr && loadedProfiles.some((p) => p.id === curr)
          ? curr
          : jobData.job?.config.presenterProfileId
            || loadedProfiles.find((p) => p.isDefault)?.id
            || loadedProfiles[0]?.id
            || "",
      );

      if (productId) {
        const found = jobData.job.products.find((p) => p.id === productId);
        if (found && !silent) {
          setDraft({
            name: found.name,
            templateId: found.templateId,
            targetAudience: found.targetAudience,
            hookStyle: found.hookStyle,
            productUrl: found.productUrl,
            affiliateUrl: found.affiliateUrl,
            priceText: found.priceText,
            salesMetric: found.salesMetric,
            painPoint: found.painPoint,
            heroBenefit: found.heroBenefit,
            minorFlaw: found.minorFlaw,
            facts: found.facts,
          });
        }
      }
      if (!silent) setError("");
    } catch (cause) {
      if (!silent) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [jobId, productId]);

  useEffect(() => {
    void refreshDetail();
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
          setVideoModel((curr) =>
            merged.some((m) => `${m.provider || "maivideo"}:${m.id}` === curr) ? curr : firstKey,
          );
        }
      })
      .catch(() => undefined);
  }, [refreshDetail]);

  const shouldPoll = useMemo(
    () =>
      job?.status === "in_progress"
      || Object.values(salesVideos).some((project) => project.status === "processing"),
    [job?.status, salesVideos],
  );

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      void refreshDetail(true);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [refreshDetail, shouldPoll]);

  const activeProduct = useMemo(
    () => (productId && job ? job.products.find((p) => p.id === productId) : undefined),
    [job, productId],
  );

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? "" : curr)), 2200);
    } catch {
      setError("Trình duyệt không cho phép copy tự động.");
    }
  }

  async function rerunJobWithCli() {
    if (!job) return;
    setRerunningJob(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}/run`, {
        method: "POST",
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message || "Không chạy lại được bằng Code Agent CLI.");
      setNotice("Đang chạy lại Research tự động bằng Code Agent CLI…");
      await refreshDetail(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không chạy lại được Research.");
    } finally {
      setRerunningJob(false);
    }
  }

  async function saveSingleProduct(event: FormEvent) {
    event.preventDefault();
    if (!job || !activeProduct) return;
    setSavingProduct(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: activeProduct.id,
          productUpdate: draft,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message || "Không lưu được thay đổi.");
      setNotice("Đã lưu thông tin sản phẩm.");
      await refreshDetail(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được thay đổi.");
    } finally {
      setSavingProduct(false);
    }
  }

  async function replaceProductImage(targetProductId: string, index: number, file: File | undefined) {
    if (!job || !file) return;
    setError("");
    const form = new FormData();
    form.set("productId", targetProductId);
    form.set("index", String(index));
    form.set("image", file);
    const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: form,
    });
    const data = (await response.json().catch(() => ({}))) as { message?: string };
    if (!response.ok) {
      setError(data.message || "Không tải được ảnh sản phẩm.");
      return;
    }
    setNotice("Đã cập nhật ảnh sản phẩm.");
    await refreshDetail(true);
  }

  async function setPrimaryProductImage(targetProductId: string, index: number) {
    if (!job || index < 1) return;
    setBusyImageProductId(targetProductId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: targetProductId, setPrimaryImageIndex: index }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message || "Không đổi được ảnh chính.");
      setNotice("Đã đặt ảnh vừa chọn làm ảnh chính (@Image2).");
      await refreshDetail(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đổi được ảnh chính.");
    } finally {
      setBusyImageProductId(null);
    }
  }

  async function fetchMoreProductImages(targetProductId: string) {
    if (!job) return;
    setBusyImageProductId(targetProductId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: targetProductId, fetchMoreImages: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { addedCount?: number; message?: string };
      if (!response.ok) throw new Error(data.message || "Không tìm thêm được ảnh sản phẩm.");
      const added = data.addedCount ?? 0;
      setNotice(
        added > 0
          ? `Đã tải thêm ${added} ảnh sản phẩm mới.`
          : "Chưa tìm thấy thêm ảnh mới khác cho sản phẩm này.",
      );
      await refreshDetail(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tìm thêm được ảnh sản phẩm.");
    } finally {
      setBusyImageProductId(null);
    }
  }

  async function pushToSalesVideo(productIds: string[], formatOverride?: "ugc" | "tvc") {
    if (!job || !productIds.length) return;
    const targetFormat = formatOverride ?? videoFormat;
    const isTvcTarget = targetFormat === "tvc";
    const ratioForRequest = formatOverride === "tvc" && videoFormat !== "tvc" ? "16:9" : videoRatio;
    const overlayForRequest = formatOverride === "tvc" && videoFormat !== "tvc" ? false : videoOverlay;
    setPushingVideos(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/product-research/jobs/${encodeURIComponent(job.id)}/create-sales-video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds,
          ...(selectedPresenterId ? { presenterProfileId: selectedPresenterId } : {}),
          model: videoModel,
          duration: videoDuration,
          ratio: ratioForRequest,
          language: videoLanguage,
          postProcessTextOverlayEnabled: overlayForRequest,
          videoFormat: targetFormat,
          ...(isTvcTarget ? { tvcStyle } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        created?: Array<{ productId: string }>;
        errors?: Array<{ name: string; message: string }>;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(data.message || "Không đẩy được sang /sales-video.");
      }
      const count = data.created?.length || 0;
      const errMsg = data.errors?.length ? ` · Lỗi (${data.errors.map((e) => `${e.name}: ${e.message}`).join("; ")})` : "";
      setNotice(`Đã tạo ${count} dự án ${isTvcTarget ? "TVC" : "UGC"} trên /sales-video.${errMsg}`);
      setSelectedProductIds(new Set());
      await refreshDetail(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tạo được video bán hàng.");
    } finally {
      setPushingVideos(false);
    }
  }

  if (loading) {
    return (
      <div className="product-research-page">
        <section className="panel-card product-research-card">
          <p role="status">Đang tải chi tiết Research…</p>
        </section>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="product-research-page">
        <section className="panel-card product-research-card">
          <p className="sales-form-error" role="alert">{error || "Không tìm thấy đợt research."}</p>
          <Link href="/product-research" className="secondary-button compact">
            ← Quay lại Research sản phẩm
          </Link>
        </section>
      </div>
    );
  }

  if (productId && !activeProduct) {
    return (
      <div className="product-research-page">
        <section className="panel-card product-research-card">
          <p className="sales-form-error" role="alert">Không tìm thấy sản phẩm này trong đợt research.</p>
          <Link href={`/product-research/${encodeURIComponent(job.id)}`} className="secondary-button compact">
            ← Quay lại đợt Research
          </Link>
        </section>
      </div>
    );
  }

  // Focused Single-Product Project View: /product-research/[jobId]/[productId]
  if (productId && activeProduct) {
    const linkedVideo = activeProduct.salesVideoProjectId
      ? salesVideos[activeProduct.salesVideoProjectId]
      : undefined;
    const detailUrl = typeof window !== "undefined"
      ? `${window.location.origin}/product-research/${encodeURIComponent(job.id)}/${encodeURIComponent(activeProduct.id)}`
      : `/product-research/${encodeURIComponent(job.id)}/${encodeURIComponent(activeProduct.id)}`;

    return (
      <div className="product-research-page">
        <header className="product-research-hero panel-card">
          <div>
            <div className="product-research-detail-crumbs">
              <Link href="/product-research">Research sản phẩm</Link>
              <span>/</span>
              <Link href={`/product-research/${encodeURIComponent(job.id)}`}>{job.title}</Link>
            </div>
            <h1>{activeProduct.name}</h1>
            <p>
              Trang dự án riêng của sản phẩm — recheck link gốc, quản lý ảnh sản phẩm (`@Image2`), đẩy sang `/sales-video` và duyệt Title/Thumbnail chuẩn Phim AI.
            </p>
          </div>
          <div className="product-research-hero-actions">
            <button
              type="button"
              className="secondary-button compact"
              onClick={() => void copyText("detail-url", detailUrl)}
            >
              <Icon name="link" size={14} />
              {copiedKey === "detail-url" ? "Đã copy link dự án!" : "Copy link dự án SP"}
            </button>
            {linkedVideo && (
              <Link
                href={`/sales-video?project=${encodeURIComponent(linkedVideo.id)}`}
                className="primary-button compact"
              >
                Mở trong /sales-video
              </Link>
            )}
          </div>
        </header>

        {error && <p className="sales-form-error" role="alert">{error}</p>}
        {notice && <p className="product-research-notice" role="status">{notice}</p>}

        <section className="panel-card product-research-detail-grid">
          <div className="product-research-detail-media">
            <span className="section-kicker">ẢNH SẢN PHẨM (@IMAGE2)</span>
            {activeProduct.imageCount > 0 ? (
              <div className="product-research-detail-gallery">
                {Array.from({ length: activeProduct.imageCount }, (_, idx) => (
                  <div
                    key={idx}
                    className={`product-research-thumb-tile${idx === 0 ? " is-primary" : ""}`}
                  >
                    <img
                      src={`/api/product-research/jobs/${encodeURIComponent(job.id)}/images/${encodeURIComponent(`${activeProduct.id}-${idx}.webp`)}?v=${encodeURIComponent(activeProduct.updatedAt)}`}
                      alt={`${activeProduct.name} #${idx + 1}`}
                      className={idx === 0 ? "is-primary" : "is-secondary"}
                    />
                    {idx === 0 ? (
                      <span className="product-research-thumb-primary-tag">Ảnh chính (@Image2)</span>
                    ) : (
                      <button
                        type="button"
                        className="secondary-button compact product-research-thumb-pick-btn"
                        disabled={busyImageProductId === activeProduct.id}
                        onClick={() => void setPrimaryProductImage(activeProduct.id, idx)}
                      >
                        Chọn làm ảnh chính
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="product-research-no-img">Chưa có ảnh sản phẩm</div>
            )}
            <label className="secondary-button compact product-research-swap-btn">
              {activeProduct.imageCount > 0 ? "Đổi ảnh chính (@Image2)" : "Tải ảnh chính (@Image2)"}
              <input
                type="file"
                hidden
                accept="image/png,image/jpeg,image/webp,image/avif"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  void replaceProductImage(activeProduct.id, 0, f);
                }}
              />
            </label>
            {activeProduct.imageCount < 3 && (
              <button
                type="button"
                className="secondary-button compact product-research-swap-btn"
                disabled={busyImageProductId === activeProduct.id}
                onClick={() => void fetchMoreProductImages(activeProduct.id)}
              >
                {busyImageProductId === activeProduct.id ? "Đang tìm thêm ảnh…" : "Tìm thêm đủ 3 ảnh"}
              </button>
            )}

            <div className="product-research-url-box">
              {activeProduct.productUrl ? (
                <div className="product-research-url-row">
                  <a href={activeProduct.productUrl} target="_blank" rel="noreferrer" className="product-research-ext-link">
                    <Icon name="external" size={14} />
                    <span>Mở link sản phẩm gốc (Recheck)</span>
                    <small>{activeProduct.productUrl}</small>
                  </a>
                  <button
                    type="button"
                    className="secondary-button compact"
                    onClick={() => void copyText("ext-url", activeProduct.productUrl)}
                  >
                    {copiedKey === "ext-url" ? "Đã copy" : "Copy link"}
                  </button>
                </div>
              ) : (
                <small className="product-research-url-empty">Chưa có link sản phẩm gốc.</small>
              )}
              {activeProduct.affiliateUrl && activeProduct.affiliateUrl !== activeProduct.productUrl && (
                <div className="product-research-url-row">
                  <a href={activeProduct.affiliateUrl} target="_blank" rel="noreferrer" className="product-research-ext-link">
                    <Icon name="link" size={14} />
                    <span>Link Affiliate</span>
                    <small>{activeProduct.affiliateUrl}</small>
                  </a>
                </div>
              )}
            </div>
          </div>

          <form className="product-research-form" onSubmit={(event) => void saveSingleProduct(event)}>
            <span className="section-kicker">THÔNG TIN & KỊCH BẢN ĐẦU VÀO</span>
            <label className="form-field">
              <span>Tên sản phẩm</span>
              <input
                type="text"
                value={draft.name || ""}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                required
              />
            </label>
            <div className="product-research-form-row">
              <label className="form-field">
                <span>Link sản phẩm gốc (recheck)</span>
                <input
                  type="url"
                  value={draft.productUrl || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, productUrl: e.target.value }))}
                />
              </label>
              <label className="form-field">
                <span>Link Affiliate</span>
                <input
                  type="url"
                  value={draft.affiliateUrl || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, affiliateUrl: e.target.value }))}
                />
              </label>
            </div>
            <div className="product-research-form-row triple">
              <label className="form-field">
                <span>Ngành hàng</span>
                <select
                  value={draft.templateId || "general"}
                  onChange={(e) => setDraft((d) => ({ ...d, templateId: e.target.value }))}
                >
                  {salesVideoTemplates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>Khán giả mục tiêu</span>
                <select
                  value={draft.targetAudience || "general"}
                  onChange={(e) => setDraft((d) => ({ ...d, targetAudience: e.target.value }))}
                >
                  {salesVideoTargetAudiences.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>Kiểu Hook</span>
                <select
                  value={draft.hookStyle || "pain"}
                  onChange={(e) => setDraft((d) => ({ ...d, hookStyle: e.target.value }))}
                >
                  {salesVideoHookStyles.map((h) => (
                    <option key={h.id} value={h.id}>{h.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="product-research-form-row">
              <label className="form-field">
                <span>Pain point (Hook 0–3s)</span>
                <input
                  type="text"
                  value={draft.painPoint || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, painPoint: e.target.value }))}
                />
              </label>
              <label className="form-field">
                <span>Hero benefit (Điểm ăn tiền)</span>
                <input
                  type="text"
                  value={draft.heroBenefit || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, heroBenefit: e.target.value }))}
                />
              </label>
            </div>
            <div className="product-research-form-row">
              <label className="form-field">
                <span>Nhược điểm nhỏ (nếu có thật)</span>
                <input
                  type="text"
                  value={draft.minorFlaw || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, minorFlaw: e.target.value }))}
                />
              </label>
              <label className="form-field">
                <span>Dữ kiện xác minh</span>
                <input
                  type="text"
                  value={draft.facts || ""}
                  onChange={(e) => setDraft((d) => ({ ...d, facts: e.target.value }))}
                />
              </label>
            </div>
            <div className="product-research-form-footer">
              <button type="submit" className="secondary-button compact" disabled={savingProduct}>
                <Icon name="save" size={14} />
                {savingProduct ? "Đang lưu…" : "Lưu thông tin"}
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={pushingVideos || activeProduct.imageCount < 1}
                onClick={() => void pushToSalesVideo([activeProduct.id])}
              >
                <Icon name="scene" size={15} />
                {pushingVideos
                  ? "Đang tạo…"
                  : `Tạo Video ${videoFormat === "tvc" ? "TVC" : "UGC"} (/sales-video)`}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={pushingVideos || activeProduct.imageCount < 1}
                onClick={() => void pushToSalesVideo([activeProduct.id], videoFormat === "tvc" ? "ugc" : "tvc")}
              >
                {videoFormat === "tvc" ? "Tạo thêm bản UGC" : "Tạo bản TVC"}
              </button>
            </div>
          </form>
        </section>

        <section className="panel-card product-research-card">
          <span className="section-kicker">CẤU HÌNH ĐỊNH DẠNG, NHÂN VẬT & MODEL VIDEO</span>
          <div className="product-research-form-row">
            <label className="form-field">
              <span>Định dạng video</span>
              <select
                value={videoFormat}
                onChange={(e) => {
                  const next = e.target.value === "tvc" ? "tvc" : "ugc";
                  setVideoFormat(next);
                  setVideoRatio(next === "tvc" ? "16:9" : "9:16");
                  setVideoOverlay(next !== "tvc");
                }}
              >
                <option value="ugc">Video bán hàng UGC</option>
                <option value="tvc">Video TVC quảng cáo</option>
              </select>
            </label>
            {videoFormat === "tvc" && (
              <label className="form-field">
                <span>Phong cách TVC</span>
                <select value={tvcStyle} onChange={(e) => setTvcStyle(e.target.value)}>
                  {salesVideoTvcStyles.map((style) => (
                    <option key={style.id} value={style.id}>{style.label}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="product-research-form-row triple">
            <label className="form-field">
              <span>Nhân vật Affiliate (@Image1)</span>
              <select value={selectedPresenterId} onChange={(e) => setSelectedPresenterId(e.target.value)}>
                <option value="">Theo nhân vật mặc định</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>Model Video</span>
              <select value={videoModel} onChange={(e) => setVideoModel(e.target.value)}>
                {videoModels.length ? (
                  videoModels.map((m) => {
                    const key = `${m.provider || "maivideo"}:${m.id}`;
                    return <option key={key} value={key}>{m.label || m.id}</option>;
                  })
                ) : (
                  <option value="maivideo:seedance-2.0-fast">Seedance 2.0 Fast</option>
                )}
              </select>
            </label>
            <label className="form-field">
              <span>Tỷ lệ / Thời lượng / Ngôn ngữ</span>
              <div className="product-research-inline-selects">
                <select value={videoRatio} onChange={(e) => setVideoRatio(e.target.value as "9:16" | "16:9")}>
                  {salesVideoRatios.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <select value={videoDuration} onChange={(e) => setVideoDuration(Number(e.target.value))}>
                  {salesVideoDurations.map((sec) => <option key={sec} value={sec}>{sec}s</option>)}
                </select>
                <select value={videoLanguage} onChange={(e) => setVideoLanguage(e.target.value)}>
                  {salesVideoLanguages.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
            </label>
          </div>
          <label className="product-research-checkbox">
            <input type="checkbox" checked={videoOverlay} onChange={(e) => setVideoOverlay(e.target.checked)} />
            <span>Bật chữ và emoji phủ tự động (FFmpeg Overlay)</span>
          </label>
        </section>

        {linkedVideo && (
          <section className="panel-card product-research-card">
            <div className="product-research-linked-head">
              <div>
                <span className={`sales-project-status is-${linkedVideo.status}`}>
                  {salesVideoStatusLabels[linkedVideo.status]}
                </span>
                <strong>{linkedVideo.title}</strong>
                <small>{linkedVideo.model}</small>
              </div>
              <Link
                href={`/sales-video?project=${encodeURIComponent(linkedVideo.id)}`}
                className="secondary-button compact"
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
                project={linkedVideo}
                onProjectUpdated={(updatedProject) =>
                  setSalesVideos((curr) => ({ ...curr, [updatedProject.id]: updatedProject }))
                }
              />
            )}
          </section>
        )}
      </div>
    );
  }

  // Job Detail View: /product-research/[jobId]
  const jobDetailUrl = typeof window !== "undefined"
    ? `${window.location.origin}/product-research/${encodeURIComponent(job.id)}`
    : `/product-research/${encodeURIComponent(job.id)}`;

  return (
    <div className="product-research-page">
      <header className="product-research-hero panel-card">
        <div>
          <div className="product-research-detail-crumbs">
            <Link href="/product-research">← Tất cả đợt Research</Link>
          </div>
          <h1>{job.title}</h1>
          <p>
            {job.status === "in_progress" && job.phase
              ? phaseLabels[job.phase]
              : job.agentNote || "Danh sách sản phẩm bán chạy thu thập từ Shopee Analytics & TikTok Shop."}
          </p>
        </div>
        <div className="product-research-hero-actions">
          <span className={`product-research-status is-${job.status}`}>{jobStatusLabels[job.status]}</span>
          <button
            type="button"
            className="secondary-button compact"
            onClick={() => void copyText("job-url", jobDetailUrl)}
          >
            <Icon name="link" size={14} />
            {copiedKey === "job-url" ? "Đã copy link đợt!" : "Copy link đợt research"}
          </button>
          <button
            type="button"
            className="primary-button compact"
            disabled={rerunningJob || job.status === "in_progress"}
            onClick={() => void rerunJobWithCli()}
          >
            <Icon name="refresh" size={14} />
            {rerunningJob || job.status === "in_progress" ? "Đang chạy…" : "Chạy lại bằng Code Agent CLI"}
          </button>
        </div>
      </header>

      {error && <p className="sales-form-error" role="alert">{error}</p>}
      {notice && <p className="product-research-notice" role="status">{notice}</p>}

      {job.sourceReports && job.sourceReports.length > 0 && (
        <div className="product-research-source-reports">
          {job.sourceReports.map((report) => (
            <span key={`${report.source}-${report.url}`} className={`product-research-report-pill is-${report.status}`}>
              <strong>{sourceLabels[report.source]}:</strong> {reportStatusLabels[report.status]}
              {report.note ? ` · ${report.note}` : ""}
            </span>
          ))}
        </div>
      )}

      {job.products.length > 0 && (
        <section className="panel-card product-research-results">
          <div className="product-research-batch-bar">
            <div className="product-research-batch-left">
              <button
                type="button"
                className="secondary-button compact"
                onClick={() =>
                  setSelectedProductIds(
                    selectedProductIds.size === job.products.length
                      ? new Set()
                      : new Set(job.products.map((p) => p.id)),
                  )
                }
              >
                {selectedProductIds.size === job.products.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
              </button>
              <span>Đã chọn {selectedProductIds.size}/{job.products.length} sản phẩm</span>
            </div>
            <div className="product-research-batch-actions">
              <select
                className="product-research-batch-select"
                aria-label="Định dạng video"
                value={videoFormat}
                onChange={(e) => setVideoFormat(e.target.value === "tvc" ? "tvc" : "ugc")}
              >
                <option value="ugc">Video bán hàng UGC</option>
                <option value="tvc">Video TVC quảng cáo</option>
              </select>
              {videoFormat === "tvc" && (
                <select
                  className="product-research-batch-select"
                  aria-label="Phong cách TVC"
                  value={tvcStyle}
                  onChange={(e) => setTvcStyle(e.target.value)}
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
                  : `Tạo Video ${videoFormat === "tvc" ? "TVC" : "UGC"} (${selectedProductIds.size} SP)`}
              </button>
            </div>
          </div>

          <div className="product-research-products-grid">
            {job.products.map((item) => {
              const linkedVideo = item.salesVideoProjectId ? salesVideos[item.salesVideoProjectId] : undefined;
              const isChecked = selectedProductIds.has(item.id);
              const productPageUrl = `/product-research/${encodeURIComponent(job.id)}/${encodeURIComponent(item.id)}`;
              return (
                <article key={item.id} className={`product-research-product-card${isChecked ? " is-selected" : ""}`}>
                  <div className="product-research-product-top">
                    <label className="product-research-checkbox">
                      <input type="checkbox" checked={isChecked} onChange={() => setSelectedProductIds((curr) => {
                        const next = new Set(curr);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      })} />
                      <span className="product-research-source-badge">{sourceLabels[item.source]}</span>
                    </label>
                    <Link href={productPageUrl} className="secondary-button compact">
                      Mở trang dự án SP →
                    </Link>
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
                                src={`/api/product-research/jobs/${encodeURIComponent(job.id)}/images/${encodeURIComponent(`${item.id}-${idx}.webp`)}?v=${encodeURIComponent(item.updatedAt)}`}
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
                      <h3><Link href={productPageUrl}>{item.name}</Link></h3>
                      <div className="product-research-product-metrics">
                        {item.priceText && <strong>{item.priceText}</strong>}
                        {item.salesMetric && <span>{item.salesMetric}</span>}
                      </div>
                      {item.trendReason && <p className="product-research-trend">{item.trendReason}</p>}
                      <div className="product-research-url-box">
                        {item.productUrl ? (
                          <div className="product-research-url-row">
                            <a href={item.productUrl} target="_blank" rel="noreferrer" className="product-research-ext-link">
                              <Icon name="external" size={13} />
                              <span>Mở SP gốc</span>
                              <small>{item.productUrl}</small>
                            </a>
                            <button
                              type="button"
                              className="secondary-button compact"
                              onClick={() => void copyText(`ext-${item.id}`, item.productUrl)}
                            >
                              {copiedKey === `ext-${item.id}` ? "Đã copy" : "Copy link SP"}
                            </button>
                          </div>
                        ) : (
                          <small className="product-research-url-empty">Chưa có link sản phẩm gốc.</small>
                        )}
                      </div>
                      <div className="product-research-product-links">
                        <Link href={productPageUrl} className="secondary-button compact">
                          Chi tiết & Sửa SP
                        </Link>
                        {linkedVideo && (
                          <Link href={`/sales-video?project=${encodeURIComponent(linkedVideo.id)}`} className="secondary-button compact">
                            Mở Video (/sales-video)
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
                          Tạo TVC
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
