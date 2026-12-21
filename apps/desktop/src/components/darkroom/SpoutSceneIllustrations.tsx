import React from "react";

export type SpoutPresetId =
  | "stage_simple"
  | "vtuber_2layer"
  | "shoost_sandwich"
  | "vts_light"
  | "obs_high_fps";

/**
 * Minimalist editorial stage diagrams for the 4 Spout2 playstyles.
 * Strictly uses `currentColor` + `var(--canto-accent)` so they adapt seamlessly
 * to both Nocturne (dark titanium) and Playbill (warm paper) themes.
 */
export const SpoutSceneDiagram: React.FC<{
  presetId: SpoutPresetId;
  active?: boolean;
  className?: string;
}> = ({ presetId, active = false, className = "h-12 w-[74px]" }) => {
  const accent = "var(--canto-accent)";

  if (presetId === "stage_simple") {
    return (
      <svg
        viewBox="0 0 76 48"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        {/* Single unified stage frame */}
        <rect
          x="4"
          y="5"
          width="68"
          height="38"
          rx="6"
          stroke={active ? accent : "currentColor"}
          strokeOpacity={active ? 0.9 : 0.32}
          strokeWidth="1.25"
          fill={active ? accent : "currentColor"}
          fillOpacity={active ? 0.08 : 0.04}
        />
        {/* Subtle atmospheric wave inside stage */}
        <path
          d="M8 31C18 22 28 34 40 26C51 19 60 27 68 22"
          stroke={accent}
          strokeOpacity={active ? 0.7 : 0.45}
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        {/* Top-right miniature song request board */}
        <rect
          x="46"
          y="9.5"
          width="21"
          height="14"
          rx="2.5"
          fill="currentColor"
          fillOpacity="0.12"
          stroke="currentColor"
          strokeOpacity="0.34"
          strokeWidth="0.9"
        />
        <line x1="49.5" y1="14" x2="63" y2="14" stroke={accent} strokeWidth="1.3" strokeLinecap="round" />
        <line x1="49.5" y1="18" x2="59" y2="18" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" strokeLinecap="round" />
        <line x1="49.5" y1="21" x2="61.5" y2="21" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1" strokeLinecap="round" />
        {/* Center lyrics line */}
        <line x1="12" y1="22" x2="36" y2="22" stroke="currentColor" strokeOpacity="0.82" strokeWidth="2" strokeLinecap="round" />
        <line x1="15" y1="27" x2="31" y2="27" stroke="currentColor" strokeOpacity="0.38" strokeWidth="1.2" strokeLinecap="round" />
        {/* Bottom mini spectrum bars */}
        <g stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.8">
          <line x1="12" y1="38" x2="12" y2="35" />
          <line x1="16" y1="38" x2="16" y2="33" />
          <line x1="20" y1="38" x2="20" y2="34.5" />
          <line x1="24" y1="38" x2="24" y2="32" />
          <line x1="28" y1="38" x2="28" y2="35.5" />
        </g>
      </svg>
    );
  }

  if (presetId === "vtuber_2layer") {
    return (
      <svg
        viewBox="0 0 76 48"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        {/* Back layer: Effect BG + Stage Light */}
        <rect
          x="5"
          y="7"
          width="42"
          height="28"
          rx="4.5"
          fill={accent}
          fillOpacity={active ? 0.16 : 0.09}
          stroke={accent}
          strokeOpacity={active ? 0.78 : 0.48}
          strokeWidth="1.1"
          strokeDasharray="2.5 2"
        />
        <path
          d="M9 26C16 18 24 25 32 18C37 14 41 17 44 15"
          stroke={accent}
          strokeOpacity="0.65"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* Middle layer: VTuber Avatar silhouette */}
        <rect
          x="17"
          y="10"
          width="42"
          height="28"
          rx="4.5"
          fill="var(--canto-bg-elevated)"
          fillOpacity="0.9"
          stroke="currentColor"
          strokeOpacity={active ? 0.65 : 0.42}
          strokeWidth="1.2"
        />
        <circle cx="38" cy="20.5" r="4.5" stroke="currentColor" strokeOpacity="0.85" strokeWidth="1.25" />
        <path
          d="M29.5 34C30.8 29.2 34 27 38 27C42 27 45.2 29.2 46.5 34"
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.25"
          strokeLinecap="round"
        />

        {/* Front layer: Unified Canto - Stage (FG lyrics + HUD card + spectrum) */}
        <rect
          x="29"
          y="13"
          width="42"
          height="28"
          rx="4.5"
          fill={accent}
          fillOpacity={active ? 0.11 : 0.05}
          stroke={active ? accent : "currentColor"}
          strokeOpacity={active ? 0.95 : 0.58}
          strokeWidth="1.25"
        />
        {/* Mini board card on top-right of front Stage */}
        <rect
          x="53"
          y="16"
          width="14.5"
          height="9.5"
          rx="2"
          fill="currentColor"
          fillOpacity="0.14"
          stroke="currentColor"
          strokeOpacity="0.4"
          strokeWidth="0.8"
        />
        <line x1="55.5" y1="19.5" x2="65" y2="19.5" stroke={accent} strokeWidth="1.1" strokeLinecap="round" />
        <line x1="55.5" y1="22.5" x2="62.5" y2="22.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="0.9" strokeLinecap="round" />
        {/* Floating FG lyrics & mini spectrum */}
        <line x1="34" y1="30" x2="64" y2="30" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        <line x1="38" y1="35" x2="58" y2="35" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }

  if (presetId === "shoost_sandwich") {
    return (
      <svg
        viewBox="0 0 76 48"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        {/* Back layer: Effect BG / Stage Light */}
        <rect
          x="5"
          y="7"
          width="42"
          height="28"
          rx="4.5"
          fill={accent}
          fillOpacity={active ? 0.16 : 0.09}
          stroke={accent}
          strokeOpacity={active ? 0.72 : 0.45}
          strokeWidth="1.1"
          strokeDasharray="2.5 2"
        />
        <path
          d="M9 26C16 18 24 26 32 19C37 15 41 18 44 16"
          stroke={accent}
          strokeOpacity="0.6"
          strokeWidth="1.1"
          strokeLinecap="round"
        />

        {/* Middle layer: VTuber Avatar silhouette */}
        <rect
          x="17"
          y="10"
          width="42"
          height="28"
          rx="4.5"
          fill="var(--canto-bg-elevated)"
          fillOpacity="0.88"
          stroke="currentColor"
          strokeOpacity={active ? 0.65 : 0.42}
          strokeWidth="1.2"
        />
        <circle cx="38" cy="20.5" r="4.6" stroke="currentColor" strokeOpacity="0.85" strokeWidth="1.25" />
        <path
          d="M29.5 34C30.8 29.2 34 27 38 27C42 27 45.2 29.2 46.5 34"
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.25"
          strokeLinecap="round"
        />

        {/* Front layer: Effect FG transparent lyrics floating in front */}
        <rect
          x="29"
          y="13"
          width="42"
          height="28"
          rx="4.5"
          fill={accent}
          fillOpacity={active ? 0.1 : 0.05}
          stroke={active ? accent : "currentColor"}
          strokeOpacity={active ? 0.95 : 0.55}
          strokeWidth="1.25"
        />
        <line x1="35" y1="27" x2="64" y2="27" stroke={accent} strokeWidth="2.1" strokeLinecap="round" />
        <line x1="40" y1="32.5" x2="59" y2="32.5" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }

  if (presetId === "vts_light") {
    return (
      <svg
        viewBox="0 0 76 48"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        {/* Subtle transparent game canvas hint */}
        <rect
          x="4"
          y="5"
          width="68"
          height="38"
          rx="6"
          stroke="currentColor"
          strokeOpacity="0.2"
          strokeWidth="1"
          strokeDasharray="3 2.5"
        />
        {/* Floating Board pill (top-right) */}
        <rect
          x="45"
          y="9"
          width="22"
          height="16"
          rx="3"
          fill={active ? accent : "currentColor"}
          fillOpacity={active ? 0.14 : 0.08}
          stroke={active ? accent : "currentColor"}
          strokeOpacity={active ? 0.85 : 0.45}
          strokeWidth="1.15"
        />
        <line x1="49" y1="14" x2="62.5" y2="14" stroke={accent} strokeWidth="1.3" strokeLinecap="round" />
        <line x1="49" y1="18.5" x2="59" y2="18.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" strokeLinecap="round" />
        <line x1="49" y1="21.5" x2="61" y2="21.5" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" strokeLinecap="round" />
        {/* Floating Lyrics pill (bottom-left) */}
        <rect
          x="9"
          y="25"
          width="32"
          height="13"
          rx="3"
          fill="currentColor"
          fillOpacity="0.06"
          stroke="currentColor"
          strokeOpacity="0.4"
          strokeWidth="1.1"
        />
        <line x1="13" y1="30" x2="36" y2="30" stroke="currentColor" strokeOpacity="0.82" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="13" y1="34" x2="29" y2="34" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
        {/* Floating Mini Spectrum (bottom-right) */}
        <g stroke={accent} strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.85">
          <line x1="48" y1="37" x2="48" y2="33" />
          <line x1="52" y1="37" x2="52" y2="30.5" />
          <line x1="56" y1="37" x2="56" y2="32" />
          <line x1="60" y1="37" x2="60" y2="29.5" />
          <line x1="64" y1="37" x2="64" y2="34" />
        </g>
      </svg>
    );
  }

  // obs_high_fps
  return (
    <svg
      viewBox="0 0 76 48"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Smooth stream rails into OBS frame */}
      <rect
        x="4"
        y="6"
        width="68"
        height="36"
        rx="6"
        stroke={active ? accent : "currentColor"}
        strokeOpacity={active ? 0.9 : 0.34}
        strokeWidth="1.25"
        fill={active ? accent : "currentColor"}
        fillOpacity={active ? 0.08 : 0.04}
      />
      {/* Video / Effect frame on left */}
      <rect
        x="9"
        y="11"
        width="36"
        height="26"
        rx="3.5"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.1"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <polygon
        points="24,19 24,29 33,24"
        fill={accent}
        fillOpacity={active ? 0.95 : 0.72}
      />
      {/* Sideboard + sync flow lines on right */}
      <rect
        x="49"
        y="11"
        width="18"
        height="14"
        rx="2.5"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1"
        fill="currentColor"
        fillOpacity="0.08"
      />
      <line x1="52" y1="15.5" x2="63.5" y2="15.5" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="52" y1="19.5" x2="60.5" y2="19.5" stroke="currentColor" strokeOpacity="0.38" strokeWidth="1" strokeLinecap="round" />
      {/* High-FPS rhythm bars */}
      <line x1="49" y1="31" x2="67" y2="31" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.85" />
      <line x1="53" y1="35" x2="67" y2="35" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.45" />
    </svg>
  );
};

