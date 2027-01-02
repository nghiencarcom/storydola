"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./ui-icon";
import "./ai-assistant-drawer.css";

type ExecutedAction = {
  type: "none" | "create_doc_studio" | "create_project" | "navigate" | "list_projects" | "change_ui";
  label: string;
  ok: boolean;
  detail?: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  executedAction?: ExecutedAction;
  navigateTo?: string;
  createdAt: string;
};

type QuickHint = {
  id: string;
  labelVi: string;
  labelEn: string;
};

type AssistantStatus = {
  ready: boolean;
  providerLabel: string;
  quickHints: QuickHint[];
};

type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
};

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const STORAGE_KEY = "storyai-ai-assistant-messages";
const TTS_KEY = "storyai-ai-assistant-tts";

const DEFAULT_HINTS: QuickHint[] = [
  { id: "doc_3d", labelVi: "Tạo video 3D 60s về lịch sử Hà Nội", labelEn: "Create a 60s 3D video about Hanoi history" },
  { id: "new_drama", labelVi: "Tạo Phim AI mới", labelEn: "Create a new AI Drama project" },
  { id: "list_projects", labelVi: "Xem danh sách dự án", labelEn: "List my projects" },
  { id: "open_settings", labelVi: "Mở cài đặt phần mềm", labelEn: "Open software settings" },
];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function AiAssistantDrawer({
  open,
  onOpen,
  onClose,
  uiLang,
  onChangeLang,
  onSetTheme,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  uiLang: "vi" | "en";
  onChangeLang: (lang: "vi" | "en") => void;
  onSetTheme: (theme: "light" | "dark") => void;
}) {
  const isEn = uiLang === "en";
  const pathname = usePathname();
  const router = useRouter();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<AssistantStatus>({
    ready: false,
    providerLabel: "",
    quickHints: DEFAULT_HINTS,
  });
  const [voiceReadback, setVoiceReadback] = useState(false);
  const [recordingMode, setRecordingMode] = useState<"idle" | "speech" | "recorder" | "transcribing">("idle");
  const [voiceNotice, setVoiceNotice] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  const listEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const finalTranscriptRef = useRef("");

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setMessages(parsed.slice(-30));
      }
      setVoiceReadback(window.localStorage.getItem(TTS_KEY) === "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // ignore storage errors
    }
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/ai-assistant", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setStatus({
          ready: Boolean(data.ready),
          providerLabel: String(data.providerLabel || ""),
          quickHints: Array.isArray(data.quickHints) && data.quickHints.length ? data.quickHints : DEFAULT_HINTS,
        });
      })
      .catch(() => undefined);
    const focusTimer = window.setTimeout(() => textareaRef.current?.focus(), 60);
    return () => {
      active = false;
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, sending, open]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 56), 180)}px`;
  }, [input, open]);

  const stopAllRecording = useCallback(() => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* noop */ }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try { mediaRecorderRef.current.stop(); } catch { /* noop */ }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopAllRecording();
      setRecordingMode("idle");
      setVoiceNotice(null);
    }
  }, [open, stopAllRecording]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const speakReply = useCallback((text: string) => {
    if (!voiceReadback || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = isEn ? "en-US" : "vi-VN";
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore synthesis errors
    }
  }, [voiceReadback, isEn]);

  const sendMessage = useCallback(async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;

    setVoiceNotice(null);
    setInput("");
    const userMsg: ChatMessage = {
      id: createId(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    const historySnapshot = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await fetch("/api/ai-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: historySnapshot,
          currentPath: pathname,
          lang: uiLang,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errText = data?.message || (isEn ? "Request failed. Please try again." : "Yêu cầu thất bại. Vui lòng thử lại.");
        setMessages((prev) => [
          ...prev,
          {
            id: createId(),
            role: "assistant",
            content: errText,
            createdAt: new Date().toISOString(),
          },
        ]);
        return;
      }

      const replyText = String(data.reply || (isEn ? "Done." : "Đã xử lý."));
      const assistantMsg: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: replyText,
        executedAction: data.executedAction,
        navigateTo: data.navigateTo || (data.executedAction?.detail?.startsWith("/") && !data.executedAction?.ok ? data.executedAction.detail : undefined),
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      speakReply(replyText);

      if (data.uiCommand?.theme === "dark" || data.uiCommand?.theme === "light") {
        onSetTheme(data.uiCommand.theme);
      }
      if (data.uiCommand?.lang === "vi" || data.uiCommand?.lang === "en") {
        onChangeLang(data.uiCommand.lang);
      }
      if (typeof data.navigateTo === "string" && data.navigateTo.startsWith("/") && data.executedAction?.ok !== false) {
        router.push(data.navigateTo);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: createId(),
          role: "assistant",
          content: isEn ? "Could not reach the StoryAI backend." : "Không kết nối được với máy chủ StoryAI.",
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }, [sending, messages, pathname, uiLang, isEn, speakReply, onSetTheme, onChangeLang, router]);

  const startMediaRecorderFallback = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceNotice({
        tone: "error",
        text: isEn ? "Microphone recording is not supported on this device." : "Thiết bị này chưa hỗ trợ ghi âm micro.",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        audioChunksRef.current = [];
        if (blob.size < 400) {
          setRecordingMode("idle");
          return;
        }
        setRecordingMode("transcribing");
        setVoiceNotice({
          tone: "info",
          text: isEn ? "Transcribing voice..." : "Đang chuyển giọng nói thành chữ...",
        });
        try {
          const form = new FormData();
          form.append("audio", blob, "voice-cmd.webm");
          form.append("lang", uiLang);
          const res = await fetch("/api/ai-assistant/transcribe", {
            method: "POST",
            body: form,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok || !data?.text) {
            setVoiceNotice({
              tone: "error",
              text: data?.message || (isEn ? "Voice transcription unavailable." : "Chưa chuyển được giọng nói thành văn bản."),
            });
            setRecordingMode("idle");
            return;
          }
          setVoiceNotice(null);
          setRecordingMode("idle");
          setInput(data.text);
          void sendMessage(data.text);
        } catch {
          setVoiceNotice({
            tone: "error",
            text: isEn ? "Transcription upload failed." : "Lỗi gửi file ghi âm.",
          });
          setRecordingMode("idle");
        }
      };

      recorder.start();
      setRecordingMode("recorder");
      setVoiceNotice(null);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      const text = name === "NotFoundError"
        ? (isEn ? "No microphone found on this device." : "Không tìm thấy micro trên máy.")
        : name === "NotAllowedError" || name === "PermissionDeniedError"
          ? (isEn
            ? "Microphone permission denied. Enable Microphone in System Settings → Privacy & Security → Microphone."
            : "Chưa cấp quyền micro. Bật quyền Micro trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Micro.")
          : (isEn ? "Could not access microphone." : "Không mở được micro.");
      setVoiceNotice({ tone: "error", text });
      setRecordingMode("idle");
    }
  }, [isEn, uiLang, sendMessage]);

  const toggleVoiceInput = useCallback(() => {
    if (recordingMode === "speech") {
      try { recognitionRef.current?.stop(); } catch { /* noop */ }
      return;
    }
    if (recordingMode === "recorder") {
      try { mediaRecorderRef.current?.stop(); } catch { /* noop */ }
      return;
    }
    if (recordingMode === "transcribing" || sending) return;

    setVoiceNotice(null);
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      void startMediaRecorderFallback();
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = isEn ? "en-US" : "vi-VN";
      recognition.interimResults = true;
      recognition.continuous = false;
      finalTranscriptRef.current = "";

      recognition.onresult = (ev) => {
        let interim = "";
        let finalText = finalTranscriptRef.current;
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          const chunk = item[0]?.transcript || "";
          if (item.isFinal) finalText += `${chunk} `;
          else interim += chunk;
        }
        finalTranscriptRef.current = finalText;
        const combined = `${finalText}${interim}`.trim();
        if (combined) setInput(combined);
      };

      recognition.onerror = (ev) => {
        const err = ev?.error || "";
        recognitionRef.current = null;
        if (err === "not-allowed") {
          setRecordingMode("idle");
          setVoiceNotice({
            tone: "error",
            text: isEn
              ? "Microphone permission denied. Enable Microphone in System Settings → Privacy & Security → Microphone."
              : "Chưa cấp quyền micro. Bật quyền Micro trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Micro.",
          });
          return;
        }
        // Fallback to MediaRecorder + Whisper on WebView service-not-allowed / network / capture errors
        if (err === "service-not-allowed" || err === "network" || err === "audio-capture" || err === "language-not-supported") {
          void startMediaRecorderFallback();
          return;
        }
        setRecordingMode("idle");
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        const finalText = finalTranscriptRef.current.trim();
        finalTranscriptRef.current = "";
        setRecordingMode("idle");
        if (finalText) {
          void sendMessage(finalText);
        }
      };

      recognitionRef.current = recognition;
      setRecordingMode("speech");
      recognition.start();
    } catch {
      void startMediaRecorderFallback();
    }
  }, [recordingMode, sending, isEn, sendMessage, startMediaRecorderFallback]);

  function toggleVoiceReadback() {
    const next = !voiceReadback;
    setVoiceReadback(next);
    try {
      window.localStorage.setItem(TTS_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function clearHistory() {
    setMessages([]);
    setVoiceNotice(null);
    try { window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
  }

  if (!open) {
    return (
      <button
        type="button"
        className="ai-fab-btn"
        onClick={onOpen}
        aria-label={isEn ? "Open AI Assistant" : "Mở Trợ lý AI"}
      >
        <Icon name="bot" size={18} />
        <span>{isEn ? "AI Assistant" : "Trợ lý AI"}</span>
      </button>
    );
  }

  const isRecording = recordingMode === "speech" || recordingMode === "recorder";

  return (
    <>
      <button
        type="button"
        className="ai-drawer-backdrop"
        aria-label={isEn ? "Close AI Assistant" : "Đóng Trợ lý AI"}
        onClick={onClose}
      />
      <aside
        className="ai-drawer-panel"
        role="dialog"
        aria-modal="false"
        aria-label={isEn ? "AI Assistant" : "Trợ lý AI"}
      >
        <header className="ai-drawer-header">
          <div className="ai-drawer-brand">
            <span className="ai-drawer-icon"><Icon name="bot" size={18} /></span>
            <div className="ai-drawer-title-wrap">
              <div className="ai-drawer-title">{isEn ? "AI Assistant" : "Trợ lý AI"}</div>
              <div className="ai-drawer-status">
                <span className={`ai-status-dot ${status.ready ? "is-ready" : ""}`} aria-hidden="true" />
                <span>
                  {status.ready
                    ? (status.providerLabel || "CLI Ready")
                    : (isEn ? "Not connected" : "Chưa kết nối CLI")}
                </span>
              </div>
            </div>
          </div>
          <div className="ai-drawer-header-actions">
            <button
              type="button"
              className={`ai-icon-btn ${voiceReadback ? "is-active" : ""}`}
              onClick={toggleVoiceReadback}
              title={isEn ? "Read replies aloud" : "Đọc phản hồi bằng giọng nói"}
              aria-label={isEn ? "Toggle voice read-back" : "Bật tắt đọc phản hồi"}
            >
              <Icon name="volume" size={16} />
            </button>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={clearHistory}
              title={isEn ? "Clear chat" : "Xóa lịch sử"}
              aria-label={isEn ? "Clear chat" : "Xóa lịch sử"}
            >
              <Icon name="trash" size={15} />
            </button>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={onClose}
              title={isEn ? "Close" : "Đóng"}
              aria-label={isEn ? "Close" : "Đóng"}
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        </header>

        <div className="ai-drawer-body">
          {messages.length === 0 ? (
            <div className="ai-empty-state">
              <span className="ai-empty-badge"><Icon name="spark" size={22} /></span>
              <div className="ai-empty-title">
                {isEn ? "Type or speak a command" : "Nhập hoặc nói yêu cầu"}
              </div>
              <div className="ai-empty-chips">
                {status.quickHints.map((hint) => {
                  const text = isEn ? hint.labelEn : hint.labelVi;
                  return (
                    <button
                      key={hint.id}
                      type="button"
                      className="ai-chip-btn"
                      onClick={() => void sendMessage(text)}
                    >
                      <span>{text}</span>
                      <Icon name="arrow" size={14} />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className={`ai-msg-row ${msg.role === "user" ? "is-user" : "is-assistant"}`}>
                <div className="ai-msg-bubble">{msg.content}</div>
                {msg.executedAction && msg.executedAction.type !== "none" && (
                  <div className={`ai-action-card ${msg.executedAction.ok ? "" : "is-error"}`}>
                    <div className="ai-action-head">
                      <Icon name={msg.executedAction.ok ? "check" : "alert"} size={14} />
                      <span>{msg.executedAction.label}</span>
                    </div>
                    {msg.executedAction.detail && msg.executedAction.detail !== msg.navigateTo && (
                      <div className="ai-action-detail">{msg.executedAction.detail}</div>
                    )}
                    {msg.navigateTo && (
                      <button
                        type="button"
                        className="ai-action-open-btn"
                        onClick={() => router.push(msg.navigateTo!)}
                      >
                        <span>{isEn ? "Open" : "Mở ngay"}</span>
                        <Icon name="arrow" size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
          {sending && (
            <div className="ai-thinking">
              <Icon name="spark" size={14} />
              <span>{isEn ? "Executing..." : "Đang thực hiện..."}</span>
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        <footer className="ai-drawer-footer">
          {isRecording && (
            <div className="ai-voice-banner">
              <span className="ai-voice-pulse" aria-hidden="true" />
              <span>{isEn ? "Listening... click stop to send" : "Đang nghe... nhấn dừng để gửi"}</span>
            </div>
          )}
          {voiceNotice && !isRecording && (
            <div className={`ai-voice-banner ${voiceNotice.tone === "info" ? "is-info" : ""}`}>
              <Icon name={voiceNotice.tone === "info" ? "spark" : "alert"} size={13} />
              <span>{voiceNotice.text}</span>
            </div>
          )}
          <div className="ai-input-row">
            <button
              type="button"
              className={`ai-mic-btn ${isRecording ? "is-recording" : ""}`}
              onClick={toggleVoiceInput}
              disabled={sending || recordingMode === "transcribing"}
              title={isRecording ? (isEn ? "Stop recording" : "Dừng ghi âm") : (isEn ? "Speak command" : "Nói yêu cầu")}
              aria-label={isRecording ? (isEn ? "Stop recording" : "Dừng ghi âm") : (isEn ? "Speak command" : "Nói yêu cầu")}
            >
              <Icon name={isRecording ? "stop" : "mic"} size={16} />
            </button>
            <textarea
              ref={textareaRef}
              className="ai-textarea"
              rows={2}
              value={input}
              onChange={(ev) => setInput(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" && !ev.shiftKey) {
                  ev.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder={isEn ? "Ask AI to create or open..." : "Yêu cầu AI tạo video, mở trang..."}
              disabled={sending}
            />
            <button
              type="button"
              className="ai-send-btn"
              onClick={() => void sendMessage(input)}
              disabled={sending || !input.trim()}
              title={isEn ? "Send" : "Gửi"}
              aria-label={isEn ? "Send" : "Gửi"}
            >
              <Icon name="send" size={15} />
            </button>
          </div>
        </footer>
      </aside>
    </>
  );
}
