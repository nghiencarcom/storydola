"use client";

import { useEffect, useState } from "react";

export type UiLang = "vi" | "en";

export function useUiLang(): UiLang {
  const [lang, setLang] = useState<UiLang>("vi");

  useEffect(() => {
    const saved = window.localStorage.getItem("storyai-ui-lang")
      || window.localStorage.getItem("storyai-settings-lang")
      || window.localStorage.getItem("storyai-doc-studio-lang");
    if (saved === "vi" || saved === "en") setLang(saved);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setLang("en");

    const onLang = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (next === "vi" || next === "en") setLang(next);
    };
    window.addEventListener("storyai-lang-change", onLang);
    return () => window.removeEventListener("storyai-lang-change", onLang);
  }, []);

  return lang;
}
