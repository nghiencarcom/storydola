"use client";

import { useEffect, useState } from "react";
import { Icon } from "./ui-icon";

type User = { name: string; email: string; role?: string };

export function UserMenu() {
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [isEn, setIsEn] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("storyai-ui-lang");
    if (saved === "en") setIsEn(true);
    else if (saved === "vi") setIsEn(false);
    else if (!navigator.language.toLowerCase().startsWith("vi")) setIsEn(true);
    const onLang = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      setIsEn(next === "en");
    };
    window.addEventListener("storyai-lang-change", onLang);
    return () => window.removeEventListener("storyai-lang-change", onLang);
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => { if (active) setUser(payload.user || null); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function logout() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login");
  }

  if (!user || user.role === "local") return null;
  const logoutLabel = isEn ? "Sign out" : "Đăng xuất";
  return (
    <div className="user-menu">
      <div className="user-avatar" aria-hidden="true">{(user.name || user.email).trim().charAt(0).toLocaleUpperCase("vi-VN")}</div>
      <div className="user-menu-copy"><strong>{user.name}</strong><span>{user.email}</span></div>
      <button className="user-logout" onClick={logout} disabled={busy} aria-label={logoutLabel} title={logoutLabel}><Icon name="logout" size={16} /></button>
    </div>
  );
}
