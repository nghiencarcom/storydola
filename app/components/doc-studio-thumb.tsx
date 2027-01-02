import { DOC_STUDIO_STYLE_META, type DocStudioAspectRatio, type DocStudioRenderMode, type DocStudioVisualStyle } from "../lib/doc-studio";

/** Lightweight sample artwork so every option shows what it will look like. */
export function StyleThumb({ style }: { style: DocStudioVisualStyle }) {
  const [bg, mid, hi] = DOC_STUDIO_STYLE_META[style].previewColors;
  const light = style === "paper_cutout";
  return (
    <svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="160" height="90" fill={bg} />
      {style === "tech_blueprint" &&
        Array.from({ length: 9 }).map((_, i) => (
          <path key={i} d={`M${i * 20} 0V90M0 ${i * 10}H160`} stroke={mid} strokeOpacity="0.22" strokeWidth="0.6" />
        ))}
      <circle cx="116" cy="28" r="13" fill={hi} />
      <path d="M0 70 Q40 48 80 64 T160 56 V90 H0Z" fill={mid} opacity={light ? 0.55 : 0.5} />
      <path d="M0 80 Q50 62 100 76 T160 70 V90 H0Z" fill={light ? "#2d6a6a" : "#000"} opacity={light ? 0.5 : 0.35} />
      <circle cx="34" cy="24" r="2.2" fill={hi} opacity="0.7" />
      <circle cx="56" cy="38" r="1.6" fill={hi} opacity="0.6" />
    </svg>
  );
}

export function ModeThumb({ mode, style }: { mode: DocStudioRenderMode; style: DocStudioVisualStyle }) {
  const [bg, mid, hi] = DOC_STUDIO_STYLE_META[style].previewColors;
  const flat = (
    <>
      <circle cx="80" cy="42" r="26" fill={mid} opacity="0.85" />
      <circle cx="80" cy="42" r="26" fill="none" stroke={hi} strokeWidth="2.5" strokeDasharray="6 5" />
      <circle cx="80" cy="42" r="11" fill={hi} />
      <path d="M0 74 Q40 58 80 70 T160 64 V90 H0Z" fill={mid} opacity="0.45" />
    </>
  );
  const solid = (
    <>
      {Array.from({ length: 6 }).map((_, i) => (
        <path key={i} d={`M${80 + (i - 2.5) * 34} 90 L80 58`} stroke={mid} strokeOpacity="0.35" strokeWidth="0.8" />
      ))}
      {[62, 70, 80].map((y) => (
        <path key={y} d={`M0 ${y}H160`} stroke={mid} strokeOpacity="0.3" strokeWidth="0.8" />
      ))}
      <polygon points="80,14 106,28 106,56 80,70 54,56 54,28" fill="none" stroke={hi} strokeWidth="2" />
      <path d="M80 14V42M54 28L80 42L106 28M80 42V70" stroke={hi} strokeWidth="1.4" fill="none" opacity="0.8" />
      <ellipse cx="80" cy="42" rx="44" ry="11" fill="none" stroke={mid} strokeWidth="1.6" opacity="0.9" />
    </>
  );
  return (
    <svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="160" height="90" fill={bg} />
      {mode === "2d_animation" && flat}
      {mode === "3d_doc" && solid}
      {mode === "hybrid_2d_3d" && (
        <>
          {solid}
          <circle cx="126" cy="24" r="10" fill={hi} />
          <rect x="16" y="64" width="40" height="8" rx="4" fill={hi} opacity="0.85" />
        </>
      )}
    </svg>
  );
}

export function RatioThumb({ ratio }: { ratio: DocStudioAspectRatio }) {
  const size = ratio === "9:16" ? { w: 12, h: 22 } : ratio === "1:1" ? { w: 18, h: 18 } : { w: 26, h: 15 };
  return (
    <svg viewBox="0 0 28 24" width="28" height="24" aria-hidden="true">
      <rect
        x={14 - size.w / 2}
        y={12 - size.h / 2}
        width={size.w}
        height={size.h}
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}
