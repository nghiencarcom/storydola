import React, { Suspense, createContext, lazy, useCallback, useContext, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { AppShell } from "../../app/components/app-shell";
import { ProjectProvider } from "../../app/lib/project-store";

const ProjectsView = lazy(() => import("../../app/components/projects-view").then((m) => ({ default: m.ProjectsView })));
const DashboardView = lazy(() => import("../../app/components/dashboard-view").then((m) => ({ default: m.DashboardView })));
const NewProjectView = lazy(() => import("../../app/components/new-project-view").then((m) => ({ default: m.NewProjectView })));
const NewProjectChooser = lazy(() => import("../../app/components/new-project-chooser").then((m) => ({ default: m.NewProjectChooser })));
const SalesVideoView = lazy(() => import("../../app/components/sales-video-view").then((m) => ({ default: m.SalesVideoView })));
const ProductResearchView = lazy(() => import("../../app/components/product-research-view").then((m) => ({ default: m.ProductResearchView })));
const ProductResearchDetailView = lazy(() => import("../../app/components/product-research-detail-view").then((m) => ({ default: m.ProductResearchDetailView })));
const MotionVideoView = lazy(() => import("../../app/components/motion-video-view").then((m) => ({ default: m.MotionVideoView })));
const DocStudioView = lazy(() => import("../../app/components/doc-studio-view").then((m) => ({ default: m.DocStudioView })));
const AutoEditView = lazy(() => import("../../app/components/auto-edit-view").then((m) => ({ default: m.AutoEditView })));
const VideoRemakeView = lazy(() => import("../../app/components/video-remake-view").then((m) => ({ default: m.VideoRemakeView })));
const TimelapseView = lazy(() => import("../../app/components/timelapse-view").then((m) => ({ default: m.TimelapseView })));
const ThenAndNowWorkspace = lazy(() => import("../../app/components/then-and-now-workspace"));
const SettingsView = lazy(() => import("../../app/components/settings-view").then((m) => ({ default: m.SettingsView })));
const HelpView = lazy(() => import("../../app/components/help-view").then((m) => ({ default: m.HelpView })));
const AuthForm = lazy(() => import("../../app/components/auth-form").then((m) => ({ default: m.AuthForm })));

type SessionStatus = "loading" | "authenticated" | "unauthenticated" | "error";

interface SessionContextValue {
  status: SessionStatus;
  errorMessage: string;
  retry: () => void;
}

const SessionContext = createContext<SessionContextValue>({
  status: "loading",
  errorMessage: "",
  retry: () => undefined,
});

function SessionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setStatus("loading");
    setErrorMessage("");
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          setStatus("error");
          setErrorMessage(payload?.message || `Không thể kiểm tra phiên đăng nhập (HTTP ${res.status}).`);
          return;
        }
        const data = await res.json().catch(() => null);
        if (!active) return;
        setStatus(data?.user ? "authenticated" : "unauthenticated");
      })
      .catch((err) => {
        if (!active || err?.name === "AbortError") return;
        setStatus("error");
        setErrorMessage("Mất kết nối với dịch vụ StoryAI (cổng 3012). Vui lòng thử lại.");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt]);

  return (
    <SessionContext.Provider value={{ status, errorMessage, retry }}>
      {children}
    </SessionContext.Provider>
  );
}

function PageLoader() {
  return (
    <div
      style={{
        minHeight: "60vh",
        display: "grid",
        placeItems: "center",
        padding: "28px 16px",
        fontSize: 13.5,
        opacity: 0.72,
      }}
    >
      Đang tải...
    </div>
  );
}

function SessionErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background: "#f4f6fb",
        color: "#182235",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <section
        style={{
          maxWidth: 440,
          width: "100%",
          padding: 28,
          borderRadius: 16,
          background: "#ffffff",
          border: "1px solid #d9e1ef",
          boxShadow: "0 12px 32px rgba(24, 34, 53, 0.08)",
        }}
      >
        <h1 style={{ margin: "0 0 10px", fontSize: 18, fontWeight: 700 }}>
          Không thể kết nối MaiVideo
        </h1>
        <p style={{ margin: "0 0 16px", fontSize: 13.5, lineHeight: 1.5, color: "#4a5875" }}>
          {message}
        </p>
        <button
          type="button"
          onClick={onRetry}
          style={{
            padding: "9px 16px",
            borderRadius: 10,
            border: "none",
            background: "#4f46e5",
            color: "#ffffff",
            fontSize: 13.5,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Thử lại
        </button>
      </section>
    </main>
  );
}

function AuthRoute({ mode }: { mode: "login" | "register" }) {
  const { status, errorMessage, retry } = useContext(SessionContext);
  if (status === "loading") return <PageLoader />;
  if (status === "error") return <SessionErrorScreen message={errorMessage} onRetry={retry} />;
  if (status === "authenticated") return <Navigate to="/ai-drama" replace />;
  return (
    <Suspense fallback={<PageLoader />}>
      <AuthForm mode={mode} />
    </Suspense>
  );
}

