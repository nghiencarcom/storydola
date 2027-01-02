"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  DOC_STUDIO_MODE_META,
  DOC_STUDIO_STYLE_META,
  buildDocStudioAgentPrompt,
  slugifyDocStudio,
  type DocStudioAspectRatio,
  type DocStudioJobSummary,
  type DocStudioMusicBed,
  type DocStudioRenderMode,
  type DocStudioStatus,
  type DocStudioVisualStyle,
} from "../lib/doc-studio";
import { dsText, type DsKey, type DsLang } from "../lib/doc-studio-i18n";
import { ModeThumb, RatioThumb, StyleThumb } from "./doc-studio-thumb";
import { Icon } from "./ui-icon";
import "./doc-studio.css";

type VoiceOption = { id: string; name: string; language?: string; gender?: string };

const STATUS_TONE: Record<DocStudioStatus, string> = {
  queued: "",
  scripting: "processing",
  synthesizing_voice: "processing",
  mastering_audio: "processing",
  rendering: "processing",
  ready: "ready",
  failed: "failed",
};

const MUSIC_IDS: DocStudioMusicBed[] = ["hue_pentatonic", "ambient_doc", "upbeat_2d", "epic_pulse", "none"];
const RATIOS: DocStudioAspectRatio[] = ["16:9", "9:16", "1:1"];
const DURATION_CHIPS = [30, 60, 90, 180, 300];
const TEXT_COLORS = ["#ffffff", "#ffd84d", "#111111"];
const ACCENT_COLORS = ["#facc15", "#38bdf8", "#f0616d"];
const DEMO_BY_MODE: Record<DocStudioRenderMode, string> = {
  "2d_animation": "demo-2d-vector",
  "3d_doc": "demo-hue-tet",
  "hybrid_2d_3d": "demo-hybrid",
};
const LANG_KEY = "storyai-doc-studio-lang";
const ACTIVE: DocStudioStatus[] = ["queued", "scripting", "synthesizing_voice", "mastering_audio", "rendering"];

