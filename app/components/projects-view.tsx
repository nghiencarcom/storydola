"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { STORY_PRESETS } from "../lib/story-presets";
import type { StoryPresetId } from "../lib/story-presets";
import type { StoryProject } from "../lib/project-types";
import { useProjects } from "../lib/project-store";
import { useUiLang } from "../lib/use-ui-lang";
import { Icon } from "./ui-icon";

function progress(project: { completedScenes: number; totalScenes: number }) {
  return Math.min(100, Math.round((project.completedScenes / Math.max(1, project.totalScenes)) * 100));
}

function updatedLabel(value: string, isEn: boolean) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return isEn ? "just now" : "vừa xong";
  if (seconds < 3600) return isEn ? `${Math.round(seconds / 60)}m ago` : `${Math.round(seconds / 60)} phút trước`;
  if (seconds < 86400) return isEn ? `${Math.round(seconds / 3600)}h ago` : `${Math.round(seconds / 3600)} giờ trước`;
  return isEn ? `${Math.round(seconds / 86400)}d ago` : `${Math.round(seconds / 86400)} ngày trước`;
}

export function ProjectsView({ presetFilter }: { presetFilter?: StoryPresetId | "story" } = {}) {
  const isEn = useUiLang() === "en";
  const { projects, ready, deleteProjects } = useProjects();
  const [query, setQuery] = useState("");
  const [deleteTargets, setDeleteTargets] = useState<StoryProject[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [deleteMessage, setDeleteMessage] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const workspaceProjects = useMemo(() => presetFilter === "story"
    ? projects.filter((project) => project.presetId === "ai-story" || project.presetId === "audio-story")
    : presetFilter ? projects.filter((project) => project.presetId === presetFilter) : projects, [projects, presetFilter]);
  const filtered = useMemo(() => workspaceProjects.filter((project) => `${project.title} ${project.slug}`.toLowerCase().includes(query.toLowerCase())), [workspaceProjects, query]);
  const isDramaWorkspace = presetFilter === "ai-drama";
  const isStoryWorkspace = presetFilter === "story";
  const createHref = isDramaWorkspace ? "/projects/new/ai-drama" : "/projects/new";

  const selectedProjects = filtered.filter((project) => selected.has(project.slug));
  const allSelected = filtered.length > 0 && selectedProjects.length === filtered.length;

  function toggleProject(slug: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  function requestDelete(targets: StoryProject[]) {
    setDeleteError("");
    setDeleteMessage("");
    setDeleteTargets(targets);
  }

  async function confirmDeleteProject() {
    if (!deleteTargets.length || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const result = await deleteProjects(deleteTargets.map((project) => project.slug));
      setSelected((current) => new Set([...current].filter((slug) => !result.deleted.includes(slug))));
      setDeleteMessage(
        isEn
          ? `Deleted ${result.deleted.length} project(s)${result.failed.length ? `; ${result.failed.length} failed.` : "."}`
          : `Đã xóa ${result.deleted.length} dự án${result.failed.length ? `; ${result.failed.length} lỗi.` : "."}`,
      );
      setDeleteTargets((current) => current.filter((project) => result.failed.some((failure) => failure.slug === project.slug)));
      if (result.failed.length) {
        setDeleteError(result.failed.map((failure) => {
          const title = deleteTargets.find((project) => project.slug === failure.slug)?.title || failure.slug;
          return `${title}: ${failure.message}`;
        }).join("\n"));
      }
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : (isEn ? "Could not delete project." : "Không thể xóa dự án."));
    } finally {
      setDeleting(false);
    }
  }

  const pageTitle = isDramaWorkspace
    ? (isEn ? "AI Drama" : "Phim AI")
    : isStoryWorkspace
      ? "Story"
      : (isEn ? "Projects" : "Dự án");

  return <>
    <section className="page-heading">
      <div><h1>{pageTitle}</h1></div>
      <div className="heading-actions">
        <Link className="primary-button" href={createHref}>
          <Icon name="plus" size={16} />
          {isEn ? "New" : "Tạo mới"}
        </Link>
      </div>
    </section>

    <nav className="project-mode-tabs project-list-tabs" role="tablist" aria-label={isEn ? "Project type" : "Loại dự án"}>
      <Link href="/projects" role="tab" aria-selected={!isDramaWorkspace && !isStoryWorkspace} aria-current={!isDramaWorkspace && !isStoryWorkspace ? "page" : undefined} className={!isDramaWorkspace && !isStoryWorkspace ? "active" : ""}>
        {isEn ? "All" : "Tất cả"}
      </Link>
      <Link href="/ai-drama" role="tab" aria-selected={isDramaWorkspace} aria-current={isDramaWorkspace ? "page" : undefined} className={isDramaWorkspace ? "active" : ""}>
        {isEn ? "AI Drama" : "Phim AI"}
      </Link>
      <Link href="/story" role="tab" aria-selected={isStoryWorkspace} aria-current={isStoryWorkspace ? "page" : undefined} className={isStoryWorkspace ? "active" : ""}>
        Story
      </Link>
    </nav>

    <section className="projects-toolbar panel-card">
      <div className="projects-count">
        <strong>{ready ? workspaceProjects.length : "—"}</strong>
        <span>{isEn ? "projects" : "dự án"}</span>
      </div>
      <div className="project-search">
        <Icon name="search" size={16} />
        <input
          value={query}
          disabled={deleting}
          onChange={(event) => { setQuery(event.target.value); setSelected(new Set()); }}
          placeholder={isEn ? "Search name or slug…" : "Tìm tên hoặc slug…"}
          aria-label={isEn ? "Search projects" : "Tìm dự án"}
        />
      </div>
      <Link className="secondary-button compact" href={createHref}>
        <Icon name="plus" size={14} />
        {isEn ? "New" : "Mới"}
      </Link>
    </section>

    {workspaceProjects.length > 0 && <section className="project-bulk-toolbar" aria-label={isEn ? "Bulk actions" : "Thao tác hàng loạt"}>
      <label>
        <input
          type="checkbox"
          checked={allSelected}
          disabled={deleting || !filtered.length}
          ref={(input) => { if (input) input.indeterminate = selectedProjects.length > 0 && !allSelected; }}
          onChange={() => setSelected(allSelected ? new Set() : new Set(filtered.map((project) => project.slug)))}
        />
        {isEn ? `Select all (${filtered.length})` : `Chọn tất cả (${filtered.length})`}
      </label>
      <span aria-live="polite">{isEn ? `${selectedProjects.length} selected` : `Đã chọn ${selectedProjects.length}`}</span>
      <button type="button" className="secondary-button compact" disabled={deleting || !selectedProjects.length} onClick={() => setSelected(new Set())}>
        {isEn ? "Clear" : "Bỏ chọn"}
      </button>
      <button type="button" className="project-delete-confirm" disabled={deleting || !selectedProjects.length} onClick={() => requestDelete(selectedProjects)}>
        <Icon name="trash" size={15} />
        {isEn ? `Delete (${selectedProjects.length})` : `Xóa (${selectedProjects.length})`}
      </button>
    </section>}

    {deleteMessage && !deleteTargets.length && <p role="status" className="project-bulk-status">{deleteMessage}</p>}

    <section className="project-grid">
      {filtered.map((project) => {
        const preset = STORY_PRESETS[project.presetId];
        const pct = progress(project);
        const statusText = project.status === "draft"
          ? (isEn ? "Draft" : "Nháp")
          : project.status === "needs_review"
            ? (isEn ? "Review" : "Cần duyệt")
            : project.status === "ready"
              ? (isEn ? "Ready" : "Sẵn sàng")
              : project.status === "failed"
                ? (isEn ? "Error" : "Lỗi")
                : (isEn ? "Running" : "Đang xử lý");
        return <article key={project.slug} className={`project-card panel-card${selected.has(project.slug) ? " project-card-selected" : ""}`}>
          <label className="project-select-checkbox">
            <input type="checkbox" checked={selected.has(project.slug)} disabled={deleting} onChange={() => toggleProject(project.slug)} aria-label={project.title} />
          </label>
          <Link href={`/projects/${project.slug}`} className="project-card-link">
            <div className="project-card-top"><span className={`project-type ${preset.accent}`}>{preset.shortLabel}</span></div>
            <h2>{project.title}</h2>
            <p className="project-slug">/{project.slug}</p>
            <div className="project-card-meta">
              <span><Icon name="clock" size={14} />{project.durationMinutes} {isEn ? "min" : "phút"}</span>
              <span><Icon name="scene" size={14} />{project.totalScenes} {isEn ? "scenes" : "cảnh"}</span>
            </div>
            <div className="project-card-progress">
              <div className="progress-bar"><span style={{ width: `${pct}%` }} /></div>
              <div><strong>{pct}%</strong><span>{project.completedScenes}/{project.totalScenes}</span></div>
            </div>
            <div className="project-card-footer">
              <span className={`project-status ${project.status}`}>{statusText}</span>
              <span>{updatedLabel(project.updatedAt, isEn)}</span>
            </div>
          </Link>
          <button className="project-delete-button" type="button" title={isEn ? "Delete" : "Xóa"} aria-label={project.title} onClick={() => requestDelete([project])} disabled={deleting}>
            <Icon name="trash" size={16} />
          </button>
        </article>;
      })}

      {filtered.length === 0 && <div className="empty-page wide">
        <div className="empty-icon"><Icon name={workspaceProjects.length ? "search" : "folder"} size={22} /></div>
        <h2>{workspaceProjects.length ? (isEn ? "No matching projects" : "Không tìm thấy dự án") : (isEn ? "No projects yet" : "Chưa có dự án")}</h2>
        <Link className="primary-button" href={createHref}>
          <Icon name="plus" size={15} />
          {isEn ? "New" : "Tạo mới"}
        </Link>
      </div>}
    </section>

    {deleteTargets.length > 0 && <div className="project-delete-backdrop">
      <section className="project-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="project-delete-title" onKeyDown={(event) => { if (event.key === "Escape" && !deleting) setDeleteTargets([]); }}>
        <span className="project-delete-icon"><Icon name="trash" size={20} /></span>
        <h2 id="project-delete-title">
          {deleteTargets.length === 1
            ? (isEn ? `Delete “${deleteTargets[0].title}”?` : `Xóa “${deleteTargets[0].title}”?`)
            : (isEn ? `Delete ${deleteTargets.length} selected projects?` : `Xóa ${deleteTargets.length} dự án?`)}
        </h2>
        <ul className="project-delete-list">{deleteTargets.map((project) => <li key={project.slug}>{project.title}</li>)}</ul>
        {deleteMessage && <p role="status">{deleteMessage}</p>}
        {deleteError && <p className="project-delete-error" role="alert">{deleteError}</p>}
        <div className="project-delete-actions">
          <button className="secondary-button" type="button" onClick={() => { if (!deleting) setDeleteTargets([]); }} disabled={deleting} autoFocus>
            {isEn ? "Cancel" : "Hủy"}
          </button>
          <button className="project-delete-confirm" type="button" onClick={confirmDeleteProject} disabled={deleting}>
            <Icon name="trash" size={15} />
            {deleting ? (isEn ? "Deleting…" : "Đang xóa…") : (isEn ? "Delete" : "Xóa")}
          </button>
        </div>
      </section>
    </div>}
  </>;
}
