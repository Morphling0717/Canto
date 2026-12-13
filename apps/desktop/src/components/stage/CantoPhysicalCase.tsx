import React, { useState } from "react";
import { Disc3, Mic, Radio } from "lucide-react";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "../../motion/useUiMotionStore";
import { derivePosterGradient } from "../../theme/stageTheme";
import { CoverImage } from "../CoverImage";

interface CantoPhysicalCaseProps {
  coverUrl?: string | null;
  title: string;
  trackKey: string;
  trackCode: string;
  isPlaying: boolean;
  externalKind?: "we_sing" | "gsmtc" | null;
  serverPort: number;
}

/**
 * Monumental Pure CSS 3D Interactive "歌匣" (Canto Physical Case):
 * - Scales up to a 300px–356px museum centerpiece with translucent acrylic rim refraction
 * - Peeking grooved vinyl disc dead-center on the right sleeve with live cover art spinning in the center label
 * - Deterministic architectural gradient poster fallback when no cover is available (never an empty gray box)
 * - Exposes `[data-stage-flight-target="hero-cover"]` for Cinema <-> Mosaic & Cover Flight FLIP morphs
 */
export const CantoPhysicalCase: React.FC<CantoPhysicalCaseProps> = ({
  coverUrl,
  title,
  trackKey,
  trackCode,
  isPlaying,
  externalKind = null,
  serverPort,
}) => {
  const motionLevel = useUiMotionStore(resolveEffectiveMotionLevel);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 48, gy: 32, active: false });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (motionLevel !== "full") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
    setTilt({
      rx: (0.5 - ny) * 12,
      ry: (nx - 0.5) * 15,
      gx: Math.round(nx * 100),
      gy: Math.round(ny * 100),
      active: true,
    });
  };

  const resetTilt = () => {
    setTilt({ rx: 0, ry: 0, gx: 48, gy: 32, active: false });
  };

  const monogram = (title || "歌").trim().slice(0, 1);
  const fallbackBg = derivePosterGradient(trackKey || title || "canto");

  return (
    <div
      className="relative inline-flex w-fit shrink-0 items-center py-3 pr-[66px] select-none xl:pr-[78px]"
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      style={{ perspective: "1400px" }}
    >
      {/* Peeking Grooved Vinyl Disc — vertically centered strictly via inline translate3d (no stacked Tailwind translate) */}
      <div
        className="pointer-events-none absolute right-1 top-1/2 h-[228px] w-[228px] transition-[transform,opacity] duration-700 ease-out xl:h-[264px] xl:w-[264px]"
        style={{
          transform: `translate3d(${isPlaying ? "4px" : "-44px"}, -50%, -28px)`,
          opacity: isPlaying ? 0.98 : 0.55,
        }}
      >
        <div
          className={`relative h-full w-full rounded-full border border-white/15 bg-[#0e1014] shadow-[0_24px_60px_rgba(0,0,0,0.58)] ${
            isPlaying && motionLevel !== "off" ? "animate-spin-slow" : ""
          }`}
          style={{
            backgroundImage:
              "repeating-radial-gradient(circle at center, rgba(255,255,255,0.065) 0px, rgba(255,255,255,0.065) 1px, transparent 1.6px, transparent 5.2px), conic-gradient(from 40deg, rgba(255,255,255,0.07), transparent 28%, rgba(255,255,255,0.04) 55%, transparent 82%, rgba(255,255,255,0.07))",
          }}
        >
          {/* Spinning Center Record Label tinted with actual album cover */}
          <div className="absolute left-1/2 top-1/2 flex h-[86px] w-[86px] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-[var(--canto-accent)]/70 bg-[#191c22] shadow-inner xl:h-[100px] xl:w-[100px]">
            <CoverImage
              src={coverUrl}
              alt=""
              serverPort={serverPort}
              className="h-full w-full object-cover opacity-85"
              fallback={
                <div
                  className="h-full w-full opacity-90"
                  style={{ background: fallbackBg }}
                />
              }
            />
            <div className="absolute h-4 w-4 rounded-full border border-[var(--canto-accent)] bg-[#090b0e] shadow" />
          </div>
        </div>
      </div>

      {/* Monumental Physical Acrylic Song-Box Frame */}
      <div
        className="relative z-10 flex h-[256px] w-[282px] shrink-0 overflow-hidden rounded-[6px] border border-white/20 bg-[var(--canto-bg-elevated)] shadow-[0_36px_90px_rgba(0,0,0,0.56),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-300 ease-out xl:h-[296px] xl:w-[326px]"
        style={{
          transform:
            motionLevel === "full"
              ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateZ(0)`
              : undefined,
          transformStyle: "preserve-3d",
        }}
      >
        {/* Left Printed Archival Spine */}
        <div className="flex w-8 shrink-0 flex-col items-center justify-between border-r border-white/12 bg-black/55 py-3 backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--canto-accent)] shadow-[0_0_10px_var(--canto-accent)]" />
          <span
            className="canto-mono text-[8px] tracking-[0.28em] text-white/60"
            style={{ writingMode: "vertical-rl" }}
          >
            CANTO // {trackCode}
          </span>
          <Disc3 className="h-3.5 w-3.5 text-white/45" />
        </div>

        {/* Cover Viewport (shared-element FLIP target across Cinema <-> Mosaic & Search) */}
        <div
          key={trackKey}
          data-stage-flight-target="hero-cover"
          className="canto-sleeve-enter relative flex-1 overflow-hidden bg-black/40"
        >
          <CoverImage
            src={coverUrl}
            alt={title}
            className="h-full w-full object-cover"
            serverPort={serverPort}
            fallback={
              <div
                className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden p-6 text-white"
                style={{ background: fallbackBg }}
              >
                <span className="canto-serif pointer-events-none select-none text-[130px] font-semibold leading-none text-white/[0.08]">
                  {monogram}
                </span>
                <div className="absolute inset-x-5 bottom-5 flex items-end justify-between">
                  <div>
                    <div className="canto-mono text-[9px] tracking-[0.22em] text-white/55">
                      {externalKind === "we_sing"
                        ? "WESING SIGNAL"
                        : externalKind === "gsmtc"
                        ? "EXTERNAL PLAYER"
                        : "SOUNDSTAGE EDITION"}
                    </div>
                    <div className="canto-serif mt-1 line-clamp-2 text-lg font-semibold tracking-wider text-white/90">
                      {title || "歌匣 · Canto"}
                    </div>
                  </div>
                  {externalKind === "we_sing" ? (
                    <Mic className="h-5 w-5 shrink-0 text-[var(--canto-accent)]" />
                  ) : externalKind === "gsmtc" ? (
                    <Radio className="h-5 w-5 shrink-0 text-[var(--canto-accent)]" />
                  ) : null}
                </div>
              </div>
            }
          />

          {/* Subtle archival inner optical frame + corner `+` registration marks */}
          <div className="pointer-events-none absolute inset-2.5 border border-white/18">
            <span className="canto-mono absolute -left-0.5 -top-1.5 text-[9px] leading-none text-white/65">
              +
            </span>
            <span className="canto-mono absolute -right-0.5 -top-1.5 text-[9px] leading-none text-white/65">
              +
            </span>
            <span className="canto-mono absolute -bottom-1.5 -left-0.5 text-[9px] leading-none text-white/65">
              +
            </span>
            <span className="canto-mono absolute -bottom-1.5 -right-0.5 text-[9px] leading-none text-white/65">
              +
            </span>
          </div>

          {/* Dynamic Specular Acrylic Glint following pointer */}
          <div
            className="pointer-events-none absolute inset-0 transition-opacity duration-300"
            style={{
              opacity: tilt.active ? 0.58 : 0.22,
              background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.34), transparent 56%), linear-gradient(125deg, rgba(255,255,255,0.16) 0%, transparent 40%, rgba(0,0,0,0.22) 100%)`,
            }}
          />
        </div>
      </div>
    </div>
  );
};
