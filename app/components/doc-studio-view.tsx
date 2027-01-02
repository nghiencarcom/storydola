"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DOC_STUDIO_GENRE_META,
  DOC_STUDIO_MODE_META,
  DOC_STUDIO_STYLE_META,
  buildDocStudioAgentPrompt,
  type DocStudioAspectRatio,
  type DocStudioAssetBibleEntry,
  type DocStudioGenre,
  type DocStudioJobSummary,
  type DocStudioMusicBed,
  type DocStudioOverlayStyle,
  type DocStudioRenderMode,
  type DocStudioStatus,
  type DocStudioVisualSource,
  type DocStudioVisualStyle,
} from "../lib/doc-studio";
import { dsText, type DsKey, type DsLang } from "../lib/doc-studio-i18n";
import { GenreThumb, ModeThumb, RatioThumb, StyleThumb } from "./doc-studio-thumb";
import { Icon } from "./ui-icon";
import "./doc-studio.css";

type VoiceOption = { id: string; name: string; language?: string; gender?: string };
type BuiltInGlbOption = { id: string; labelVi: string; labelEn: string };
type UserAssetOption = { id: string; name: string; sizeBytes?: number };
type LibraryAssetItem = {
  id: string;
  name: string;
  category: "character" | "prop" | "environment";
  mode: "glb_3d" | "cutout_25d" | "depth_stage";
  previewFile: string;
  previewUrl: string;
  glbFile?: string;
  engine: string;
  sizeBytes: number;
};

const STATUS_TONE: Record<DocStudioStatus, string> = {
  queued: "",
  scripting: "processing",
  generating_visuals: "processing",
  synthesizing_voice: "processing",
  mastering_audio: "processing",
  rendering: "processing",
  ready: "ready",
  failed: "failed",
};

const GENRE_IDS: DocStudioGenre[] = [
  "documentary_3d",
  "science_2d",
  "finance_data",
  "map_history",
  "true_crime",
  "shorts_viral",
  "comedy_silent",
];

const MUSIC_IDS: DocStudioMusicBed[] = ["hue_pentatonic", "ambient_doc", "upbeat_2d", "epic_pulse", "comedy_pizzicato", "none"];
const RATIOS: DocStudioAspectRatio[] = ["16:9", "9:16", "1:1"];
const DURATION_CHIPS = [60, 180, 300, 900, 1800];
const TEXT_COLORS = ["#ffffff", "#ffd84d", "#111111"];
const ACCENT_COLORS = ["#facc15", "#38bdf8", "#f0616d"];
const DEMO_BY_GENRE: Record<DocStudioGenre, string> = {
  documentary_3d: "demo-documentary-3d",
  science_2d: "demo-science-2d",
  finance_data: "demo-finance-data",
  map_history: "demo-map-history",
  true_crime: "demo-true-crime",
  shorts_viral: "demo-shorts-viral",
  comedy_silent: "demo-comedy-silent",
};
const DEMO_GENRE_BY_ID: Record<string, DocStudioGenre> = {
  "demo-documentary-3d": "documentary_3d",
  "demo-science-2d": "science_2d",
  "demo-finance-data": "finance_data",
  "demo-map-history": "map_history",
  "demo-true-crime": "true_crime",
  "demo-shorts-viral": "shorts_viral",
  "demo-comedy-silent": "comedy_silent",
};
const DEMO_BY_MODE: Record<DocStudioRenderMode, string> = {
  "2d_animation": "demo-2d-vector",
  "3d_doc": "demo-cinematic-3d",
  "hybrid_2d_3d": "demo-hybrid",
};
const DEMO_MODE_BY_ID: Record<string, DocStudioRenderMode> = {
  "demo-2d-vector": "2d_animation",
  "demo-cinematic-3d": "3d_doc",
  "demo-hue-tet": "3d_doc",
  "demo-hybrid": "hybrid_2d_3d",
  "demo-documentary-3d": "3d_doc",
  "demo-science-2d": "2d_animation",
  "demo-finance-data": "hybrid_2d_3d",
  "demo-map-history": "hybrid_2d_3d",
  "demo-true-crime": "3d_doc",
  "demo-shorts-viral": "hybrid_2d_3d",
  "demo-comedy-silent": "2d_animation",
};
const MODE_DEFAULTS: Record<DocStudioRenderMode, {
  visualStyle: DocStudioVisualStyle;
  overlayStyle: DocStudioOverlayStyle;
  musicBed: DocStudioMusicBed;
  showCaptions: boolean;
  cinematicVfx: boolean;
}> = {
  "2d_animation": {
    visualStyle: "kurzgesagt_flat",
    overlayStyle: "editorial",
    musicBed: "upbeat_2d",
    showCaptions: true,
    cinematicVfx: false,
  },
  "3d_doc": {
    visualStyle: "cinematic_night",
    overlayStyle: "cinematic_minimal",
    musicBed: "epic_pulse",
    showCaptions: false,
    cinematicVfx: true,
  },
  "hybrid_2d_3d": {
    visualStyle: "warm_heritage",
    overlayStyle: "editorial",
    musicBed: "hue_pentatonic",
    showCaptions: true,
    cinematicVfx: true,
  },
};
function getDemoIdForGenre(genre: DocStudioGenre, mode: DocStudioRenderMode, availableDemos: string[]): string {
  const genreDemo = DEMO_BY_GENRE[genre];
  if (availableDemos.includes(genreDemo)) return genreDemo;
  return getDemoIdForMode(mode, availableDemos);
}
function getDemoIdForMode(mode: DocStudioRenderMode, availableDemos: string[]): string {
  const preferred = DEMO_BY_MODE[mode];
  if (availableDemos.includes(preferred)) return preferred;
  if (mode === "3d_doc" && availableDemos.includes("demo-hue-tet")) return "demo-hue-tet";
  return "";
}
const LANG_KEY = "storyai-doc-studio-lang";
const ACTIVE: DocStudioStatus[] = ["queued", "scripting", "generating_visuals", "synthesizing_voice", "mastering_audio", "rendering"];

