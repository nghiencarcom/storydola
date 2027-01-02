"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  DOC_STUDIO_MODE_META,
  DOC_STUDIO_MUSIC_META,
  DOC_STUDIO_STYLE_META,
  buildDocStudioAgentPrompt,
  type DocStudioAspectRatio,
  type DocStudioJobSummary,
  type DocStudioMusicBed,
  type DocStudioRenderMode,
  type DocStudioStatus,
  type DocStudioVisualStyle,
} from "../lib/doc-studio";
import { Icon } from "./ui-icon";
import "./doc-studio.css";

type VoiceOption = {
  id: string;
  name: string;
  language?: string;
  gender?: string;
};

const STATUS_LABELS: Record<DocStudioStatus, string> = {
  queued: "CHỜ XỬ LÝ",
  scripting: "VIẾT KỊCH BẢN",
  synthesizing_voice: "TẠO VOICE",
  mastering_audio: "PHỐI ÂM",
  rendering: "XUẤT MP4",
  ready: "SẴN SÀNG",
  failed: "LỖI",
};

const STATUS_TONE: Record<DocStudioStatus, string> = {
  queued: "draft",
  scripting: "processing",
  synthesizing_voice: "processing",
  mastering_audio: "processing",
  rendering: "processing",
  ready: "ready",
  failed: "failed",
};

const DURATION_CHIPS = [30, 60, 90, 120, 180];

