import type { DocStudioAspectRatio, DocStudioGenre, DocStudioRenderMode, DocStudioVisualStyle } from "../lib/doc-studio";

/** Real sample artwork per content genre so every option clearly shows what it produces. */
export function GenreThumb({ genre }: { genre: DocStudioGenre }) {
  return (
    <img
      className="ds-style-img"
      src={`/doc-studio/genres/${genre}.png?v=2`}
      alt=""
      width={160}
      height={90}
      loading="lazy"
      decoding="async"
    />
  );
}

/** Real sample artwork per visual style so every option accurately shows what it looks like. */
export function StyleThumb({ style }: { style: DocStudioVisualStyle }) {
  return (
    <img
      className="ds-style-img"
      src={`/doc-studio/styles/${style}.png?v=2`}
      alt=""
      width={160}
      height={90}
      loading="lazy"
      decoding="async"
    />
  );
}

/** Real sample artwork per render mode (2D / 3D / Hybrid 2D+3D). */
export function ModeThumb({ mode }: { mode: DocStudioRenderMode; style?: DocStudioVisualStyle }) {
  return (
    <img
      className="ds-style-img"
      src={`/doc-studio/modes/${mode}.png?v=2`}
      alt=""
      width={160}
      height={90}
      loading="lazy"
      decoding="async"
    />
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
