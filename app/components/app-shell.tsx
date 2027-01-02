"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useProjects } from "../lib/project-store";
import { Icon, type IconName } from "./ui-icon";
import { UserMenu } from "./user-menu";
import { AiAssistantDrawer } from "./ai-assistant-drawer";
import "./app-shell-update.css";

type AppUpdateStatus = {
  mode: "github_release" | "git" | "up_to_date";
  hasUpdate: boolean;
  canAutoApply: boolean;
  currentVersion: string;
  latestVersion: string | null;
  commitsBehind: number;
  releaseUrl: string | null;
  assetUrl: string | null;
  assetName: string | null;
  note: string;
};

const navItems: { icon: IconName; labelVi: string; labelEn: string; href: string }[] = [
  { icon: "scene", labelVi: "Phim AI", labelEn: "AI Drama", href: "/ai-drama" },
  { icon: "spark", labelVi: "Story", labelEn: "Story", href: "/story" },
  { icon: "scene", labelVi: "Video bán hàng", labelEn: "Sales Video", href: "/sales-video" },
  { icon: "search", labelVi: "Research sản phẩm", labelEn: "Product Research", href: "/product-research" },
  { icon: "motion", labelVi: "Motion Video", labelEn: "Motion Video", href: "/motion-video" },
  { icon: "layers", labelVi: "Studio 2D / 3D", labelEn: "2D & 3D Studio", href: "/doc-studio" },
  { icon: "scissors", labelVi: "Auto Edit Video", labelEn: "Auto Edit Video", href: "/auto-edit" },
  { icon: "spark", labelVi: "Remake video", labelEn: "Video Remake", href: "/video-remake" },
  { icon: "clock", labelVi: "Timelapse", labelEn: "Timelapse", href: "/timelapse" },
  { icon: "scene", labelVi: "Then And Now", labelEn: "Then And Now", href: "/then-and-now" },
  { icon: "scene", labelVi: "Then And Now 2", labelEn: "Then And Now 2", href: "/then-and-now-2" },
  { icon: "settings", labelVi: "Cài đặt", labelEn: "Settings", href: "/settings" },
];

