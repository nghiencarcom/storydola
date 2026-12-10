"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import ThenAndNowTab from "./then-and-now-tab";
import {
  ArrowLeft,
  Check,
  Copy,
  Film,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "./then-and-now-icons";
import {
  createThenAndNowProject,
  deleteThenAndNowProjects,
  duplicateThenAndNowProject,
  formatRelativeProjectTime,
  loadThenAndNowProjects,
  renameThenAndNowProject,
  updateThenAndNowProjectSummary,
  type ThenAndNowProjectRecord,
  type ThenAndNowProjectSummary,
  type ThenAndNowProjectWorkflowId,
} from "../lib/then-and-now-projects";
import "./then-and-now-projects.css";

type SortMode = "updated" | "created" | "name";

export type ThenAndNowWorkspaceProps = {
  API_BASE?: string;
  workflowId: ThenAndNowProjectWorkflowId;
  referenceCount: 1 | 2;
};

function sanitizeUserScope(rawUserId: unknown): string {
  const cleaned = String(rawUserId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return cleaned || "guest";
}

function projectStatusBadge(summary: ThenAndNowProjectSummary): { label: string; tone: string } {
  if (summary.activeJobCount > 0) {
    return { label: `Đang chạy (${summary.activeJobCount})`, tone: "running" };
  }
  if (summary.readyVideoCount > 0) {
    return { label: "Hoàn thành", tone: "ready" };
  }
  if (summary.sourceCount > 0 || summary.readyImageCount > 0) {
    return { label: "Đang làm", tone: "working" };
  }
  return { label: "Mới", tone: "idle" };
}

/** Manages a list of isolated projects for a Then And Now workflow in the browser. */
export default function ThenAndNowWorkspace({
  API_BASE = "/api/maivideo/then-and-now",
  workflowId,
  referenceCount,
}: ThenAndNowWorkspaceProps) {
  const workflowLabel = workflowId === "then-and-now-2" ? "Then And Now 2" : "Then And Now";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlProjectId = (searchParams.get("project") || "").trim();

  const [userScope, setUserScope] = useState("");
  const [projects, setProjects] = useState<ThenAndNowProjectRecord[]>([]);
  const [ready, setReady] = useState(false);

  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("updated");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [createPanelOpen, setCreatePanelOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [copyFromId, setCopyFromId] = useState("");
  const [quickCreateModalOpen, setQuickCreateModalOpen] = useState(false);

  const [renamingId, setRenamingId] = useState("");
  const [renameDraft, setRenameDraft] = useState("");
  const [headerRenamingProjectId, setHeaderRenamingProjectId] = useState("");
  const [headerRenameDraft, setHeaderRenameDraft] = useState("");

  const [deleteTargets, setDeleteTargets] = useState<ThenAndNowProjectRecord[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);

  const refreshProjects = useCallback((scope: string) => {
    setProjects(loadThenAndNowProjects(workflowId, scope));
  }, [workflowId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      let resolvedScope = "guest";
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        const payload = (await response.json().catch(() => ({}))) as { user?: { id?: string } };
        if (payload?.user?.id) {
          resolvedScope = sanitizeUserScope(payload.user.id);
        }
      } catch {
        // Keep guest scope if session lookup is unavailable.
      }
      if (!active) return;
      const loaded = loadThenAndNowProjects(workflowId, resolvedScope);
      setUserScope(resolvedScope);
      setProjects(loaded);
      setReady(true);
    })();
    return () => { active = false; };
  }, [workflowId]);

  useEffect(() => {
    if (!ready || !userScope) return undefined;
    const handleStorage = () => {
      refreshProjects(userScope);
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, [ready, userScope, refreshProjects]);

  const navigateToProject = useCallback((projectId: string | null) => {
    if (!userScope) return;
    const latest = loadThenAndNowProjects(workflowId, userScope);
    setProjects(latest);
    const targetId = projectId && latest.some((item) => item.id === projectId) ? projectId : "";
    const params = new URLSearchParams(searchParams.toString());
    if (targetId) params.set("project", targetId);
    else params.delete("project");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
    setHeaderRenamingProjectId("");
    setRenamingId("");
    setError("");
    setNotice("");
  }, [userScope, workflowId, pathname, router, searchParams]);

  const activeProject = useMemo(
    () => (urlProjectId ? projects.find((project) => project.id === urlProjectId) || null : null),
    [projects, urlProjectId],
  );

  const filteredProjects = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const matched = normalizedQuery
      ? projects.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
      : [...projects];
    matched.sort((left, right) => {
      if (sortMode === "name") return left.name.localeCompare(right.name, "vi");
      if (sortMode === "created") return right.createdAt.localeCompare(left.createdAt);
      return right.updatedAt.localeCompare(left.updatedAt);
    });
    return matched;
  }, [projects, query, sortMode]);

  const selectedVisibleProjects = useMemo(
    () => filteredProjects.filter((project) => selectedIds.has(project.id)),
    [filteredProjects, selectedIds],
  );

  const allVisibleSelected = filteredProjects.length > 0 && selectedVisibleProjects.length === filteredProjects.length;
  const someVisibleSelected = selectedVisibleProjects.length > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  useEffect(() => {
    if (!deleteTargets.length && !quickCreateModalOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (deleteTargets.length && !deleting) setDeleteTargets([]);
      else if (quickCreateModalOpen) setQuickCreateModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deleteTargets.length, deleting, quickCreateModalOpen]);

  const handleSnapshotSaved = useCallback((projectId: string, summary: ThenAndNowProjectSummary) => {
    if (!userScope) return;
    const updated = updateThenAndNowProjectSummary(workflowId, userScope, projectId, summary);
    setProjects(updated);
  }, [userScope, workflowId]);

  const handleCreateSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!userScope) return;
    const { project, projects: updated } = createThenAndNowProject({
      workflowId,
      userScope,
      name: createName,
      copySettingsFromProjectId: copyFromId || undefined,
    });
    setProjects(updated);
    setCreateName("");
    setCopyFromId("");
    setCreatePanelOpen(false);
    setQuickCreateModalOpen(false);
    setError("");
    setNotice("");
    setHeaderRenamingProjectId("");
    const params = new URLSearchParams(searchParams.toString());
    params.set("project", project.id);
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  const handleDuplicate = (sourceProject: ThenAndNowProjectRecord) => {
    if (!userScope) return;
    const { project, projects: updated } = duplicateThenAndNowProject(workflowId, userScope, sourceProject.id);
    if (!project) return;
    setProjects(updated);
    setError("");
    setNotice(`Đã nhân bản "${sourceProject.name}" thành "${project.name}" (chỉ giữ prompt và model, không nhân bản ảnh).`);
  };

  const handleRenameSubmit = (event: React.FormEvent, projectId: string, draft: string, fromHeader = false) => {
    event.preventDefault();
    if (!userScope) return;
    const nextProjects = renameThenAndNowProject(workflowId, userScope, projectId, draft);
    setProjects(nextProjects);
    setError("");
    setNotice("Đã cập nhật tên project.");
    if (fromHeader) setHeaderRenamingProjectId("");
    else setRenamingId("");
  };

  const toggleSelect = (projectId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((current) => {
        const next = new Set(current);
        filteredProjects.forEach((project) => next.delete(project.id));
        return next;
      });
      return;
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      filteredProjects.forEach((project) => next.add(project.id));
      return next;
    });
  };

  const confirmDelete = async () => {
    if (!userScope || !deleteTargets.length || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const targetIds = deleteTargets.map((item) => item.id);
      const result = await deleteThenAndNowProjects(workflowId, userScope, targetIds);
      setProjects(result.projects);
      setSelectedIds((current) => {
        const next = new Set(current);
        result.deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (result.deletedIds.includes(activeProject?.id || "")) {
        navigateToProject(null);
      }
      setDeleteTargets([]);
      setNotice(`Đã xoá ${result.deletedIds.length} project khỏi danh sách.`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Không xoá được project.");
    } finally {
      setDeleting(false);
    }
  };

  if (!ready) {
    return (
      <div className="tan-projects-shell">
        <div className="tan-projects-card tan-projects-empty">
          <p>Đang tải danh sách project {workflowLabel}…</p>
        </div>
      </div>
    );
  }

  if (activeProject) {
    const projectHeaderSlot = (
      <>
        <div className="tan-project-bar">
          <div className="tan-project-bar-left">
            <button
              type="button"
              onClick={() => navigateToProject(null)}
              className="tan-projects-btn-secondary"
            >
              <ArrowLeft size={15} />
              Danh sách project
            </button>

            {headerRenamingProjectId === activeProject.id ? (
              <form
                className="tan-projects-rename-form"
                onSubmit={(event) => handleRenameSubmit(event, activeProject.id, headerRenameDraft, true)}
              >
                <input
                  type="text"
                  value={headerRenameDraft}
                  onChange={(event) => setHeaderRenameDraft(event.target.value)}
                  maxLength={120}
                  autoFocus
                  aria-label="Tên project mới"
                  className="tan-projects-input"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setHeaderRenamingProjectId("");
                  }}
                />
                <button type="submit" className="tan-projects-icon-btn" title="Lưu tên" aria-label="Lưu tên project">
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  className="tan-projects-icon-btn"
                  title="Huỷ"
                  aria-label="Huỷ đổi tên"
                  onClick={() => setHeaderRenamingProjectId("")}
                >
                  <X size={14} />
                </button>
              </form>
            ) : (
              <div className="tan-project-bar-title-group">
                <FolderOpen size={16} color="#2563eb" />
                <span className="tan-project-bar-name" title={activeProject.name}>{activeProject.name}</span>
                <button
                  type="button"
                  className="tan-projects-icon-btn"
                  title="Đổi tên project"
                  aria-label="Đổi tên project"
                  onClick={() => {
                    setHeaderRenameDraft(activeProject.name);
                    setHeaderRenamingProjectId(activeProject.id);
                  }}
                >
                  <Pencil size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="tan-project-bar-right">
            <select
              aria-label="Chuyển nhanh project"
              value={activeProject.id}
              onChange={(event) => navigateToProject(event.target.value)}
              className="tan-project-switcher"
            >
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="tan-projects-btn-primary"
              onClick={() => {
                setCreateName("");
                setCopyFromId(activeProject.id);
                setQuickCreateModalOpen(true);
              }}
            >
              <Plus size={14} />
              Project mới
            </button>
          </div>
        </div>

        {quickCreateModalOpen ? (
          <div className="tan-projects-modal-backdrop" onClick={() => setQuickCreateModalOpen(false)}>
            <section
              className="tan-projects-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="tan-quick-create-title"
              onClick={(event) => event.stopPropagation()}
            >
              <h2 id="tan-quick-create-title">Tạo project {workflowLabel} mới</h2>
              <p>Mỗi project có kho ảnh nguồn, prompt và video riêng trên trình duyệt để chuyển qua lại nhanh mà không lẫn file.</p>
              <form onSubmit={handleCreateSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <label className="tan-projects-field">
                  <span>Tên project</span>
                  <input
                    type="text"
                    value={createName}
                    onChange={(event) => setCreateName(event.target.value)}
                    placeholder={`Ví dụ: ${workflowLabel} #${projects.length + 1}`}
                    maxLength={120}
                    autoFocus
                    className="tan-projects-input"
                  />
                </label>
                <label className="tan-projects-field">
                  <span>Khởi tạo từ</span>
                  <select
                    value={copyFromId}
                    onChange={(event) => setCopyFromId(event.target.value)}
                    className="tan-projects-select"
                  >
                    <option value="">Trống (cài đặt mặc định)</option>
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>
                        Kế thừa prompt &amp; model từ: {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="tan-projects-modal-actions">
                  <button type="button" className="tan-projects-btn-secondary" onClick={() => setQuickCreateModalOpen(false)}>
                    Huỷ
                  </button>
                  <button type="submit" className="tan-projects-btn-primary">
                    <Plus size={14} />
                    Tạo &amp; Mở
                  </button>
                </div>
              </form>
            </section>
          </div>
        ) : null}
      </>
    );

    return (
      <ThenAndNowTab
        key={activeProject.id}
        API_BASE={API_BASE}
        activeTab={workflowId}
        referenceCount={referenceCount}
        workflowId={workflowId}
        storageKeyOverride={activeProject.storageKey}
        databaseNameOverride={activeProject.databaseName}
        userScopeOverride={userScope}
        projectTitle={activeProject.name}
        projectHeaderSlot={projectHeaderSlot}
        onSnapshotSaved={(summary) => handleSnapshotSaved(activeProject.id, summary)}
      />
    );
  }

  return (
    <div className="tan-projects-shell">
      <section className="tan-projects-hero">
        <div className="tan-projects-hero-copy">
          <div className="tan-projects-eyebrow">
            <Film size={16} />
            <span>Mai Video · Danh sách Project</span>
          </div>
          <h1>{workflowLabel}</h1>
          <p>
            Quản lý nhiều project {workflowLabel} theo dạng danh sách trên localhost. Chọn file ảnh trực tiếp tại máy, không upload trùng lên ổ đĩa dự án.
          </p>
        </div>

        <div className="tan-projects-hero-actions">
          <div className="tan-projects-count-pill">
            <Folder size={15} color="#2563eb" />
            <span>{projects.length} project</span>
          </div>
          <button
            type="button"
            className="tan-projects-btn-primary"
            onClick={() => {
              setCreateName("");
              setCopyFromId("");
              setCreatePanelOpen((open) => !open);
            }}
          >
            <Plus size={15} />
            Tạo project mới
          </button>
        </div>
      </section>

      {error ? (
        <div className="tan-projects-banner error" role="alert">{error}</div>
      ) : notice ? (
        <div className="tan-projects-banner notice" role="status">{notice}</div>
      ) : null}

      {createPanelOpen ? (
        <section className="tan-projects-card tan-projects-create-panel" aria-label="Tạo project mới">
          <h2 className="tan-projects-create-title">Tạo project {workflowLabel} mới</h2>
          <form className="tan-projects-create-grid" onSubmit={handleCreateSubmit}>
            <label className="tan-projects-field">
              <span>Tên project</span>
              <input
                type="text"
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
                placeholder={`Ví dụ: ${workflowLabel} #${projects.length + 1}`}
                maxLength={120}
                autoFocus
                className="tan-projects-input"
                onKeyDown={(event) => {
                  if (event.key === "Escape") setCreatePanelOpen(false);
                }}
              />
            </label>
            <label className="tan-projects-field">
              <span>Khởi tạo từ</span>
              <select
                value={copyFromId}
                onChange={(event) => setCopyFromId(event.target.value)}
                className="tan-projects-select"
              >
                <option value="">Trống (mặc định)</option>
                {projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    Kế thừa prompt &amp; model từ: {item.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="tan-projects-create-actions">
              <button type="submit" className="tan-projects-btn-primary">
                <Plus size={14} />
                Tạo &amp; Mở
              </button>
              <button
                type="button"
                className="tan-projects-btn-secondary"
                onClick={() => setCreatePanelOpen(false)}
              >
                Huỷ
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {projects.length > 0 ? (
        <section className="tan-projects-card tan-projects-toolbar" aria-label="Lọc và thao tác project">
          <div className="tan-projects-toolbar-left">
            <div className="tan-projects-search">
              <Search size={15} />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Tìm project theo tên…"
                aria-label="Tìm project theo tên"
                className="tan-projects-input"
              />
            </div>
            <select
              aria-label="Sắp xếp project"
              value={sortMode}
              onChange={(event) => setSortMode(event.target.value as SortMode)}
              className="tan-projects-select tan-projects-sort"
            >
              <option value="updated">Mới cập nhật</option>
              <option value="created">Mới tạo</option>
              <option value="name">Tên A → Z</option>
            </select>
          </div>

          <div className="tan-projects-bulk">
            <label className="tan-projects-check-label">
              <input
                ref={selectAllCheckboxRef}
                type="checkbox"
                checked={allVisibleSelected}
                disabled={!filteredProjects.length || deleting}
                onChange={toggleSelectAll}
                className="tan-projects-checkbox"
              />
              <span>Chọn tất cả ({filteredProjects.length})</span>
            </label>
            {selectedVisibleProjects.length > 0 ? (
              <>
                <span className="tan-projects-selected-meta">Đã chọn {selectedVisibleProjects.length}</span>
                <button
                  type="button"
                  className="tan-projects-btn-secondary"
                  disabled={deleting}
                  onClick={() => setSelectedIds(new Set())}
                >
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  className="tan-projects-btn-danger"
                  disabled={deleting}
                  onClick={() => setDeleteTargets(selectedVisibleProjects)}
                >
                  <Trash2 size={14} />
                  Xoá đã chọn ({selectedVisibleProjects.length})
                </button>
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="tan-projects-card tan-projects-list-card">
        {filteredProjects.length > 0 ? (
          <>
            <div className="tan-projects-list-header" aria-hidden="true">
              <span>Chọn</span>
              <span>Tên project</span>
              <span>Ảnh nguồn &amp; Cặp</span>
              <span>Ảnh mới &amp; Video</span>
              <span>Model</span>
              <span>Cập nhật</span>
              <span style={{ textAlign: "right" }}>Thao tác</span>
            </div>

            <ul className="tan-projects-list">
              {filteredProjects.map((project) => {
                const isSelected = selectedIds.has(project.id);
                const badge = projectStatusBadge(project.summary);
                const isRenamingRow = renamingId === project.id;

                return (
                  <li key={project.id} className={`tan-projects-row${isSelected ? " selected" : ""}`}>
                    <div className="tan-projects-cell-check">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={deleting}
                        onChange={() => toggleSelect(project.id)}
                        aria-label={`Chọn project ${project.name}`}
                        className="tan-projects-checkbox"
                      />
                    </div>

                    <div className="tan-projects-cell-name">
                      {isRenamingRow ? (
                        <form
                          className="tan-projects-rename-form"
                          onSubmit={(event) => handleRenameSubmit(event, project.id, renameDraft)}
                        >
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            maxLength={120}
                            autoFocus
                            aria-label={`Đổi tên project ${project.name}`}
                            className="tan-projects-input"
                            onKeyDown={(event) => {
                              if (event.key === "Escape") setRenamingId("");
                            }}
                          />
                          <button type="submit" className="tan-projects-icon-btn" title="Lưu tên" aria-label="Lưu tên">
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            className="tan-projects-icon-btn"
                            title="Huỷ"
                            aria-label="Huỷ đổi tên"
                            onClick={() => setRenamingId("")}
                          >
                            <X size={14} />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => navigateToProject(project.id)}
                          className="tan-projects-name-btn"
                        >
                          <Folder size={16} color="#2563eb" style={{ flexShrink: 0 }} />
                          <span className="tan-projects-title-text">{project.name}</span>
                        </button>
                      )}
                      <div className="tan-projects-badges">
                        <span className={`tan-projects-badge ${badge.tone}`}>{badge.label}</span>
                        {project.isLegacy ? (
                          <span className="tan-projects-badge legacy">Đã di chuyển</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="tan-projects-cell-metric tan-projects-cell-sources">
                      {referenceCount > 1 ? (
                        <>
                          <strong>{project.summary.referenceCount}</strong> tham chiếu ·{" "}
                          <strong>{project.summary.sourceCount}</strong> ô ·{" "}
                          <strong>{project.summary.pairCount}</strong> cặp
                        </>
                      ) : (
                        <>
                          <strong>{project.summary.sourceCount}</strong> ảnh nguồn ·{" "}
                          <strong>{project.summary.pairCount}</strong> cặp
                        </>
                      )}
                      <span className="tan-projects-mobile-label">
                        {" "}· <strong>{project.summary.readyImageCount}</strong> ảnh mới ·{" "}
                        <strong>{project.summary.readyVideoCount}</strong> video
                      </span>
                    </div>

                    <div className="tan-projects-cell-metric tan-projects-cell-outputs">
                      <strong>{project.summary.readyImageCount}</strong> ảnh ·{" "}
                      <strong>{project.summary.readyVideoCount}</strong> video
                    </div>

                    <div className="tan-projects-cell-models">
                      <div className="tan-projects-model-chips">
                        <span className="tan-projects-chip">{project.summary.imageModel || "Ảnh mặc định"}</span>
                        <span className="tan-projects-chip">{project.summary.videoModel || "Video mặc định"}</span>
                      </div>
                    </div>

                    <div className="tan-projects-cell-time">
                      {formatRelativeProjectTime(project.updatedAt)}
                    </div>

                    <div className="tan-projects-cell-actions">
                      <button
                        type="button"
                        className="tan-projects-btn-secondary"
                        onClick={() => navigateToProject(project.id)}
                      >
                        Mở
                      </button>
                      <button
                        type="button"
                        className="tan-projects-icon-btn"
                        title="Đổi tên"
                        aria-label={`Đổi tên project ${project.name}`}
                        onClick={() => {
                          setRenameDraft(project.name);
                          setRenamingId(project.id);
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="tan-projects-icon-btn"
                        title="Nhân bản prompt & model"
                        aria-label={`Nhân bản project ${project.name}`}
                        onClick={() => handleDuplicate(project)}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        className="tan-projects-icon-btn danger"
                        title="Xoá project"
                        aria-label={`Xoá project ${project.name}`}
                        onClick={() => setDeleteTargets([project])}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : projects.length > 0 ? (
          <div className="tan-projects-empty">
            <div className="tan-projects-empty-icon">
              <Search size={20} />
            </div>
            <h2>Không tìm thấy project phù hợp</h2>
            <p>Thử từ khoá khác hoặc xoá bộ lọc tìm kiếm hiện tại.</p>
            <button type="button" className="tan-projects-btn-secondary" onClick={() => setQuery("")}>
              Xoá tìm kiếm
            </button>
          </div>
        ) : (
          <div className="tan-projects-empty">
            <div className="tan-projects-empty-icon">
              <FolderOpen size={22} />
            </div>
            <h2>Chưa có project {workflowLabel} nào</h2>
            <p>
              Tạo project đầu tiên để tách riêng từng tập ảnh/video, prompt và lịch sử chạy ngay trên localhost.
            </p>
            {!createPanelOpen ? (
              <form
                onSubmit={handleCreateSubmit}
                style={{ display: "flex", flexWrap: "wrap", gap: 8, width: "100%", maxWidth: 420, marginTop: 6 }}
              >
                <input
                  type="text"
                  value={createName}
                  onChange={(event) => setCreateName(event.target.value)}
                  placeholder={`Tên project (ví dụ: ${workflowLabel} #1)`}
                  maxLength={120}
                  className="tan-projects-input"
                  style={{ flex: "1 1 200px" }}
                />
                <button type="submit" className="tan-projects-btn-primary">
                  <Plus size={14} />
                  Tạo &amp; Mở
                </button>
              </form>
            ) : null}
          </div>
        )}
      </section>

      {deleteTargets.length > 0 ? (
        <div
          className="tan-projects-modal-backdrop"
          onClick={() => {
            if (!deleting) setDeleteTargets([]);
          }}
        >
          <section
            className="tan-projects-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tan-delete-title"
            aria-describedby="tan-delete-desc"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="tan-delete-title">
              {deleteTargets.length === 1
                ? `Xoá project "${deleteTargets[0].name}"?`
                : `Xoá ${deleteTargets.length} project đã chọn?`}
            </h2>
            <p id="tan-delete-desc">
              Thao tác này xoá workflow và dữ liệu ảnh lưu tạm trong trình duyệt cho project đã chọn. File gốc trên máy tính và bản đã lưu trong Media Library không bị xoá.
            </p>
            <ul>
              {deleteTargets.map((item) => (
                <li key={item.id}>{item.name}</li>
              ))}
            </ul>
            <div className="tan-projects-modal-actions">
              <button
                type="button"
                className="tan-projects-btn-secondary"
                disabled={deleting}
                autoFocus
                onClick={() => setDeleteTargets([])}
              >
                Huỷ
              </button>
              <button
                type="button"
                className="tan-projects-btn-danger"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                <Trash2 size={14} />
                {deleting ? "Đang xoá…" : "Xoá project"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