function ShellRoute({ children }: { children: React.ReactNode }) {
  const { status, errorMessage, retry } = useContext(SessionContext);
  const location = useLocation();
  if (status === "loading") return <PageLoader />;
  if (status === "error") return <SessionErrorScreen message={errorMessage} onRetry={retry} />;
  if (status === "unauthenticated") {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return (
    <AppShell>
      <Suspense fallback={<PageLoader />}>{children}</Suspense>
    </AppShell>
  );
}

function ProjectDetailRoute() {
  const { slug = "" } = useParams();
  return <ShellRoute><DashboardView projectSlug={slug} /></ShellRoute>;
}

function ProjectSettingsRoute() {
  const { slug = "" } = useParams();
  return <ShellRoute><NewProjectView projectSlug={slug} /></ShellRoute>;
}

function AutoEditJobRoute() {
  const { jobId = "" } = useParams();
  return <ShellRoute><AutoEditView key={jobId} initialJobId={jobId} /></ShellRoute>;
}

function MotionVideoJobRoute() {
  const { jobId = "" } = useParams();
  return <ShellRoute><MotionVideoView initialJobId={jobId} /></ShellRoute>;
}

function VideoRemakeJobRoute() {
  const { jobId = "" } = useParams();
  return <ShellRoute><VideoRemakeView initialJobId={jobId} /></ShellRoute>;
}

function ProductResearchJobRoute() {
  const { jobId = "", productId } = useParams();
  return <ShellRoute><ProductResearchDetailView jobId={jobId} productId={productId} /></ShellRoute>;
}

function GatedProjectProvider({ children }: { children: React.ReactNode }) {
  const { status } = useContext(SessionContext);
  if (status !== "authenticated") return <>{children}</>;
  return <ProjectProvider>{children}</ProjectProvider>;
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <GatedProjectProvider>
          <Routes>
            <Route path="/login" element={<AuthRoute mode="login" />} />
            <Route path="/register" element={<AuthRoute mode="register" />} />

            <Route path="/" element={<Navigate to="/ai-drama" replace />} />
            <Route path="/dashboard" element={<Navigate to="/ai-drama" replace />} />
            <Route path="/ai-drama" element={<ShellRoute><ProjectsView presetFilter="ai-drama" /></ShellRoute>} />
            <Route path="/story" element={<ShellRoute><ProjectsView presetFilter="story" /></ShellRoute>} />
            <Route path="/projects" element={<ShellRoute><ProjectsView /></ShellRoute>} />
            <Route path="/projects/new" element={<ShellRoute><NewProjectChooser /></ShellRoute>} />
            <Route path="/projects/new/ai-drama" element={<ShellRoute><NewProjectView fixedPresetId="ai-drama" /></ShellRoute>} />
            <Route path="/projects/new/ai-story" element={<ShellRoute><NewProjectView fixedPresetId="ai-story" /></ShellRoute>} />
            <Route path="/projects/new/audio-story" element={<ShellRoute><NewProjectView fixedPresetId="audio-story" /></ShellRoute>} />
            <Route path="/projects/:slug" element={<ProjectDetailRoute />} />
            <Route path="/projects/:slug/settings" element={<ProjectSettingsRoute />} />

            <Route path="/sales-video" element={<ShellRoute><SalesVideoView /></ShellRoute>} />
            <Route path="/product-research" element={<ShellRoute><ProductResearchView /></ShellRoute>} />
            <Route path="/product-research/:jobId" element={<ProductResearchJobRoute />} />
            <Route path="/product-research/:jobId/:productId" element={<ProductResearchJobRoute />} />

            <Route path="/motion-video" element={<ShellRoute><MotionVideoView /></ShellRoute>} />
            <Route path="/motion-video/:jobId" element={<MotionVideoJobRoute />} />
            <Route path="/doc-studio" element={<ShellRoute><DocStudioView /></ShellRoute>} />
            <Route path="/auto-edit" element={<ShellRoute><AutoEditView /></ShellRoute>} />
            <Route path="/auto-edit/:jobId" element={<AutoEditJobRoute />} />
            <Route path="/video-remake" element={<ShellRoute><VideoRemakeView /></ShellRoute>} />
            <Route path="/video-remake/:jobId" element={<VideoRemakeJobRoute />} />
            <Route path="/timelapse" element={<ShellRoute><TimelapseView /></ShellRoute>} />
            <Route
              path="/then-and-now"
              element={
                <ShellRoute>
                  <ThenAndNowWorkspace API_BASE="/api/maivideo/then-and-now" workflowId="then-and-now" referenceCount={1} />
                </ShellRoute>
              }
            />
            <Route
              path="/then-and-now-2"
              element={
                <ShellRoute>
                  <ThenAndNowWorkspace API_BASE="/api/maivideo/then-and-now" workflowId="then-and-now-2" referenceCount={2} />
                </ShellRoute>
              }
            />
            <Route path="/settings" element={<ShellRoute><SettingsView /></ShellRoute>} />
            <Route path="/help" element={<ShellRoute><HelpView /></ShellRoute>} />
            <Route path="*" element={<Navigate to="/ai-drama" replace />} />
          </Routes>
        </GatedProjectProvider>
      </SessionProvider>
    </BrowserRouter>
  );
}