function isActive(pathname: string, href: string) {
  return href === "/ai-drama" ? pathname === "/ai-drama" || pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { projects, error } = useProjects();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [uiLang, setUiLang] = useState<"vi" | "en">("vi");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [updateNote, setUpdateNote] = useState("");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const isEn = uiLang === "en";
  const currentProject = pathname.startsWith("/projects/") ? projects.find((project) => pathname.includes(project.slug)) : undefined;
  const pageName = pathname.startsWith("/projects/new")
    ? pathname.endsWith("/ai-drama") ? (isEn ? "New AI Drama" : "Tạo Phim AI")
      : pathname.endsWith("/audio-story") ? (isEn ? "New Audio Story" : "Tạo Audio Story")
        : pathname.endsWith("/ai-story") ? (isEn ? "New AI Story" : "Tạo AI Story")
          : (isEn ? "Choose project type" : "Chọn loại dự án")
    : pathname.startsWith("/projects/") && pathname.includes("/settings") ? (isEn ? "Project Settings" : "Tùy chỉnh dự án")
      : currentProject?.title || (
        pathname === "/projects" ? (isEn ? "My Projects" : "Dự án của tôi")
          : pathname === "/ai-drama" ? (isEn ? "AI Drama" : "Phim AI")
            : pathname === "/timelapse" ? "Timelapse"
              : pathname === "/then-and-now" ? "Then And Now"
                : pathname === "/then-and-now-2" ? "Then And Now 2"
                  : pathname.startsWith("/motion-video") ? "Motion Video"
                    : pathname.startsWith("/doc-studio") ? (isEn ? "2D & 3D Studio" : "Studio 2D / 3D")
                      : pathname.startsWith("/auto-edit") ? "Auto Edit Video"
                        : pathname.startsWith("/video-remake") ? (isEn ? "Video Remake" : "Remake video")
                          : pathname === "/sales-video" ? (isEn ? "Sales Video" : "Video bán hàng")
                            : pathname.startsWith("/product-research") ? (isEn ? "Product Research" : "Research sản phẩm bán chạy")
                              : pathname === "/story" ? "Story"
                                : pathname === "/settings" ? (isEn ? "Settings" : "Cài đặt")
                                  : (isEn ? "AI Drama" : "Phim AI")
      );

  useEffect(() => {
    const saved = window.localStorage.getItem("storyai-ui-lang")
      || window.localStorage.getItem("storyai-settings-lang")
      || window.localStorage.getItem("storyai-doc-studio-lang");
    if (saved === "vi" || saved === "en") setUiLang(saved);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setUiLang("en");
  }, []);

  function changeUiLang(next: "vi" | "en") {
    setUiLang(next);
    window.localStorage.setItem("storyai-ui-lang", next);
    window.localStorage.setItem("storyai-settings-lang", next);
    window.localStorage.setItem("storyai-doc-studio-lang", next);
    window.dispatchEvent(new CustomEvent("storyai-lang-change", { detail: next }));
  }

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("storyai-theme");
    if (savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
      document.documentElement.classList.toggle("dark", savedTheme === "dark");
    }
  }, []);

  function setThemeAndPersist(next: "light" | "dark") {
    setTheme(next);
    window.localStorage.setItem("storyai-theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  }

  function toggleTheme() {
    setThemeAndPersist(theme === "light" ? "dark" : "light");
  }

  useEffect(() => {
    function handleAssistantShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setAssistantOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", handleAssistantShortcut);
    return () => window.removeEventListener("keydown", handleAssistantShortcut);
  }, []);

  useEffect(() => {
    let disposed = false;
    const runCheck = () => {
      fetch("/api/app-update", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!disposed && data && typeof data.hasUpdate === "boolean") {
            setUpdateStatus(data as AppUpdateStatus);
          }
        })
        .catch(() => {
          // Silent background update check ignores offline/network errors
        });
    };
    runCheck();
    const timer = setInterval(runCheck, 15 * 60 * 1000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, []);

  async function handleUpdateClick() {
    if (checkingUpdate || applyingUpdate) return;
    if (updateStatus?.hasUpdate) {
      setApplyingUpdate(true);
      setUpdateNote("");
      try {
        const res = await fetch("/api/app-update", { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (data?.openUrl) {
          window.open(String(data.openUrl), "_blank", "noreferrer");
        }
        if (data?.status) setUpdateStatus(data.status as AppUpdateStatus);
        setUpdateNote(String(data?.message || (res.ok ? (isEn ? "Updated." : "Đã cập nhật.") : (isEn ? "Update failed." : "Cập nhật thất bại."))));
      } catch {
        setUpdateNote(isEn ? "Could not reach server." : "Không kết nối được server.");
      } finally {
        setApplyingUpdate(false);
      }
      return;
    }

    setCheckingUpdate(true);
    setUpdateNote("");
    try {
      const res = await fetch("/api/app-update", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json() as AppUpdateStatus;
        setUpdateStatus(data);
        if (!data.hasUpdate) setUpdateNote(isEn ? "Up to date." : "Đang ở bản mới nhất.");
      }
    } catch {
      setUpdateNote(isEn ? "Check failed." : "Không kiểm tra được.");
    } finally {
      setCheckingUpdate(false);
    }
  }

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileNavOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLElement>("a[href]")?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        return;
      }
      if (event.key !== "Tab" || !sidebarRef.current) return;

      const focusable = Array.from(sidebarRef.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)"));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      menuButtonRef.current?.focus();
    };
  }, [mobileNavOpen]);

  function closeMobileNav() {
    setMobileNavOpen(false);
  }

  return (
    <div className="app-shell">
      {mobileNavOpen && <button className="nav-drawer-backdrop" type="button" aria-label={isEn ? "Close navigation menu" : "Đóng menu điều hướng"} onClick={closeMobileNav} />}
      <aside ref={sidebarRef} id="primary-navigation" className={`sidebar ${mobileNavOpen ? "is-open" : ""}`} aria-label={isEn ? "Primary navigation" : "Điều hướng chính"}>
        <div className="sidebar-brand">
          <div className="brand-emblem">
            <img src="/branding/mai-video-tool-icon.png" alt="Mai Video Tool" className="brand-logo-img" />
          </div>
          <div className="brand-copy">
            <div className="brand-title">Mai Video Tool</div>
            <div className="brand-subtitle">{isEn ? "AI Video Studio" : "Studio Video AI"}</div>
          </div>
          <button className="sidebar-close-button" type="button" onClick={closeMobileNav} aria-label={isEn ? "Close menu" : "Đóng menu"}><Icon name="close" size={19} /></button>
        </div>
        <nav className="main-nav">{navItems.map((item) => <Link key={item.href} href={item.href} onClick={(event) => {
          closeMobileNav();
          if (pathname.startsWith("/sales-video") && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
            event.preventDefault();
            window.location.assign(item.href);
          }
        }} className={`nav-item ${isActive(pathname, item.href) ? "active" : ""}`}><span className="nav-icon"><Icon name={item.icon} size={18} /></span><span>{isEn ? item.labelEn : item.labelVi}</span></Link>)}</nav>
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-update-btn"
            onClick={toggleTheme}
            aria-label={isEn ? "Toggle theme" : "Đổi giao diện sáng tối"}
          >
            <span className="sidebar-update-left">
              <Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
              <span>{theme === "dark" ? (isEn ? "Light mode" : "Giao diện sáng") : (isEn ? "Dark mode" : "Giao diện tối")}</span>
            </span>
            <span className="sidebar-update-ver">{theme === "dark" ? "DARK" : "LIGHT"}</span>
          </button>
          <button
            type="button"
            className={`sidebar-update-btn ${updateStatus?.hasUpdate ? "is-update-ready" : ""}`}
            onClick={() => void handleUpdateClick()}
            disabled={checkingUpdate || applyingUpdate}
            title={updateStatus?.note || (isEn ? "Check for updates" : "Kiểm tra cập nhật")}
          >
            <span className="sidebar-update-left">
              <span className="update-icon-wrap">
                <Icon name="download" size={15} />
                {updateStatus?.hasUpdate && <span className="update-ping-dot" aria-hidden="true" />}
              </span>
              <span>
                {applyingUpdate
                  ? (isEn ? "Updating..." : "Đang cập nhật...")
                  : checkingUpdate
                    ? (isEn ? "Checking..." : "Đang kiểm tra...")
                    : updateStatus?.hasUpdate
                      ? (isEn ? "Update ready" : "Cập nhật mới")
                      : (isEn ? "Update" : "Cập nhật")}
              </span>
            </span>
            <span className="sidebar-update-ver">
              {updateStatus?.hasUpdate
                ? (updateStatus.latestVersion ? `v${updateStatus.latestVersion}` : `+${updateStatus.commitsBehind}`)
                : `v${updateStatus?.currentVersion || "0.1.0"}`}
            </span>
          </button>
          {updateNote && <div className="sidebar-update-note" role="status">{updateNote}</div>}
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div className="topbar-leading">
            <button ref={menuButtonRef} className="mobile-menu-toggle" type="button" aria-label={mobileNavOpen ? (isEn ? "Close navigation menu" : "Đóng menu điều hướng") : (isEn ? "Open navigation menu" : "Mở menu điều hướng")} aria-expanded={mobileNavOpen} aria-controls="primary-navigation" onClick={() => setMobileNavOpen((open) => !open)}>
              <Icon name={mobileNavOpen ? "close" : "menu"} size={20} />
            </button>
            <div className="breadcrumbs">{pathname.startsWith("/projects/") ? <><Link href="/projects">{isEn ? "Projects" : "Dự án"}</Link><Icon name="chevron" size={14} /><strong>{pageName}</strong></> : <><Link href="/ai-drama">Mai Video Tool</Link><Icon name="chevron" size={14} /><strong>{pageName}</strong></>}</div>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="topbar-ai-btn"
              onClick={() => setAssistantOpen(true)}
              aria-label={isEn ? "Open AI Assistant" : "Mở Trợ lý AI"}
            >
              <Icon name="bot" size={16} />
              <span className="topbar-ai-label">{isEn ? "AI Assistant" : "Trợ lý AI"}</span>
              <span className="topbar-ai-kbd" aria-hidden="true">⌘K</span>
            </button>
            <Link href="/help" className="icon-button" aria-label={isEn ? "Help" : "Trợ giúp"}><Icon name="help" size={18} /></Link>
            <UserMenu />
            <div className="topbar-lang" role="group" aria-label="Language">
              <button type="button" className={uiLang === "vi" ? "active" : ""} onClick={() => changeUiLang("vi")}>VI</button>
              <button type="button" className={uiLang === "en" ? "active" : ""} onClick={() => changeUiLang("en")}>EN</button>
            </div>
          </div>
        </header>
        <div className={`page-wrap ${pathname === "/timelapse" ? "timelapse-page-wrap" : ""} ${pathname === "/then-and-now" || pathname === "/then-and-now-2" ? "then-and-now-page-wrap" : ""} ${pathname.startsWith("/sales-video") ? "sales-video-page-wrap" : ""} ${pathname.startsWith("/product-research") ? "product-research-page-wrap" : ""} ${pathname.startsWith("/video-remake") ? "video-remake-page-wrap" : ""} ${pathname.startsWith("/auto-edit") ? "auto-edit-page-wrap" : ""} ${pathname.startsWith("/motion-video") || pathname.startsWith("/doc-studio") ? "auto-edit-page-wrap motion-video-page-wrap" : ""}`}>{error && <div className="workspace-error"><span>!</span>{isEn ? "Failed to load server data: " : "Không tải được dữ liệu server: "}{error}<button onClick={() => window.location.reload()}>{isEn ? "Reload" : "Tải lại"}</button></div>}{children}</div>
      </main>
      <AiAssistantDrawer
        open={assistantOpen}
        onOpen={() => setAssistantOpen(true)}
        onClose={() => setAssistantOpen(false)}
        uiLang={uiLang}
        onChangeLang={changeUiLang}
        onSetTheme={setThemeAndPersist}
      />
    </div>
  );
}
