"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSeedanceAccounts } from "../lib/seedance-accounts-client";
import { Icon } from "./ui-icon";
import "./settings-compact.css";

type DepId = "nodejs" | "ffmpeg" | "ffprobe" | "blender" | "chrome" | "rust_audio" | "three";
type DepItem = {
  id: DepId;
  label: string;
  required: boolean;
  ok: boolean;
  version: string;
  path: string;
  canAutoInstall: boolean;
  downloadUrl: string;
};
type SettingsTab = "deps" | "keys" | "agents";
type SettingsLang = "vi" | "en";
const ST_LANG_KEY = "storyai-settings-lang";

type MaiVideoKeyStatus = { configured: boolean; source: "settings" | "server" | "none"; lastFour?: string; updatedAt?: string };
type MaiVideoKeyPayload = MaiVideoKeyStatus & { encryptionReady: boolean };
type CodingAgentId = "codex" | "claude" | "antigravity";
type AgentMcpTargetId = CodingAgentId | "claude_desktop";
type AgentAccessPayload = {
  configured: boolean;
  createdAt?: string;
  autoInstallReady: boolean;
  encryptionReady: boolean;
  baseUrl: string;
  commandPath: string;
  nodePath: string;
  platform: string;
};
type AgentConfigStatus = { installed: boolean; needsUpdate?: boolean; configPath: string; error?: "INVALID_JSON" | "INVALID_TOML" | "CONFIG_ACCESS_FAILED" };
type CodingAgentEffort = "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
type CodingAgentModel = { id: string; label: string; reasoningEffortLevels?: CodingAgentEffort[]; defaultReasoningEffort?: CodingAgentEffort; speedTiers?: "fast"[] };
type CodingAgentCliStatus = { id: CodingAgentId; label: string; available: boolean; mcpTargetAvailable?: boolean; models: CodingAgentModel[] };
type CodingAgentSession = { id: string; title: string; updatedAt?: string };
type CodingAgentPreference = { agent: CodingAgentId; model: string; quality: "auto" | CodingAgentEffort; speed: "standard" | "fast"; sessionId?: string };
type CodingAgentCard = {
  id: AgentMcpTargetId;
  label: string;
  configName: string;
  supportsApp: boolean;
  cliId?: CodingAgentId;
};
const codingAgents: CodingAgentCard[] = [
  { id: "codex", label: "Codex (App & CLI)", configName: "~/.codex/config.toml", supportsApp: true, cliId: "codex" },
  { id: "claude", label: "Claude Code (CLI)", configName: "~/.claude.json", supportsApp: false, cliId: "claude" },
  { id: "claude_desktop", label: "Claude Desktop (App)", configName: "claude_desktop_config.json", supportsApp: true },
  { id: "antigravity", label: "Antigravity (App & CLI)", configName: "~/.gemini/config/mcp_config.json", supportsApp: true, cliId: "antigravity" },
];