export function DocStudioView() {
  const [lang, setLang] = useState<DsLang>("vi");
  const t = (key: DsKey, vars?: Record<string, string | number>) => dsText(lang, key, vars);

  const [topic, setTopic] = useState("");
  const [scriptNotes, setScriptNotes] = useState("");
  const [slug, setSlug] = useState("");
  const [filter, setFilter] = useState("");
  const [renderMode, setRenderMode] = useState<DocStudioRenderMode>("2d_animation");
  const [visualStyle, setVisualStyle] = useState<DocStudioVisualStyle>("kurzgesagt_flat");
  const [aspectRatio, setAspectRatio] = useState<DocStudioAspectRatio>("16:9");
  const [durationSec, setDurationSec] = useState(60);
  const [voiceLang, setVoiceLang] = useState("vi");
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceLoading, setVoiceLoading] = useState(true);
  const [voiceError, setVoiceError] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [musicBed, setMusicBed] = useState<DocStudioMusicBed>("hue_pentatonic");
  const [captionScale, setCaptionScale] = useState(1);
  const [captionColor, setCaptionColor] = useState("");
  const [accentColor, setAccentColor] = useState("");
  const [autoSfx, setAutoSfx] = useState(true);
  const [voiceDucking, setVoiceDucking] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [showHud, setShowHud] = useState(true);
  const [showPolaroid, setShowPolaroid] = useState(true);
  const [showCallouts, setShowCallouts] = useState(true);
  const [showEndcard, setShowEndcard] = useState(true);

  const [jobs, setJobs] = useState<DocStudioJobSummary[]>([]);
  const [demos, setDemos] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<DsKey | "">("");
  const [errorRaw, setErrorRaw] = useState("");
  const [copied, setCopied] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === "vi" || saved === "en") setLang(saved);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setLang("en");
  }, []);

  const changeLang = (next: DsLang) => {
    setLang(next);
    window.localStorage.setItem(LANG_KEY, next);
  };

  const loadJobs = async () => {
    try {
      const res = await fetch("/api/doc-studio", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      setDemos(Array.isArray(data.demos) ? data.demos : []);
    } catch {
      // transient polling error
    }
  };

  useEffect(() => {
    loadJobs();
    fetch("/api/omnivoice/voices", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data?.voices) && data.voices.length > 0) {
          const list: VoiceOption[] = data.voices
            .map((v: Record<string, unknown>) => ({
              id: String(v.id || v.voice_id || ""),
              name: String(v.name || "Voice"),
              language: v.language ? String(v.language) : undefined,
              gender: v.gender ? String(v.gender) : undefined,
            }))
            .filter((v: VoiceOption) => Boolean(v.id));
          setVoices(list);
          const preferred =
            list.find((v) => v.id === "138c0b28-609b-4e51-a9e6-a77b8b65dd58") ||
            list.find((v) => String(v.language || "").toLowerCase().startsWith("vi")) ||
            list[0];
          if (preferred) setVoiceId(preferred.id);
        } else {
          setVoiceError(true);
        }
      })
      .catch(() => setVoiceError(true))
      .finally(() => setVoiceLoading(false));
  }, []);

  useEffect(() => {
    if (!jobs.some((j) => ACTIVE.includes(j.status))) return;
    const timer = setInterval(loadJobs, 2500);
    return () => clearInterval(timer);
  }, [jobs]);

  const filteredVoices = useMemo(() => {
    if (voiceLang === "all") return voices;
    const match = voices.filter((v) => String(v.language || "").toLowerCase().startsWith(voiceLang));
    return match.length > 0 ? match : voices;
  }, [voices, voiceLang]);

  useEffect(() => {
    if (filteredVoices.length > 0 && !filteredVoices.some((v) => v.id === voiceId)) {
      setVoiceId(filteredVoices[0].id);
    }
  }, [filteredVoices, voiceId]);

  const selectedVoice = useMemo(() => voices.find((v) => v.id === voiceId), [voices, voiceId]);
  const topics = useMemo(
    () => topic.split("\n").map((line) => line.trim()).filter((line) => line.length >= 3).slice(0, 10),
    [topic],
  );

  const buildOptions = (topicText: string, slugText = "") => ({
    topic: topicText,
    slug: slugText,
    scriptNotes,
    renderMode,
    visualStyle,
    aspectRatio,
    durationSec,
    language: voiceLang === "all" ? selectedVoice?.language || "vi" : voiceLang,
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
    captionScale,
    captionColor,
    accentColor,
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorKey("");
    setErrorRaw("");
    if (topics.length === 0) return setErrorKey("errTopic");
    if (!voiceId) return setErrorKey("errVoice");
    setSubmitting(true);
    try {
      const baseSlug = slugifyDocStudio(slug);
      if (baseSlug && baseSlug.length < 3) return setErrorKey("errSlug");
      for (const [index, line] of topics.entries()) {
        const lineSlug = baseSlug ? (topics.length > 1 ? `${baseSlug}-${index + 1}` : baseSlug) : "";
        const res = await fetch("/api/doc-studio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ options: buildOptions(line, lineSlug) }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setErrorRaw(data?.message || "");
          if (!data?.message) setErrorKey("errServer");
          break;
        }
      }
      setTopic("");
      setSlug("");
      await loadJobs();
    } catch {
      setErrorKey("errServer");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPrompt = async () => {
    const first = topics[0] || topic.trim() || t("demoTitle");
    await navigator.clipboard.writeText(buildDocStudioAgentPrompt(buildOptions(first))).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRetry = async (id: string) => {
    await fetch(`/api/doc-studio/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "retry" }),
    });
    await loadJobs();
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/doc-studio/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      if (previewId === id) setPreviewId(null);
      await loadJobs();
    }
  };

  const previewUrl = previewId ? `/api/doc-studio/${encodeURIComponent(previewId)}/media` : null;
  const previewJob = previewId && !previewId.startsWith("demo-") ? jobs.find((j) => j.id === previewId) : undefined;

  // Live preview geometry: caption size is relative to the real video width
  const videoWidth = aspectRatio === "16:9" ? 1920 : 1080;
  const capBase = aspectRatio === "16:9" ? 34 : 30;
  const capCqw = ((capBase * captionScale) / videoWidth) * 100;
  const lightStyle = visualStyle === "paper_cutout";
  const liveCaptionColor = captionColor || (lightStyle ? "#2b2118" : "#ffffff");
  const liveWidth = aspectRatio === "16:9" ? "100%" : aspectRatio === "9:16" ? "46%" : "64%";
  const liveAspect = aspectRatio === "16:9" ? "16 / 9" : aspectRatio === "9:16" ? "9 / 16" : "1 / 1";

  const toggles: Array<[DsKey, boolean, (v: boolean) => void]> = [
    ["tgCaptions", showCaptions, setShowCaptions],
    ["tgHud", showHud, setShowHud],
    ["tgPolaroid", showPolaroid, setShowPolaroid],
    ["tgCallouts", showCallouts, setShowCallouts],
    ["tgEndcard", showEndcard, setShowEndcard],
    ["tgSfx", autoSfx, setAutoSfx],
    ["tgDucking", voiceDucking, setVoiceDucking],
  ];

  const visibleJobs = jobs.filter((job) => {
    const q = filter.trim().toLowerCase();
    return !q || job.id.toLowerCase().includes(q) || job.title.toLowerCase().includes(q);
  });

  const errorText = errorRaw || (errorKey ? t(errorKey) : "");

  return (
    <div className="ds-root">
      <header className="ds-header">
        <h1 className="ds-title">
          {t("title")} <span className="ds-title-muted">{t("titleMuted")}</span>
        </h1>
        <div className="ds-header-tools">
          {demos.includes(DEMO_BY_MODE[renderMode]) && (
            <button
              type="button"
              className={previewId === DEMO_BY_MODE[renderMode] ? "ds-btn-primary compact" : "ds-btn-secondary compact"}
              onClick={() => setPreviewId(previewId === DEMO_BY_MODE[renderMode] ? null : DEMO_BY_MODE[renderMode])}
            >
              <Icon name="play" size={14} />
              <span>{t("demo")}</span>
            </button>
          )}
          <div className="ds-lang" role="group" aria-label="Language">
            <button type="button" className={lang === "vi" ? "active" : ""} onClick={() => changeLang("vi")}>
              {t("langVi")}
            </button>
            <button type="button" className={lang === "en" ? "active" : ""} onClick={() => changeLang("en")}>
              {t("langEn")}
            </button>
          </div>
        </div>
      </header>

      <div className="ds-grid">
        <form onSubmit={handleSubmit} className="ds-surface">
          <section className="ds-section">
            <div className="ds-section-title">{t("secMode")}</div>
            <div className="ds-tiles c3">
              {(Object.keys(DOC_STUDIO_MODE_META) as DocStudioRenderMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`ds-tile${renderMode === mode ? " active" : ""}`}
                  onClick={() => {
                    setRenderMode(mode);
                    if (mode === "2d_animation" && visualStyle === "cinematic_night") setVisualStyle("kurzgesagt_flat");
                    if (mode === "3d_doc" && visualStyle === "kurzgesagt_flat") setVisualStyle("cinematic_night");
                  }}
                >
                  <ModeThumb mode={mode} style={visualStyle} />
                  <span>{t(`modeName_${mode}` as DsKey)}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="ds-section">
            <div className="ds-section-title">{t("secTopic")}</div>
            <div className="ds-fields">
              <textarea
                className="ds-textarea"
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t("topicPlaceholder")}
                aria-label={t("secTopic")}
              />
              <label className="ds-slug">
                <span className="ds-slug-label">{t("slugLabel")}</span>
                <input
                  className="ds-input ds-mono"
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""))}
                  placeholder={t("slugPlaceholder")}
                  maxLength={48}
                  aria-label={t("slugLabel")}
                />
              </label>
              <input
                className="ds-input"
                type="text"
                value={scriptNotes}
                onChange={(e) => setScriptNotes(e.target.value)}
                placeholder={t("notesPlaceholder")}
                aria-label={t("notesPlaceholder")}
              />
            </div>
          </section>

          <section className="ds-section">
            <div className="ds-section-title">
              <span className="ds-title-row">
                <span className="ds-orb" aria-hidden="true" />
                {t("secVoice")}
              </span>
              <span className="ds-meta">{voiceLoading ? t("loading") : t("voicesCount", { n: filteredVoices.length })}</span>
            </div>
            {voiceError && <div className="ds-alert" style={{ marginBottom: 12 }}>{t("errVoices")}</div>}
            <div className="ds-voice-grid">
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-lang">{t("language")}</label>
                <select id="ds-lang" className="ds-select" value={voiceLang} onChange={(e) => setVoiceLang(e.target.value)}>
                  <option value="vi">{t("langViOpt")}</option>
                  <option value="en">{t("langEnOpt")}</option>
                  <option value="all">{t("langAll")}</option>
                </select>
              </div>
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-voice">{t("voice")}</label>
                <select
                  id="ds-voice"
                  className="ds-select"
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  disabled={voiceLoading || filteredVoices.length === 0}
                >
                  {filteredVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}{v.gender ? ` · ${v.gender}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-speed">
                  <span>{t("speed")}</span>
                  <strong>{voiceSpeed.toFixed(2)}x</strong>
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

          <section className="ds-section">
            <div className="ds-section-title">{t("secLook")}</div>
            <div className="ds-fields" style={{ gap: 18 }}>
              <div className="ds-field">
                <span className="ds-label">{t("style")}</span>
                <div className="ds-tiles c5">
                  {(Object.keys(DOC_STUDIO_STYLE_META) as DocStudioVisualStyle[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`ds-tile${visualStyle === key ? " active" : ""}`}
                      onClick={() => setVisualStyle(key)}
                    >
                      <StyleThumb style={key} />
                      <span>{t(`styleName_${key}` as DsKey)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ds-two">
                <div className="ds-field">
                  <span className="ds-label">{t("ratio")}</span>
                  <div className="ds-chips">
                    {RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`ds-chip ds-ratio-chip${aspectRatio === r ? " active" : ""}`}
                        onClick={() => setAspectRatio(r)}
                      >
                        <RatioThumb ratio={r} />
                        <span>{r}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ds-field">
                  <span className="ds-label">{t("music")}</span>
                  <div className="ds-chips">
                    {MUSIC_IDS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        className={`ds-chip${musicBed === id ? " active" : ""}`}
                        onClick={() => setMusicBed(id)}
                      >
                        {id !== "none" && <Icon name="volume" size={14} />}
                        <span>{t(`musicName_${id}` as DsKey)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ds-field">
                <span className="ds-label">{t("duration")}</span>
                <div className="ds-chips">
                  <label className="ds-num">
                    <Icon name="clock" size={15} />
                    <input
                      type="number"
                      min={15}
                      max={600}
                      value={durationSec}
                      onChange={(e) => setDurationSec(Math.max(15, Math.min(600, Math.round(Number(e.target.value) || 15))))}
                      aria-label={t("duration")}
                    />
                    <span>{t("seconds")}</span>
                  </label>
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

          <section className="ds-section">
            <div className="ds-section-title">{t("secCaption")}</div>
            <div className="ds-two">
              <div className="ds-field">
                <label className="ds-label" htmlFor="ds-capsize">
                  <span>{t("capSize")}</span>
                  <strong>{Math.round(captionScale * 100)}%</strong>
                </label>
                <div className="ds-slider-wrap">
                  <input
                    id="ds-capsize"
                    className="ds-slider"
                    type="range"
                    min={0.7}
                    max={2}
                    step={0.05}
                    value={captionScale}
                    onChange={(e) => setCaptionScale(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="ds-field">
                <span className="ds-label">{t("capColor")}</span>
                <div className="ds-swatches">
                  <button
                    type="button"
                    className={`ds-swatch${captionColor === "" ? " active" : ""}`}
                    onClick={() => setCaptionColor("")}
                    aria-label={t("auto")}
                  >
                    A
                  </button>
                  {TEXT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`ds-swatch${captionColor === c ? " active" : ""}`}
                      style={{ background: c }}
                      onClick={() => setCaptionColor(c)}
                      aria-label={c}
                    />
                  ))}
                  <input
                    className="ds-color-input"
                    type="color"
                    value={captionColor || "#ffffff"}
                    onChange={(e) => setCaptionColor(e.target.value)}
                    aria-label={t("custom")}
                  />
                </div>
              </div>
              <div className="ds-field">
                <span className="ds-label">{t("accent")}</span>
                <div className="ds-swatches">
                  <button
                    type="button"
                    className={`ds-swatch${accentColor === "" ? " active" : ""}`}
                    onClick={() => setAccentColor("")}
                    aria-label={t("auto")}
                  >
                    A
                  </button>
                  {ACCENT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`ds-swatch${accentColor === c ? " active" : ""}`}
                      style={{ background: c }}
                      onClick={() => setAccentColor(c)}
                      aria-label={c}
                    />
                  ))}
                  <input
                    className="ds-color-input"
                    type="color"
                    value={accentColor || "#facc15"}
                    onChange={(e) => setAccentColor(e.target.value)}
                    aria-label={t("custom")}
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="ds-section">
            <div className="ds-section-title">{t("secLayers")}</div>
            <div className="ds-chips">
              {toggles.map(([key, checked, setter]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={checked}
                  className={`ds-chip${checked ? " active" : ""}`}
                  onClick={() => setter(!checked)}
                >
                  {checked && <Icon name="check" size={14} />}
                  <span>{t(key)}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="ds-section">
            {errorText && <div className="ds-alert" style={{ marginBottom: 14 }}>{errorText}</div>}
            <div className="ds-actions">
              <button type="submit" className="ds-btn-primary" disabled={submitting}>
                <Icon name="bolt" size={16} />
                <span>
                  {submitting ? t("creating") : topics.length > 1 ? t("createN", { n: topics.length }) : t("create")}
                </span>
              </button>
              <button type="button" className="ds-btn-secondary" onClick={handleCopyPrompt}>
                <Icon name={copied ? "check" : "copy"} size={16} />
                <span>{copied ? t("copied") : t("copy")}</span>
              </button>
            </div>
          </section>
        </form>

        <aside className="ds-rail">
          <section className="ds-surface">
            <div className="ds-stage">
              {previewUrl ? (
                <video key={previewUrl} src={previewUrl} controls />
              ) : (
                <div className="ds-live" style={{ width: liveWidth, aspectRatio: liveAspect }}>
                  <StyleThumb style={visualStyle} />
                  {showCaptions && (
                    <div
                      className="ds-live-caption"
                      style={{ fontSize: `${capCqw.toFixed(2)}cqw`, color: liveCaptionColor }}
                    >
                      {t("sampleCaption")}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="ds-stage-bar">
              <span className="ds-stage-name">
                {previewId?.startsWith("demo-") ? t("demo") + " · " + t(`modeName_${renderMode}` as DsKey) : previewJob ? previewJob.title : t("preview")}
              </span>
              {previewUrl && (
                <a className="ds-btn-secondary compact" href={`${previewUrl}?download=1`} download>
                  <Icon name="download" size={14} />
                  <span>{t("download")}</span>
                </a>
              )}
            </div>
          </section>

          <section className="ds-surface">
            <div className="ds-section" style={{ borderBottom: 0, paddingBottom: 14 }}>
              <div className="ds-section-title" style={{ marginBottom: 0 }}>
                <span className="ds-title-row">
                  <Icon name="layers" size={16} />
                  {t("projects")}
                </span>
                <span className="ds-meta">{jobs.length}</span>
              </div>
            </div>
            {jobs.length > 3 && (
              <div className="ds-search">
                <Icon name="search" size={15} />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t("search")}
                  aria-label={t("search")}
                />
              </div>
            )}
            {jobs.length === 0 ? (
              <div className="ds-empty">{t("empty")}</div>
            ) : (
              visibleJobs.map((job) => (
                <div key={job.id} className="ds-track">
                  <div className="ds-track-head">
                    <div style={{ minWidth: 0 }}>
                      <div className="ds-track-title">{job.title}</div>
                      <div className="ds-track-slug">{job.id}</div>
                      <div className="ds-track-sub">
                        {t(`modeName_${job.options.renderMode}` as DsKey)} · {job.options.aspectRatio}
                        {job.durationSec ? ` · ${job.durationSec.toFixed(0)}s` : ""}
                        {job.sizeBytes ? ` · ${(job.sizeBytes / 1024 / 1024).toFixed(1)} MB` : ""}
                      </div>
                      {job.status === "failed" && job.error && (
                        <div className="ds-track-sub" style={{ color: "var(--ds-danger)" }}>{job.error}</div>
                      )}
                    </div>
                    <span className={`ds-status ${STATUS_TONE[job.status]}`}>
                      {job.status === "queued" && job.queuePosition
                        ? t("queuePos", { n: job.queuePosition })
                        : t(`st_${job.status}` as DsKey)}
                    </span>
                  </div>
                  {ACTIVE.includes(job.status) && (
                    <div className="ds-progress"><span style={{ width: `${job.progress}%` }} /></div>
                  )}
                  <div className="ds-track-actions">
                    {job.status === "ready" && (
                      <>
                        <button
                          type="button"
                          className={previewId === job.id ? "ds-btn-primary compact" : "ds-btn-secondary compact"}
                          onClick={() => setPreviewId(job.id)}
                        >
                          <Icon name="play" size={13} />
                          <span>{t("view")}</span>
                        </button>
                        <a
                          className="ds-btn-secondary compact"
                          href={`/api/doc-studio/${encodeURIComponent(job.id)}/media?download=1`}
                          download
                        >
                          <Icon name="download" size={13} />
                          <span>{t("download")}</span>
                        </a>
                      </>
                    )}
                    {job.status === "failed" && (
                      <button type="button" className="ds-btn-secondary compact" onClick={() => handleRetry(job.id)}>
                        <Icon name="refresh" size={13} />
                        <span>{t("retry")}</span>
                      </button>
                    )}
                    <button type="button" className="ds-btn-ghost" onClick={() => handleDelete(job.id)}>
                      <Icon name="trash" size={14} />
                      <span>{t("remove")}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