/**
 * Compact 3-tier stack diagram shown inside the Shoost wiring guide so VTubers
 * immediately grasp Back -> Avatar -> Front order without reading jargon.
 */
export const ShoostLayerStackBadge: React.FC<{
  bgTitle?: string;
  bgLabel?: string;
  bgSummary?: string;
  fgLabel?: string;
  fgTitle?: string;
  fgSummary?: string;
}> = ({
  bgTitle = "后景（皮套后）",
  bgLabel = "Canto - Stage BG",
  bgSummary,
  fgLabel = "Canto - Stage",
  fgTitle = "前景（皮套前）",
  fgSummary,
}) => (
  <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1.5 text-center">
    <div className="min-w-0 rounded-lg border border-sky-400/30 bg-[var(--canto-surface)] px-1 py-1.5">
      <div className="text-[9.5px] text-[var(--canto-ink-muted)]">底层（最下面）</div>
      <div className="mt-0.5 text-[10.5px] font-semibold text-[var(--canto-ink)]">{bgTitle}</div>
      <div
        className="canto-mono mt-0.5 truncate text-[8.5px] tracking-tight text-sky-400"
        title={bgLabel}
      >
        {bgLabel}
      </div>
      {bgSummary && (
        <div
          className="mt-0.5 truncate text-[9px] text-[var(--canto-ink-secondary)]"
          title={bgSummary}
        >
          {bgSummary}
        </div>
      )}
    </div>
    <div className="min-w-0 rounded-lg border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-1 py-1.5">
      <div className="text-[9.5px] text-[var(--canto-ink-secondary)]">中层（C 位）</div>
      <div className="mt-0.5 text-[10.5px] font-semibold text-[var(--canto-ink)]">你的皮套</div>
      <div className="mt-0.5 truncate text-[9px] text-[var(--canto-ink-secondary)]">
        VTS / 人物图层
      </div>
    </div>
    <div className="min-w-0 rounded-lg border border-[var(--canto-accent)]/30 bg-[var(--canto-surface)] px-1 py-1.5">
      <div className="text-[9.5px] text-[var(--canto-ink-muted)]">顶层（最前面）</div>
      <div className="mt-0.5 text-[10.5px] font-semibold text-[var(--canto-ink)]">{fgTitle}</div>
      <div
        className="canto-mono mt-0.5 truncate text-[8.5px] tracking-tight text-[var(--canto-accent)]"
        title={fgLabel}
      >
        {fgLabel}
      </div>
      {fgSummary && (
        <div
          className="mt-0.5 truncate text-[9px] text-[var(--canto-ink-secondary)]"
          title={fgSummary}
        >
          {fgSummary}
        </div>
      )}
    </div>
  </div>
);
