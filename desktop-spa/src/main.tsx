import React from "react";
import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import { App } from "./App";

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[Mai Video Tool] Render error:", error);
  }

  render() {
    if (this.state.error) {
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
              maxWidth: 520,
              width: "100%",
              padding: 28,
              borderRadius: 16,
              background: "#ffffff",
              border: "1px solid #d9e1ef",
              boxShadow: "0 12px 32px rgba(24, 34, 53, 0.08)",
            }}
          >
            <h1 style={{ margin: "0 0 10px", fontSize: 18, fontWeight: 700 }}>
              Đã xảy ra lỗi giao diện
            </h1>
            <p style={{ margin: "0 0 16px", fontSize: 13.5, lineHeight: 1.5, color: "#4a5875" }}>
              {this.state.error.message || "Không thể hiển thị màn hình hiện tại."}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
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
              Tải lại
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