export function SettingsView() {
  const { accounts, defaultAccountId, encryptionReady, loading, refresh } = useSeedanceAccounts();
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const activeAccount = accounts.find((account) => account.id === defaultAccountId) || accounts.find((account) => account.isDefault) || accounts[0];
  const [maiVideoKeyStatus, setMaiVideoKeyStatus] = useState<MaiVideoKeyPayload | null>(null);
  const [maiVideoKeysLoading, setMaiVideoKeysLoading] = useState(true);
  const [maiVideoKeysBusy, setMaiVideoKeysBusy] = useState(false);
  const [maiVideoKeyInput, setMaiVideoKeyInput] = useState("");
  const [maiVideoKeyNotice, setMaiVideoKeyNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [novAiKeyStatus, setNovAiKeyStatus] = useState<MaiVideoKeyPayload | null>(null);
  const [novAiKeysLoading, setNovAiKeysLoading] = useState(true);
  const [novAiKeysBusy, setNovAiKeysBusy] = useState(false);
  const [novAiKeyInput, setNovAiKeyInput] = useState("");
  const [novAiKeyNotice, setNovAiKeyNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [novAiGrokPassKeyStatus, setNovAiGrokPassKeyStatus] = useState<MaiVideoKeyPayload | null>(null);
  const [novAiGrokPassKeysLoading, setNovAiGrokPassKeysLoading] = useState(true);
  const [novAiGrokPassKeysBusy, setNovAiGrokPassKeysBusy] = useState(false);
  const [novAiGrokPassKeyInput, setNovAiGrokPassKeyInput] = useState("");
  const [novAiGrokPassKeyNotice, setNovAiGrokPassKeyNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [seedvisKeyStatus, setSeedvisKeyStatus] = useState<MaiVideoKeyPayload | null>(null);
  const [seedvisKeysLoading, setSeedvisKeysLoading] = useState(true);
  const [seedvisKeysBusy, setSeedvisKeysBusy] = useState(false);
  const [seedvisKeyInput, setSeedvisKeyInput] = useState("");
  const [seedvisKeyNotice, setSeedvisKeyNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [agentAccessStatus, setAgentAccessStatus] = useState<AgentAccessPayload | null>(null);
  const [agentConfigStatuses, setAgentConfigStatuses] = useState<Partial<Record<AgentMcpTargetId, AgentConfigStatus>>>({});
  const [agentMcpTargets, setAgentMcpTargets] = useState<Partial<Record<AgentMcpTargetId, boolean>>>({});
  const [codingAgentCliStatuses, setCodingAgentCliStatuses] = useState<CodingAgentCliStatus[]>([]);
  const [codingAgentPreference, setCodingAgentPreference] = useState<CodingAgentPreference | null>(null);
  const [selectedCodingAgent, setSelectedCodingAgent] = useState<CodingAgentId | "">("");
  const [selectedCodingModel, setSelectedCodingModel] = useState("");
  const [selectedCodingQuality, setSelectedCodingQuality] = useState<CodingAgentPreference["quality"]>("auto");
  const [selectedCodingSpeed, setSelectedCodingSpeed] = useState<CodingAgentPreference["speed"]>("standard");
  const [selectedCodingSessionId, setSelectedCodingSessionId] = useState("");
  const [customCodingSessionId, setCustomCodingSessionId] = useState(false);
  const [codingAgentSessions, setCodingAgentSessions] = useState<CodingAgentSession[]>([]);
  const [codingAgentSessionsLoading, setCodingAgentSessionsLoading] = useState(false);
  const [customCodingModel, setCustomCodingModel] = useState(false);
  const [codingPreferenceBusy, setCodingPreferenceBusy] = useState(false);
  const [codingPreferenceNotice, setCodingPreferenceNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [agentAccessLoading, setAgentAccessLoading] = useState(true);
  const [agentAccessBusy, setAgentAccessBusy] = useState(false);
  const [installingCliAgent, setInstallingCliAgent] = useState<CodingAgentId | null>(null);
  const [agentAccessNotice, setAgentAccessNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [generatedAgentToken, setGeneratedAgentToken] = useState("");
  const [agentTokenCopied, setAgentTokenCopied] = useState(false);
  const [localMcpConfigCopied, setLocalMcpConfigCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsTab>("deps");
  const [stLang, setStLang] = useState<SettingsLang>("vi");
  const [deps, setDeps] = useState<DepItem[]>([]);
  const [depsLoading, setDepsLoading] = useState(true);
  const [depsError, setDepsError] = useState("");
  const [installingDepId, setInstallingDepId] = useState<DepId | "all" | null>(null);
  const [depsNotice, setDepsNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem("storyai-ui-lang") || window.localStorage.getItem(ST_LANG_KEY);
    if (saved === "vi" || saved === "en") setStLang(saved);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setStLang("en");
    const onLang = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (next === "vi" || next === "en") setStLang(next);
    };
    window.addEventListener("storyai-lang-change", onLang);
    return () => window.removeEventListener("storyai-lang-change", onLang);
  }, []);

  const refreshDeps = useCallback(async (force = false) => {
    setDepsLoading(true);
    setDepsError("");
    try {
      const res = await fetch(`/api/settings/dependencies${force ? "?force=1" : ""}`, { cache: "no-store" });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(payload.items)) {
        setDeps(payload.items as DepItem[]);
        return;
      }
      throw new Error(payload?.message || `HTTP ${res.status}`);
    } catch (err) {
      // Fallback to native Rust command when running inside Tauri desktop app
      const tauriInvoke = typeof window !== "undefined"
        ? (window as unknown as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<DepItem[]> } }).__TAURI_INTERNALS__?.invoke
        : undefined;
      if (typeof tauriInvoke === "function") {
        try {
          const rustItems = await tauriInvoke("check_system_dependencies");
          if (Array.isArray(rustItems) && rustItems.length > 0) {
            setDeps(rustItems);
            return;
          }
        } catch {
          // Fall through to showing error message
        }
      }
      const msg = err instanceof Error ? err.message : "Failed to load software list.";
      setDepsError(msg);
    } finally {
      setDepsLoading(false);
    }
  }, []);

  useEffect(() => { void refreshDeps(); }, [refreshDeps]);

  async function installDep(id: DepId | "all") {
    if (installingDepId) return;
    setInstallingDepId(id);
    setDepsNotice(null);
    try {
      const res = await fetch("/api/settings/dependencies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const payload = await res.json().catch(() => ({}));
      if (Array.isArray(payload.items)) setDeps(payload.items as DepItem[]);
      setDepsNotice({
        tone: res.ok && payload.ok ? "success" : "error",
        text: payload.message || (res.ok ? (stLang === "en" ? "Installed." : "Đã cài đặt.") : (stLang === "en" ? "Install failed." : "Cài đặt thất bại.")),
      });
    } catch (cause) {
      setDepsNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Error" });
    } finally {
      setInstallingDepId(null);
    }
  }

  const refreshAgentAccess = useCallback(async () => {
    setAgentAccessLoading(true);
    try {
      const [accessResponse, configResponse, cliResponse, preferenceResponse] = await Promise.all([
        fetch("/api/agent-access", { cache: "no-store" }),
        fetch("/api/agent-access/install", { cache: "no-store" }),
        fetch("/api/agent-access/cli-status", { cache: "no-store" }),
        fetch("/api/agent-access/preferences", { cache: "no-store" }),
      ]);
      const accessPayload = await accessResponse.json().catch(() => ({}));
      const configPayload = await configResponse.json().catch(() => ({}));
      const cliPayload = await cliResponse.json().catch(() => ({}));
      const preferencePayload = await preferenceResponse.json().catch(() => ({}));
      if (!accessResponse.ok) throw new Error(accessPayload.message || "Không tải được trạng thái kết nối Code Agent.");
      if (!configResponse.ok) throw new Error(configPayload.message || "Không đọc được cấu hình CLI.");
      setAgentAccessStatus(accessPayload as AgentAccessPayload);
      setAgentConfigStatuses(configPayload.agents || {});
      setAgentMcpTargets(cliPayload.mcpTargets || {});
      setCodingAgentCliStatuses(Array.isArray(cliPayload.agents) ? cliPayload.agents : []);
      const preference = preferencePayload.preference && typeof preferencePayload.preference.agent === "string"
        ? preferencePayload.preference as CodingAgentPreference : null;
      setCodingAgentPreference(preference);
      if (preference) {
        setSelectedCodingAgent(preference.agent);
        setSelectedCodingModel(preference.model || "");
        setSelectedCodingQuality(preference.quality || "auto");
        setSelectedCodingSpeed(preference.speed || "standard");
        setSelectedCodingSessionId(preference.sessionId || "");
        setCustomCodingModel(false);
        setCustomCodingSessionId(false);
      } else {
        setSelectedCodingAgent((current) => current || (Array.isArray(cliPayload.agents) ? cliPayload.agents.find((item: CodingAgentCliStatus) => item.available)?.id : "") || "");
      }
      setAgentAccessNotice(null);
    } catch (cause) {
      setAgentAccessNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không tải được trạng thái Code Agent." });
    } finally {
      setAgentAccessLoading(false);
    }
  }, []);

  const selectedCliAgent = codingAgentCliStatuses.find((agent) => agent.id === selectedCodingAgent);
  const selectedCliModels = selectedCliAgent?.models || [];
  const selectedCodingModelInfo = selectedCliModels.find((item) => item.id === selectedCodingModel);
  const codingEffortLevels = selectedCodingModelInfo?.reasoningEffortLevels
    ?? (selectedCodingModel ? [] : [...new Set(selectedCliModels.flatMap((item) => item.reasoningEffortLevels || []))]);
  const codingSpeedAvailable = selectedCodingModelInfo
    ? Boolean(selectedCodingModelInfo.speedTiers?.includes("fast"))
    : !selectedCodingModel && selectedCliModels.some((item) => item.speedTiers?.includes("fast"));
  const codingQualityValue = selectedCodingQuality === "auto" || codingEffortLevels.includes(selectedCodingQuality)
    ? selectedCodingQuality : "auto";
  const refreshCodingAgentSessions = useCallback(async (agent: CodingAgentId) => {
    setCodingAgentSessionsLoading(true);
    try {
      const response = await fetch(`/api/agent-access/sessions?agent=${encodeURIComponent(agent)}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(payload.sessions)) {
        setCodingAgentSessions(payload.sessions as CodingAgentSession[]);
      } else {
        setCodingAgentSessions([]);
      }
    } catch {
      setCodingAgentSessions([]);
    } finally {
      setCodingAgentSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedCodingAgent) {
      setCodingAgentSessions([]);
      return;
    }
    void refreshCodingAgentSessions(selectedCodingAgent);
  }, [selectedCodingAgent, refreshCodingAgentSessions]);

  const selectedModelIsCustom = Boolean(selectedCodingModel) && !selectedCliModels.some((item) => item.id === selectedCodingModel);
  const codingModelSelectValue = customCodingModel || selectedModelIsCustom ? "__custom" : selectedCodingModel;
  const selectedSessionIsCustom = Boolean(selectedCodingSessionId) && !codingAgentSessions.some((item) => item.id === selectedCodingSessionId);
  const codingSessionSelectValue = customCodingSessionId || selectedSessionIsCustom ? "__custom" : selectedCodingSessionId;

  async function saveCodingAgentPreference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCodingAgent || codingPreferenceBusy) return;
    setCodingPreferenceBusy(true);
    setCodingPreferenceNotice(null);
    try {
      const response = await fetch("/api/agent-access/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent: selectedCodingAgent,
          model: selectedCodingModel.trim(),
          quality: codingQualityValue,
          speed: codingSpeedAvailable ? selectedCodingSpeed : "standard",
          sessionId: selectedCodingSessionId.trim(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu lựa chọn Code Agent.");
      setCodingAgentPreference(payload.preference as CodingAgentPreference);
      setCodingPreferenceNotice({ tone: "success", text: "Đã lưu Code Agent, model, chất lượng, speed và hội thoại mặc định cho toàn bộ tác vụ AI." });
    } catch (cause) {
      setCodingPreferenceNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu lựa chọn Code Agent." });
    } finally {
      setCodingPreferenceBusy(false);
    }
  }

  useEffect(() => { void refreshAgentAccess(); }, [refreshAgentAccess]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/maivideo/api-keys", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không thể đọc API key MaiVideo.");
        return payload as MaiVideoKeyPayload;
      })
      .then((payload) => { if (!cancelled) setMaiVideoKeyStatus(payload); })
      .catch(() => { if (!cancelled) setMaiVideoKeyStatus(null); })
      .finally(() => { if (!cancelled) setMaiVideoKeysLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/novai/api-keys", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không thể đọc API key Nov AI.");
        return payload as MaiVideoKeyPayload;
      })
      .then((payload) => { if (!cancelled) setNovAiKeyStatus(payload); })
      .catch(() => { if (!cancelled) setNovAiKeyStatus(null); })
      .finally(() => { if (!cancelled) setNovAiKeysLoading(false); });
    fetch("/api/novai/grok-pass-api-keys", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không thể đọc API key Grok vô hạn.");
        return payload as MaiVideoKeyPayload;
      })
      .then((payload) => { if (!cancelled) setNovAiGrokPassKeyStatus(payload); })
      .catch(() => { if (!cancelled) setNovAiGrokPassKeyStatus(null); })
      .finally(() => { if (!cancelled) setNovAiGrokPassKeysLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/seedvis/api-keys", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không thể đọc API key Seedvis.");
        return payload as MaiVideoKeyPayload;
      })
      .then((payload) => { if (!cancelled) setSeedvisKeyStatus(payload); })
      .catch(() => { if (!cancelled) setSeedvisKeyStatus(null); })
      .finally(() => { if (!cancelled) setSeedvisKeysLoading(false); });
    return () => { cancelled = true; };
  }, []);

  async function saveApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !apiKey.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/seedance/accounts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu API key Seedance.");
      setApiKey("");
      await refresh().catch(() => undefined);
      setNotice({ tone: "success", text: "API key hợp lệ, đã lưu và đặt làm key mặc định để tạo video." });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu API key Seedance." });
    } finally {
      setBusy(false);
    }
  }

  async function saveMaiVideoApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = maiVideoKeyInput.trim();
    if (maiVideoKeysBusy || !key) return;
    setMaiVideoKeysBusy(true);
    setMaiVideoKeyNotice(null);
    try {
      const response = await fetch("/api/maivideo/api-keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu API key MaiVideo.");
      setMaiVideoKeyStatus(payload as MaiVideoKeyPayload);
      setMaiVideoKeyInput("");
      setMaiVideoKeyNotice({ tone: "success", text: "API key hợp lệ, đã lưu mã hóa và sẽ dùng cho tạo ảnh, video và voice." });
    } catch (cause) {
      setMaiVideoKeyNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu API key MaiVideo." });
    } finally {
      setMaiVideoKeysBusy(false);
    }
  }

  async function saveNovAiApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = novAiKeyInput.trim();
    if (novAiKeysBusy || !key) return;
    setNovAiKeysBusy(true);
    setNovAiKeyNotice(null);
    try {
      const response = await fetch("/api/novai/api-keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu API key Nov AI.");
      setNovAiKeyStatus(payload as MaiVideoKeyPayload);
      setNovAiKeyInput("");
      setNovAiKeyNotice({ tone: "success", text: "API key Nov AI hợp lệ và đã lưu." });
    } catch (cause) {
      setNovAiKeyNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu API key Nov AI." });
    } finally {
      setNovAiKeysBusy(false);
    }
  }

  async function saveNovAiGrokPassApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = novAiGrokPassKeyInput.trim();
    if (novAiGrokPassKeysBusy || !key) return;
    setNovAiGrokPassKeysBusy(true);
    setNovAiGrokPassKeyNotice(null);
    try {
      const response = await fetch("/api/novai/grok-pass-api-keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu API key Grok vô hạn.");
      setNovAiGrokPassKeyStatus(payload as MaiVideoKeyPayload);
      setNovAiGrokPassKeyInput("");
      setNovAiGrokPassKeyNotice({ tone: "success", text: "API key Grok vô hạn hợp lệ và đã lưu mã hóa. Dùng cho 4 model Grok 1.5 · Vô hạn (SV9, SV22, SV53, SV75) trong Phim AI và Then And Now." });
    } catch (cause) {
      setNovAiGrokPassKeyNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu API key Grok vô hạn." });
    } finally {
      setNovAiGrokPassKeysBusy(false);
    }
  }

  async function saveSeedvisApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = seedvisKeyInput.trim();
    if (seedvisKeysBusy || !key) return;
    setSeedvisKeysBusy(true);
    setSeedvisKeyNotice(null);
    try {
      const response = await fetch("/api/seedvis/api-keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thể lưu API key Seedvis.");
      setSeedvisKeyStatus(payload as MaiVideoKeyPayload);
      setSeedvisKeyInput("");
      setSeedvisKeyNotice({ tone: "success", text: "API key Seedvis hợp lệ, đã lưu mã hóa và sẵn sàng tạo video Omni Flash 1.2 Basic (Upscale 1080p)." });
    } catch (cause) {
      setSeedvisKeyNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể lưu API key Seedvis." });
    } finally {
      setSeedvisKeysBusy(false);
    }
  }

  async function createAgentToken() {
    if (agentAccessBusy || !agentAccessStatus?.encryptionReady) return;
    if (agentAccessStatus.configured && !window.confirm("Tạo token mới sẽ vô hiệu token cũ. Bạn cần cập nhật lại từng Code Agent đã cài. Tiếp tục?")) return;
    setAgentAccessBusy(true);
    setAgentAccessNotice(null);
    setGeneratedAgentToken("");
    try {
      const response = await fetch("/api/agent-access", { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.token !== "string") throw new Error(payload.message || "Không tạo được token kết nối.");
      setGeneratedAgentToken(payload.token);
      setAgentTokenCopied(false);
      await refreshAgentAccess();
      setAgentAccessNotice({ tone: "success", text: "Đã tạo token. Chọn Kết nối/Cập nhật ở từng CLI bạn muốn dùng." });
    } catch (cause) {
      setAgentAccessNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không tạo được token kết nối." });
    } finally {
      setAgentAccessBusy(false);
    }
  }

  async function installAgent(agent: AgentMcpTargetId) {
    if (agentAccessBusy || !agentAccessStatus?.encryptionReady) return;
    const repairInvalidConfig = ["INVALID_JSON", "INVALID_TOML"].includes(agentConfigStatuses[agent]?.error || "");
    if (repairInvalidConfig && !window.confirm("StoryAI sẽ sao lưu file cấu hình lỗi rồi tạo lại cấu hình StoryAI MCP. Các MCP khác cần khôi phục từ bản sao lưu. Tiếp tục?")) return;
    setAgentAccessBusy(true);
    setAgentAccessNotice(null);
    let tokenCreated = false;
    try {
      if (!agentAccessStatus.configured) {
        const tokenResponse = await fetch("/api/agent-access", { method: "POST" });
        const tokenPayload = await tokenResponse.json().catch(() => ({}));
        if (!tokenResponse.ok || typeof tokenPayload.token !== "string") throw new Error(tokenPayload.message || "Không tạo được token kết nối.");
        tokenCreated = true;
        setGeneratedAgentToken(tokenPayload.token);
        setAgentTokenCopied(false);
      }
      const response = await fetch("/api/agent-access/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent, repairInvalidConfig }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không cài được cấu hình Code Agent.");
      await refreshAgentAccess();
      const targetMeta = codingAgents.find((item) => item.id === agent);
      const restartHint = targetMeta?.supportsApp
        ? `Khởi động lại ${targetMeta.label} (hoặc tải lại MCP Servers) để nhận StoryAI MCP.`
        : "Khởi động lại CLI để tải StoryAI MCP.";
      setAgentAccessNotice({ tone: "success", text: `${targetMeta?.label || agent} đã được kết nối trên máy này. ${restartHint}${tokenCreated ? " Token mới đã được tạo tự động." : ""}` });
    } catch (cause) {
      if (tokenCreated) await refreshAgentAccess();
      setAgentAccessNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không cài được cấu hình Code Agent." });
    } finally {
      setAgentAccessBusy(false);
    }
  }

  async function installAgentCli(agent: "antigravity") {
    if (installingCliAgent || agentAccessBusy) return;
    setInstallingCliAgent(agent);
    setAgentAccessNotice(null);
    const cliLabel = "agy CLI";
    const loginHint = "Nếu đây là lần đầu dùng agy trên máy này, hãy mở Terminal/PowerShell gõ agy một lần để đăng nhập tài khoản Google.";
    try {
      const response = await fetch("/api/agent-access/cli-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || `Không thể tự cài ${cliLabel}.`);
      await refreshAgentAccess();
      setAgentAccessNotice({
        tone: "success",
        text: `Đã cài đặt ${cliLabel} thành công! ${loginHint}`,
      });
    } catch (cause) {
      setAgentAccessNotice({ tone: "error", text: cause instanceof Error ? cause.message : `Không thể tự cài ${cliLabel}.` });
    } finally {
      setInstallingCliAgent(null);
    }
  }

  async function revokeAgentToken() {
    if (agentAccessBusy || !agentAccessStatus?.configured) return;
    if (!window.confirm("Thu hồi token sẽ ngắt quyền truy cập StoryAI của các CLI đã kết nối. Tiếp tục?")) return;
    setAgentAccessBusy(true);
    setAgentAccessNotice(null);
    try {
      const response = await fetch("/api/agent-access", { method: "DELETE" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "Không thu hồi được token.");
      setGeneratedAgentToken("");
      await refreshAgentAccess();
      setAgentAccessNotice({ tone: "success", text: "Đã thu hồi token truy cập StoryAI." });
    } catch (cause) {
      setAgentAccessNotice({ tone: "error", text: cause instanceof Error ? cause.message : "Không thu hồi được token." });
    } finally {
      setAgentAccessBusy(false);
    }
  }

  async function copyAgentToken() {
    try {
      await navigator.clipboard.writeText(generatedAgentToken);
      setAgentTokenCopied(true);
    } catch {
      setAgentAccessNotice({ tone: "error", text: "Không sao chép được token. Hãy chọn và sao chép token thủ công." });
    }
  }

  const localMcpConfigJson = JSON.stringify({
    mcpServers: {
      storyai: {
        command: agentAccessStatus?.nodePath || "node",
        args: [agentAccessStatus?.commandPath || "scripts/storyai-mcp.mjs"],
        env: {
          STORYAI_URL: agentAccessStatus?.baseUrl || "http://127.0.0.1:3012",
          STORYAI_MCP_TOKEN: generatedAgentToken || "<STORYAI_MCP_TOKEN>",
        },
      },
    },
  }, null, 2);

  async function copyLocalMcpConfig() {
    try {
      await navigator.clipboard.writeText(localMcpConfigJson);
      setLocalMcpConfigCopied(true);
      setTimeout(() => setLocalMcpConfigCopied(false), 2500);
    } catch {
      setAgentAccessNotice({ tone: "error", text: "Không sao chép được cấu hình JSON. Hãy chọn và sao chép thủ công." });
    }
  }

  function maiVideoKeyStatusText(status: MaiVideoKeyStatus | null, loadingState = maiVideoKeysLoading) {
    if (loadingState) return "Đang kiểm tra cấu hình…";
    if (!status?.configured) return "Chưa lưu API key";
    const keyLabel = status.lastFour ? `key kết thúc bằng ${status.lastFour}` : "API key";
    return status.source === "settings" ? `Đang dùng ${keyLabel} đã lưu tại đây` : `Đang dùng ${keyLabel} từ cấu hình server`;
  }

  const isEn = stLang === "en";
  const readyDepsCount = deps.filter((d) => d.ok).length;
  const missingAutoDepsCount = deps.filter((d) => !d.ok && d.canAutoInstall).length;
  const configuredKeysCount = [
    maiVideoKeyStatus?.configured,
    novAiKeyStatus?.configured,
    novAiGrokPassKeyStatus?.configured,
    seedvisKeyStatus?.configured,
    Boolean(activeAccount),
  ].filter(Boolean).length;

  return <>
    <header className="st-head">
      <h1>{isEn ? "Settings" : "Cài đặt"}</h1>
      <div className="st-head-controls">
        <div className="st-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={activeTab === "deps"} className={`st-tab${activeTab === "deps" ? " active" : ""}`} onClick={() => setActiveTab("deps")}>
            <Icon name="sliders" size={14} />
            <span>{isEn ? "Software" : "Phần mềm"}</span>
            {deps.length > 0 && <span className="st-tab-count">{readyDepsCount}/{deps.length}</span>}
          </button>
          <button type="button" role="tab" aria-selected={activeTab === "keys"} className={`st-tab${activeTab === "keys" ? " active" : ""}`} onClick={() => setActiveTab("keys")}>
            <Icon name="link" size={14} />
            <span>API Keys</span>
            <span className="st-tab-count">{configuredKeysCount}/5</span>
          </button>
          <button type="button" role="tab" aria-selected={activeTab === "agents"} className={`st-tab${activeTab === "agents" ? " active" : ""}`} onClick={() => setActiveTab("agents")}>
            <Icon name="bolt" size={14} />
            <span>Code Agent</span>
          </button>
        </div>
      </div>
    </header>

    {activeTab === "deps" && (
      <section aria-label={isEn ? "Software Dependencies" : "Phần mềm"}>
        <div className="st-toolbar">
          <span className="st-toolbar-meta">
            {depsLoading
              ? (isEn ? "Checking..." : "Đang kiểm tra...")
              : `${readyDepsCount}/${deps.length} ${isEn ? "ready" : "sẵn sàng"}`}
          </span>
          <div className="st-toolbar-actions">
            <button type="button" className="st-btn secondary sm" onClick={() => void refreshDeps(true)} disabled={depsLoading || installingDepId !== null}>
              <Icon name="refresh" size={13} />
              <span>{isEn ? "Recheck" : "Kiểm tra"}</span>
            </button>
            {missingAutoDepsCount > 0 && (
              <button type="button" className="st-btn sm" onClick={() => void installDep("all")} disabled={installingDepId !== null}>
                <Icon name="download" size={13} />
                <span>{installingDepId === "all" ? (isEn ? "Installing..." : "Đang cài...") : (isEn ? "Install all" : "Cài tất cả")}</span>
              </button>
            )}
          </div>
        </div>
        {depsNotice && <div className={`seedance-account-notice ${depsNotice.tone}`} style={{ marginBottom: 12 }} role="status">{depsNotice.text}</div>}
        {depsError && (
          <div className="seedance-account-notice error" style={{ marginBottom: 12, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }} role="alert">
            <span>{isEn ? `Could not check software: ${depsError}` : `Không kiểm tra được phần mềm: ${depsError}`}</span>
            <button type="button" className="st-btn secondary sm" onClick={() => void refreshDeps(true)}>
              <Icon name="refresh" size={12} />
              <span>{isEn ? "Retry" : "Thử lại"}</span>
            </button>
          </div>
        )}
        {depsLoading && deps.length === 0 ? (
          <div className="st-dep-card" style={{ alignItems: "center", padding: "24px 16px" }}>
            <span className="st-toolbar-meta">{isEn ? "Checking installed software..." : "Đang kiểm tra phần mềm đã cài..."}</span>
          </div>
        ) : (
        <div className="st-dep-grid">
          {deps.map((dep) => (
            <article className="st-dep-card" key={dep.id}>
              <div className="st-dep-top">
                <div className="st-dep-name">
                  <Icon name={dep.ok ? "check" : "alert"} size={15} />
                  <span>{dep.label}</span>
                </div>
                <span className={`st-pill ${dep.ok ? "ok" : "missing"}`}>
                  {dep.ok ? (isEn ? "Ready" : "Sẵn sàng") : (isEn ? "Missing" : "Thiếu")}
                </span>
              </div>
              <div className="st-dep-foot">
                <span className="st-dep-ver" title={dep.path || dep.version}>
                  {dep.ok ? (dep.version || "OK") : (dep.required ? (isEn ? "Required" : "Bắt buộc") : (isEn ? "Optional" : "Tùy chọn"))}
                </span>
                {!dep.ok && dep.canAutoInstall && (
                  <button type="button" className="st-btn sm" onClick={() => void installDep(dep.id)} disabled={installingDepId !== null}>
                    <Icon name="download" size={12} />
                    <span>{installingDepId === dep.id ? (isEn ? "Installing..." : "Đang cài...") : (isEn ? "Install" : "Cài đặt")}</span>
                  </button>
                )}
                {!dep.ok && !dep.canAutoInstall && (
                  <a className="st-link" href={dep.downloadUrl} target="_blank" rel="noreferrer">
                    {isEn ? "Download" : "Tải về"}
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
        )}
      </section>
    )}

    {activeTab === "agents" && (
    <div className="settings-grid">
      <section className="settings-card settings-card-wide panel-card" id="agent-cli-connection">
        <div className="section-kicker">CODE AGENT &amp; DESKTOP APP</div>
        <h2>{isEn ? "Connect Codex, Claude (Code & Desktop) and Antigravity" : "Kết nối Codex, Claude (Code & Desktop) và Antigravity"}</h2>
        {!agentAccessLoading && agentAccessStatus && !agentAccessStatus.encryptionReady && <div className="seedance-settings-alert">{isEn ? "Missing server encryption key (STORYAI_CREDENTIALS_ENCRYPTION_KEY, at least 32 chars)." : "Máy chủ chưa cấu hình khóa mã hóa token. Cần STORYAI_CREDENTIALS_ENCRYPTION_KEY hoặc SEEDANCE_CREDENTIALS_ENCRYPTION_KEY dài ít nhất 32 ký tự."}</div>}
        <div className="agent-access-actions">
          <button className="primary-button compact" type="button" onClick={() => void createAgentToken()} disabled={agentAccessLoading || agentAccessBusy || !agentAccessStatus?.encryptionReady}>
            {agentAccessBusy ? (isEn ? "Working…" : "Đang xử lý…") : agentAccessStatus?.configured ? (isEn ? "Regenerate token" : "Tạo lại token kết nối") : (isEn ? "Create MCP token" : "Tạo token MCP")}
          </button>
          <button className="secondary-button compact" type="button" onClick={() => void refreshAgentAccess()} disabled={agentAccessLoading || agentAccessBusy}>{isEn ? "Refresh" : "Tải lại trạng thái"}</button>
          {agentAccessStatus?.configured && <button className="secondary-button compact" type="button" onClick={() => void revokeAgentToken()} disabled={agentAccessBusy}>{isEn ? "Revoke token" : "Thu hồi token"}</button>}
        </div>
        {agentAccessStatus?.configured && <div className="seedance-key-status" aria-live="polite"><Icon name="check" size={15} /><span>{agentAccessStatus.autoInstallReady ? (isEn ? "MCP token saved securely" : "Token MCP đã lưu an toàn") : (isEn ? "Regenerate legacy token to enable auto-install" : "Token cũ cần tạo lại để tự cài cấu hình")}</span></div>}
        {generatedAgentToken && <div className="agent-token-reveal">
          <label htmlFor="storyai-agent-token">{isEn ? "New token · shown once in this session" : "Token vừa tạo · chỉ hiển thị trong phiên này"}</label>
          <div><input id="storyai-agent-token" value={generatedAgentToken} readOnly /><button type="button" className="secondary-button compact" onClick={() => void copyAgentToken()}>{agentTokenCopied ? (isEn ? "Copied" : "Đã sao chép") : (isEn ? "Copy token" : "Sao chép token")}</button></div>
          <small>{isEn ? "Encrypted on server. Auto-install below uses this token." : "Token được lưu mã hóa trên máy chủ. Cấu hình tự động bên dưới sẽ dùng token này."}</small>
        </div>}
        <div className="agent-connect-grid">
          {codingAgents.map((agent) => {
            const status = agentConfigStatuses[agent.id];
            const needsFix = ["INVALID_JSON", "INVALID_TOML"].includes(status?.error || "");
            const cliEntry = agent.cliId ? codingAgentCliStatuses.find((item) => item.id === agent.cliId) : undefined;
            const mcpTargetAvailable = Boolean(
              agentMcpTargets[agent.id]
              || cliEntry?.available
              || cliEntry?.mcpTargetAvailable
              || status?.installed
              || needsFix,
            );
            const cliMissing = !agentAccessLoading && codingAgentCliStatuses.length > 0 && !mcpTargetAvailable;
            const agyInstallCmd = agentAccessStatus?.platform === "win32"
              ? "irm https://antigravity.google/cli/install.ps1 | iex"
              : "curl -fsSL https://antigravity.google/cli/install.sh | bash";
            const isAppOnly = !agent.cliId;
            const statusLabel = agentAccessLoading
              ? (isEn ? "Checking" : "Đang kiểm tra")
              : needsFix
                ? (isEn ? "Needs fix" : "Cần sửa cấu hình")
                : cliMissing
                  ? (isAppOnly ? (isEn ? "App missing" : "Chưa cài app") : agent.supportsApp ? (isEn ? "App/CLI missing" : "Chưa cài app/CLI") : (isEn ? "CLI missing" : "CLI chưa cài"))
                  : status?.needsUpdate
                    ? (isEn ? "Update needed" : "Cần cập nhật")
                    : status?.installed
                      ? (isEn ? "Installed" : "Đã cài")
                      : (isEn ? "Not connected" : "Chưa kết nối");
            const statusClass = needsFix || (!cliMissing && status?.needsUpdate) ? "needs-fix" : status?.installed && !cliMissing ? "connected" : "disconnected";
            const description = status?.error === "CONFIG_ACCESS_FAILED"
              ? (isEn ? "Cannot read config file. Check file permissions." : "Không đọc được file cấu hình. Kiểm tra quyền truy cập của tài khoản chạy StoryAI.")
              : needsFix
                ? (isEn ? "Config file is invalid. Click below to back up and repair." : "File cấu hình bị lỗi. Nhấn bên dưới để sao lưu và tạo lại cấu hình.")
                : cliMissing
                  ? (isAppOnly
                    ? (isEn ? `Install ${agent.label} on this machine, then refresh.` : `Cài ứng dụng ${agent.label} trên máy chạy StoryAI rồi tải lại trạng thái.`)
                    : agent.supportsApp
                      ? (isEn ? `Install ${agent.label} on this machine, then refresh.` : `Cài ứng dụng hoặc CLI ${agent.label} trên máy chạy StoryAI rồi tải lại trạng thái.`)
                      : (isEn ? "Install this CLI on this machine, then refresh." : "Cài CLI này trên máy chạy StoryAI rồi tải lại trạng thái."))
                  : status?.needsUpdate
                    ? (isEn ? "MCP config or token needs an update." : "Cấu hình MCP cũ hoặc token kết nối cần được cập nhật.")
                    : status?.installed
                      ? (isEn ? `StoryAI MCP configured in ${agent.label}.` : `Đã tìm thấy cấu hình StoryAI MCP trong ${agent.label}.`)
                      : (isEn ? `Install StoryAI MCP into ${agent.label}.` : `Cài StoryAI MCP vào ${agent.label} để truy cập dự án và công cụ StoryAI.`);
            const buttonLabel = needsFix
              ? (isEn ? "Backup & repair" : "Sao lưu và sửa cấu hình")
              : cliMissing
                ? (isAppOnly ? (isEn ? `Install ${agent.label.replace(" (App)", "")} first` : `Cài ${agent.label.replace(" (App)", "")} trước`) : agent.supportsApp ? (isEn ? `Install ${agent.label.replace(" (App & CLI)", "")} first` : `Cài ${agent.label.replace(" (App & CLI)", "")} trước`) : (isEn ? "Install CLI first" : "Cài CLI trước"))
                : !agentAccessStatus?.configured
                  ? (isEn ? "Create token & connect" : "Tạo token & kết nối")
                  : status?.installed && !status?.needsUpdate
                    ? (isEn ? "Update config" : "Cập nhật cấu hình")
                    : status?.needsUpdate
                      ? (isEn ? "Reconnect" : "Kết nối lại")
                      : (isEn ? "Connect" : "Kết nối");
            return <article className="agent-connect-card" key={agent.id}>
              <div className="agent-connect-card-heading"><strong>{agent.label}</strong><span className={statusClass}>{statusLabel}</span></div>
              <small>{description}</small>
              {agent.id === "antigravity" && !agentAccessLoading && codingAgentCliStatuses.length > 0 && !cliEntry?.available && (
                <>
                  <small>{isEn ? "agy CLI not installed (needed for background runs):" : "Chưa cài agy CLI (cần nếu chọn Antigravity làm CLI chạy ngầm):"} <code>{agyInstallCmd}</code></small>
                  <button className="secondary-button compact" type="button" onClick={() => void installAgentCli("antigravity")} disabled={Boolean(installingCliAgent) || agentAccessBusy}>
                    {installingCliAgent === "antigravity" ? (isEn ? "Installing agy CLI…" : "Đang cài agy CLI…") : (isEn ? "Auto-install agy CLI" : "Cài tự động agy CLI")}
                  </button>
                </>
              )}
              <div className="agent-connect-card-footer">
                <code className="agent-config-path" title={status?.configPath || agent.configName}>{status?.configPath || agent.configName}</code>
                <button className={status?.installed && !status?.needsUpdate ? "secondary-button compact" : "primary-button compact"} type="button"
                  onClick={() => void installAgent(agent.id)} disabled={!agentAccessStatus?.encryptionReady || agentAccessLoading || agentAccessBusy || status?.error === "CONFIG_ACCESS_FAILED" || (!needsFix && cliMissing)}>
                  {buttonLabel}
                </button>
              </div>
            </article>;
          })}
        </div>
        <details className="agent-ugc-preference">
          <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
            {isEn ? "Tools / Connectors / Local MCP (manual config)" : "Tools / Connectors / Local MCP (cấu hình thủ công cho ứng dụng khác)"}
          </summary>
          <div style={{ display: "grid", gap: 4, fontSize: 12 }}>
            <div><strong>Server ID / Name:</strong> <code>storyai</code> / <code>StoryAI</code></div>
            <div><strong>Command:</strong> <code>{agentAccessStatus?.nodePath || "node"}</code></div>
            <div><strong>Args:</strong> <code>{JSON.stringify([agentAccessStatus?.commandPath || "scripts/storyai-mcp.mjs"])}</code></div>
            <div><strong>Env:</strong> <code>STORYAI_URL={agentAccessStatus?.baseUrl || "http://127.0.0.1:3012"}</code>, <code>STORYAI_MCP_TOKEN={generatedAgentToken || "<STORYAI_MCP_TOKEN>"}</code></div>
          </div>
          <pre style={{ margin: 0, padding: 12, borderRadius: 8, background: "#0f172a", color: "#e2e8f0", fontSize: 11, overflowX: "auto", lineHeight: 1.45 }}>{localMcpConfigJson}</pre>
          <div>
            <button type="button" className="secondary-button compact" onClick={() => void copyLocalMcpConfig()}>
              {localMcpConfigCopied ? (isEn ? "Copied JSON" : "Đã sao chép JSON") : (isEn ? "Copy Local MCP JSON" : "Sao chép cấu hình Local MCP (JSON)")}
            </button>
          </div>
        </details>
        <form className="agent-ugc-preference" onSubmit={(event) => void saveCodingAgentPreference(event)}>
          <div className="agent-ugc-preference-heading">
            <div><strong>{isEn ? "Default Code Agent CLI" : "Code Agent CLI mặc định"}</strong></div>
            {codingAgentPreference && <span>{isEn ? "Saved" : "Đã lưu"}</span>}
          </div>
          <div className="agent-ugc-preference-fields">
            <label className="form-field"><span>{isEn ? "Scripting CLI" : "CLI soạn kịch bản"}</span>
              <select value={selectedCodingAgent} onChange={(event) => {
                setSelectedCodingAgent(event.target.value as CodingAgentId);
                setSelectedCodingModel("");
                setSelectedCodingQuality("auto");
                setSelectedCodingSpeed("standard");
                setSelectedCodingSessionId("");
                setCustomCodingModel(false);
                setCustomCodingSessionId(false);
              }} disabled={agentAccessLoading || !codingAgentCliStatuses.some((agent) => agent.available)}>
                <option value="" disabled>{agentAccessLoading ? (isEn ? "Checking CLI…" : "Đang kiểm tra CLI…") : (isEn ? "No CLI found" : "Chưa tìm thấy CLI")}</option>
                {codingAgentCliStatuses.map((agent) => <option key={agent.id} value={agent.id} disabled={!agent.available}>{agent.label}{agent.available ? "" : (isEn ? " · not installed" : " · chưa cài")}</option>)}
              </select>
            </label>
            <label className="form-field"><span>{isEn ? "Content model" : "Model viết nội dung"}</span>
              <select value={codingModelSelectValue} onChange={(event) => {
                if (event.target.value === "__custom") { setSelectedCodingModel(""); setCustomCodingModel(true); }
                else {
                  setSelectedCodingModel(event.target.value);
                  setSelectedCodingQuality(selectedCliModels.find((model) => model.id === event.target.value)?.defaultReasoningEffort || "auto");
                  setSelectedCodingSpeed("standard");
                  setCustomCodingModel(false);
                }
              }} disabled={!selectedCliAgent?.available}>
                <option value="">{isEn ? "CLI default model" : "Model mặc định của CLI"}</option>
                {selectedCliModels.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                <option value="__custom">{isEn ? "Enter custom model ID…" : "Nhập model ID khác…"}</option>
              </select>
              {codingModelSelectValue === "__custom" && <input aria-label="Model ID Code Agent" value={selectedCodingModel} onChange={(event) => setSelectedCodingModel(event.target.value)} maxLength={120} placeholder={isEn ? "Supported model ID" : "Model ID được CLI hỗ trợ"} />}
            </label>
          </div>
          <div className="agent-ugc-preference-fields">
            <label className="form-field"><span>{isEn ? "Reasoning quality" : "Chất lượng soạn nội dung"}</span>
              <select value={codingQualityValue} onChange={(event) => setSelectedCodingQuality(event.target.value as CodingAgentPreference["quality"])} disabled={!codingEffortLevels.length}>
                <option value="auto">{isEn ? "Auto (model default)" : "Tự động theo model"}</option>
                {codingEffortLevels.map((effort) => <option key={effort} value={effort}>{(isEn
                  ? { low: "Fast", medium: "Balanced", high: "High quality", xhigh: "Very high", max: "Max", ultra: "Ultra" }
                  : { low: "Nhanh", medium: "Cân bằng", high: "Chất lượng cao", xhigh: "Rất cao", max: "Tối đa", ultra: "Ultra · mức cao nhất" }
                )[effort]} · {effort}</option>)}
              </select>
            </label>
            <label className="form-field"><span>{isEn ? "Agent speed" : "Tốc độ Code Agent"}</span>
              <select value={codingSpeedAvailable ? selectedCodingSpeed : "standard"} onChange={(event) => setSelectedCodingSpeed(event.target.value as CodingAgentPreference["speed"])} disabled={!codingSpeedAvailable}>
                <option value="standard">{isEn ? "Standard" : "Tiêu chuẩn"}</option>
                {codingSpeedAvailable && <option value="fast">Fast</option>}
              </select>
            </label>
          </div>
          <label className="form-field">
            <span>{isEn ? "Continue previous session (optional)" : "Tiếp tục hội thoại trước đó (tùy chọn)"}</span>
            <select
              value={codingSessionSelectValue}
              onChange={(event) => {
                if (event.target.value === "__custom") {
                  setSelectedCodingSessionId("");
                  setCustomCodingSessionId(true);
                } else {
                  setSelectedCodingSessionId(event.target.value);
                  setCustomCodingSessionId(false);
                }
              }}
              disabled={!selectedCliAgent?.available}
            >
              <option value="">{isEn ? "New session each run (default)" : "Tạo hội thoại mới mỗi lần chạy (mặc định)"}</option>
              {codingAgentSessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}{session.updatedAt ? ` · ${session.updatedAt.slice(0, 16).replace("T", " ")}` : ""}
                </option>
              ))}
              <option value="__custom">{isEn ? "Enter custom session ID…" : "Nhập ID hội thoại khác…"}</option>
            </select>
            {codingSessionSelectValue === "__custom" && (
              <input
                aria-label="Session ID"
                value={selectedCodingSessionId}
                onChange={(event) => setSelectedCodingSessionId(event.target.value)}
                maxLength={120}
                placeholder={isEn ? "Paste session / conversation ID (UUID)" : "Dán session / conversation ID (UUID)"}
              />
            )}
            <small>
              {codingAgentSessionsLoading ? (isEn ? "Loading sessions…" : "Đang tải danh sách hội thoại…") : null}
              <button
                type="button"
                className="secondary-button compact"
                style={codingAgentSessionsLoading ? { marginLeft: 6 } : undefined}
                onClick={() => selectedCodingAgent && void refreshCodingAgentSessions(selectedCodingAgent)}
                disabled={!selectedCodingAgent || codingAgentSessionsLoading}
              >
                {codingAgentSessionsLoading ? (isEn ? "Loading…" : "Đang tải…") : (isEn ? "Reload sessions" : "Tải lại hội thoại")}
              </button>
            </small>
          </label>
          <div className="agent-ugc-preference-footer">
            {codingPreferenceNotice && <div className={`seedance-account-notice ${codingPreferenceNotice.tone}`} role="status">{codingPreferenceNotice.text}</div>}
            <button type="submit" className="primary-button compact" disabled={
              !selectedCliAgent?.available
              || codingPreferenceBusy
              || Boolean(codingModelSelectValue === "__custom" && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/u.test(selectedCodingModel.trim()))
              || Boolean(codingSessionSelectValue === "__custom" && !/^[A-Za-z0-9._:-]{1,120}$/u.test(selectedCodingSessionId.trim()))
            }>{codingPreferenceBusy ? (isEn ? "Saving…" : "Đang lưu…") : (isEn ? "Save Code Agent" : "Lưu cấu hình Code Agent")}</button>
          </div>
        </form>
        {agentAccessLoading && <p role="status">{isEn ? "Reading token & CLI status…" : "Đang đọc trạng thái token và cấu hình CLI…"}</p>}
        {agentAccessNotice && <div className={`seedance-account-notice ${agentAccessNotice.tone}`} role="status">{agentAccessNotice.text}</div>}
      </section>
    </div>
    )}

    {activeTab === "keys" && (
      <div className="st-key-grid">
        <article className="st-key-card" id="maivideo-api-keys">
          <div className="st-key-top">
            <span className="st-key-title">MaiVideo (Image / Video / Voice)</span>
            <span className={`st-pill ${maiVideoKeyStatus?.configured ? "ok" : "missing"}`}>
              {maiVideoKeysLoading ? "..." : maiVideoKeyStatus?.configured ? `••••${maiVideoKeyStatus.lastFour || ""}` : (isEn ? "Unset" : "Chưa lưu")}
            </span>
          </div>
          {!maiVideoKeysLoading && maiVideoKeyStatus && !maiVideoKeyStatus.encryptionReady && <div className="seedance-settings-alert">Chưa cấu hình STORYAI_CREDENTIALS_ENCRYPTION_KEY</div>}
          <form className="st-key-row" onSubmit={(event) => void saveMaiVideoApiKey(event)}>
            <input id="maivideo-api-key" name="maivideo-api-key" type="password" value={maiVideoKeyInput} onChange={(event) => setMaiVideoKeyInput(event.target.value)} autoComplete="off" spellCheck={false} maxLength={1_000} placeholder="MaiVideo API key" />
            <button className="st-btn" type="submit" disabled={!maiVideoKeyStatus?.encryptionReady || maiVideoKeysLoading || maiVideoKeysBusy || !maiVideoKeyInput.trim()}>{maiVideoKeysBusy ? "..." : (isEn ? "Save" : "Lưu")}</button>
          </form>
          {maiVideoKeyNotice && <div className={`seedance-account-notice ${maiVideoKeyNotice.tone}`} role="status">{maiVideoKeyNotice.text}</div>}
        </article>

        <article className="st-key-card" id="novai-api-keys">
          <div className="st-key-top">
            <span className="st-key-title">Nov AI · Omni 1.2 <a className="st-link" href="https://nov.ai.vn/api-docs" target="_blank" rel="noreferrer">{isEn ? "Get key" : "Lấy key"}</a></span>
            <span className={`st-pill ${novAiKeyStatus?.configured ? "ok" : "missing"}`}>
              {novAiKeysLoading ? "..." : novAiKeyStatus?.configured ? `••••${novAiKeyStatus.lastFour || ""}` : (isEn ? "Unset" : "Chưa lưu")}
            </span>
          </div>
          <form className="st-key-row" onSubmit={(event) => void saveNovAiApiKey(event)}>
            <input id="novai-api-key" name="novai-api-key" type="password" value={novAiKeyInput} onChange={(event) => setNovAiKeyInput(event.target.value)} autoComplete="off" spellCheck={false} maxLength={1_000} placeholder="cmsnt_..." />
            <button className="st-btn" type="submit" disabled={!novAiKeyStatus?.encryptionReady || novAiKeysLoading || novAiKeysBusy || !novAiKeyInput.trim()}>{novAiKeysBusy ? "..." : (isEn ? "Save" : "Lưu")}</button>
          </form>
          {novAiKeyNotice && <div className={`seedance-account-notice ${novAiKeyNotice.tone}`} role="status">{novAiKeyNotice.text}</div>}
        </article>

        <article className="st-key-card" id="novai-grok-pass-api-keys">
          <div className="st-key-top">
            <span className="st-key-title">Grok 1.5 Pass <a className="st-link" href="https://nov.ai.vn/grok-vo-han" target="_blank" rel="noreferrer">{isEn ? "Get key" : "Lấy key"}</a></span>
            <span className={`st-pill ${novAiGrokPassKeyStatus?.configured ? "ok" : "missing"}`}>
              {novAiGrokPassKeysLoading ? "..." : novAiGrokPassKeyStatus?.configured ? `••••${novAiGrokPassKeyStatus.lastFour || ""}` : (isEn ? "Unset" : "Chưa lưu")}
            </span>
          </div>
          <form className="st-key-row" onSubmit={(event) => void saveNovAiGrokPassApiKey(event)}>
            <input id="novai-grok-pass-api-key" name="novai-grok-pass-api-key" type="password" value={novAiGrokPassKeyInput} onChange={(event) => setNovAiGrokPassKeyInput(event.target.value)} autoComplete="off" spellCheck={false} maxLength={1_000} placeholder="nov_..." />
            <button className="st-btn" type="submit" disabled={!novAiGrokPassKeyStatus?.encryptionReady || novAiGrokPassKeysLoading || novAiGrokPassKeysBusy || !novAiGrokPassKeyInput.trim()}>{novAiGrokPassKeysBusy ? "..." : (isEn ? "Save" : "Lưu")}</button>
          </form>
          {novAiGrokPassKeyNotice && <div className={`seedance-account-notice ${novAiGrokPassKeyNotice.tone}`} role="status">{novAiGrokPassKeyNotice.text}</div>}
        </article>

        <article className="st-key-card" id="seedvis-api-keys">
          <div className="st-key-top">
            <span className="st-key-title">Seedvis · Omni 1.2 <a className="st-link" href="https://seedvis.com/api-docs" target="_blank" rel="noreferrer">{isEn ? "Get key" : "Lấy key"}</a></span>
            <span className={`st-pill ${seedvisKeyStatus?.configured ? "ok" : "missing"}`}>
              {seedvisKeysLoading ? "..." : seedvisKeyStatus?.configured ? `••••${seedvisKeyStatus.lastFour || ""}` : (isEn ? "Unset" : "Chưa lưu")}
            </span>
          </div>
          <form className="st-key-row" onSubmit={(event) => void saveSeedvisApiKey(event)}>
            <input id="seedvis-api-key" name="seedvis-api-key" type="password" value={seedvisKeyInput} onChange={(event) => setSeedvisKeyInput(event.target.value)} autoComplete="off" spellCheck={false} maxLength={1_000} placeholder="Seedvis API key" />
            <button className="st-btn" type="submit" disabled={!seedvisKeyStatus?.encryptionReady || seedvisKeysLoading || seedvisKeysBusy || !seedvisKeyInput.trim()}>{seedvisKeysBusy ? "..." : (isEn ? "Save" : "Lưu")}</button>
          </form>
          {seedvisKeyNotice && <div className={`seedance-account-notice ${seedvisKeyNotice.tone}`} role="status">{seedvisKeyNotice.text}</div>}
        </article>

        <article className="st-key-card" id="seedance-login">
          <div className="st-key-top">
            <span className="st-key-title">Seedance (Flow / Muse) <a className="st-link" href="https://seedance.maivideo.top" target="_blank" rel="noreferrer">{isEn ? "Get key" : "Lấy key"}</a></span>
            <span className={`st-pill ${activeAccount ? "ok" : "missing"}`}>
              {loading ? "..." : activeAccount ? `••••${activeAccount.lastFour || ""}` : (isEn ? "Unset" : "Chưa lưu")}
            </span>
          </div>
          <form className="st-key-row" onSubmit={(event) => void saveApiKey(event)}>
            <input name="seedanceApiKey" type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" spellCheck={false} maxLength={1_000} placeholder="Seedance API key" required />
            <button className="st-btn" type="submit" disabled={busy || loading || !encryptionReady || !apiKey.trim()}>{busy ? "..." : (isEn ? "Save" : "Lưu")}</button>
          </form>
          {notice && <div className={`seedance-account-notice ${notice.tone}`} role="status">{notice.text}</div>}
        </article>
      </div>
    )}
  </>;
}
