"use client";

import { useMemo, type CSSProperties } from "react";
import { buildSegmentedCaptionPages } from "../lib/auto-edit-captions";
import { evolvePath } from "@remotion/paths";
import { AbsoluteFill, Html5Audio, Html5Video, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import {
  sanitizeOverlayId,
  type AutoEditCaptionStyle,
  type AutoEditHighlightColor,
  type AutoEditPresetId,
  type AutoEditSourceVideo,
  type AutoEditVerticalFit,
  type AutoEditVisualTheme,
  type ComputedAutoEditTimeline,
  type ComputedTimelineOverlay,
  type ComputedTimelineSegment,
} from "../lib/auto-edit";
import {
  AUTO_EDIT_PIP_REVEAL_MS,
  AUTO_EDIT_THEMES,
  clamp01,
  computeAutoEditCalloutMotion,
  computePipGeometry,
  computeSegmentCameraAndSeam,
  defaultColorGradeCssForPreset,
  defaultHookStyleForPreset,
  defaultThemeForPreset,
  easeBackOut,
  easeExpoOut,
  easePower3In,
  easePower3Out,
  easePower4Out,
  type AutoEditThemeTokens,
} from "../lib/auto-edit-motion";
import type { AutoEditDemoTheme } from "../lib/video-template-previews";
import { AutoEditThreeBackdrop } from "./auto-edit-three-stage";

export type AutoEditPlayerProps = {
  jobId: string;
  timeline: ComputedAutoEditTimeline;
  videos?: readonly AutoEditSourceVideo[];
  captionStyle: AutoEditCaptionStyle;
  visualTheme?: AutoEditVisualTheme;
  presetId?: AutoEditPresetId;
  showProgressBar?: boolean;
  safeZoneGuard: boolean;
  showSafeZoneGuide: boolean;
  aspectRatio: "9:16" | "16:9" | "1:1";
  verticalFit?: AutoEditVerticalFit;
  motionBlur?: boolean;
  demoTheme?: AutoEditDemoTheme;
};

function accentColorHex(color?: AutoEditHighlightColor, themeFallback?: string) {
  if (color === "emerald") return "#34d399";
  if (color === "rose") return "#fb7185";
  if (color === "cyan") return "#38bdf8";
  if (color === "amber") return "#fbbf24";
  return themeFallback || "#fbbf24";
}

function MotionWorldBackdrop({
  height,
  theme,
  dividerY,
}: {
  height: number;
  theme: AutoEditThemeTokens;
  dividerY: number;
}) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: `
          radial-gradient(ellipse 85% 32% at 50% ${Math.round((dividerY / height) * 100)}%, ${theme.glowRgba}, transparent 70%),
          radial-gradient(circle at 18% 18%, ${theme.glowRgba}, transparent 52%),
          linear-gradient(165deg, ${theme.bgDeep} 0%, ${theme.bgMid} 54%, ${theme.bgDeep} 100%)
        `,
        pointerEvents: "none",
      }}
    >
      {/* Dot-matrix grid */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: `radial-gradient(${theme.dotRgba} 1.4px, transparent 1.4px)`,
          backgroundSize: "28px 28px",
        }}
      />
      {/* Dashed horizontal rail */}
      <div
        style={{
          position: "absolute",
          left: 24,
          right: 24,
          top: dividerY,
          borderTop: `2px dashed ${theme.borderRgba}`,
          opacity: 0.65,
        }}
      />
      {/* Outer neon border frame */}
      <div
        style={{
          position: "absolute",
          inset: 12,
          borderRadius: 24,
          border: `1.5px solid ${theme.borderRgba}`,
          boxShadow: `inset 0 0 28px ${theme.glowRgba}, 0 0 24px ${theme.glowRgba}`,
        }}
      />
    </div>
  );
}

