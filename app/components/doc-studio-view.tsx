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

type VoiceOption = {
  id: string;
  name: string;
  language?: string;
  gender?: string;
};

const STATUS_LABELS: Record<DocStudioStatus, string> = {
  queued: "Đang chờ",
  scripting: "Đang viết kịch bản",
  synthesizing_voice: "Đang tạo voice MaiVideo",
  mastering_audio: "Đang phối âm thanh",
  rendering: "Đang xuất MP4",
  ready: "Hoàn tất",
  failed: "Lỗi",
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
      // ignore transient error
    }
  };

  useEffect(() => {
    loadJobs();
    fetch("/api/omnivoice/voices", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data?.voices) && data.voices.length > 0) {
          const list = data.voices.map((v: Record<string, unknown>) => ({
            id: String(v.id || v.voice_id || ""),
            name: String(v.name || "Voice"),
            language: v.language ? String(v.language) : undefined,
            gender: v.gender ? String(v.gender) : undefined,
          })).filter((v: VoiceOption) => Boolean(v.id));
          setVoices(list);
          const preferred = list.find((v: VoiceOption) => v.id === "138c0b28-609b-4e51-a9e6-a77b8b65dd58")
            || list.find((v: VoiceOption) => String(v.language || "").toLowerCase().startsWith("vi"))
            || list[0];
          if (preferred) setVoiceId(preferred.id);
        } else {
          setVoiceError(data?.message || "Chưa tải được danh sách voice MaiVideo (kiểm tra API key trong Cài đặt).");
        }
      })
      .catch(() => setVoiceError("Không kết nối được /api/omnivoice/voices."))
      .finally(() => setVoiceLoading(false));
  }, []);

  useEffect(() => {
    const hasActive = jobs.some((j) =>
      j.status === "queued" || j.status === "scripting" || j.status === "synthesizing_voice"
      || j.status === "mastering_audio" || j.status === "rendering",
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

  const currentOptions = useMemo(() => ({
    topic: topic.trim() || "Lịch sử & nét đẹp Tết Cố Đô Huế",
    scriptNotes,
    renderMode,
    visualStyle,
    aspectRatio,
    durationSec,
    language: language === "all" ? (selectedVoice?.language || "vi") : language,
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
  }), [
    topic, scriptNotes, renderMode, visualStyle, aspectRatio, durationSec, language,
    voiceId, selectedVoice, voiceSpeed, musicBed, autoSfx, voiceDucking,
    showCaptions, showHud, showPolaroid, showCallouts, showEndcard,
  ]);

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

  return (
    <div style={{ display: "grid", gap: "20px", maxWidth: "1260px", margin: "0 auto", paddingBottom: "48px" }}>
      {/* Header Banner */}
      <section className="panel" style={{ padding: "22px 26px", display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "16px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <Icon name="layers" size={20} />
            <h1 style={{ fontSize: "22px", fontWeight: 700, margin: 0 }}>Studio Hoạt Hình 2D & Phân Tích 3D</h1>
            <span className="badge ready" style={{ fontSize: "11px" }}>MaiVideo Voice</span>
          </div>
          <p style={{ margin: 0, opacity: 0.78, fontSize: "14px", maxWidth: "740px" }}>
            Chọn giọng đọc trực tiếp từ <strong>MaiVideo OmniVoice API</strong>, tùy chỉnh phong cách <strong>Hoạt hình 2D Vector (Kurzgesagt)</strong>, <strong>3D Phân tích (Three.js/Blender)</strong> hoặc kết hợp cả hai — sau đó để AI tự dựng MP4 ngay trên web hoặc copy prompt cho Code Agent dựng cảnh chi tiết cao.
          </p>
        </div>
        {demoAvailable && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => setPreviewId(previewId === "demo-hue-tet" ? null : "demo-hue-tet")}
          >
            <Icon name="play" size={15} />
            <span>{previewId === "demo-hue-tet" ? "Ẩn Demo Huế 3D" : "Xem Demo Huế 3D (60s)"}</span>
          </button>
        )}
      </section>

      {/* Active Preview Player */}
      {activePreviewUrl && (
        <section className="panel" style={{ padding: "18px 22px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <h3 style={{ margin: 0, fontSize: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
              <Icon name="play" size={16} />
              {previewId === "demo-hue-tet" ? "Demo: Lễ Tết Cố Đô Huế (3D · 60s · 1080p)" : "Xem trước video đã xuất"}
            </h3>
            <div style={{ display: "flex", gap: "8px" }}>
              <a className="btn secondary" href={`${activePreviewUrl}?download=1`} download>Tải MP4</a>
              <button type="button" className="btn secondary" onClick={() => setPreviewId(null)}>Đóng</button>
            </div>
          </div>
          <video
            key={activePreviewUrl}
            src={activePreviewUrl}
            controls
            style={{ width: "100%", maxHeight: "540px", borderRadius: "10px", background: "#05070e" }}
          />
        </section>
      )}

      {/* Creation Form */}
      <form onSubmit={handleSubmit} className="panel" style={{ padding: "24px 26px", display: "grid", gap: "22px" }}>
        {/* 1. Render Mode Cards */}
        <div>
          <label style={{ display: "block", fontSize: "13px", fontWeight: 700, marginBottom: "10px", opacity: 0.9 }}>
            1. Chọn chế độ dựng video
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
            {(Object.keys(DOC_STUDIO_MODE_META) as DocStudioRenderMode[]).map((mode) => {
              const meta = DOC_STUDIO_MODE_META[mode];
              const active = renderMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setRenderMode(mode);
                    if (mode === "2d_animation" && visualStyle === "cinematic_night") setVisualStyle("kurzgesagt_flat");
                    if (mode === "3d_doc" && visualStyle === "kurzgesagt_flat") setVisualStyle("cinematic_night");
                  }}
                  style={{
                    textAlign: "left",
                    padding: "14px 16px",
                    borderRadius: "12px",
                    border: active ? "2px solid var(--accent, #f5c451)" : "1px solid rgba(148,163,184,0.28)",
                    background: active ? "rgba(245,196,81,0.10)" : "rgba(15,23,42,0.28)",
                    color: "inherit",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <strong style={{ fontSize: "14px" }}>{meta.label}</strong>
                    <span className="badge draft" style={{ fontSize: "10px" }}>{meta.badge}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: "12px", opacity: 0.78, lineHeight: 1.45 }}>{meta.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Topic & Notes */}
        <div style={{ display: "grid", gap: "14px" }}>
          <div className="field">
            <label style={{ fontWeight: 700, fontSize: "13px" }}>2. Chủ đề video</label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Ví dụ: Sự tích Bánh Chưng Bánh Giầy / Cách động cơ phản lực hoạt động / Lịch sử Phở Hà Nội..."
              style={{ width: "100%", padding: "11px 14px", borderRadius: "10px", fontSize: "14px" }}
            />
          </div>
          <div className="field">
            <label style={{ fontWeight: 600, fontSize: "13px" }}>Ghi chú kịch bản / các ý chính (tùy chọn — mỗi dòng có thể thành 1 cảnh)</label>
            <textarea
              rows={3}
              value={scriptNotes}
              onChange={(e) => setScriptNotes(e.target.value)}
              placeholder="Để trống để AI tự lên kịch bản, hoặc dán các gạch đầu dòng / lời dẫn bạn muốn đưa vào..."
              style={{ width: "100%", padding: "10px 14px", borderRadius: "10px", fontSize: "13px", resize: "vertical" }}
            />
          </div>
        </div>

        {/* 3. Voice Selection from MaiVideo OmniVoice API */}
        <div style={{ padding: "16px 18px", borderRadius: "12px", background: "rgba(15,23,42,0.28)", border: "1px solid rgba(148,163,184,0.22)", display: "grid", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Icon name="spark" size={16} />
            <strong style={{ fontSize: "14px" }}>3. Giọng đọc từ API MaiVideo (OmniVoice)</strong>
          </div>
          {voiceError && (
            <div style={{ padding: "8px 12px", borderRadius: "8px", background: "rgba(239,68,68,0.14)", border: "1px solid rgba(239,68,68,0.35)", fontSize: "12px" }}>
              {voiceError}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" }}>
            <div className="field">
              <label style={{ fontSize: "12px" }}>Ngôn ngữ</label>
              <select value={language} onChange={(e) => setLanguage(e.target.value)} style={{ width: "100%", padding: "9px 12px", borderRadius: "8px" }}>
                <option value="vi">Tiếng Việt</option>
                <option value="en">English (US)</option>
                <option value="all">Tất cả ngôn ngữ</option>
              </select>
            </div>
            <div className="field" style={{ gridColumn: "span 2" }}>
              <label style={{ fontSize: "12px" }}>
                Chọn giọng đọc ({voiceLoading ? "đang tải..." : `${filteredVoices.length} giọng`})
              </label>
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                disabled={voiceLoading || filteredVoices.length === 0}
                style={{ width: "100%", padding: "9px 12px", borderRadius: "8px" }}
              >
                {filteredVoices.length === 0 && <option value="">Chưa có giọng khả dụng</option>}
                {filteredVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.language ? `[${v.language}]` : ""} {v.gender ? `· ${v.gender}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label style={{ fontSize: "12px" }}>Tốc độ đọc: <strong>{voiceSpeed.toFixed(2)}x</strong></label>
              <input
                type="range"
                min={0.8}
                max={1.25}
                step={0.05}
                value={voiceSpeed}
                onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
          </div>
        </div>

        {/* 4. Visual Style, Format, Duration & Audio */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
          <div className="field">
            <label style={{ fontSize: "12px", fontWeight: 700 }}>Phong cách hình ảnh</label>
            <select value={visualStyle} onChange={(e) => setVisualStyle(e.target.value as DocStudioVisualStyle)} style={{ width: "100%", padding: "9px 12px", borderRadius: "8px" }}>
              {(Object.keys(DOC_STUDIO_STYLE_META) as DocStudioVisualStyle[]).map((styleKey) => (
                <option key={styleKey} value={styleKey}>{DOC_STUDIO_STYLE_META[styleKey].label}</option>
              ))}
            </select>
            <div style={{ display: "flex", gap: "6px", marginTop: "6px", alignItems: "center" }}>
              {DOC_STUDIO_STYLE_META[visualStyle].previewColors.map((hex) => (
                <span key={hex} style={{ width: "16px", height: "16px", borderRadius: "4px", background: hex, border: "1px solid rgba(255,255,255,0.25)" }} />
              ))}
              <span style={{ fontSize: "11px", opacity: 0.7 }}>{DOC_STUDIO_STYLE_META[visualStyle].description.slice(0, 48)}...</span>
            </div>
          </div>

          <div className="field">
            <label style={{ fontSize: "12px", fontWeight: 700 }}>Tỷ lệ khung hình</label>
            <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as DocStudioAspectRatio)} style={{ width: "100%", padding: "9px 12px", borderRadius: "8px" }}>
              <option value="16:9">16:9 Ngang (YouTube · 1920×1080)</option>
              <option value="9:16">9:16 Dọc (TikTok / Reels · 1080×1920)</option>
              <option value="1:1">1:1 Vuông (Facebook · 1080×1080)</option>
            </select>
          </div>

          <div className="field">
            <label style={{ fontSize: "12px", fontWeight: 700 }}>Nhạc nền</label>
            <select value={musicBed} onChange={(e) => setMusicBed(e.target.value as DocStudioMusicBed)} style={{ width: "100%", padding: "9px 12px", borderRadius: "8px" }}>
              {(Object.keys(DOC_STUDIO_MUSIC_META) as DocStudioMusicBed[]).map((mKey) => (
                <option key={mKey} value={mKey}>{DOC_STUDIO_MUSIC_META[mKey].label}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label style={{ fontSize: "12px", fontWeight: 700 }}>Thời lượng mục tiêu: <strong>{durationSec}s</strong></label>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {DURATION_CHIPS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationSec(sec)}
                  className={durationSec === sec ? "btn primary" : "btn secondary"}
                  style={{ padding: "5px 10px", fontSize: "12px" }}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 5. Overlay & Audio Mix Toggles */}
        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, marginBottom: "8px", opacity: 0.88 }}>
            Tùy chỉnh lớp đồ họa 2D & Âm thanh
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "14px 20px", fontSize: "13px" }}>
            {[
              ["Phụ đề đánh máy (Typewriter)", showCaptions, setShowCaptions],
              ["HUD / Thẻ chương", showHud, setShowHud],
              ["Thẻ tư liệu Polaroid", showPolaroid, setShowPolaroid],
              ["Callout chú thích", showCallouts, setShowCallouts],
              ["Endcard kết phim", showEndcard, setShowEndcard],
              ["SFX tự động", autoSfx, setAutoSfx],
              ["Tự hạ nhạc khi có thoại (Ducking)", voiceDucking, setVoiceDucking],
            ].map(([label, checked, setter]) => (
              <label key={String(label)} style={{ display: "inline-flex", alignItems: "center", gap: "7px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                />
                <span>{String(label)}</span>
              </label>
            ))}
          </div>
        </div>

        {errorMsg && (
          <div style={{ padding: "10px 14px", borderRadius: "8px", background: "rgba(239,68,68,0.14)", border: "1px solid rgba(239,68,68,0.4)", fontSize: "13px" }}>
            {errorMsg}
          </div>
        )}

        {/* Action Buttons */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
          <button type="submit" className="btn primary" disabled={submitting} style={{ padding: "11px 22px" }}>
            <Icon name="bolt" size={16} />
            <span>{submitting ? "Đang khởi tạo..." : "AI Tự Dựng & Xuất Video"}</span>
          </button>
          <button type="button" className="btn secondary" onClick={handleCopyPrompt} style={{ padding: "11px 18px" }}>
            <Icon name={copied ? "check" : "file"} size={16} />
            <span>{copied ? "Đã copy Prompt!" : "Copy Prompt cho Code Agent"}</span>
          </button>
          <span style={{ fontSize: "12px", opacity: 0.7 }}>
            Dùng <em>Copy Prompt</em> nếu bạn muốn Code Agent thiết kế minh họa 2D/3D riêng & tinh chỉnh từng cảnh sâu hơn.
          </span>
        </div>
      </form>

      {/* Jobs List */}
      <section className="panel" style={{ padding: "20px 24px" }}>
        <h3 style={{ margin: "0 0 14px", fontSize: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
          <Icon name="grid" size={16} />
          Danh sách video Studio 2D / 3D ({jobs.length})
        </h3>
        {jobs.length === 0 ? (
          <p style={{ margin: 0, opacity: 0.7, fontSize: "13px" }}>
            Chưa có dự án nào. Chọn giọng MaiVideo ở trên rồi bấm <strong>AI Tự Dựng & Xuất Video</strong> để tạo video đầu tiên!
          </p>
        ) : (
          <div style={{ display: "grid", gap: "12px" }}>
            {jobs.map((job) => (
              <div
                key={job.id}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  padding: "14px 16px",
                  borderRadius: "10px",
                  border: "1px solid rgba(148,163,184,0.22)",
                  background: "rgba(15,23,42,0.25)",
                }}
              >
                <div style={{ minWidth: "240px", flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px", flexWrap: "wrap" }}>
                    <strong>{job.title}</strong>
                    <span className={`badge ${STATUS_TONE[job.status]}`} style={{ fontSize: "11px" }}>
                      {STATUS_LABELS[job.status]}
                    </span>
                    <span className="badge draft" style={{ fontSize: "10px" }}>
                      {DOC_STUDIO_MODE_META[job.options.renderMode].label} · {job.options.aspectRatio}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", opacity: 0.75 }}>
                    {job.statusMessage}
                    {job.durationSec ? ` · ${job.durationSec.toFixed(1)}s` : ""}
                    {job.sizeBytes ? ` · ${(job.sizeBytes / 1024 / 1024).toFixed(1)} MB` : ""}
                    {job.error ? ` — Lỗi: ${job.error}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  {job.status === "ready" && (
                    <>
                      <button type="button" className="btn primary" onClick={() => setPreviewId(job.id)}>
                        <Icon name="play" size={14} /> Xem
                      </button>
                      <a className="btn secondary" href={`/api/doc-studio/${encodeURIComponent(job.id)}/media?download=1`} download>
                        Tải MP4
                      </a>
                    </>
                  )}
                  <button type="button" className="btn secondary" onClick={() => handleDelete(job.id)}>
                    Xóa
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
