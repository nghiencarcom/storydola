"use client";

import { useState, type ReactNode } from "react";
import { openLocalFile } from "../lib/open-local-file";

type LocalFileButtonProps = {
  url: string;
  dir?: boolean;
  className?: string;
  title?: string;
  disabled?: boolean;
  ariaLabel?: string;
  children: ReactNode;
};

export function LocalFileButton({
  url,
  dir = false,
  className,
  title,
  disabled = false,
  ariaLabel,
  children,
}: LocalFileButtonProps) {
  const [busy, setBusy] = useState(false);
  const [resolvedPath, setResolvedPath] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  async function handleClick() {
    if (disabled || busy || !url) return;
    setBusy(true);
    setErrorMsg("");
    try {
      const result = await openLocalFile(url, { dir });
      if (result.ok) {
        const openedTarget = dir ? (result.directory || result.path || "") : (result.path || result.directory || "");
        if (openedTarget) setResolvedPath(openedTarget);
      } else {
        const msg = result.error || "Không mở được file trên máy.";
        setErrorMsg(msg);
        window.alert(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  const effectiveTitle = errorMsg
    ? errorMsg
    : resolvedPath
      ? `Đã mở trên máy: ${resolvedPath}`
      : title;

  return (
    <button
      type="button"
      className={className}
      title={effectiveTitle}
      aria-label={ariaLabel}
      disabled={disabled || busy || !url}
      onClick={() => void handleClick()}
    >
      {children}
    </button>
  );
}
