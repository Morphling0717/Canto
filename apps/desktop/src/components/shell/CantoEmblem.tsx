import React, { useId } from "react";

export interface CantoEmblemProps {
  className?: string;
  size?: number;
  /**
   * - `"tile"` (default for flagship badges): official pure #000000 squircle tile + #FFFFFF + #E62E26.
   * - `"mark"`: true-alpha transparent mark inheriting `currentColor` + #E62E26 Signal Red.
   * - `"mono"`: single-color `currentColor` geometric stamp.
   */
  variant?: "mark" | "tile" | "mono";
  /** Force optical small simplification; defaults to automatic (`size <= 24`). */
  opticalSmall?: boolean;
}

const BRAND_RED = "#E62E26";

/**
 * Pure-vector flagship emblem for 『歌匣 · Canto』 (Option B2 — 声匣出碟 · 纯黑纯白红 Obi 侧标版).
 *
 * Exact mathematical geometry synchronized with `brand/canto-*.svg`:
 * - Left: physical LP jacket / music box (`匣`) with a Signal Red Japanese Obi spine band.
 * - Right: grooved Vinyl Record shaped as an open-right capital `C` with a Signal Red center label.
 * - Automatic optical sizing: switches to thickened, groove-free micro geometry at `<= 24px`.
 */
export const CantoEmblem: React.FC<CantoEmblemProps> = ({
  className = "",
  size = 24,
  variant = "mark",
  opticalSmall,
}) => {
  const uid = useId().replace(/:/g, "");
  const small = opticalSmall ?? size <= 24;
  const clipId = `canto_sl_${uid}`;
  const discMaskId = `canto_dm_${uid}`;
  const sleeveMaskId = `canto_sm_${uid}`;

  // Exact trig paths for center (296, 256):
  // Outer/Inner C ring sector (-36° -> +36° CCW around left)
  const cDiscPath =
    "M 420.59 165.48 A 154.00 154.00 0 1 0 420.59 346.52 L 362.34 304.20 A 82.00 82.00 0 1 1 362.34 207.80 Z";
  const groove1 = "M 407.94 186.05 A 132.00 132.00 0 1 0 407.94 325.95";
  const groove2 = "M 389.53 202.00 A 108.00 108.00 0 1 0 389.53 310.00";

  if (variant === "tile") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="64" y="84" width="166" height="344" rx="20" />
          </clipPath>
        </defs>

        {/* Official pure-black rounded squircle tile with crisp edge rim */}
        <rect
          x="16"
          y="16"
          width="480"
          height="480"
          rx="108"
          fill="#000000"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth={small ? 8 : 5}
        />

        {/* Grooved Vinyl C emerging right */}
        <path d={cDiscPath} fill="#FFFFFF" />
        {!small && (
          <>
            <path d={groove1} stroke="#000000" strokeWidth="7.5" strokeLinecap="butt" />
            <path d={groove2} stroke="#000000" strokeWidth="6" strokeLinecap="butt" />
          </>
        )}

        {/* Signal Red vinyl center label & spindle pinhole */}
        <circle cx="296" cy="256" r={small ? 50 : 46} fill={BRAND_RED} />
        <circle cx="296" cy="256" r={small ? 15 : 13} fill="#000000" />

        {/* Clean separation cutout behind the physical LP sleeve */}
        <rect x="64" y="76" width="186" height="360" rx="22" fill="#000000" />

        {/* Physical LP Sleeve + Signal Red Japanese Obi Spine Band */}
        <g clipPath={`url(#${clipId})`}>
          <rect x="64" y="84" width="166" height="344" fill="#FFFFFF" />
          <rect x="64" y="84" width={small ? 56 : 48} height="344" fill={BRAND_RED} />
          {!small && (
            <>
              <line x1="112" y1="84" x2="112" y2="428" stroke="#000000" strokeWidth="6.5" />
              <rect x="83" y="122" width="10" height="42" rx="3" fill="#FFFFFF" />
              <circle cx="88" cy="388" r="6" fill="#FFFFFF" />
            </>
          )}
        </g>

        {/* Semicircular thumb-pull notch on the right edge of the sleeve */}
        {!small && <path d="M 230 222 A 34 34 0 0 0 230 290 Z" fill="#000000" />}
      </svg>
    );
  }

  const isMono = variant === "mono";
  const accentFill = isMono ? "currentColor" : BRAND_RED;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="64" y="84" width="166" height="344" rx="20" />
        </clipPath>
        <mask id={discMaskId}>
          <rect x="0" y="0" width="512" height="512" fill="#FFFFFF" />
          <rect x="64" y="76" width="186" height="360" rx="22" fill="#000000" />
          {!small && (
            <>
              <path d={groove1} stroke="#000000" strokeWidth="7.5" />
              <path d={groove2} stroke="#000000" strokeWidth="6" />
            </>
          )}
          <circle cx="296" cy="256" r={small ? 15 : 13} fill="#000000" />
        </mask>
        <mask id={sleeveMaskId}>
          <rect x="0" y="0" width="512" height="512" fill="#FFFFFF" />
          {!small && (
            <>
              <line x1="112" y1="84" x2="112" y2="428" stroke="#000000" strokeWidth="6.5" />
              <path d="M 230 222 A 34 34 0 0 0 230 290 Z" fill="#000000" />
              {isMono && (
                <>
                  <rect x="83" y="122" width="10" height="42" rx="3" fill="#000000" />
                  <circle cx="88" cy="388" r="6" fill="#000000" />
                </>
              )}
            </>
          )}
        </mask>
      </defs>

      <g mask={`url(#${discMaskId})`}>
        <path d={cDiscPath} fill="currentColor" />
        <circle cx="296" cy="256" r={small ? 50 : 46} fill={accentFill} />
      </g>

      <g clipPath={`url(#${clipId})`} mask={`url(#${sleeveMaskId})`}>
        <rect x="64" y="84" width="166" height="344" fill="currentColor" />
        <rect x="64" y="84" width={small ? 56 : 48} height="344" fill={accentFill} />
        {!small && !isMono && (
          <>
            <rect x="83" y="122" width="10" height="42" rx="3" fill="#FFFFFF" />
            <circle cx="88" cy="388" r="6" fill="#FFFFFF" />
          </>
        )}
      </g>
    </svg>
  );
};
