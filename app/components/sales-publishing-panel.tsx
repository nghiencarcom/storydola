"use client";

import { useState } from "react";
import type { SalesVideoProject } from "../lib/sales-video-storage";
import { LocalFileButton } from "./local-file-button";
import { Icon } from "./ui-icon";

type Props = {
  project: SalesVideoProject;
  onProjectUpdated: (project: SalesVideoProject) => void;
  compact?: boolean;
};

const approvalLabels: Record<"pending" | "approved" | "rejected", string> = {
  pending: "Chờ duyệt",
  approved: "Đã duyệt sẵn sàng đăng",
  rejected: "Cần chỉnh sửa lại",
};

export function SalesPublishingPanel({ project, onProjectUpdated, compact = false }: Props) {
  const [generatingPackage, setGeneratingPackage] = useState(false);
  const [generatingThumbs, setGeneratingThumbs] = useState<Set<number>>(() => new Set());
  const [thumbVariantByIndex, setThumbVariantByIndex] = useState<Record<number, "final" | "base">>({});
  const [savingApproval, setSavingApproval] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState(project.approval?.note || "");

  const pkg = project.publishingPackage;
  const selectedTitleIndex = project.approval?.selectedTitleIndex ?? 0;
  const selectedThumbnailIndex = project.approval?.selectedThumbnailIndex ?? 0;
  const approvalStatus = project.approval?.status || "pending";

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? "" : curr)), 2000);
    } catch {
      setError("Trình duyệt không cho phép copy tự động.");
    }
  }

  async function generatePackage() {
    setGeneratingPackage(true);
    setError("");
    try {
      const response = await fetch(`/api/sales-video/${encodeURIComponent(project.id)}/publishing-package`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await response.json().catch(() => ({}))) as { project?: SalesVideoProject; message?: string };
      if (!response.ok || !data.project) {
        throw new Error(data.message || "Không tạo được gợi ý Title & Thumbnail.");
      }
      onProjectUpdated(data.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tạo được gợi ý Title & Thumbnail.");
    } finally {
      setGeneratingPackage(false);
    }
  }

  async function generateThumbnailImage(index: number) {
    setGeneratingThumbs((curr) => new Set(curr).add(index));
    setError("");
    try {
      const response = await fetch(`/api/sales-video/${encodeURIComponent(project.id)}/publishing-package/thumbnail`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index, includeOverlayText: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { project?: SalesVideoProject; message?: string };
      if (!response.ok || !data.project) {
        throw new Error(data.message || "Không tạo được ảnh thumbnail.");
      }
      onProjectUpdated(data.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tạo được ảnh thumbnail.");
    } finally {
      setGeneratingThumbs((curr) => {
        const next = new Set(curr);
        next.delete(index);
        return next;
      });
    }
  }

  async function saveApproval(
    status: "pending" | "approved" | "rejected",
    overrideTitleIndex?: number,
    overrideThumbIndex?: number,
  ) {
    setSavingApproval(true);
    setError("");
    try {
      const response = await fetch(`/api/sales-video/${encodeURIComponent(project.id)}/approval`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          selectedTitleIndex: overrideTitleIndex ?? selectedTitleIndex,
          selectedThumbnailIndex: overrideThumbIndex ?? selectedThumbnailIndex,
          note: note.trim(),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { project?: SalesVideoProject; message?: string };
      if (!response.ok || !data.project) {
        throw new Error(data.message || "Không lưu được trạng thái duyệt.");
      }
      onProjectUpdated(data.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được trạng thái duyệt.");
    } finally {
      setSavingApproval(false);
    }
  }

  return (
    <section className={`sales-publishing-panel${compact ? " is-compact" : ""}`}>
      <header className="sales-publishing-header">
        <div>
          <span className="section-kicker">CHUẨN PHIM AI · TITLE, THUMBNAIL & DUYỆT</span>
          <h3>Đóng gói xuất bản & Cổng duyệt</h3>
        </div>
        <div className="sales-publishing-header-actions">
          <span className={`sales-approval-pill is-${approvalStatus}`}>{approvalLabels[approvalStatus]}</span>
          <button
            type="button"
            className="primary-button compact"
            onClick={() => void generatePackage()}
            disabled={generatingPackage}
          >
            <Icon name="spark" size={15} />
            {generatingPackage ? "Đang tạo gợi ý…" : pkg ? "Tạo lại Title & Thumbnail" : "Tạo Title & Thumbnail (chuẩn Phim AI)"}
          </button>
        </div>
      </header>

      {error && <p className="sales-form-error" role="alert">{error}</p>}

      {!pkg ? (
        <p className="sales-publishing-empty">
          Bấm <strong>Tạo Title & Thumbnail (chuẩn Phim AI)</strong> để AI đề xuất 4 tiêu đề ≤60 ký tự giữ từ khóa chính, 4 concept thumbnail khớp 1-1 với 4 tiêu đề giữ nhận diện nhân vật & sản phẩm, cùng caption + hashtag chờ bạn duyệt.
        </p>
      ) : (
        <div className="sales-publishing-content">
          {pkg.keyKeyword && (
            <div className="sales-publishing-keyword">
              <span>KEY chính:</span>
              <strong>{pkg.keyKeyword}</strong>
            </div>
          )}

          <div className="sales-publishing-section">
            <h4>{pkg.titles.length} phương án Title (chọn 1 để duyệt)</h4>
            <div className="sales-publishing-titles">
              {pkg.titles.map((item, index) => {
                const isSelected = selectedTitleIndex === index;
                return (
                  <div
                    key={`${item.title}-${index}`}
                    className={`sales-publishing-title-card${isSelected ? " is-selected" : ""}`}
                  >
                    <div className="sales-publishing-title-top">
                      <label className="sales-publishing-radio">
                        <input
                          type="radio"
                          name={`title-choice-${project.id}`}
                          checked={isSelected}
                          onChange={() => void saveApproval(approvalStatus, index, selectedThumbnailIndex)}
                          disabled={savingApproval}
                        />
                        <strong>{item.title}</strong>
                      </label>
                      <div className="sales-publishing-title-meta">
                        <span>{item.title.length} ký tự</span>
                        <button
                          type="button"
                          className="secondary-button compact"
                          onClick={() => void copyText(`title-${index}`, item.title)}
                        >
                          {copiedKey === `title-${index}` ? "Đã copy" : "Copy"}
                        </button>
                      </div>
                    </div>
                    <p><strong>Hook:</strong> {item.hook}</p>
                    {item.angle && <small>Góc tiếp cận: {item.angle}</small>}
                  </div>
                );
              })}
            </div>
          </div>

          {(pkg.caption || (pkg.hashtags && pkg.hashtags.length > 0)) && (
            <div className="sales-publishing-caption-box">
              <div className="sales-publishing-caption-head">
                <h4>Caption & Hashtag gợi ý</h4>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() =>
                    void copyText(
                      "caption",
                      [pkg.caption, pkg.hashtags?.join(" ")].filter(Boolean).join("\n\n"),
                    )
                  }
                >
                  {copiedKey === "caption" ? "Đã copy" : "Copy Caption + Hashtag"}
                </button>
              </div>
              {pkg.caption && <p>{pkg.caption}</p>}
              {pkg.hashtags && pkg.hashtags.length > 0 && (
                <div className="sales-publishing-hashtags">
                  {pkg.hashtags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="sales-publishing-section">
            <h4>{pkg.thumbnails.length} phương án Thumbnail / Cover ({project.details?.ratio || "9:16"})</h4>
            <div className="sales-publishing-thumbs">
              {pkg.thumbnails.map((thumb, index) => {
                const isSelected = selectedThumbnailIndex === index;
                const isBusy = generatingThumbs.has(index);
                const variant = thumbVariantByIndex[index] || "final";
                const pairedTitle = pkg.titles[index]?.title;
                const imgUrl = thumb.image
                  ? `/api/sales-video/${encodeURIComponent(project.id)}/publishing-package/thumbnail?index=${index}&variant=${variant}&v=${encodeURIComponent(thumb.image.generatedAt)}`
                  : "";
                return (
                  <article
                    key={`${thumb.concept}-${index}`}
                    className={`sales-publishing-thumb-card${isSelected ? " is-selected" : ""}`}
                  >
                    <div className="sales-publishing-thumb-head">
                      <label className="sales-publishing-radio">
                        <input
                          type="radio"
                          name={`thumb-choice-${project.id}`}
                          checked={isSelected}
                          onChange={() => void saveApproval(approvalStatus, selectedTitleIndex, index)}
                          disabled={savingApproval}
                        />
                        <strong>Concept {index + 1}</strong>
                      </label>
                      <span className="sales-publishing-overlay-badge">{thumb.overlayText}</span>
                    </div>
                    {pairedTitle && <p className="sales-publishing-thumb-paired-title">Khớp Title #{index + 1}: {pairedTitle}</p>}
                    <p className="sales-publishing-thumb-concept">{thumb.concept}</p>
                    {thumb.layoutNote && <small className="sales-publishing-thumb-note">{thumb.layoutNote}</small>}

                    {imgUrl ? (
                      <div className="sales-publishing-thumb-preview">
                        <img src={imgUrl} alt={`Thumbnail concept ${index + 1}`} />
                        <div className="sales-publishing-thumb-img-actions">
                          {thumb.image?.withOverlay && (
                            <button
                              type="button"
                              className="secondary-button compact"
                              onClick={() =>
                                setThumbVariantByIndex((curr) => ({
                                  ...curr,
                                  [index]: variant === "final" ? "base" : "final",
                                }))
                              }
                            >
                              {variant === "final" ? "Xem ảnh sạch" : "Xem có chữ"}
                            </button>
                          )}
                          <LocalFileButton className="secondary-button compact" url={imgUrl} title="Hiển thị file PNG trên máy">
                            <Icon name="folder" size={13} />Mở file PNG
                          </LocalFileButton>
                        </div>
                      </div>
                    ) : null}

                    <div className="sales-publishing-thumb-actions">
                      <button
                        type="button"
                        className="secondary-button compact"
                        onClick={() => void generateThumbnailImage(index)}
                        disabled={isBusy}
                      >
                        <Icon name="image" size={14} />
                        {isBusy ? "Đang vẽ…" : thumb.image ? "Vẽ lại Thumbnail" : "Tạo ảnh Thumbnail"}
                      </button>
                      <details className="sales-publishing-prompt-details">
                        <summary>Prompt ảnh (EN)</summary>
                        <pre>{thumb.prompt}</pre>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <footer className="sales-approval-bar">
        <input
          type="text"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Ghi chú duyệt hoặc link giỏ hàng Affiliate..."
          maxLength={1000}
          aria-label="Ghi chú duyệt video"
        />
        <div className="sales-approval-buttons">
          <button
            type="button"
            className="primary-button compact"
            disabled={savingApproval}
            onClick={() => void saveApproval("approved")}
          >
            <Icon name="check" size={15} />
            Duyệt sẵn sàng đăng
          </button>
          <button
            type="button"
            className="secondary-button compact"
            disabled={savingApproval}
            onClick={() => void saveApproval("rejected")}
          >
            Cần chỉnh sửa
          </button>
        </div>
      </footer>
    </section>
  );
}