export function DocStudioView() {
  const [topic, setTopic] = useState("");
  const [scriptNotes, setScriptNotes] = useState("");
  const [renderMode, setRenderMode] = useState<DocStudioRenderMode>("2d_animation");
  const [visualStyle, setVisualStyle] = useState<DocStudioVisualStyle>("kurzgesagt_flat");
  const [aspectRatio, setAspectRatio] = useState<DocStudioAspectRatio>("16:9");
  const [durationSec, setDurationSec] = useState(60);
  const [language, setLanguage] = useState("vi");
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceLoading, setVoiceLoading] = useState(true);
  const [voiceError, setVoiceError] = useState("");
  const [voiceId, setVoiceId] = useState("");
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [musicBed, setMusicBed] = useState<DocStudioMusicBed>("hue_pentatonic");
  const [autoSfx, setAutoSfx] = useState(true);
  const [voiceDucking, setVoiceDucking] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [showHud, setShowHud] = useState(true);
  const [showPolaroid, setShowPolaroid] = useState(true);
  const [showCallouts, setShowCallouts] = useState(true);
  const [showEndcard, setShowEndcard] = useState(true);

  const [jobs, setJobs] = useState<DocStudioJobSummary[]>([]);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const loadJobs = async () => {
    try {
      const res = await fetch("/api/doc-studio", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      setDemoAvailable(Boolean(data.demoAvailable));
    } catch {
      // ignore transient polling error
    }
  };

  useEffect(() => {
    loadJobs();
    fetch("/api/omnivoice/voices", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data?.voices) && data.voices.length > 0) {
          const list = data.voices
            .map((v: Record<string, unknown>) => ({
              id: String(v.id || v.voice_id || ""),
              name: String(v.name || "Voice"),
              language: v.language ? String(v.language) : undefined,
              gender: v.gender ? String(v.gender) : undefined,
            }))
            .filter((v: VoiceOption) => Boolean(v.id));
          setVoices(list);
          const preferred =
            list.find((v: VoiceOption) => v.id === "138c0b28-609b-4e51-a9e6-a77b8b65dd58") ||
            list.find((v: VoiceOption) => String(v.language || "").toLowerCase().startsWith("vi")) ||
            list[0];
          if (preferred) setVoiceId(preferred.id);
        } else {
          setVoiceError(data?.message || "Chưa tải được danh sách voice MaiVideo (kiểm tra API key trong Cài đặt).");
        }
      })
      .catch(() => setVoiceError("Không kết nối được /api/omnivoice/voices."))
      .finally(() => setVoiceLoading(false));
  }, []);

  useEffect(() => {
    const hasActive = jobs.some(
      (j) =>
        j.status === "queued" ||
        j.status === "scripting" ||
        j.status === "synthesizing_voice" ||
        j.status === "mastering_audio" ||
        j.status === "rendering",
    );
    if (!hasActive) return;
    const timer = setInterval(loadJobs, 2500);
    return () => clearInterval(timer);
  }, [jobs]);

  const filteredVoices = useMemo(() => {
    if (language === "all") return voices;
    const match = voices.filter((v) => String(v.language || "").toLowerCase().startsWith(language.toLowerCase()));
    return match.length > 0 ? match : voices;
  }, [voices, language]);

  useEffect(() => {
    if (filteredVoices.length > 0 && !filteredVoices.some((v) => v.id === voiceId)) {
      setVoiceId(filteredVoices[0].id);
    }
  }, [filteredVoices, voiceId]);

  const selectedVoice = useMemo(() => voices.find((v) => v.id === voiceId), [voices, voiceId]);

  const currentOptions = useMemo(
    () => ({
      topic: topic.trim() || "Lịch sử & nét đẹp Tết Cố Đô Huế",
      scriptNotes,
      renderMode,
      visualStyle,
      aspectRatio,
      durationSec,
      language: language === "all" ? selectedVoice?.language || "vi" : language,
      voiceId,
      voiceName: selectedVoice?.name || "",
      voiceSpeed,
      musicBed,
      autoSfx,
      voiceDucking,
      showCaptions,
      showHud,
      showPolaroid,
      showCallouts,
      showEndcard,
    }),
    [
      topic,
      scriptNotes,
      renderMode,
      visualStyle,
      aspectRatio,
      durationSec,
      language,
      voiceId,
      selectedVoice,
      voiceSpeed,
      musicBed,
      autoSfx,
      voiceDucking,
      showCaptions,
      showHud,
      showPolaroid,
      showCallouts,
      showEndcard,
    ],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    if (topic.trim().length < 3) {
      setErrorMsg("Vui lòng nhập chủ đề video (ít nhất 3 ký tự).");
      return;
    }
    if (!voiceId) {
      setErrorMsg("Vui lòng chọn giọng đọc MaiVideo OmniVoice.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/doc-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ options: currentOptions }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.message || "Không khởi tạo được dự án.");
        return;
      }
      setTopic("");
      setScriptNotes("");
      await loadJobs();
    } catch {
      setErrorMsg("Lỗi kết nối server.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPrompt = async () => {
    const text = buildDocStudioAgentPrompt(currentOptions);
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/doc-studio/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      if (previewId === id) setPreviewId(null);
      await loadJobs();
    }
  };

  const activePreviewUrl = previewId ? `/api/doc-studio/${encodeURIComponent(previewId)}/media` : null;
  const activePreviewJob = previewId && previewId !== "demo-hue-tet" ? jobs.find((j) => j.id === previewId) : undefined;
  const ratioBoxSize =
    aspectRatio === "9:16"
      ? { width: "74px", height: "132px" }
      : aspectRatio === "1:1"
        ? { width: "108px", height: "108px" }
        : { width: "160px", height: "90px" };

  return (
    <div className="ds-root">
      {/* Two-tone Editorial Header */}
      <header className="ds-header">
        <div className="ds-header-copy">
          <h1 className="ds-title">
            Studio 2D &amp; 3D,{" "}
            <span className="ds-title-muted">dựng bằng giọng MaiVideo.</span>
          </h1>
          <p className="ds-subtitle">
            Tùy chỉnh phong cách hoạt hình vector 2D hoặc phân tích 3D Three.js, chọn giọng OmniVoice rồi xuất MP4 trực tiếp hoặc copy prompt cho Code Agent.
          </p>
        </div>
        {demoAvailable && (
          <button
            type="button"
            className={previewId === "demo-hue-tet" ? "ds-btn-primary compact" : "ds-btn-secondary compact"}
            onClick={() => setPreviewId(previewId === "demo-hue-tet" ? null : "demo-hue-tet")}
          >
            <Icon name="play" size={14} />
            <span>{previewId === "demo-hue-tet" ? "Đang xem Demo Huế 3D" : "Xem Demo Huế 3D (60s)"}</span>
          </button>
        )}
      </header>

      <div className="ds-grid">
        {/* LEFT COLUMN: Single Editorial Composer Surface (no nested cards) */}
        <form onSubmit={handleSubmit} className="ds-surface">
          {/* 01 · Render Mode */}
          <section className="ds-section">
            <div className="ds-section-head">
              <div className="ds-section-title">
                <span className="ds-step">01</span>
                <span>Chế độ dựng video</span>
              </div>
            </div>
            <div className="ds-mode-grid">
              {(Object.keys(DOC_STUDIO_MODE_META) as DocStudioRenderMode[]).map((mode) => {
                const meta = DOC_STUDIO_MODE_META[mode];
                const active = renderMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    className={`ds-mode-btn${active ? " active" : ""}`}
                    onClick={() => {
                      setRenderMode(mode);
                      if (mode === "2d_animation" && visualStyle === "cinematic_night") setVisualStyle("kurzgesagt_flat");
                      if (mode === "3d_doc" && visualStyle === "kurzgesagt_flat") setVisualStyle("cinematic_night");
                    }}
                  >
                    <div className="ds-mode-top">
                      <span className="ds-mode-name">{meta.label}</span>
                      <span className="ds-mode-tag">{meta.badge}</span>
                    </div>
                    <p className="ds-mode-desc">{meta.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 02 · Topic & Script Notes */}
          <section className="ds-section">
            <div className="ds-section-head">
              <div className="ds-section-title">
                <span className="ds-step">02</span>
                <span>Chủ đề &amp; ý chính</span>
              </div>
            </div>
            <div className="ds-fields">
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-topic">Chủ đề video</label>
                <input
                  id="ds-topic"
                  className="ds-input"
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Ví dụ: Sự tích Bánh Chưng Bánh Giầy / Cách động cơ phản lực hoạt động..."
                />
              </div>
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-notes">
                  <span>Ghi chú kịch bản</span>
                  <span style={{ fontWeight: 400, color: "var(--ds-ink-3)" }}>Tùy chọn · mỗi dòng có thể thành 1 cảnh</span>
                </label>
                <textarea
                  id="ds-notes"
                  className="ds-textarea"
                  rows={3}
                  value={scriptNotes}
                  onChange={(e) => setScriptNotes(e.target.value)}
                  placeholder="Để trống để AI tự viết kịch bản, hoặc dán các ý chính bạn muốn đưa vào..."
                />
              </div>
            </div>
          </section>

          {/* 03 · MaiVideo OmniVoice Console */}
          <section className="ds-section ds-voice-well">
            <div className="ds-section-head">
              <div className="ds-section-title">
                <span className="ds-orb" aria-hidden="true" />
                <span className="ds-step">03</span>
                <span>Giọng đọc MaiVideo OmniVoice</span>
              </div>
              <span className="ds-step">
                {voiceLoading ? "ĐANG TẢI..." : `${filteredVoices.length} GIỌNG`}
              </span>
            </div>

            {voiceError && (
              <div className="ds-alert" style={{ marginBottom: "12px" }}>
                {voiceError}
              </div>
            )}

            <div className="ds-voice-grid">
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-lang">Ngôn ngữ</label>
                <select
                  id="ds-lang"
                  className="ds-select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English (US)</option>
                  <option value="all">Tất cả</option>
                </select>
              </div>

              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-voice">Giọng đọc</label>
                <select
                  id="ds-voice"
                  className="ds-select"
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  disabled={voiceLoading || filteredVoices.length === 0}
                >
                  {filteredVoices.length === 0 && <option value="">Chưa có giọng khả dụng</option>}
                  {filteredVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.language ? `[${v.language}]` : ""} {v.gender ? `· ${v.gender}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-speed">
                  <span>Tốc độ</span>
                  <strong>{voiceSpeed.toFixed(2)}×</strong>
                </label>
                <div className="ds-slider-wrap">
                  <input
                    id="ds-speed"
                    className="ds-slider"
                    type="range"
                    min={0.8}
                    max={1.25}
                    step={0.05}
                    value={voiceSpeed}
                    onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 04 · Style, Ratio, Music, Duration */}
          <section className="ds-section">
            <div className="ds-section-head">
              <div className="ds-section-title">
                <span className="ds-step">04</span>
                <span>Phong cách &amp; định dạng</span>
              </div>
            </div>
            <div className="ds-settings-grid">
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-style">Phong cách hình ảnh</label>
                <select
                  id="ds-style"
                  className="ds-select"
                  value={visualStyle}
                  onChange={(e) => setVisualStyle(e.target.value as DocStudioVisualStyle)}
                >
                  {(Object.keys(DOC_STUDIO_STYLE_META) as DocStudioVisualStyle[]).map((styleKey) => (
                    <option key={styleKey} value={styleKey}>
                      {DOC_STUDIO_STYLE_META[styleKey].label}
                    </option>
                  ))}
                </select>
                <div className="ds-swatch-row">
                  {DOC_STUDIO_STYLE_META[visualStyle].previewColors.map((hex) => (
                    <span key={hex} className="ds-swatch" style={{ background: hex }} />
                  ))}
                  <span className="ds-swatch-desc">{DOC_STUDIO_STYLE_META[visualStyle].description}</span>
                </div>
              </div>

              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-ratio">Tỷ lệ khung hình</label>
                <select
                  id="ds-ratio"
                  className="ds-select"
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as DocStudioAspectRatio)}
                >
                  <option value="16:9">16:9 Ngang (YouTube · 1920×1080)</option>
                  <option value="9:16">9:16 Dọc (TikTok / Reels · 1080×1920)</option>
                  <option value="1:1">1:1 Vuông (Facebook · 1080×1080)</option>
                </select>
              </div>

              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-music">Nhạc nền</label>
                <select
                  id="ds-music"
                  className="ds-select"
                  value={musicBed}
                  onChange={(e) => setMusicBed(e.target.value as DocStudioMusicBed)}
                >
                  {(Object.keys(DOC_STUDIO_MUSIC_META) as DocStudioMusicBed[]).map((mKey) => (
                    <option key={mKey} value={mKey}>
                      {DOC_STUDIO_MUSIC_META[mKey].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ds-field">
                <label className="ds-label">
                  <span>Thời lượng mục tiêu</span>
                  <strong>{durationSec}s</strong>
                </label>
                <div className="ds-pill-row" style={{ paddingTop: "2px" }}>
                  {DURATION_CHIPS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={`ds-chip${durationSec === sec ? " active" : ""}`}
                      onClick={() => setDurationSec(sec)}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 05 · Overlays & Mix Toggles */}
          <section className="ds-section">
            <div className="ds-section-head">
              <div className="ds-section-title">
                <span className="ds-step">05</span>
                <span>Lớp đồ họa 2D &amp; âm thanh</span>
              </div>
            </div>
            <div className="ds-pill-row">
              {(
                [
                  ["Phụ đề đánh máy", showCaptions, setShowCaptions],
                  ["HUD / Thẻ chương", showHud, setShowHud],
                  ["Thẻ tư liệu Polaroid", showPolaroid, setShowPolaroid],
                  ["Callout chú thích", showCallouts, setShowCallouts],
                  ["Endcard kết phim", showEndcard, setShowEndcard],
                  ["SFX tự động", autoSfx, setAutoSfx],
                  ["Ducking nhạc khi nói", voiceDucking, setVoiceDucking],
                ] as const
              ).map(([label, checked, setter]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={checked}
                  className={`ds-chip${checked ? " active" : ""}`}
                  onClick={() => setter(!checked)}
                >
                  <span className="ds-chip-dot" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* Action Bar */}
          <section className="ds-section">
            {errorMsg && (
              <div className="ds-alert" style={{ marginBottom: "14px" }}>
                {errorMsg}
              </div>
            )}
            <div className="ds-actions">
              <button type="submit" className="ds-btn-primary" disabled={submitting}>
                <Icon name="bolt" size={15} />
                <span>{submitting ? "Đang khởi tạo..." : "AI Tự Dựng & Xuất Video"}</span>
              </button>
              <button type="button" className="ds-btn-secondary" onClick={handleCopyPrompt}>
                <Icon name={copied ? "check" : "file"} size={15} />
                <span>{copied ? "Đã copy Prompt" : "Copy Prompt cho Code Agent"}</span>
              </button>
            </div>
          </section>
        </form>

        {/* RIGHT COLUMN: Stage Preview + Multitrack Queue */}
        <aside className="ds-rail">
          {/* Monitor / Stage */}
          <section className="ds-surface">
            <div className="ds-stage-frame">
              {activePreviewUrl ? (
                <video key={activePreviewUrl} src={activePreviewUrl} controls />
              ) : (
                <div className="ds-stage-empty">
                  <div className="ds-stage-ratio-box" style={ratioBoxSize}>
                    {aspectRatio}
                  </div>
                  <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--ds-ink)" }}>
                    {DOC_STUDIO_MODE_META[renderMode].label}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--ds-ink-3)", maxWidth: "240px" }}>
                    Chọn một video ở danh sách bên dưới hoặc bấm xem Demo Huế 3D.
                  </div>
                </div>
              )}
            </div>
            <div className="ds-stage-meta">
              <div style={{ minWidth: 0 }}>
                <div className="ds-stage-meta-title">
                  {previewId === "demo-hue-tet"
                    ? "Lễ Tết Cố Đô Huế · Demo 3D"
                    : activePreviewJob
                      ? activePreviewJob.title
                      : DOC_STUDIO_STYLE_META[visualStyle].label}
                </div>
                <div className="ds-stage-meta-sub">
                  {previewId === "demo-hue-tet"
                    ? "1920×1080 · 30FPS · 60.0s"
                    : activePreviewJob
                      ? `${activePreviewJob.options.aspectRatio} · ${activePreviewJob.durationSec?.toFixed(1) || durationSec}s`
                      : `${aspectRatio} · ${durationSec}s · ${selectedVoice?.name || "MaiVideo"}`}
                </div>
              </div>
              {activePreviewUrl && (
                <a className="ds-btn-secondary compact" href={`${activePreviewUrl}?download=1`} download>
                  Tải MP4
                </a>
              )}
            </div>
          </section>

          {/* Multitrack Project Queue */}
          <section className="ds-surface">
            <div className="ds-section" style={{ paddingBottom: "14px" }}>
              <div className="ds-section-head" style={{ marginBottom: 0 }}>
                <div className="ds-section-title">
                  <Icon name="layers" size={15} />
                  <span>Bản dựng đã tạo</span>
                </div>
                <span className="ds-step">{String(jobs.length).padStart(2, "0")} TRACK</span>
              </div>
            </div>

            {jobs.length === 0 ? (
              <div className="ds-empty-list">
                Chưa có bản dựng nào. Chọn giọng MaiVideo ở bên trái rồi bấm{" "}
                <strong style={{ color: "var(--ds-ink)" }}>AI Tự Dựng &amp; Xuất Video</strong>.
              </div>
            ) : (
              <div className="ds-track-list">
                {jobs.map((job, idx) => (
                  <div key={job.id} className="ds-track-row">
                    <div className="ds-track-head">
                      <span className="ds-track-idx">{String(idx + 1).padStart(2, "0")}</span>
                      <div className="ds-track-info">
                        <div className="ds-track-title">{job.title}</div>
                        <div className="ds-track-sub">
                          {DOC_STUDIO_MODE_META[job.options.renderMode].label} · {job.options.aspectRatio}
                          {job.durationSec ? ` · ${job.durationSec.toFixed(1)}s` : ""}
                          {job.sizeBytes ? ` · ${(job.sizeBytes / 1024 / 1024).toFixed(1)} MB` : ""}
                        </div>
                        {job.status !== "ready" && (
                          <div className="ds-track-sub" style={{ color: job.status === "failed" ? "var(--ds-danger)" : "var(--ds-warn)" }}>
                            {job.statusMessage}
                            {job.error ? ` — ${job.error}` : ""}
                          </div>
                        )}
                      </div>
                      <span className={`ds-status ${STATUS_TONE[job.status]}`}>
                        {STATUS_LABELS[job.status]}
                      </span>
                    </div>

                    <div className="ds-track-actions">
                      {job.status === "ready" && (
                        <>
                          <button
                            type="button"
                            className={previewId === job.id ? "ds-btn-primary compact" : "ds-btn-secondary compact"}
                            onClick={() => setPreviewId(job.id)}
                          >
                            <Icon name="play" size={12} />
                            <span>Xem</span>
                          </button>
                          <a
                            className="ds-btn-secondary compact"
                            href={`/api/doc-studio/${encodeURIComponent(job.id)}/media?download=1`}
                            download
                          >
                            Tải
                          </a>
                        </>
                      )}
                      <button type="button" className="ds-btn-ghost" onClick={() => handleDelete(job.id)}>
                        Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
