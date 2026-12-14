import React, { useState } from "react";
import { Disc3, Mic, Radio } from "lucide-react";
import { derivePosterGradient } from "../../theme/stageTheme";

interface RemotePocketCaseProps {
  coverUrl?: string | null;
  title: string;
  trackKey: string;
  spineCode: string;
  isPlaying: boolean;
  ecoMode: boolean;
  externalKind?: "we_sing" | "gsmtc" | null;
  onTap?: () => void;
}

/**
 * Handheld Pocket Physical "歌匣" (Canto Song-Box):
 * - Left engraved vertical archival spine (`CANTO // NOW`) + ON-AIR LED pulse
 * - Touch-reactive 3D acrylic sleeve tilt + moving specular foil glare
 * - Peeking grooved vinyl disc that physically slides out & rotates while playing
 *   and retracts cleanly into the sleeve when paused or idle
 * - Deterministic architectural gradient poster fallback when no artwork exists
 */
export const RemotePocketCase: React.FC<RemotePocketCaseProps> = ({
  coverUrl,
  title,
  trackKey,
  spineCode,
  isPlaying,
  ecoMode,
  externalKind = null,
  onTap,
}) => {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 45, gy: 28, active: false });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (ecoMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    setTilt({
      rx: (0.5 - ny) * 11,
      ry: (nx - 0.5) * 13,
      gx: Math.round(nx * 100),
      gy: Math.round(ny * 100),
      active: true,
    });
  };

  const resetTilt = () => {
    setTilt({ rx: 0, ry: 0, gx: 45, gy: 28, active: false });
  };

  const monogram = (title || "歌").trim().slice(0, 1);
  const fallbackBg = derivePosterGradient(trackKey || title || "canto");

  return (
    <div
      onClick={onTap}
      onPointerMove={handlePointerMove}
      onPointerUp={resetTilt}
      onPointerCancel={resetTilt}
      onPointerLeave={resetTilt}
      style={{ perspective: "900px" }}
      className="relative inline-flex w-fit shrink-0 cursor-pointer items-center py-1 pr-[46px] select-none"
    >
      {/* Peeking Grooved Vinyl Disc */}
      <div
        className="pointer-events-none absolute right-0 top-1/2 h-[126px] w-[126px] transition-[transform,opacity] duration-700 ease-out"
        style={{
          transform: `translate3d(${isPlaying ? "2px" : "-32px"}, -50%, -18px)`,
          opacity: isPlaying ? 0.98 : 0.48,
        }}
      >
        <div
          className={`relative h-full w-full rounded-full border border-white/15 bg-[#0c0e13] shadow-[0_14px_34px_rgba(0,0,0,0.58)] ${
            isPlaying && !ecoMode ? "canto-turntable-spin" : ""
          }`}
          style={{
            backgroundImage:
              "repeating-radial-gradient(circle at center, rgba(255,255,255,0.065) 0px, rgba(255,255,255,0.065) 1px, transparent 1.6px, transparent 4.4px), conic-gradient(from 40deg, rgba(255,255,255,0.08), transparent 28%, rgba(255,255,255,0.04) 55%, transparent 82%, rgba(255,255,255,0.08))",
          }}
        >
          {/* Center Spinning Record Label */}
          <div className="absolute left-1/2 top-1/2 flex h-[48px] w-[48px] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-[var(--canto-accent)]/75 bg-[#181b22] shadow-inner">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt=""
                className="h-full w-full object-cover opacity-85"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="h-full w-full opacity-90" style={{ background: fallbackBg }} />
            )}
            <div className="absolute h-2.5 w-2.5 rounded-full border border-[var(--canto-accent)] bg-[#090b0e]" />
          </div>
        </div>
      </div>

      {/* Physical Acrylic Song-Box Sleeve */}
      <div
        data-canto-keep-dark="true"
        className="relative z-10 flex h-[138px] w-[154px] shrink-0 overflow-hidden rounded-[8px] border border-white/20 bg-[#12151c] shadow-[0_20px_48px_rgba(0,0,0,0.52),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-300 ease-out"
        style={{
          transform: !ecoMode
            ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateZ(0)`
            : undefined,
          transformStyle: "preserve-3d",
        }}
      >
        {/* Left Printed Archival Spine */}
        <div className="flex w-6 shrink-0 flex-col items-center justify-between border-r border-white/12 bg-black/60 py-2.5 backdrop-blur-md">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isPlaying
                ? "canto-on-air-dot bg-[#ea5444]"
                : "bg-[var(--canto-accent)]/70"
            }`}
          />
          <span
            className="canto-mono text-[7px] tracking-[0.22em] text-white/60"
            style={{ writingMode: "vertical-rl" }}
          >
            {spineCode}
          </span>
          {externalKind === "we_sing" ? (
            <Mic className="h-3 w-3 text-rose-300/75" />
          ) : externalKind === "gsmtc" ? (
            <Radio className="h-3 w-3 text-sky-300/75" />
          ) : (
            <Disc3 className="h-3 w-3 text-white/45" />
          )}
        </div>

        {/* Cover Art Window */}
        <div className="relative flex-1 overflow-hidden">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={title}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div
              className="relative flex h-full w-full flex-col items-center justify-center p-2 text-center"
              style={{ background: fallbackBg }}
            >
              <span className="canto-serif text-[46px] font-bold leading-none text-white/22">
                {monogram}
              </span>
              <span className="canto-mono mt-1 text-[8px] uppercase tracking-[0.24em] text-white/55">
                CANTO STAGE
              </span>
            </div>
          )}

          {/* Translucent Acrylic Specular Foil Reflection */}
          {!ecoMode && (
            <div
              className="pointer-events-none absolute inset-0 transition-opacity duration-300"
              style={{
                opacity: tilt.active ? 0.55 : 0.24,
                background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.06) 36%, transparent 68%)`,
              }}
            />
          )}

          {/* Subtle Sleeve Edge Highlight */}
          <div className="pointer-events-none absolute inset-0 rounded-r-[7px] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_-1px_0_0_rgba(255,255,255,0.08)]" />
        </div>
      </div>
    </div>
  );
};