function OverlayLayer({
  jobId,
  overlay,
  motionBlur = true,
  theme,
  presetId,
  isPipWorld = false,
}: {
  jobId: string;
  overlay: ComputedTimelineOverlay;
  motionBlur?: boolean;
  theme: AutoEditThemeTokens;
  presetId?: AutoEditPresetId;
  isPipWorld?: boolean;
}) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const relMs = (frame / fps) * 1000;
  const durMs = Math.max(300, overlay.timelineEndMs - overlay.timelineStartMs);
  const progress = clamp01(relMs / durMs);

  const enterDur = overlay.kind === "hook_banner" ? 150 : 280;
  const exitDur = 210;
  const rawEnter = clamp01(relMs / enterDur);
  const enter = easePower4Out(rawEnter);
  const exit = 1 - easePower3In(clamp01((relMs - (durMs - exitDur)) / exitDur));
  const visibility = Math.min(enter, exit);

  const popScale = relMs < enterDur
    ? 0.84 + 0.16 * easeBackOut(rawEnter, 1.45)
    : 0.92 + 0.08 * exit;

  const accent = overlay.accentColor ? accentColorHex(overlay.accentColor, theme.accent) : theme.accent;
  const safeId = sanitizeOverlayId(overlay.id, "ov");
  const blurFilterId = `mblur-${safeId}`;

  // Directional axis-aware motion blur during entrance
  const isHorizSlide = overlay.layout === "floating-right" || overlay.layout === "floating-left";
  const isVertSlide = overlay.layout === "split-top" || overlay.kind === "hook_banner";
  const rawBlur = motionBlur && relMs < 200 ? (1 - easePower4Out(relMs / 200)) * 11 : 0;
  const blurX = isHorizSlide ? rawBlur : rawBlur * 0.4;
  const blurY = isVertSlide ? rawBlur : rawBlur * 0.4;
  const useBlur = blurX > 0.6 || blurY > 0.6;

  const slideOffsetX = overlay.layout === "floating-right"
    ? (1 - enter) * 48
    : overlay.layout === "floating-left"
      ? -(1 - enter) * 48
      : 0;
  const slideOffsetY = isVertSlide ? -(1 - enter) * 30 : (1 - enter) * 16;

  const customVars = {
    "--hf-progress": progress.toFixed(3),
    "--hf-enter": enter.toFixed(3),
    "--hf-accent": accent,
    opacity: visibility,
    filter: useBlur ? `url(#${blurFilterId})` : undefined,
  } as CSSProperties;

  const motionBlurDefs = useBlur ? (
    <svg width={0} height={0} style={{ position: "absolute" }}>
      <defs>
        <filter id={blurFilterId}>
          <feGaussianBlur in="SourceGraphic" stdDeviation={`${blurX.toFixed(1)},${blurY.toFixed(1)}`} />
        </filter>
      </defs>
    </svg>
  ) : null;

  // 1. Hand-drawn Spotlight Box + Dimmed Cutout Backdrop + Curved Pointer Arrow
  if (overlay.kind === "spotlight_box") {
    const cx = Math.round((overlay.targetX ?? 0.5) * width);
    const cy = Math.round((overlay.targetY ?? 0.5) * height);
    const bw = Math.round((overlay.targetW ?? 0.28) * width);
    const bh = Math.round((overlay.targetH ?? 0.13) * height);
    const x0 = Math.max(12, Math.min(width - bw - 12, cx - Math.round(bw / 2)));
    const y0 = Math.max(12, Math.min(height - bh - 12, cy - Math.round(bh / 2)));
    const rx = Math.min(22, Math.round(Math.min(bw, bh) * 0.28));
    const drawT = easePower4Out(clamp01(relMs / 360));
    const rectPath = `M ${x0 + rx} ${y0} H ${x0 + bw - rx} Q ${x0 + bw} ${y0} ${x0 + bw} ${y0 + rx} V ${y0 + bh - rx} Q ${x0 + bw} ${y0 + bh} ${x0 + bw - rx} ${y0 + bh} H ${x0 + rx} Q ${x0} ${y0 + bh} ${x0} ${y0 + bh - rx} V ${y0 + rx} Q ${x0} ${y0} ${x0 + rx} ${y0} Z`;
    const flipBelow = y0 < 120;
    const arrowStartY = flipBelow ? Math.min(height - 34, y0 + bh + 58) : Math.max(28, y0 - 58);
    const arrowEndY = flipBelow ? y0 + bh + 6 : y0 - 6;
    const arrowCtrlY = flipBelow ? y0 + bh + 26 : y0 - 24;
    const arrowPath = `M ${cx + 52} ${arrowStartY} Q ${cx + 28} ${arrowCtrlY} ${cx + 6} ${arrowEndY}`;
    const evolvedBox = evolvePath(drawT, rectPath);
    const evolvedArrow = evolvePath(clamp01((drawT - 0.2) / 0.8), arrowPath);
    const maskId = `spot-mask-${safeId}`;
    const pulseStroke = 4.5 + Math.sin(relMs / 180) * 1.1;

    return (
      <AbsoluteFill style={{ opacity: visibility, pointerEvents: "none" }}>
        <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
          <defs>
            <mask id={maskId}>
              <rect x={0} y={0} width={width} height={height} fill="#ffffff" />
              <rect x={x0} y={y0} width={bw} height={bh} rx={rx} fill="#000000" />
            </mask>
          </defs>
          <rect
            x={0}
            y={0}
            width={width}
            height={height}
            fill="rgba(4, 7, 15, 0.48)"
            mask={`url(#${maskId})`}
          />
          <path
            d={rectPath}
            fill="none"
            stroke={accent}
            strokeWidth={pulseStroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              ...evolvedBox,
              filter: `drop-shadow(0 0 14px ${accent})`,
            }}
          />
          <path
            d={arrowPath}
            fill="none"
            stroke="#ffffff"
            strokeWidth={4}
            strokeLinecap="round"
            style={evolvedArrow}
          />
        </svg>
        {overlay.title && (
          <div
            style={{
              position: "absolute",
              left: Math.min(width - 260, Math.max(16, cx - 90)),
              top: flipBelow ? Math.min(height - 52, arrowStartY + 8) : Math.max(14, arrowStartY - 38),
              padding: "6px 14px",
              borderRadius: 999,
              background: accent,
              color: "#090d16",
              fontSize: 16,
              fontWeight: 900,
              boxShadow: "0 10px 24px rgba(0,0,0,0.5)",
              transform: `scale(${popScale.toFixed(3)})`,
            }}
          >
            {overlay.emoji ? `${overlay.emoji} ` : ""}
            {overlay.title}
          </div>
        )}
      </AbsoluteFill>
    );
  }

  // 2. Vox-Style Neon Marker Highlighter
  if (overlay.kind === "highlighter") {
    const cx = Math.round((overlay.targetX ?? 0.5) * width);
    const cy = Math.round((overlay.targetY ?? 0.5) * height);
    const bw = Math.round((overlay.targetW ?? 0.34) * width);
    const bh = Math.round((overlay.targetH ?? 0.065) * height);
    const wipe = easePower4Out(clamp01(relMs / 280));

    return (
      <AbsoluteFill style={{ opacity: visibility, pointerEvents: "none" }}>
        <div
          style={{
            position: "absolute",
            left: cx - Math.round(bw / 2),
            top: cy - Math.round(bh / 2),
            width: bw,
            height: bh,
            borderRadius: 8,
            background: `linear-gradient(90deg, ${accent}88, ${accent}dd)`,
            boxShadow: `0 0 26px ${accent}77`,
            transform: `skewX(-8deg) scaleX(${wipe.toFixed(3)})`,
            transformOrigin: "0% 50%",
            mixBlendMode: "screen",
          }}
        />
        {overlay.title && (
          <div
            style={{
              position: "absolute",
              left: cx,
              top: Math.max(14, cy - Math.round(bh / 2) - 40),
              transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
              padding: "5px 14px",
              borderRadius: 10,
              background: "rgba(10,14,24,0.92)",
              border: `1.5px solid ${accent}`,
              color: "#fff",
              fontSize: 15,
              fontWeight: 800,
              whiteSpace: "nowrap",
              boxShadow: `0 8px 22px rgba(0,0,0,0.45), 0 0 16px ${accent}44`,
            }}
          >
            {overlay.emoji ? `${overlay.emoji} ` : ""}
            {overlay.title}
          </div>
        )}
      </AbsoluteFill>
    );
  }

  // 3. Editorial Freeze-Cut Shutter Flash + Viewfinder HUD + Micro-Shake
  if (overlay.kind === "freeze_frame") {
    const flashAlpha = Math.max(0, 1 - relMs / 180) * 0.78;
    const pad = Math.round(Math.min(width, height) * 0.055);
    const arm = 36;
    const shakeX = relMs < 150 ? Math.sin(relMs * 0.35) * (1 - relMs / 150) * 6 : 0;
    const shakeY = relMs < 150 ? Math.cos(relMs * 0.42) * (1 - relMs / 150) * 4 : 0;

    return (
      <AbsoluteFill
        style={{
          opacity: visibility,
          pointerEvents: "none",
          transform: `translate3d(${shakeX.toFixed(1)}px, ${shakeY.toFixed(1)}px, 0) scale(${(1 + 0.025 * enter).toFixed(4)})`,
          background: "radial-gradient(circle at 50% 50%, transparent 48%, rgba(4, 7, 15, 0.56) 100%)",
        }}
      >
        {flashAlpha > 0.01 && (
          <AbsoluteFill style={{ backgroundColor: `rgba(255,255,255,${flashAlpha.toFixed(3)})` }} />
        )}
        <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
          <path
            d={`M ${pad} ${pad + arm} V ${pad} H ${pad + arm} M ${width - pad - arm} ${pad} H ${width - pad} V ${pad + arm} M ${pad} ${height - pad - arm} V ${height - pad} H ${pad + arm} M ${width - pad - arm} ${height - pad} H ${width - pad} V ${height - pad - arm}`}
            fill="none"
            stroke={accent}
            strokeWidth={4.5}
            strokeLinecap="round"
            style={{ filter: `drop-shadow(0 0 10px ${accent})` }}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            top: pad + 14,
            left: pad + 18,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 14px",
            borderRadius: 999,
            background: "rgba(10,14,24,0.92)",
            border: `1.5px solid ${accent}`,
            color: "#fff",
            fontSize: 14,
            fontWeight: 900,
            boxShadow: `0 10px 26px rgba(0,0,0,0.5), 0 0 18px ${accent}33`,
            transform: `scale(${popScale.toFixed(3)})`,
          }}
        >
          <span style={{ width: 9, height: 9, borderRadius: 99, background: "#ef4444", boxShadow: "0 0 8px #ef4444" }} />
          {overlay.badge || "SNAPSHOT FOCUS"} · {overlay.title}
        </div>
      </AbsoluteFill>
    );
  }

  // 4. Radial Particle Emoji Burst
  if (overlay.kind === "emoji_burst") {
    const em = overlay.emoji || "🔥";
    const burstP = easeExpoOut(clamp01(relMs / 750));
    const burstFade = 1 - clamp01((relMs - 450) / 500);
    const centerY = isPipWorld ? Math.round(height * 0.32) : Math.round(height * 0.24);
    const particles = [
      { angle: -2.4, dist: 155, rot: -26, size: 38 },
      { angle: -1.8, dist: 195, rot: 18, size: 44 },
      { angle: -1.1, dist: 175, rot: -15, size: 34 },
      { angle: -0.5, dist: 165, rot: 28, size: 42 },
      { angle: 0.45, dist: 150, rot: -22, size: 36 },
      { angle: 2.55, dist: 148, rot: 24, size: 36 },
      { angle: -1.57, dist: 225, rot: 10, size: 48 },
    ];

    return (
      <AbsoluteFill style={{ opacity: visibility, pointerEvents: "none" }}>
        {particles.map((pt, idx) => {
          const px = width * 0.5 + Math.cos(pt.angle) * pt.dist * burstP;
          const py = centerY + Math.sin(pt.angle) * pt.dist * burstP + 46 * Math.pow(burstP, 2);
          return (
            <div
              key={idx}
              style={{
                position: "absolute",
                left: px,
                top: py,
                fontSize: pt.size,
                opacity: burstFade,
                transform: `translate(-50%, -50%) rotate(${(pt.rot * burstP).toFixed(1)}deg) scale(${(0.5 + 0.7 * burstP).toFixed(3)})`,
                filter: "drop-shadow(0 8px 16px rgba(0,0,0,0.45))",
              }}
            >
              {em}
            </div>
          );
        })}
        {overlay.title && (
          <div
            style={{
              position: "absolute",
              top: centerY,
              left: "50%",
              transform: `translate(-50%, -50%) scale(${popScale.toFixed(3)}) rotate(-2deg)`,
              padding: "10px 22px",
              borderRadius: 999,
              background: accent,
              color: "#090d16",
              fontSize: 22,
              fontWeight: 900,
              boxShadow: `0 16px 34px rgba(0,0,0,0.48), 0 0 26px ${accent}66`,
              whiteSpace: "nowrap",
            }}
          >
            {em} {overlay.title}
          </div>
        )}
      </AbsoluteFill>
    );
  }

  // 5. Reject Card ("KHÔNG CẦN ..." with animated diagonal neon slash)
  if (overlay.kind === "reject_card") {
    const items = overlay.items?.length
      ? overlay.items
      : [overlay.title, ...(overlay.subtitle ? [overlay.subtitle] : [])].filter(Boolean);
    const slashT = easePower4Out(clamp01((relMs - 260) / 300));
    const cardW = Math.min(Math.round(width * 0.84), 480);
    const cardTop = isPipWorld ? Math.round(height * 0.14) : Math.round(height * 0.16);
    const slashPath = "M 18 118 L 282 18";
    const evolvedSlash = evolvePath(slashT, slashPath);

    return (
      <div
        style={{
          ...customVars,
          position: "absolute",
          top: cardTop,
          left: "50%",
          width: cardW,
          transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
          padding: "20px 22px",
          borderRadius: 22,
          background: "rgba(10, 12, 18, 0.9)",
          border: `2px solid ${accent}`,
          boxShadow: `0 22px 50px rgba(0,0,0,0.6), 0 0 30px ${accent}33`,
          color: "#ffffff",
          textAlign: "center",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "inline-block",
            padding: "4px 14px",
            borderRadius: 999,
            background: accent,
            color: "#090d16",
            fontSize: 13,
            fontWeight: 900,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            marginBottom: 12,
            transform: `scale(${easeBackOut(clamp01((relMs - 140) / 240), 1.6).toFixed(3)})`,
          }}
        >
          {overlay.badge || "KHÔNG CẦN"}
        </div>
        <div style={{ position: "relative", padding: "12px 10px" }}>
          <div style={{ fontSize: 26, fontWeight: 900, lineHeight: 1.2 }}>
            {overlay.emoji ? `${overlay.emoji} ` : ""}
            {items[0] || overlay.title}
          </div>
          {items.length > 1 && (
            <div style={{ marginTop: 6, color: "#cbd5e1", fontSize: 15, fontWeight: 600 }}>
              {items.slice(1).join(" · ")}
            </div>
          )}
          <svg
            viewBox="0 0 300 136"
            preserveAspectRatio="none"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
          >
            <path
              d={slashPath}
              fill="none"
              stroke={accent}
              strokeWidth={10}
              strokeLinecap="round"
              style={{ ...evolvedSlash, filter: `drop-shadow(0 0 12px ${accent})` }}
            />
          </svg>
        </div>
      </div>
    );
  }

  // 6. Stack Reveal (dashed slots filling bottom-to-top)
  if (overlay.kind === "stack_reveal") {
    const rawItems = overlay.items?.length
      ? overlay.items
      : (overlay.subtitle ? [overlay.title, overlay.subtitle] : [overlay.title]).filter(Boolean);
    const slots = rawItems.slice(0, 5);
    const cardTop = isPipWorld ? Math.round(height * 0.11) : Math.round(height * 0.14);
    const cardW = Math.min(Math.round(width * 0.84), 460);

    return (
      <div
        style={{
          ...customVars,
          position: "absolute",
          top: cardTop,
          left: "50%",
          width: cardW,
          transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
          padding: "18px 18px 16px",
          borderRadius: 22,
          background: "rgba(9, 12, 20, 0.88)",
          border: `1.5px solid ${accent}88`,
          boxShadow: `0 22px 48px rgba(0,0,0,0.58), 0 0 26px ${accent}28`,
          color: "#fff",
          pointerEvents: "none",
        }}
      >
        {overlay.badge && (
          <div style={{ fontSize: 12, fontWeight: 900, color: accent, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 10 }}>
            ✦ {overlay.badge}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column-reverse", gap: 9 }}>
          {slots.map((item, idx) => {
            const delay = idx * 240;
            const itemT = easeBackOut(clamp01((relMs - delay) / 300), 1.45);
            const active = relMs >= delay;
            return (
              <div
                key={idx}
                style={{
                  padding: "11px 14px",
                  borderRadius: 12,
                  border: active ? `1.5px solid ${accent}` : "1.5px dashed rgba(255,255,255,0.22)",
                  background: active ? `linear-gradient(90deg, ${accent}2b, rgba(15,23,42,0.92))` : "rgba(255,255,255,0.03)",
                  color: active ? "#ffffff" : "rgba(255,255,255,0.28)",
                  fontSize: 16,
                  fontWeight: 800,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  transform: active ? `translateY(${((1 - itemT) * 16).toFixed(1)}px) scale(${(0.95 + 0.05 * itemT).toFixed(3)})` : "scale(1)",
                  boxShadow: active ? `0 8px 20px rgba(0,0,0,0.4), 0 0 16px ${accent}22` : "none",
                }}
              >
                <span>{item}</span>
                <span style={{ color: accent, fontSize: 14 }}>{active ? "✓" : "○"}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // 7. Stat Counter / Split Ratio Bar (e.g. 80% / 20% or ticking stat + bar stack)
  if (overlay.kind === "stat_counter") {
    const cardTop = isPipWorld ? Math.round(height * 0.14) : Math.round(height * 0.16);
    const cardW = Math.min(Math.round(width * 0.86), 500);
    const fillT = easeExpoOut(clamp01(relMs / 680));

    if (typeof overlay.statRatio === "number") {
      const leftPct = Math.round(overlay.statRatio * fillT);
      const rightPct = Math.round((100 - overlay.statRatio) * fillT);
      return (
        <div
          style={{
            ...customVars,
            position: "absolute",
            top: cardTop,
            left: "50%",
            width: cardW,
            transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
            padding: "18px 20px",
            borderRadius: 22,
            background: "rgba(9, 12, 20, 0.9)",
            border: `1.5px solid ${accent}99`,
            boxShadow: `0 22px 48px rgba(0,0,0,0.58), 0 0 28px ${accent}2c`,
            color: "#fff",
            pointerEvents: "none",
          }}
        >
          {overlay.badge && (
            <div style={{ fontSize: 12, fontWeight: 900, color: accent, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 10 }}>
              {overlay.badge}
            </div>
          )}
          <div style={{ display: "flex", height: 42, borderRadius: 12, overflow: "hidden", border: "1px solid rgba(255,255,255,0.16)", background: "rgba(255,255,255,0.06)" }}>
            <div
              style={{
                width: `${Math.max(8, leftPct)}%`,
                background: accent,
                color: "#090d16",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 900,
                fontSize: 18,
              }}
            >
              {leftPct}%
            </div>
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 800,
                fontSize: 15,
                color: "#e2e8f0",
              }}
            >
              {rightPct}%
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10, fontSize: 15, fontWeight: 800 }}>
            <span style={{ color: accent }}>{overlay.title}</span>
            <span style={{ color: "#cbd5e1" }}>{overlay.statSecondaryLabel || overlay.subtitle || ""}</span>
          </div>
        </div>
      );
    }

    const rawStat = overlay.statValue || overlay.title || "100%";
    const numMatch = rawStat.match(/(\d+(?:[.,]\d+)?)/);
    const targetNum = numMatch ? Number(numMatch[1].replace(",", ".")) : 0;
    const prefix = numMatch ? rawStat.slice(0, numMatch.index) : "";
    const suffix = numMatch ? rawStat.slice((numMatch.index || 0) + numMatch[1].length) : "";
    const currentNum = numMatch
      ? (Number.isInteger(targetNum) ? Math.round(targetNum * fillT) : (targetNum * fillT).toFixed(1))
      : rawStat;
    const displayNum = numMatch ? `${prefix}${currentNum}${suffix}` : rawStat;

    return (
      <div
        style={{
          ...customVars,
          position: "absolute",
          top: cardTop,
          left: "50%",
          width: cardW,
          transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
          padding: "20px 24px",
          borderRadius: 22,
          background: "rgba(9, 12, 20, 0.9)",
          border: `2px solid ${accent}`,
          boxShadow: `0 22px 50px rgba(0,0,0,0.6), 0 0 30px ${accent}33`,
          color: "#fff",
          textAlign: "center",
          pointerEvents: "none",
        }}
      >
        {overlay.badge && (
          <div style={{ fontSize: 12, fontWeight: 900, color: accent, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>
            {overlay.badge}
          </div>
        )}
        <div style={{ fontSize: width >= 1000 ? 54 : 46, fontWeight: 900, lineHeight: 1.05, color: accent, textShadow: `0 0 24px ${accent}66` }}>
          {displayNum}
        </div>
        {overlay.statValue && overlay.title && (
          <div style={{ marginTop: 6, fontSize: 18, fontWeight: 800, color: "#ffffff" }}>{overlay.title}</div>
        )}
        {overlay.subtitle && (
          <div style={{ marginTop: 4, fontSize: 14, color: "#cbd5e1" }}>{overlay.subtitle}</div>
        )}
        <div style={{ marginTop: 12, height: 8, borderRadius: 99, background: "rgba(255,255,255,0.14)", overflow: "hidden" }}>
          <div style={{ width: `${Math.round(fillT * 100)}%`, height: "100%", borderRadius: 99, background: accent }} />
        </div>
      </div>
    );
  }

  // 8. Oversized Cursor Click + Ripple
  if (overlay.kind === "oversized_cursor") {
    const cx = Math.round((overlay.targetX ?? 0.52) * width);
    const cy = Math.round((overlay.targetY ?? 0.45) * height);
    const glide = easeExpoOut(clamp01(relMs / 520));
    const startX = width * 0.84;
    const startY = height * 0.62;
    const curX = startX + (cx - startX) * glide;
    const curY = startY + (cy - startY) * glide;
    const clickElapsed = relMs - 500;
    const isClicking = clickElapsed >= 0 && clickElapsed <= 220;
    const cursorScale = isClicking ? 0.82 + Math.abs(clickElapsed - 110) / 550 : 1;
    const rippleP = clamp01(clickElapsed / 520);

    return (
      <AbsoluteFill style={{ opacity: visibility, pointerEvents: "none" }}>
        {clickElapsed > 0 && rippleP < 1 && (
          <div
            style={{
              position: "absolute",
              left: cx - 54,
              top: cy - 54,
              width: 108,
              height: 108,
              borderRadius: "50%",
              border: `3.5px solid ${accent}`,
              opacity: (1 - rippleP) * 0.92,
              transform: `scale(${(0.35 + rippleP * 1.45).toFixed(3)})`,
              boxShadow: `0 0 28px ${accent}`,
            }}
          />
        )}
        {overlay.title && clickElapsed > 60 && (
          <div
            style={{
              position: "absolute",
              left: Math.min(width - 250, Math.max(20, cx - 85)),
              top: Math.max(20, cy - 64),
              padding: "7px 16px",
              borderRadius: 999,
              background: accent,
              color: "#090d16",
              fontWeight: 900,
              fontSize: 16,
              boxShadow: "0 14px 30px rgba(0,0,0,0.5)",
              transform: `scale(${easeBackOut(clamp01((clickElapsed - 60) / 260), 1.5).toFixed(3)})`,
            }}
          >
            {overlay.emoji ? `${overlay.emoji} ` : "✦ "}
            {overlay.title}
          </div>
        )}
        <svg
          width={64}
          height={64}
          viewBox="0 0 48 48"
          style={{
            position: "absolute",
            left: curX - 8,
            top: curY - 6,
            transform: `scale(${cursorScale.toFixed(3)})`,
            filter: "drop-shadow(0 12px 22px rgba(0,0,0,0.65))",
          }}
        >
          <path
            d="M8 5 L38 22 L24 25 L31 40 L24 43 L17 28 L8 36 Z"
            fill="#ffffff"
            stroke="#090d16"
            strokeWidth="3.2"
            strokeLinejoin="round"
          />
        </svg>
      </AbsoluteFill>
    );
  }

  // 9. CTA Comment Pill + Bouncing Downward Arrows
  if (overlay.kind === "cta_comment") {
    const bounce = Math.sin(relMs / 150) * 5;
    const typedCount = overlay.subtitle ? Math.min(overlay.subtitle.length, Math.floor((relMs / 550) * overlay.subtitle.length)) : 0;
    const typedText = overlay.subtitle ? overlay.subtitle.slice(0, typedCount) : "";
    const topPos = isPipWorld ? Math.round(height * 0.28) : Math.round(height * 0.44);

    return (
      <div
        style={{
          ...customVars,
          position: "absolute",
          top: topPos,
          left: "50%",
          transform: `translateX(-50%) scale(${popScale.toFixed(3)})`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          maxWidth: "88%",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            padding: "7px 20px",
            borderRadius: 999,
            background: "rgba(10, 14, 24, 0.92)",
            border: `1.5px solid ${accent}aa`,
            color: "#ffffff",
            fontSize: 15,
            fontWeight: 900,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            boxShadow: `0 12px 28px rgba(0,0,0,0.5), 0 0 18px ${accent}33`,
          }}
        >
          {overlay.badge || "COMMENT"}
        </div>
        <div
          style={{
            padding: "13px 26px",
            borderRadius: 18,
            background: "rgba(9, 12, 20, 0.94)",
            border: `2px solid ${accent}`,
            color: accent,
            fontSize: width >= 1000 ? 30 : 25,
            fontWeight: 900,
            boxShadow: `0 18px 40px rgba(0,0,0,0.58), 0 0 28px ${accent}44`,
            textAlign: "center",
            whiteSpace: "nowrap",
          }}
        >
          {overlay.emoji ? `${overlay.emoji} ` : ""}
          {overlay.title}
        </div>
        {typedText && (
          <div
            style={{
              padding: "6px 14px",
              borderRadius: 10,
              background: "rgba(15, 23, 42, 0.86)",
              border: "1px solid rgba(255,255,255,0.16)",
              color: "#e2e8f0",
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {typedText}
            <span style={{ opacity: Math.floor(relMs / 260) % 2 === 0 ? 1 : 0, color: accent }}>|</span>
          </div>
        )}
        <div
          style={{
            display: "flex",
            gap: 14,
            color: accent,
            fontSize: 22,
            fontWeight: 900,
            transform: `translateY(${bounce.toFixed(1)}px)`,
            textShadow: `0 0 14px ${accent}`,
          }}
        >
          <span>↓</span>
          <span>↓</span>
          <span>↓</span>
        </div>
      </div>
    );
  }

  // 10. Hook Banner (4 preset-aware styles + Waterfall word entry)
  if (overlay.kind === "hook_banner") {
    const hookStyle = defaultHookStyleForPreset(presetId);
    const words = `${overlay.emoji ? `${overlay.emoji} ` : ""}${overlay.title}`.split(/\s+/u).filter(Boolean);

    if (hookStyle === "bar-wipe") {
      const barWipe = easePower4Out(clamp01(relMs / 300));
      return (
        <>
          {motionBlurDefs}
          <div
            style={{
              ...customVars,
              opacity: visibility,
              position: "absolute",
              top: Math.round(height * 0.08),
              left: "50%",
              transform: `translate3d(-50%, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})`,
              width: "88%",
              padding: "16px 22px",
              borderRadius: 16,
              background: "rgba(8, 11, 18, 0.92)",
              borderLeft: `6px solid ${accent}`,
              boxShadow: "0 20px 44px rgba(0,0,0,0.52)",
              color: "#fff",
              overflow: "hidden",
            }}
          >
            <div style={{ position: "absolute", top: 0, left: 0, height: 3, width: `${Math.round(barWipe * 100)}%`, background: accent }} />
            {overlay.badge && (
              <div style={{ fontSize: 12, fontWeight: 900, color: accent, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>
                {overlay.badge}
              </div>
            )}
            <div style={{ fontSize: width >= 1000 ? 33 : 26, fontWeight: 900, lineHeight: 1.2 }}>
              {words.map((w, i) => {
                const wt = easePower4Out(clamp01((relMs - i * 18) / 95));
                return (
                  <span key={i} style={{ display: "inline-block", marginRight: 7, opacity: wt, transform: `translateY(${((1 - wt) * 18).toFixed(1)}px)` }}>
                    {w}
                  </span>
                );
              })}
            </div>
            {overlay.subtitle && <div style={{ marginTop: 5, color: "#cbd5e1", fontSize: 15 }}>{overlay.subtitle}</div>}
          </div>
        </>
      );
    }

    if (hookStyle === "cinema-mask") {
      return (
        <>
          {motionBlurDefs}
          <div
            style={{
              ...customVars,
              opacity: visibility,
              position: "absolute",
              top: Math.round(height * 0.09),
              left: "50%",
              transform: `translate3d(-50%, ${slideOffsetY.toFixed(1)}px, 0)`,
              maxWidth: "88%",
              textAlign: "center",
              color: "#ffffff",
            }}
          >
            {overlay.badge && (
              <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.18em", textTransform: "uppercase", color: accent, marginBottom: 6, textShadow: "0 2px 10px rgba(0,0,0,0.75)" }}>
                {overlay.badge}
              </div>
            )}
            <div style={{ fontSize: width >= 1000 ? 36 : 28, fontWeight: 900, lineHeight: 1.2, textShadow: "0 4px 20px rgba(0,0,0,0.85)" }}>
              {words.map((w, i) => {
                const wt = easePower4Out(clamp01((relMs - i * 18) / 95));
                return (
                  <span key={i} style={{ display: "inline-block", marginRight: 8, opacity: wt, transform: `translateY(${((1 - wt) * 24).toFixed(1)}px)` }}>
                    {w}
                  </span>
                );
              })}
            </div>
            {overlay.subtitle && (
              <div style={{ marginTop: 6, color: "#e2e8f0", fontSize: 15, fontWeight: 600, textShadow: "0 2px 10px rgba(0,0,0,0.8)" }}>
                {overlay.subtitle}
              </div>
            )}
          </div>
        </>
      );
    }

    const isGlassPill = hookStyle === "glass-pill";
    return (
      <>
        {motionBlurDefs}
        <div
          style={{
            ...customVars,
            opacity: visibility,
            position: "absolute",
            top: Math.round(height * 0.075),
            left: "50%",
            transform: `translate3d(-50%, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})`,
            maxWidth: "88%",
            padding: isGlassPill ? "12px 22px" : "14px 24px",
            borderRadius: isGlassPill ? 999 : 20,
            background: isGlassPill ? "rgba(12, 18, 32, 0.8)" : "rgba(12, 15, 24, 0.9)",
            border: `2px solid ${accent}`,
            boxShadow: `0 18px 42px rgba(0,0,0,0.5), 0 0 24px ${accent}33`,
            color: "#fff",
            textAlign: "center",
          }}
        >
          {overlay.badge && (
            <div
              style={{
                display: "inline-block",
                padding: "3px 10px",
                marginBottom: 6,
                borderRadius: 999,
                background: accent,
                color: "#090d16",
                fontSize: 12.5,
                fontWeight: 900,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
              }}
            >
              {overlay.badge}
            </div>
          )}
          <div style={{ fontSize: width >= 1000 ? 34 : 27, fontWeight: 900, lineHeight: 1.2 }}>
            {words.map((w, i) => {
              const wt = easeBackOut(clamp01((relMs - i * 18) / 95), 1.35);
              return (
                <span key={i} style={{ display: "inline-block", marginRight: 7, opacity: clamp01((relMs - i * 18) / 95), transform: `translateY(${((1 - wt) * 18).toFixed(1)}px)` }}>
                  {w}
                </span>
              );
            })}
          </div>
          {overlay.subtitle && (
            <div style={{ marginTop: 5, color: "#e2e8f0", fontSize: 15 }}>{overlay.subtitle}</div>
          )}
        </div>
      </>
    );
  }

  // 11. Product Card with Staged Waterfall Reveal
  if (overlay.kind === "product_card") {
    const isStage3d = overlay.layout === "stage-3d";
    const rotY = isStage3d ? Number((-11 + easePower4Out(progress) * 14).toFixed(2)) : 0;
    const rotX = isStage3d ? Number((6 - easePower4Out(progress) * 7).toFixed(2)) : 0;
    const posStyle: CSSProperties =
      overlay.layout === "floating-left"
        ? { top: Math.round(height * 0.16), left: 26, transform: `translate3d(${slideOffsetX.toFixed(1)}px, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})` }
        : overlay.layout === "split-top"
          ? { top: Math.round(height * 0.08), left: "50%", width: "88%", maxWidth: "88%", transform: `translate3d(-50%, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})` }
          : overlay.layout === "center-pop"
            ? { top: Math.round(height * 0.22), left: "50%", transform: `translate3d(-50%, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})` }
            : isStage3d
              ? {
                top: Math.round(height * 0.15),
                right: 28,
                transform: `translate3d(${slideOffsetX.toFixed(1)}px, ${slideOffsetY.toFixed(1)}px, 0) perspective(1050px) rotateY(${rotY}deg) rotateX(${rotX}deg) scale(${popScale.toFixed(3)})`,
              }
              : { top: Math.round(height * 0.16), right: 26, transform: `translate3d(${slideOffsetX.toFixed(1)}px, ${slideOffsetY.toFixed(1)}px, 0) scale(${popScale.toFixed(3)})` };

    const imgUrl = overlay.imageId
      ? `/api/auto-edit/${encodeURIComponent(jobId)}/media?kind=image&imageId=${encodeURIComponent(overlay.imageId)}`
      : "";

    const safeDomId = `hf-live-${safeId}`;
    const thumbReveal = easeBackOut(clamp01((relMs - 50) / 220), 1.35);
    const titleReveal = easePower4Out(clamp01((relMs - 100) / 220));
    const subReveal = easePower4Out(clamp01((relMs - 160) / 220));

    return (
      <>
        {motionBlurDefs}
        <div
          id={safeDomId}
          style={{
            ...customVars,
            ...posStyle,
            position: "absolute",
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "14px 16px",
            borderRadius: 22,
            background: isStage3d
              ? "linear-gradient(135deg, rgba(12,17,30,0.94) 0%, rgba(25,35,54,0.88) 100%)"
              : "rgba(12, 17, 30, 0.88)",
            border: `1.5px solid ${isStage3d ? accent : "rgba(255,255,255,0.22)"}`,
            boxShadow: isStage3d
              ? `0 26px 56px rgba(0,0,0,0.62), 0 0 28px ${accent}33`
              : "0 20px 44px rgba(0,0,0,0.48)",
            color: "#fff",
            overflow: "hidden",
            maxWidth: overlay.layout === "split-top" ? "88%" : Math.round(width * 0.78),
          }}
        >
          {isStage3d && (
            <div
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${Math.round(-35 + progress * 150)}%`,
                width: "32%",
                background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.16), transparent)",
                transform: "skewX(-22deg)",
                pointerEvents: "none",
              }}
            />
          )}
          {overlay.hyperframesCss && (
            <style>{`#${safeDomId} { ${overlay.hyperframesCss} }`}</style>
          )}
          {imgUrl && (
            <img
              src={imgUrl}
              alt={overlay.title}
              style={{
                width: width >= 1000 ? 114 : 94,
                height: width >= 1000 ? 114 : 94,
                borderRadius: 16,
                objectFit: "cover",
                background: "#fff",
                flexShrink: 0,
                border: `2px solid ${accent}`,
                transform: `scale(${(0.84 + 0.16 * thumbReveal).toFixed(3)})`,
                opacity: clamp01((relMs - 40) / 140),
              }}
            />
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4, flexWrap: "wrap", opacity: clamp01((relMs - 60) / 160) }}>
              {overlay.badge && (
                <span
                  style={{
                    padding: "2px 9px",
                    borderRadius: 999,
                    background: accent,
                    color: "#090d16",
                    fontSize: 11,
                    fontWeight: 800,
                    textTransform: "uppercase",
                  }}
                >
                  {overlay.badge}
                </span>
              )}
              {overlay.priceTag && (
                <span
                  style={{
                    padding: "2px 9px",
                    borderRadius: 999,
                    background: "rgba(251,191,36,0.22)",
                    color: "#fde68a",
                    fontSize: 12,
                    fontWeight: 800,
                  }}
                >
                  {overlay.priceTag}
                </span>
              )}
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.22, opacity: titleReveal, transform: `translateY(${((1 - titleReveal) * 10).toFixed(1)}px)` }}>
              {overlay.emoji ? `${overlay.emoji} ` : ""}
              {overlay.title}
            </div>
            {overlay.subtitle && (
              <div style={{ marginTop: 4, color: "#cbd5e1", fontSize: 14, lineHeight: 1.35, opacity: subReveal, transform: `translateY(${((1 - subReveal) * 8).toFixed(1)}px)` }}>
                {overlay.subtitle}
              </div>
            )}
            {overlay.hyperframesHtml && (
              <div dangerouslySetInnerHTML={{ __html: overlay.hyperframesHtml }} />
            )}
          </div>
        </div>
      </>
    );
  }

  const callout = computeAutoEditCalloutMotion(relMs, durMs);
  return (
    <div
      data-auto-edit-callout=""
      style={{
        position: "absolute",
        top: Math.round(height * 0.14),
        left: "50%",
        transform: `translate3d(-50%, ${callout.offsetY.toFixed(2)}px, 0) scale(${callout.scale.toFixed(3)})`,
        opacity: callout.opacity,
        maxWidth: "84%",
        boxSizing: "border-box",
        padding: "10px 20px 13px",
        borderRadius: 16,
        background: "rgba(10, 14, 24, 0.92)",
        border: "1px solid rgba(255, 255, 255, 0.18)",
        color: "#fff",
        fontSize: 21,
        fontWeight: 800,
        textAlign: "center",
        overflowWrap: "anywhere",
        boxShadow: "0 14px 32px rgba(0, 0, 0, 0.44)",
      }}
    >
      {overlay.emoji ? `${overlay.emoji} ` : ""}
      {overlay.title}
      <span aria-hidden="true" style={{
        position: "absolute",
        bottom: 0,
        height: 2,
        left: 12,
        right: 12,
        borderRadius: 99,
        background: accent,
        transform: `scaleX(${callout.lineScale.toFixed(3)})`,
        transformOrigin: "left",
      }} />
    </div>
  );
}

function DemoArollCanvas({
  demoTheme,
  segment,
  currentTimeMs,
  isPortrait,
  isBlurredBg = false,
}: {
  demoTheme: AutoEditDemoTheme;
  segment: ComputedTimelineSegment;
  currentTimeMs: number;
  isPortrait: boolean;
  isBlurredBg?: boolean;
}) {
  const accent = demoTheme.accentHex || "#38bdf8";
  const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs / 360);
  const isScreencast = demoTheme.kind === "screencast-ui" || demoTheme.kind === "vox-board";

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        background: `radial-gradient(circle at 22% 24%, ${accent}33, transparent 54%), radial-gradient(circle at 80% 78%, rgba(99,102,241,0.3), transparent 56%), linear-gradient(155deg, #0b1120 0%, #111827 52%, #090d16 100%)`,
        transform: isBlurredBg ? "scale(1.12)" : undefined,
        filter: isBlurredBg ? "blur(24px) brightness(0.5)" : undefined,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        padding: isPortrait ? "34px 28px" : "26px 46px",
        color: "#f8fafc",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)",
          backgroundSize: "42px 42px",
          pointerEvents: "none",
        }}
      />

      {!isBlurredBg && segment.stageMode !== "pip-world" && (
        <div
          style={{
            position: "absolute",
            top: isPortrait ? 20 : 16,
            left: 20,
            right: 20,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 13,
            fontWeight: 800,
            color: "#cbd5e1",
            zIndex: 2,
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "5px 12px",
              borderRadius: 999,
              background: "rgba(15, 23, 42, 0.78)",
              border: `1px solid ${accent}66`,
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: 99, background: "#ef4444", opacity: 0.55 + pulse * 0.45 }} />
            DEMO A-ROLL · {demoTheme.presenterTitle}
          </span>
          <span
            style={{
              padding: "5px 11px",
              borderRadius: 999,
              background: "rgba(15, 23, 42, 0.78)",
              border: "1px solid rgba(255,255,255,0.16)",
              color: accent,
            }}
          >
            Zoom {segment.zoom.toFixed(2)}x
          </span>
        </div>
      )}

      {isScreencast && segment.stageMode !== "pip-world" ? (
        <div
          style={{
            position: "relative",
            width: isPortrait ? "92%" : "82%",
            borderRadius: 18,
            background: "rgba(15, 23, 42, 0.92)",
            border: `1.5px solid ${accent}66`,
            boxShadow: "0 24px 54px rgba(0,0,0,0.55)",
            padding: isPortrait ? 18 : 22,
            display: "grid",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: "#fb7185" }} />
            <span style={{ width: 10, height: 10, borderRadius: 99, background: "#fbbf24" }} />
            <span style={{ width: 10, height: 10, borderRadius: 99, background: "#34d399" }} />
            <span style={{ marginLeft: 8, fontSize: 12, color: "#94a3b8", fontWeight: 700 }}>
              {demoTheme.presenterSubtitle}
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div style={{ padding: 12, borderRadius: 12, background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.08)" }}>
              <div style={{ width: "55%", height: 8, borderRadius: 99, background: "rgba(255,255,255,0.25)", marginBottom: 8 }} />
              <div style={{ width: "85%", height: 8, borderRadius: 99, background: "rgba(255,255,255,0.12)" }} />
            </div>
            <div style={{ padding: 12, borderRadius: 12, background: `${accent}22`, border: `1.5px solid ${accent}` }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: accent }}>✦ Tạo Workflow AI</div>
              <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 4 }}>Tự động 1 chạm</div>
            </div>
          </div>
          <div style={{ padding: 12, borderRadius: 12, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.09)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>Model: Gemini Auto Director</span>
            <span style={{ fontSize: 12, fontWeight: 800, color: accent }}>Đang kích hoạt</span>
          </div>
        </div>
      ) : (
        <div
          style={{
            position: "relative",
            width: isPortrait ? "88%" : "74%",
            display: "grid",
            justifyItems: "center",
            gap: 12,
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: segment.stageMode === "pip-world" ? 86 : isPortrait ? 132 : 112,
              height: segment.stageMode === "pip-world" ? 86 : isPortrait ? 132 : 112,
              borderRadius: "50%",
              background: `linear-gradient(145deg, ${accent}55, rgba(15,23,42,0.95))`,
              border: `3px solid ${accent}`,
              boxShadow: `0 0 42px ${accent}44`,
              display: "grid",
              placeItems: "center",
            }}
          >
            <svg width="46" height="46" viewBox="0 0 48 48" fill="none">
              <circle cx="24" cy="18" r="8" fill="#f8fafc" fillOpacity="0.92" />
              <path d="M10 40c1.8-7.5 7.4-11 14-11s12.2 3.5 14 11" fill="#f8fafc" fillOpacity="0.88" />
            </svg>
          </div>
          {segment.stageMode !== "pip-world" && (
            <>
              <div style={{ fontSize: isPortrait ? 20 : 22, fontWeight: 900, color: "#ffffff", lineHeight: 1.25 }}>
                {demoTheme.presenterSubtitle}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 5, height: 34 }}>
                {Array.from({ length: 16 }, (_, idx) => {
                  const barH = Math.round(10 + 22 * Math.abs(Math.sin(currentTimeMs / 170 + idx * 0.7)));
                  return (
                    <span
                      key={idx}
                      style={{
                        width: 5,
                        height: barH,
                        borderRadius: 99,
                        background: idx % 3 === 0 ? accent : "rgba(248, 250, 252, 0.55)",
                      }}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function AutoEditRemotionComposition({
  jobId,
  timeline,
  videos = [],
  captionStyle,
  visualTheme,
  presetId,
  showProgressBar = true,
  safeZoneGuard,
  showSafeZoneGuide,
  aspectRatio,
  verticalFit = "auto",
  motionBlur = true,
  demoTheme,
}: AutoEditPlayerProps) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const currentTimeMs = (frame / fps) * 1000;
  const clipMetaById = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);
  const resolvedThemeId = visualTheme || defaultThemeForPreset(presetId);
  const globalTheme = AUTO_EDIT_THEMES[resolvedThemeId] || AUTO_EDIT_THEMES["amber-neon"];
  const pip = useMemo(() => computePipGeometry(width, height, safeZoneGuard), [width, height, safeZoneGuard]);

  const activeSegmentIdx = timeline.keptSegments.findIndex(
    (s) => currentTimeMs >= s.timelineStartMs && currentTimeMs < s.timelineEndMs,
  );
  const activeSegment = activeSegmentIdx >= 0 ? timeline.keptSegments[activeSegmentIdx] : undefined;
  const activeThemeId = activeSegment?.visualTheme || resolvedThemeId;
  const theme = AUTO_EDIT_THEMES[activeThemeId] || globalTheme;
  const activeCaptionStyle = activeSegment?.captionStyle || captionStyle;
  const activePresetId = activeSegment?.presetId || presetId;

  const enrichedPages = useMemo(
    () => buildSegmentedCaptionPages(
      timeline.words,
      timeline.keptSegments,
      captionStyle,
      (color) => accentColorHex(color, globalTheme.accent),
    ),
    [timeline.words, timeline.keptSegments, captionStyle, globalTheme.accent],
  );

  const activeSpotlight = timeline.overlays.find(
    (ov) => ov.kind === "spotlight_box" && currentTimeMs >= ov.timelineStartMs && currentTimeMs <= ov.timelineEndMs,
  );

  const activePage = enrichedPages.find((p) => currentTimeMs >= p.startMs && currentTimeMs <= p.endMs);
  const isActivePip = activeSegment?.stageMode === "pip-world";
  const safeBottomPx = isActivePip
    ? pip.captionBottomPx
    : safeZoneGuard && aspectRatio === "9:16"
      ? Math.round(height * 0.22)
      : Math.round(height * 0.1);

  return (
    <AbsoluteFill style={{ backgroundColor: theme.bgDeep, overflow: "hidden" }}>
      {/* Layer 1: Smart-Cut Video Segments + Dual-Mode PiP World + Velocity-Matched Transitions */}
      {timeline.keptSegments.map((seg, segIdx) => {
        const segTheme = AUTO_EDIT_THEMES[seg.visualTheme || resolvedThemeId] || globalTheme;
        const segColorGrade = defaultColorGradeCssForPreset(seg.presetId || presetId);
        const fromFrame = Math.round((seg.timelineStartMs / 1000) * fps);
        const endFrame = Math.round((seg.timelineEndMs / 1000) * fps);
        const durationInFrames = Math.max(1, endFrame - fromFrame);
        const startFrom = Math.round((seg.sourceStartMs / 1000) * fps);
        const endAt = Math.max(startFrom + 1, Math.round((seg.sourceEndMs / 1000) * fps));
        const localMs = Math.max(0, currentTimeMs - seg.timelineStartMs);
        const nextSeg = segIdx < timeline.keptSegments.length - 1 ? timeline.keptSegments[segIdx + 1] : undefined;
        const cam = computeSegmentCameraAndSeam({
          seg,
          nextSeg,
          localMs,
          durMs: seg.durationMs,
          width,
          height,
          enableMotionBlur: motionBlur,
          activeSpotlight,
        });

        const isDemoMode = videos.length === 0 && Boolean(demoTheme);
        const videoSrc = `/api/auto-edit/${encodeURIComponent(jobId)}/media?kind=video&clipId=${encodeURIComponent(seg.clipId)}`;
        const clipMeta = clipMetaById.get(seg.clipId);
        const isLandscapeSource = isDemoMode
          ? true
          : clipMeta?.width && clipMeta?.height
            ? clipMeta.width > clipMeta.height * 1.12
            : clipMeta?.aspectRatio === "16:9";
        const isPipWorld = seg.stageMode === "pip-world";
        const previousStage = timeline.keptSegments[segIdx - 1]?.stageMode;
        const pipReveal = previousStage === "pip-world"
          ? 1
          : 0.76 + 0.24 * easePower3Out(localMs / AUTO_EDIT_PIP_REVEAL_MS);
        const pipRadius = pip.pipSize / 2 * pipReveal;
        const useAuroraStage = !isPipWorld && verticalFit === "aurora-3d";
        const useVerticalBlurCanvas =
          !isPipWorld &&
          !useAuroraStage &&
          aspectRatio === "9:16" &&
          (verticalFit === "blur-fit" || (verticalFit === "auto" && isLandscapeSource));
        const isPortraitCanvas = height > width;
        const segBlurId = `seg-blur-${sanitizeOverlayId(seg.id, `s${segIdx}`)}`;
        const useSegBlur = motionBlur && (cam.blurX > 0.6 || cam.blurY > 0.6);
        return (
          <Sequence key={seg.id} from={fromFrame} durationInFrames={durationInFrames}>
            <AbsoluteFill style={{ overflow: "hidden", backgroundColor: segTheme.bgDeep }}>
              {useSegBlur && (
                <svg width={0} height={0} style={{ position: "absolute" }}>
                  <defs>
                    <filter id={segBlurId}>
                      <feGaussianBlur in="SourceGraphic" stdDeviation={`${cam.blurX},${cam.blurY}`} />
                    </filter>
                  </defs>
                </svg>
              )}

              {isPipWorld ? (
                <>
                  <MotionWorldBackdrop height={height} theme={segTheme} dividerY={pip.dividerY} />
                  <div
                    style={{
                      position: "absolute",
                      left: pip.leftX,
                      top: pip.topY,
                      width: pip.pipSize,
                      height: pip.pipSize,
                      borderRadius: "50%",
                      overflow: "hidden",
                      clipPath: `circle(${pipRadius.toFixed(2)}px)`,
                      zIndex: 4,
                    }}
                  >
                    {isDemoMode && demoTheme ? (
                      <DemoArollCanvas
                        demoTheme={demoTheme}
                        segment={seg}
                        currentTimeMs={currentTimeMs}
                        isPortrait={false}
                      />
                    ) : (
                      <Html5Video
                        src={videoSrc}
                        startFrom={startFrom}
                        endAt={endAt}
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                          filter: segColorGrade,
                          transform: `scale(${cam.scale})`,
                          transformOrigin: `${Math.round(cam.focusX * 100)}% ${Math.round(cam.focusY * 100)}%`,
                        }}
                      />
                    )}
                  </div>
                  <div aria-hidden="true" style={{
                    position: "absolute",
                    left: pip.cx - pipRadius - 2,
                    top: pip.cy - pipRadius - 2,
                    width: pipRadius * 2 + 4,
                    height: pipRadius * 2 + 4,
                    boxSizing: "border-box",
                    border: `4px solid ${segTheme.accent}`,
                    borderRadius: "50%",
                    boxShadow: `0 0 18px ${segTheme.glowRgba}`,
                    pointerEvents: "none",
                    zIndex: 5,
                  }} />
                </>
              ) : (
                <AbsoluteFill
                  style={{
                    transform: `translate3d(${cam.tx}px, ${cam.ty}px, 0)`,
                    filter: useSegBlur ? `url(#${segBlurId})` : undefined,
                  }}
                >
                  {useAuroraStage ? (
                    <>
                      <AutoEditThreeBackdrop width={width} height={height} />
                      <AbsoluteFill style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: aspectRatio === "9:16" ? "0 14px" : "24px 44px" }}>
                        <div
                          style={{
                            width: "100%",
                            aspectRatio: isDemoMode ? "16 / 9" : undefined,
                            borderRadius: 18,
                            overflow: "hidden",
                            border: `1.5px solid ${segTheme.borderRgba}`,
                            boxShadow: `0 28px 64px rgba(0,0,0,0.68), 0 0 40px ${segTheme.glowRgba}`,
                            transform: "perspective(1200px)",
                          }}
                        >
                          {isDemoMode && demoTheme ? (
                            <DemoArollCanvas
                              demoTheme={demoTheme}
                              segment={seg}
                              currentTimeMs={currentTimeMs}
                              isPortrait={false}
                            />
                          ) : (
                            <Html5Video
                              src={videoSrc}
                              startFrom={startFrom}
                              endAt={endAt}
                              style={{
                                width: "100%",
                                height: "auto",
                                display: "block",
                                filter: segColorGrade,
                                transform: `scale(${cam.scale})`,
                                transformOrigin: `${Math.round(cam.focusX * 100)}% ${Math.round(cam.focusY * 100)}%`,
                              }}
                            />
                          )}
                        </div>
                      </AbsoluteFill>
                    </>
                  ) : useVerticalBlurCanvas ? (
                    <>
                      {isDemoMode && demoTheme ? (
                        <div style={{ position: "absolute", inset: 0 }}>
                          <DemoArollCanvas
                            demoTheme={demoTheme}
                            segment={seg}
                            currentTimeMs={currentTimeMs}
                            isPortrait={isPortraitCanvas}
                            isBlurredBg
                          />
                        </div>
                      ) : (
                        <Html5Video
                          src={videoSrc}
                          startFrom={startFrom}
                          endAt={endAt}
                          muted
                          style={{
                            position: "absolute",
                            inset: 0,
                            width: "100%",
                            height: "100%",
                            objectFit: "cover",
                            filter: "blur(26px) brightness(0.52)",
                            transform: "scale(1.12)",
                          }}
                        />
                      )}
                      <AbsoluteFill style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <div
                          style={{
                            width: "100%",
                            aspectRatio: isDemoMode ? "16 / 9" : undefined,
                            overflow: "hidden",
                            boxShadow: "0 18px 44px rgba(0,0,0,0.55)",
                          }}
                        >
                          {isDemoMode && demoTheme ? (
                            <DemoArollCanvas
                              demoTheme={demoTheme}
                              segment={seg}
                              currentTimeMs={currentTimeMs}
                              isPortrait={false}
                            />
                          ) : (
                            <Html5Video
                              src={videoSrc}
                              startFrom={startFrom}
                              endAt={endAt}
                              style={{
                                width: "100%",
                                height: "auto",
                                display: "block",
                                filter: segColorGrade,
                                transform: `scale(${cam.scale})`,
                                transformOrigin: `${Math.round(cam.focusX * 100)}% ${Math.round(cam.focusY * 100)}%`,
                              }}
                            />
                          )}
                        </div>
                      </AbsoluteFill>
                    </>
                  ) : isDemoMode && demoTheme ? (
                    <div
                      style={{
                        width: "100%",
                        height: "100%",
                        transform: `scale(${cam.scale})`,
                        transformOrigin: `${Math.round(cam.focusX * 100)}% ${Math.round(cam.focusY * 100)}%`,
                      }}
                    >
                      <DemoArollCanvas
                        demoTheme={demoTheme}
                        segment={seg}
                        currentTimeMs={currentTimeMs}
                        isPortrait={isPortraitCanvas}
                      />
                    </div>
                  ) : (
                    <Html5Video
                      src={videoSrc}
                      startFrom={startFrom}
                      endAt={endAt}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: Boolean(isLandscapeSource) && width > height && seg.zoom <= 1.02 ? "contain" : "cover",
                        filter: segColorGrade,
                        transform: `scale(${cam.scale})`,
                        transformOrigin: `${Math.round(cam.focusX * 100)}% ${Math.round(cam.focusY * 100)}%`,
                      }}
                    />
                  )}
                </AbsoluteFill>
              )}

              {cam.flashAlpha > 0.01 && (
                <AbsoluteFill
                  style={{
                    background: `radial-gradient(circle at 50% 45%, rgba(255, 245, 220, ${cam.flashAlpha}), ${segTheme.glowRgba})`,
                    pointerEvents: "none",
                  }}
                />
              )}
            </AbsoluteFill>
          </Sequence>
        );
      })}

      {/* Layer 1.5: Synchronized Sound Effects (SFX) from assets/sfx */}
      {timeline.sfxEvents.map((sfx) => {
        const fromFrame = Math.round((sfx.timelineStartMs / 1000) * fps);
        const durationInFrames = Math.max(3, Math.round((sfx.durationMs / 1000) * fps));
        const linearVol = Math.min(1, Math.max(0.02, Math.pow(10, (sfx.volumeDb - sfx.peakDb) / 20)));
        return (
          <Sequence key={sfx.id} from={fromFrame} durationInFrames={durationInFrames}>
            <Html5Audio
              src={`/api/auto-edit/sfx/${encodeURIComponent(sfx.sfxId)}`}
              volume={linearVol}
            />
          </Sequence>
        );
      })}

      {/* Layer 2: HyperFrames Product Cards, Hook Banners & Illustrated Viral Overlays */}
      {timeline.overlays.map((ov) => {
        const fromFrame = Math.round((ov.timelineStartMs / 1000) * fps);
        const endFrame = Math.round((ov.timelineEndMs / 1000) * fps);
        const durationInFrames = Math.max(1, endFrame - fromFrame);
        return (
          <Sequence key={ov.id} from={fromFrame} durationInFrames={durationInFrames}>
            <OverlayLayer
              jobId={jobId}
              overlay={ov}
              motionBlur={motionBlur}
              theme={theme}
              presetId={activePresetId}
              isPipWorld={isActivePip}
            />
          </Sequence>
        );
      })}

      {/* Layer 2.5: Chapter Bumper on template/chapter switches */}
      {activeSegment?.chapterTitle && (() => {
        const localMs = Math.max(0, currentTimeMs - activeSegment.timelineStartMs);
        if (localMs >= 1_600) return null;
        const enterP = easePower4Out(clamp01(localMs / 240));
        const exitP = 1 - easePower3In(clamp01((localMs - 1_320) / 260));
        const op = Math.min(enterP, exitP);
        return (
          <div
            style={{
              position: "absolute",
              top: 26,
              left: 22,
              padding: "6px 14px",
              borderRadius: 999,
              background: "rgba(9, 12, 20, 0.88)",
              border: `1.5px solid ${theme.accent}`,
              color: theme.accentSoft,
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: "0.03em",
              opacity: op,
              transform: `translate3d(${((1 - enterP) * -28).toFixed(1)}px, 0, 0)`,
              boxShadow: `0 10px 24px rgba(0,0,0,0.45), 0 0 16px ${theme.glowRgba}`,
              pointerEvents: "none",
              zIndex: 24,
            }}
          >
            {activeSegment.chapterTitle}
          </div>
        );
      })()}

      {/* Layer 3: 8 High-Retention Caption Styles with Elastic Per-Word Pop */}
      {activePage && activePage.tokens.length > 0 && (() => {
        return (
          <div
            style={{
              position: "absolute",
              left: "6%",
              right: safeZoneGuard && aspectRatio === "9:16" ? "14%" : "6%",
              bottom: safeBottomPx,
              display: "flex",
              justifyContent: "center",
              pointerEvents: "none",
              zIndex: 20,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                width: "fit-content",
                maxWidth: "100%",
                flexWrap: "wrap",
                justifyContent: "center",
                alignItems: "center",
                gap: activeCaptionStyle === "hormozi-box" ? "6px 10px" : activeCaptionStyle === "emphasis-pill" ? "4px 9px" : "8px 14px",
                textAlign: "center",
                ...(activeCaptionStyle === "clean-pill"
                  ? {
                    padding: "9px 22px",
                    borderRadius: 16,
                    background: "rgba(10, 14, 24, 0.84)",
                    border: "1px solid rgba(255, 255, 255, 0.16)",
                    boxShadow: "0 10px 28px rgba(0, 0, 0, 0.45)",
                  }
                  : activeCaptionStyle === "emphasis-pill"
                    ? {
                      padding: "8px 16px",
                      borderRadius: 12,
                      background: "rgba(10, 12, 18, 0.88)",
                    }
                    : {}),
              }}
            >
              {activePage.tokens.map((tok, idx) => {
                const isCurrent = currentTimeMs >= tok.fromMs && currentTimeMs <= tok.toMs + 65;
                const isPast = currentTimeMs > tok.toMs + 65;
                const wordElapsed = Math.max(0, currentTimeMs - tok.fromMs);
                const popCurve = isCurrent ? easeBackOut(clamp01(wordElapsed / 130), 1.6) : 0;
                const activeColor = tok.color || theme.accent;
                const baseFontSize = width >= 1000 ? 36 : 31;

                if (activeCaptionStyle === "hormozi-box") {
                  return (
                    <span
                      key={`${tok.fromMs}_${idx}`}
                      style={{
                        display: "inline-block",
                        fontSize: baseFontSize,
                        fontWeight: 900,
                        lineHeight: 1.15,
                        textTransform: "uppercase",
                        padding: isCurrent ? "3px 10px" : "3px 4px",
                        borderRadius: 10,
                        background: isCurrent ? activeColor : "transparent",
                        color: isCurrent ? theme.textOnAccent : "#ffffff",
                        transform: isCurrent ? `scale(${(0.95 + 0.16 * popCurve).toFixed(3)})` : "scale(1)",
                        textShadow: isCurrent ? "none" : "0 3px 0 #090d16, 0 -2px 0 #090d16, 3px 0 0 #090d16, -3px 0 0 #090d16, 0 8px 20px rgba(0,0,0,0.65)",
                      }}
                    >
                      {tok.text.trim()}
                      {isCurrent && tok.emoji ? ` ${tok.emoji}` : ""}
                    </span>
                  );
                }

                if (activeCaptionStyle === "emphasis-pill") {
                  const isHighlighted = Boolean(tok.color) && currentTimeMs >= tok.fromMs;
                  return (
                    <span
                      key={`${tok.fromMs}_${idx}`}
                      style={{
                        display: "inline-block",
                        fontSize: width >= 1000 ? 34 : 28,
                        fontWeight: 800,
                        lineHeight: 1.18,
                        color: isHighlighted ? activeColor : "#ffffff",
                        transform: isHighlighted && isCurrent ? `scale(${(1 + 0.05 * popCurve).toFixed(3)})` : "scale(1)",
                        overflowWrap: "anywhere",
                        maxWidth: "100%",
                      }}
                    >
                      {tok.text.trim()}
                    </span>
                  );
                }

                if (activeCaptionStyle === "karaoke-glow") {
                  return (
                    <span
                      key={`${tok.fromMs}_${idx}`}
                      style={{
                        display: "inline-block",
                        fontSize: baseFontSize - 2,
                        fontWeight: 800,
                        lineHeight: 1.22,
                        opacity: isCurrent || isPast ? 1 : 0.5,
                        color: isCurrent ? activeColor : "#f8fafc",
                        transform: isCurrent ? `translateY(${(-2.5 * popCurve).toFixed(1)}px) scale(${(1 + 0.06 * popCurve).toFixed(3)})` : "scale(1)",
                        textShadow: isCurrent
                          ? `0 0 18px ${activeColor}, 0 3px 10px rgba(0,0,0,0.75)`
                          : "0 2px 10px rgba(0,0,0,0.72)",
                      }}
                    >
                      {tok.text.trim()}
                      {isCurrent && tok.emoji ? ` ${tok.emoji}` : ""}
                    </span>
                  );
                }

                if (activeCaptionStyle === "impact-slam") {
                  const isKeyword = Boolean(tok.color);
                  const slamScale = isKeyword
                    ? 1.22 + (isCurrent ? 0.1 * popCurve : 0)
                    : isCurrent
                      ? 1 + 0.12 * popCurve
                      : 1;
                  return (
                    <span
                      key={`${tok.fromMs}_${idx}`}
                      style={{
                        position: "relative",
                        display: "inline-block",
                        fontSize: baseFontSize,
                        fontWeight: 900,
                        lineHeight: 1.18,
                        textTransform: isKeyword ? "uppercase" : "none",
                        color: isKeyword || isCurrent ? activeColor : "#ffffff",
                        transform: `scale(${slamScale.toFixed(3)}) ${isKeyword ? "rotate(-2deg)" : ""}`,
                        margin: isKeyword ? "0 6px" : "0",
                        textShadow:
                          "0 4px 0 #090d16, 0 -3px 0 #090d16, 4px 0 0 #090d16, -4px 0 0 #090d16, 0 10px 24px rgba(0,0,0,0.72)",
                      }}
                    >
                      {isKeyword && tok.emoji && (
                        <span style={{ position: "absolute", top: -26, left: "50%", transform: "translateX(-50%)", fontSize: 22 }}>
                          {tok.emoji}
                        </span>
                      )}
                      {tok.text.trim()}
                    </span>
                  );
                }

                if (activeCaptionStyle === "cinema-editorial") {
                  return (
                    <span
                      key={`${tok.fromMs}_${idx}`}
                      style={{
                        display: "inline-block",
                        fontSize: width >= 1000 ? 30 : 26,
                        fontWeight: 700,
                        letterSpacing: "0.02em",
                        lineHeight: 1.28,
                        color: isCurrent ? theme.accentSoft : "#f8fafc",
                        borderBottom: isCurrent && tok.color ? `2px solid ${activeColor}` : "2px solid transparent",
                        textShadow: "0 2px 14px rgba(0,0,0,0.85), 0 1px 3px rgba(0,0,0,0.9)",
                      }}
                    >
                      {tok.text.trim()}
                    </span>
                  );
                }

                // Default: karaoke-pop / clean-pill / minimal-line
                const popScaleVal = activeCaptionStyle === "karaoke-pop" && isCurrent
                  ? 1 + 0.14 * popCurve
                  : 1;
                const popLift = activeCaptionStyle === "karaoke-pop" && isCurrent ? -2 * popCurve : 0;

                return (
                  <span
                    key={`${tok.fromMs}_${idx}`}
                    style={{
                      display: "inline-block",
                      fontSize: activeCaptionStyle === "minimal-line" ? baseFontSize - 4 : baseFontSize,
                      fontWeight: activeCaptionStyle === "minimal-line" ? 700 : 900,
                      lineHeight: 1.2,
                      color: isCurrent ? activeColor : "#ffffff",
                      transform: `translateY(${popLift.toFixed(1)}px) scale(${popScaleVal.toFixed(3)})`,
                      textShadow:
                        activeCaptionStyle === "minimal-line"
                          ? "0 2px 10px rgba(0,0,0,0.85)"
                          : "0 3px 0 #090d16, 0 -2px 0 #090d16, 3px 0 0 #090d16, -3px 0 0 #090d16, 0 8px 20px rgba(0,0,0,0.65)",
                    }}
                  >
                    {tok.text.trim()}
                    {isCurrent && tok.emoji ? ` ${tok.emoji}` : ""}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Layer 4: Retention Chapter Progress Bar */}
      {showProgressBar && timeline.totalDurationMs > 0 && timeline.keptSegments.length > 0 && (
        <div
          style={{
            position: "absolute",
            top: 10,
            left: 22,
            right: 22,
            height: 4,
            display: "flex",
            gap: 4,
            pointerEvents: "none",
            zIndex: 25,
          }}
        >
          {timeline.keptSegments.map((seg) => {
            const segTheme = AUTO_EDIT_THEMES[seg.visualTheme || resolvedThemeId] || globalTheme;
            const flexWeight = Math.max(1, seg.durationMs);
            const segProg = clamp01((currentTimeMs - seg.timelineStartMs) / Math.max(1, seg.durationMs));
            return (
              <div
                key={seg.id}
                style={{
                  flex: flexWeight,
                  height: "100%",
                  borderRadius: 99,
                  background: "rgba(255,255,255,0.22)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${(segProg * 100).toFixed(1)}%`,
                    height: "100%",
                    background: segTheme.accent,
                    boxShadow: `0 0 8px ${segTheme.accent}`,
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Social Safe-Zone Guide Overlay */}
      {showSafeZoneGuide && aspectRatio === "9:16" && (
        <AbsoluteFill style={{ pointerEvents: "none", zIndex: 30 }}>
          <div
            style={{
              position: "absolute",
              right: 0,
              bottom: "20%",
              width: "14%",
              height: "38%",
              background: "rgba(244, 63, 94, 0.22)",
              borderLeft: "2px dashed rgba(251, 113, 133, 0.8)",
              borderTop: "2px dashed rgba(251, 113, 133, 0.8)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fecdd3",
              fontSize: 13,
              fontWeight: 700,
              writingMode: "vertical-rl",
            }}
          >
            Cột nút Tim / Bình luận
          </div>
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: "20%",
              background: "rgba(244, 63, 94, 0.22)",
              borderTop: "2px dashed rgba(251, 113, 133, 0.85)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fecdd3",
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            Vùng Caption &amp; Giỏ hàng TikTok/Reels (Safe-Zone 20%)
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
}