export function DocStudioView() {
  const [lang, setLang] = useState<DsLang>("vi");
  const t = (key: DsKey, vars?: Record<string, string | number>) => dsText(lang, key, vars);
  const [demoAutoPlay, setDemoAutoPlay] = useState(false);

  const [topic, setTopic] = useState("");
  const [scriptNotes, setScriptNotes] = useState("");
  const [filter, setFilter] = useState("");
  const [contentGenre, setContentGenre] = useState<DocStudioGenre>("documentary_3d");
  const [visualSource, setVisualSource] = useState<DocStudioVisualSource>("code_fast");
  const [renderMode, setRenderMode] = useState<DocStudioRenderMode>("3d_doc");
  const [visualStyle, setVisualStyle] = useState<DocStudioVisualStyle>("cinematic_night");
  const [aspectRatio, setAspectRatio] = useState<DocStudioAspectRatio>("16:9");
  const [durationSec, setDurationSec] = useState(60);
  const [voiceLang, setVoiceLang] = useState("vi");
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceLoading, setVoiceLoading] = useState(true);
  const [voiceError, setVoiceError] = useState(false);
  const [voiceMode, setVoiceMode] = useState<"narration" | "silent_sfx">("narration");
  const [voiceId, setVoiceId] = useState("");
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [musicBed, setMusicBed] = useState<DocStudioMusicBed>("hue_pentatonic");
  const [captionScale, setCaptionScale] = useState(1);
  const [captionColor, setCaptionColor] = useState("");
  const [accentColor, setAccentColor] = useState("");
  const [autoSfx, setAutoSfx] = useState(true);
  const [sfxVolume, setSfxVolume] = useState(1);
  const [voiceDucking, setVoiceDucking] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [showHud, setShowHud] = useState(true);
  const [showPolaroid, setShowPolaroid] = useState(true);
  const [showCallouts, setShowCallouts] = useState(true);
  const [showEndcard, setShowEndcard] = useState(true);
  const [showMiniHost, setShowMiniHost] = useState(false);
  const [overlayStyle, setOverlayStyle] = useState<DocStudioOverlayStyle>("cinematic_minimal");
  const [cinematicVfx, setCinematicVfx] = useState(true);
  const [assetPreset, setAssetPreset] = useState("auto");
  const [polaroidImage, setPolaroidImage] = useState("");
  const [builtInGlbs, setBuiltInGlbs] = useState<BuiltInGlbOption[]>([]);
  const [userGlbs, setUserGlbs] = useState<UserAssetOption[]>([]);
  const [userImages, setUserImages] = useState<UserAssetOption[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryAssetItem[]>([]);
  const [falConfigured, setFalConfigured] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<"" | "glb" | "image">("");

  // Image -> 3D creator & Asset Bible state
  const [img3dName, setImg3dName] = useState("");
  const [img3dSource, setImg3dSource] = useState<"ai" | "url" | "upload">("ai");
  const [img3dCategory, setImg3dCategory] = useState<"character" | "prop" | "environment">("character");
  const [img3dEngine, setImg3dEngine] = useState<"auto" | "blender_standee" | "cutout_25d" | "fal_trellis" | "fal_hunyuan3d">("auto");
  const [img3dInput, setImg3dInput] = useState("");
  const [img3dFile, setImg3dFile] = useState<File | null>(null);
  const [img3dBusy, setImg3dBusy] = useState(false);
  const [assetBible, setAssetBible] = useState<DocStudioAssetBibleEntry[]>([]);
  const [bibleBusy, setBibleBusy] = useState<"" | "extract" | "build">("");
  const [bibleNotice, setBibleNotice] = useState("");

  const [jobs, setJobs] = useState<DocStudioJobSummary[]>([]);
  const [demos, setDemos] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<DsKey | "">("");
  const [errorRaw, setErrorRaw] = useState("");
  const [copied, setCopied] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const topicInputRef = useRef<HTMLTextAreaElement>(null);

  const handleNewProject = () => {
    setTopic("");
    setScriptNotes("");
    setPreviewId(null);
    setErrorKey("");
    setErrorRaw("");
    topicInputRef.current?.focus();
  };

  const handleCloneJob = (job: DocStudioJobSummary) => {
    const opt = job.options;
    setTopic(opt.topic || job.title || "");
    setScriptNotes(opt.scriptNotes || "");
    if (opt.contentGenre) setContentGenre(opt.contentGenre);
    if (opt.renderMode) setRenderMode(opt.renderMode);
    if (opt.visualStyle) setVisualStyle(opt.visualStyle);
    if (opt.visualSource) setVisualSource(opt.visualSource);
    if (opt.aspectRatio) setAspectRatio(opt.aspectRatio);
    if (opt.durationSec) setDurationSec(opt.durationSec);
    if (opt.voiceId) setVoiceId(opt.voiceId);
    if (opt.voiceSpeed) setVoiceSpeed(opt.voiceSpeed);
    if (opt.musicBed) setMusicBed(opt.musicBed);
    if (opt.overlayStyle) setOverlayStyle(opt.overlayStyle);
    if (opt.voiceMode) setVoiceMode(opt.voiceMode);
    if (typeof opt.showMiniHost === "boolean") setShowMiniHost(opt.showMiniHost);
    setErrorKey("");
    setErrorRaw("");
    topicInputRef.current?.focus();
  };

  useEffect(() => {
    if (window.location.search.includes("new=1")) {
      window.setTimeout(() => topicInputRef.current?.focus(), 80);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem("storyai-ui-lang") || window.localStorage.getItem(LANG_KEY);
    if (saved === "vi" || saved === "en") setLang(saved);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setLang("en");
    const onLang = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (next === "vi" || next === "en") setLang(next);
    };
    window.addEventListener("storyai-lang-change", onLang);
    return () => window.removeEventListener("storyai-lang-change", onLang);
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

  const loadAssets = async () => {
    try {
      const res = await fetch("/api/doc-studio/assets", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.builtInGlbs)) setBuiltInGlbs(data.builtInGlbs);
      if (Array.isArray(data.userGlbs)) setUserGlbs(data.userGlbs);
      if (Array.isArray(data.userImages)) setUserImages(data.userImages);
      if (Array.isArray(data.libraryItems)) setLibraryItems(data.libraryItems);
      setFalConfigured(Boolean(data.falConfigured));
    } catch {
      // transient asset list error
    }
  };

  useEffect(() => {
    loadJobs();
    loadAssets();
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

  const is2D = renderMode === "2d_animation";
  const isCinematicClean = !is2D && overlayStyle === "cinematic_minimal";

  const handleSelectMode = (mode: DocStudioRenderMode) => {
    setRenderMode(mode);
    const defs = MODE_DEFAULTS[mode];
    setVisualStyle(defs.visualStyle);
    setOverlayStyle(defs.overlayStyle);
    setMusicBed(defs.musicBed);
    setShowCaptions(defs.showCaptions);
    setCinematicVfx(defs.cinematicVfx);
    if (previewId?.startsWith("demo-")) {
      const nextDemo = getDemoIdForMode(mode, demos);
      setPreviewId(nextDemo || null);
    }
  };

  const handleSelectGenre = (genre: DocStudioGenre) => {
    setContentGenre(genre);
    const meta = DOC_STUDIO_GENRE_META[genre];
    setRenderMode(meta.renderMode);
    setVisualStyle(meta.visualStyle);
    setOverlayStyle(meta.overlayStyle);
    setMusicBed(meta.musicBed);
    setAspectRatio(meta.aspectRatio);
    setVisualSource(meta.visualSource);
    setShowCaptions(meta.showCaptions);
    setCinematicVfx(meta.cinematicVfx);
    if (genre === "comedy_silent") {
      setVoiceMode("silent_sfx");
      setShowHud(false);
      setShowPolaroid(false);
      setShowCallouts(false);
      setShowEndcard(false);
      setShowMiniHost(false);
      setDurationSec(22);
    } else {
      setVoiceMode("narration");
      setShowHud(genre !== "science_2d");
      setShowEndcard(true);
      if (genre === "science_2d") setShowMiniHost(true);
    }
    const nextDemo = getDemoIdForGenre(genre, meta.renderMode, demos);
    if (nextDemo) {
      setPreviewId(nextDemo);
      setDemoAutoPlay(true);
    }
  };

  const buildOptions = (topicText: string, slugText = "") => ({
    topic: topicText,
    slug: slugText,
    scriptNotes,
    contentGenre,
    visualSource,
    renderMode,
    visualStyle,
    aspectRatio,
    durationSec,
    language: voiceLang === "all" ? selectedVoice?.language || "vi" : voiceLang,
    voiceMode,
    voiceId: voiceMode === "silent_sfx" ? "" : voiceId,
    voiceName: voiceMode === "silent_sfx" ? "" : selectedVoice?.name || "",
    voiceSpeed,
    musicBed,
    autoSfx,
    voiceDucking,
    showCaptions: isCinematicClean ? false : showCaptions,
    showHud,
    showPolaroid,
    showCallouts: isCinematicClean ? false : showCallouts,
    showEndcard,
    showMiniHost: voiceMode === "silent_sfx" ? false : showMiniHost,
    overlayStyle: voiceMode === "silent_sfx" ? "cinematic_minimal" : is2D ? "editorial" : overlayStyle,
    cinematicVfx: is2D ? false : cinematicVfx,
    assetPreset: is2D ? "none" : assetPreset,
    assetBible,
    polaroidImage: is2D ? "" : polaroidImage,
    captionScale,
    captionColor,
    accentColor,
    sfxVolume,
  });

  const handleBuildImage3d = async () => {
    if (img3dBusy) return;
    setErrorRaw("");
    setBibleNotice("");
    const cleanName = img3dName.trim() || (img3dSource === "url" ? "web-asset" : "ai-asset");
    if (img3dSource === "url" && !/^https?:\/\//i.test(img3dInput.trim())) {
      setErrorRaw(lang === "en" ? "Enter a valid http/https image URL." : "Nhập link ảnh http:// hoặc https:// hợp lệ.");
      return;
    }
    if (img3dSource === "ai" && !img3dInput.trim()) {
      setErrorRaw(lang === "en" ? "Enter a short prompt." : "Nhập mô tả ngắn để tạo ảnh AI.");
      return;
    }
    if (img3dSource === "upload" && !img3dFile) {
      setErrorRaw(lang === "en" ? "Choose an image file." : "Chọn tệp ảnh từ máy.");
      return;
    }
    setImg3dBusy(true);
    try {
      let res: Response;
      if (img3dSource === "upload" && img3dFile) {
        const form = new FormData();
        form.append("file", img3dFile);
        form.append("name", cleanName);
        form.append("category", img3dCategory);
        form.append("engine", img3dEngine);
        res = await fetch("/api/doc-studio/assets/image-to-3d", { method: "POST", body: form });
      } else {
        res = await fetch("/api/doc-studio/assets/image-to-3d", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceType: img3dSource,
            name: cleanName,
            category: img3dCategory,
            engine: img3dEngine,
            imageUrl: img3dSource === "url" ? img3dInput.trim() : undefined,
            imagePrompt: img3dSource === "ai" ? img3dInput.trim() : undefined,
          }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.item) {
        setErrorRaw(data?.message || (lang === "en" ? "Could not build 3D asset." : "Không dựng được tài sản 3D."));
        return;
      }
      await loadAssets();
      if (data.item.glbFile) setAssetPreset(`user:${data.item.glbFile}`);
      setImg3dName("");
      setImg3dInput("");
      setImg3dFile(null);
      setBibleNotice(`${data.item.name} (${data.item.engine})`);
    } catch {
      setErrorKey("errServer");
    } finally {
      setImg3dBusy(false);
    }
  };

  const handleDeleteLibraryItem = async (id: string) => {
    try {
      const res = await fetch(`/api/doc-studio/assets/image-to-3d?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) await loadAssets();
    } catch {
      // ignore transient error
    }
  };

  const handleExtractBible = async () => {
    if (bibleBusy) return;
    setErrorRaw("");
    setBibleNotice("");
    const firstTopic = topics[0] || "";
    if (!firstTopic && !scriptNotes.trim()) {
      setErrorKey("errTopic");
      return;
    }
    setBibleBusy("extract");
    try {
      const res = await fetch("/api/doc-studio/asset-bible", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "extract",
          topic: firstTopic,
          scriptNotes,
          contentGenre,
          durationSec,
          language: lang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data?.items)) {
        setErrorRaw(data?.message || (lang === "en" ? "Extract failed." : "Tách tài sản thất bại."));
        return;
      }
      setAssetBible(data.items as DocStudioAssetBibleEntry[]);
      setBibleNotice(`${data.items.length} ${lang === "en" ? "assets ready" : "tài sản"}`);
    } catch {
      setErrorKey("errServer");
    } finally {
      setBibleBusy("");
    }
  };

  const handleBuildBibleBatch = async () => {
    if (bibleBusy || assetBible.length === 0) return;
    setErrorRaw("");
    setBibleNotice("");
    setBibleBusy("build");
    try {
      const res = await fetch("/api/doc-studio/asset-bible", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "build_batch",
          items: assetBible,
          engine: img3dEngine,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data?.items)) {
        setAssetBible(data.items as DocStudioAssetBibleEntry[]);
        await loadAssets();
      }
      if (Array.isArray(data?.errors) && data.errors.length > 0) {
        setErrorRaw(data.errors.slice(0, 2).join(" | "));
      }
      setBibleNotice(`${data?.builtCount || 0}/${assetBible.length} ${lang === "en" ? "built" : "đã dựng"}`);
    } catch {
      setErrorKey("errServer");
    } finally {
      setBibleBusy("");
    }
  };

  const handleUploadAsset = async (kind: "glb" | "image", file: File | null) => {
    if (!file) return;
    setUploadingAsset(kind);
    setErrorRaw("");
    try {
      const form = new FormData();
      form.append("kind", kind);
      form.append("file", file);
      const res = await fetch("/api/doc-studio/assets", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.asset?.id) {
        setErrorRaw(data?.message || "");
        if (!data?.message) setErrorKey("errServer");
        return;
      }
      await loadAssets();
      if (kind === "glb") setAssetPreset(String(data.asset.id));
      else setPolaroidImage(String(data.asset.id));
    } catch {
      setErrorKey("errServer");
    } finally {
      setUploadingAsset("");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorKey("");
    setErrorRaw("");
    if (topics.length === 0) return setErrorKey("errTopic");
    if (voiceMode !== "silent_sfx" && !voiceId) return setErrorKey("errVoice");
    setSubmitting(true);
    try {
      for (const line of topics) {
        const res = await fetch("/api/doc-studio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ options: buildOptions(line) }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setErrorRaw(data?.message || "");
          if (!data?.message) setErrorKey("errServer");
          break;
        }
      }
      setTopic("");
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
    ...(!isCinematicClean ? [["tgCaptions", showCaptions, setShowCaptions] as [DsKey, boolean, (v: boolean) => void]] : []),
    ["tgHud", showHud, setShowHud],
    ["tgPolaroid", showPolaroid, setShowPolaroid],
    ...(!isCinematicClean ? [["tgCallouts", showCallouts, setShowCallouts] as [DsKey, boolean, (v: boolean) => void]] : []),
    ["tgEndcard", showEndcard, setShowEndcard],
    ["tgMiniHost", showMiniHost, setShowMiniHost],
    ["tgSfx", autoSfx, setAutoSfx],
    ["tgDucking", voiceDucking, setVoiceDucking],
    ...(!is2D ? [["tgVfx", cinematicVfx, setCinematicVfx] as [DsKey, boolean, (v: boolean) => void]] : []),
  ];

  const activeDemoId = getDemoIdForGenre(contentGenre, renderMode, demos);
  const previewDemoGenre = previewId ? DEMO_GENRE_BY_ID[previewId] : undefined;
  const previewDemoMode = previewId ? DEMO_MODE_BY_ID[previewId] : undefined;
  const assetPresetLabel = useMemo(() => {
    if (assetPreset === "auto") return t("assetAuto");
    if (assetPreset === "none") return t("assetNone");
    const builtIn = builtInGlbs.find((item) => item.id === assetPreset);
    if (builtIn) return lang === "en" ? builtIn.labelEn : builtIn.labelVi;
    if (assetPreset.startsWith("user:")) return assetPreset.slice(5);
    return assetPreset;
  }, [assetPreset, builtInGlbs, lang]);

  const visibleJobs = jobs.filter((job) => {
    const q = filter.trim().toLowerCase();
    return !q || job.id.toLowerCase().includes(q) || job.title.toLowerCase().includes(q);
  });

  const errorText = errorRaw || (errorKey ? t(errorKey) : "");

  return (
    <div className="ds-root">
      <header className="ds-header">
        <h1 className="ds-title">{t("title")}</h1>
        <div className="ds-header-tools">
          <button
            type="button"
            className="ds-btn-primary compact"
            onClick={handleNewProject}
          >
            <Icon name="plus" size={14} />
            <span>{t("newProject")}</span>
          </button>
          {activeDemoId && (
            <button
              type="button"
              className={previewId === activeDemoId ? "ds-btn-primary compact" : "ds-btn-secondary compact"}
              onClick={() => {
                if (previewId === activeDemoId) {
                  setPreviewId(null);
                  setDemoAutoPlay(false);
                } else {
                  setPreviewId(activeDemoId);
                  setDemoAutoPlay(true);
                }
              }}
            >
              <Icon name="play" size={14} />
              <span>{t("demo")}</span>
            </button>
          )}
        </div>
      </header>

      <div className="ds-grid">
        <form onSubmit={handleSubmit} className="ds-surface">
          <section className="ds-section">
            <div className="ds-section-title">{t("secGenre")}</div>
            <div className="ds-tiles c3">
              {GENRE_IDS.map((genre) => {
                const genreDemo = DEMO_BY_GENRE[genre];
                const hasDemo = demos.includes(genreDemo);
                const isPlayingDemo = previewId === genreDemo;
                return (
                  <button
                    key={genre}
                    type="button"
                    data-testid={`genre-tile-${genre}`}
                    aria-pressed={contentGenre === genre}
                    className={`ds-tile${contentGenre === genre ? " active" : ""}`}
                    onClick={() => handleSelectGenre(genre)}
                  >
                    <div className="ds-tile-media">
                      <GenreThumb genre={genre} />
                      {hasDemo && (
                        <span className={`ds-tile-play${isPlayingDemo ? " playing" : ""}`} aria-hidden="true">
                          <Icon name="play" size={10} />
                        </span>
                      )}
                    </div>
                    <span>{t(`genre_${genre}` as DsKey)}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="ds-section">
            <div className="ds-section-title">{t("secMode")}</div>
            <div className="ds-tiles c3">
              {(Object.keys(DOC_STUDIO_MODE_META) as DocStudioRenderMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`ds-tile${renderMode === mode ? " active" : ""}`}
                  onClick={() => handleSelectMode(mode)}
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
                ref={topicInputRef}
                className="ds-textarea"
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t("topicPlaceholder")}
                aria-label={t("secTopic")}
              />
            </div>
          </section>

          <section className="ds-section">
            <div className="ds-section-title">
              <span className="ds-title-row">
                <Icon name="volume" size={16} />
                {t("secVoice")}
              </span>
              <div className="ds-chips">
                <button
                  type="button"
                  className={`ds-chip${voiceMode === "narration" ? " active" : ""}`}
                  onClick={() => setVoiceMode("narration")}
                >
                  {t("voiceModeNarration")}
                </button>
                <button
                  type="button"
                  className={`ds-chip${voiceMode === "silent_sfx" ? " active" : ""}`}
                  onClick={() => setVoiceMode("silent_sfx")}
                >
                  {t("voiceModeSilent")}
                </button>
              </div>
            </div>
            {voiceMode === "narration" && voiceError && <div className="ds-alert" style={{ marginBottom: 12 }}>{t("errVoices")}</div>}
            {voiceMode === "narration" && (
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
            )}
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

              <div className="ds-look-row">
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
                  <label className="ds-label" htmlFor="ds-music">{t("music")}</label>
                  <select
                    id="ds-music"
                    className="ds-select"
                    value={musicBed}
                    onChange={(e) => setMusicBed(e.target.value as DocStudioMusicBed)}
                  >
                    {MUSIC_IDS.map((id) => (
                      <option key={id} value={id}>{t(`musicName_${id}` as DsKey)}</option>
                    ))}
                  </select>
                </div>

                <div className="ds-field">
                  <label className="ds-label" htmlFor="ds-visual-source">{t("visualSource")}</label>
                  <select
                    id="ds-visual-source"
                    className="ds-select"
                    value={visualSource}
                    onChange={(e) => setVisualSource(e.target.value as DocStudioVisualSource)}
                  >
                    <option value="code_fast">{t("srcCodeFast")}</option>
                    <option value="ai_cinematic">{t("srcAiCinematic")}</option>
                  </select>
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
                      max={1800}
                      value={durationSec}
                      onChange={(e) => setDurationSec(Math.max(15, Math.min(1800, Math.round(Number(e.target.value) || 15))))}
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

          <section className="ds-section ds-acc-group">
            <details className="ds-acc">
              <summary>
                <span>{t("accScript")}</span>
                <span className="ds-acc-meta">{scriptNotes.trim() ? t("on") : t("auto")}</span>
                <Icon name="chevron" size={15} />
              </summary>
              <div className="ds-acc-body">
              <textarea
                className="ds-textarea"
                rows={3}
                value={scriptNotes}
                onChange={(e) => setScriptNotes(e.target.value)}
                placeholder={t("notesPlaceholder")}
                aria-label={t("accScript")}
              />
              </div>
            </details>

            {!isCinematicClean && (
              <details className="ds-acc">
                <summary>
                  <span>{t("secCaption")}</span>
                  <span className="ds-acc-meta">{Math.round(captionScale * 100)}%</span>
                  <Icon name="chevron" size={15} />
                </summary>
                <div className="ds-acc-body">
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
                </div>
              </details>
            )}

            <details className="ds-acc">
              <summary>
                <span>{t("secLayers")}</span>
                <span className="ds-acc-meta">{toggles.filter(([, on]) => on).length}/{toggles.length}</span>
                <Icon name="chevron" size={15} />
              </summary>
              <div className="ds-acc-body">
            {!is2D && (
              <div className="ds-field" style={{ marginBottom: 14, maxWidth: 260 }}>
                <label className="ds-label" htmlFor="ds-overlay-style">{t("overlayStyle")}</label>
                <select
                  id="ds-overlay-style"
                  className="ds-select"
                  value={overlayStyle}
                  onChange={(e) => setOverlayStyle(e.target.value as DocStudioOverlayStyle)}
                >
                  <option value="editorial">{t("overlayEditorial")}</option>
                  <option value="cinematic_minimal">{t("overlayCinematic")}</option>
                </select>
              </div>
            )}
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
            {autoSfx && (
              <div className="ds-field" style={{ marginTop: 16, maxWidth: 360 }}>
                <label className="ds-label" htmlFor="ds-sfxvol">
                  <span>{t("sfxVolume")}</span>
                  <strong>{Math.round(sfxVolume * 100)}%</strong>
                </label>
                <div className="ds-slider-wrap">
                  <input
                    id="ds-sfxvol"
                    className="ds-slider"
                    type="range"
                    min={0.2}
                    max={1.5}
                    step={0.1}
                    value={sfxVolume}
                    onChange={(e) => setSfxVolume(Number(e.target.value))}
                  />
                </div>
              </div>
            )}
              </div>
            </details>

            <details className="ds-acc">
                <summary>
                  <span>{t("accAssets")}</span>
                  <span className="ds-acc-meta">{libraryItems.length > 0 ? `${libraryItems.length} · ${assetPresetLabel}` : assetPresetLabel}</span>
                  <Icon name="chevron" size={15} />
                </summary>
                <div className="ds-acc-body">
                  {!is2D && (
                  <div className="ds-two">
                    <div className="ds-field">
                      <label className="ds-label" htmlFor="ds-asset3d">{t("asset3d")}</label>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <select
                          id="ds-asset3d"
                          className="ds-select"
                          style={{ flex: 1 }}
                          value={assetPreset}
                          onChange={(e) => setAssetPreset(e.target.value)}
                        >
                          <option value="auto">{t("assetAuto")}</option>
                          {builtInGlbs.map((item) => (
                            <option key={item.id} value={item.id}>
                              {lang === "en" ? item.labelEn : item.labelVi}
                            </option>
                          ))}
                          {userGlbs.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                          <option value="none">{t("assetNone")}</option>
                        </select>
                        <label className="ds-btn-secondary compact" style={{ cursor: "pointer", whiteSpace: "nowrap" }}>
                          <span>{uploadingAsset === "glb" ? t("uploading") : t("uploadGlb")}</span>
                          <input
                            type="file"
                            accept=".glb"
                            style={{ display: "none" }}
                            disabled={uploadingAsset !== ""}
                            onChange={(e) => {
                              const f = e.target.files?.[0] || null;
                              e.target.value = "";
                              handleUploadAsset("glb", f);
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="ds-field">
                      <label className="ds-label" htmlFor="ds-polaroid-sel">{t("polaroidPhoto")}</label>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <select
                          id="ds-polaroid-sel"
                          className="ds-select"
                          style={{ flex: 1 }}
                          value={polaroidImage}
                          onChange={(e) => setPolaroidImage(e.target.value)}
                        >
                          <option value="">{t("auto")}</option>
                          {userImages.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                        <label className="ds-btn-secondary compact" style={{ cursor: "pointer", whiteSpace: "nowrap" }}>
                          <span>{uploadingAsset === "image" ? t("uploading") : t("uploadPhoto")}</span>
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            style={{ display: "none" }}
                            disabled={uploadingAsset !== ""}
                            onChange={(e) => {
                              const f = e.target.files?.[0] || null;
                              e.target.value = "";
                              handleUploadAsset("image", f);
                            }}
                          />
                        </label>
                        {polaroidImage && (
                          <button type="button" className="ds-btn-ghost" onClick={() => setPolaroidImage("")}>
                            {t("clearPhoto")}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                  {/* Image -> 3D quick builder (Banana 3 AI / URL / Upload -> Blender .glb / 2.5D / Fal.ai) */}
                  <div className="ds-3d-box">
                    <div className="ds-3d-head">
                      <span className="ds-title-row">
                        <Icon name="motion" size={15} />
                        {t("img3dTitle")}
                      </span>
                      {bibleNotice && <span className="ds-meta">{bibleNotice}</span>}
                    </div>
                    <div className="ds-3d-row">
                      <input
                        className="ds-input"
                        type="text"
                        value={img3dName}
                        onChange={(e) => setImg3dName(e.target.value)}
                        placeholder={t("img3dName")}
                        aria-label={t("img3dName")}
                      />
                      <select
                        className="ds-select"
                        value={img3dSource}
                        onChange={(e) => setImg3dSource(e.target.value as "ai" | "url" | "upload")}
                        aria-label={t("img3dTitle")}
                      >
                        <option value="ai">{t("img3dSrcAi")}</option>
                        <option value="url">{t("img3dSrcUrl")}</option>
                        <option value="upload">{t("img3dSrcUpload")}</option>
                      </select>
                      <select
                        className="ds-select"
                        value={img3dCategory}
                        onChange={(e) => setImg3dCategory(e.target.value as "character" | "prop" | "environment")}
                        aria-label={t("img3dCatChar")}
                      >
                        <option value="character">{t("img3dCatChar")}</option>
                        <option value="prop">{t("img3dCatProp")}</option>
                        <option value="environment">{t("img3dCatEnv")}</option>
                      </select>
                      <select
                        className="ds-select"
                        value={img3dEngine}
                        onChange={(e) => setImg3dEngine(e.target.value as "auto" | "blender_standee" | "cutout_25d" | "fal_trellis" | "fal_hunyuan3d")}
                        aria-label={t("img3dEngAuto")}
                      >
                        <option value="auto">{t("img3dEngAuto")}</option>
                        <option value="blender_standee">{t("img3dEngBlender")}</option>
                        <option value="cutout_25d">{t("img3dEngCutout")}</option>
                        <option value="fal_trellis" disabled={!falConfigured}>{t("img3dEngTrellis")}</option>
                        <option value="fal_hunyuan3d" disabled={!falConfigured}>{t("img3dEngHunyuan")}</option>
                      </select>
                    </div>
                    <div className="ds-3d-input-row">
                      {img3dSource === "upload" ? (
                        <input
                          className="ds-input"
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp"
                          onChange={(e) => setImg3dFile(e.target.files?.[0] || null)}
                          style={{ paddingTop: 6 }}
                        />
                      ) : (
                        <input
                          className="ds-input"
                          type={img3dSource === "url" ? "url" : "text"}
                          value={img3dInput}
                          onChange={(e) => setImg3dInput(e.target.value)}
                          placeholder={img3dSource === "url" ? t("img3dUrlPh") : t("img3dPromptPh")}
                        />
                      )}
                      <button
                        type="button"
                        className="ds-btn-primary compact"
                        disabled={img3dBusy}
                        onClick={() => void handleBuildImage3d()}
                      >
                        <Icon name="spark" size={13} />
                        <span>{img3dBusy ? t("img3dBuilding") : t("img3dBuild")}</span>
                      </button>
                    </div>

                    {libraryItems.length > 0 && (
                      <>
                        <div className="ds-meta">{t("libTitle")} ({libraryItems.length})</div>
                        <div className="ds-lib-grid">
                          {libraryItems.map((item) => {
                            const active = item.glbFile && assetPreset === `user:${item.glbFile}`;
                            return (
                              <div
                                key={item.id}
                                className={`ds-lib-card${active ? " active" : ""}`}
                                onClick={() => {
                                  if (item.glbFile) setAssetPreset(`user:${item.glbFile}`);
                                  else setPolaroidImage(`user:${item.previewFile}`);
                                }}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(ev) => {
                                  if (ev.key === "Enter") {
                                    if (item.glbFile) setAssetPreset(`user:${item.glbFile}`);
                                    else setPolaroidImage(`user:${item.previewFile}`);
                                  }
                                }}
                              >
                                <img className="ds-lib-thumb" src={item.previewUrl} alt={item.name} />
                                <span className="ds-lib-badge">{item.glbFile ? "3D .GLB" : "2.5D"}</span>
                                <button
                                  type="button"
                                  className="ds-lib-del"
                                  aria-label={t("remove")}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    void handleDeleteLibraryItem(item.id);
                                  }}
                                >
                                  <Icon name="trash" size={12} />
                                </button>
                                <span className="ds-lib-name">{item.name}</span>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Asset Bible batch pipeline for 15-30 min videos */}
                  <div className="ds-3d-box">
                    <div className="ds-3d-head">
                      <span className="ds-title-row">
                        <Icon name="layers" size={15} />
                        {t("bibleTitle")}
                      </span>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="ds-btn-secondary compact"
                          disabled={bibleBusy !== ""}
                          onClick={() => void handleExtractBible()}
                        >
                          <Icon name="search" size={13} />
                          <span>{bibleBusy === "extract" ? t("bibleExtracting") : t("bibleExtract")}</span>
                        </button>
                        {assetBible.length > 0 && (
                          <button
                            type="button"
                            className="ds-btn-primary compact"
                            disabled={bibleBusy !== ""}
                            onClick={() => void handleBuildBibleBatch()}
                          >
                            <Icon name="bolt" size={13} />
                            <span>{bibleBusy === "build" ? t("bibleBuilding") : t("bibleBuildAll")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    {assetBible.length === 0 ? (
                      <div className="ds-meta">{t("bibleEmpty")}</div>
                    ) : (
                      <div className="ds-bible-grid">
                        {assetBible.map((entry, idx) => (
                          <div key={entry.id} className="ds-bible-card">
                            {entry.previewUrl ? (
                              <img className="ds-bible-thumb" src={entry.previewUrl} alt={entry.name} />
                            ) : (
                              <div className="ds-bible-thumb"><Icon name={entry.category === "environment" ? "image" : "motion"} size={20} /></div>
                            )}
                            <div className="ds-lib-name">{entry.name}</div>
                            <div className="ds-bible-meta">
                              <span>{entry.category}</span>
                              <span>{entry.glbFile ? "3D .GLB" : entry.previewUrl ? "2.5D" : "—"}</span>
                            </div>
                            <input
                              className="ds-input"
                              type="url"
                              value={entry.sourceImageUrl || ""}
                              placeholder={t("bibleUrlPh")}
                              onChange={(ev) => {
                                const val = ev.target.value;
                                setAssetBible((prev) => prev.map((it, i) => i === idx ? { ...it, sourceImageUrl: val, libraryAssetId: "", previewUrl: "" } : it));
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </details>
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
                <video key={previewUrl} src={previewUrl} controls autoPlay={demoAutoPlay} playsInline preload="metadata" />
              ) : (
                <div className="ds-live" style={{ width: liveWidth, aspectRatio: liveAspect }}>
                  <StyleThumb style={visualStyle} />
                  {isCinematicClean && showHud && (
                    <div className="ds-live-reticle" aria-hidden="true">
                      <svg viewBox="0 0 100 100" fill="none" stroke="#fb923c" strokeWidth="1.8">
                        <circle cx="50" cy="50" r="34" strokeDasharray="5 4" opacity="0.85" />
                        <circle cx="50" cy="50" r="20" strokeWidth="1.2" opacity="0.7" />
                        <line x1="50" y1="8" x2="50" y2="22" />
                        <line x1="50" y1="78" x2="50" y2="92" />
                        <line x1="8" y1="50" x2="22" y2="50" />
                        <line x1="78" y1="50" x2="92" y2="50" />
                        <circle cx="50" cy="50" r="2" fill="#fb923c" />
                      </svg>
                    </div>
                  )}
                  {!isCinematicClean && showHud && (
                    <div
                      className="ds-live-hud"
                      style={{
                        borderColor: accentColor || (lightStyle ? "#c85a32" : "#38bdf8"),
                        color: accentColor || (lightStyle ? "#2b2118" : "#facc15"),
                      }}
                    >
                      {t(`modeName_${renderMode}` as DsKey)}
                    </div>
                  )}
                  {!isCinematicClean && showCaptions && (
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
                {previewDemoGenre
                  ? `${t("demo")} · ${t(`genre_${previewDemoGenre}` as DsKey)}`
                  : previewDemoMode
                    ? `${t("demo")} · ${t(`modeName_${previewDemoMode}` as DsKey)}`
                  : previewJob
                    ? previewJob.title
                    : `${t("preview")} · ${t(`modeName_${renderMode}` as DsKey)}`}
              </span>
              {previewUrl && (
                <div className="ds-stage-actions">
                  <a className="ds-btn-secondary compact" href={`${previewUrl}?download=1`} download>
                    <Icon name="download" size={14} />
                    <span>{t("download")}</span>
                  </a>
                  <button
                    type="button"
                    className="ds-btn-secondary compact"
                    aria-label={lang === "en" ? "Close video preview" : "Đóng xem video"}
                    data-testid="close-demo-preview"
                    onClick={() => { setPreviewId(null); setDemoAutoPlay(false); }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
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
                    <button type="button" className="ds-btn-secondary compact" onClick={() => handleCloneJob(job)}>
                      <Icon name="copy" size={13} />
                      <span>{t("cloneProject")}</span>
                    </button>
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
