import React, { useEffect, useState } from "react";
import { Disc3, Loader2, Mic, Radio } from "lucide-react";
import { derivePosterGradient } from "../../theme/stageTheme";

interface RemotePocketCaseProps {
  coverUrl?: string | null;
  title: string;
  trackKey: string;
  spineCode: string;
  isPlaying: boolean;
  isLoading?: boolean;
  ecoMode: boolean;
  externalKind?: "we_sing" | "gsmtc" | null;
  onTap?: () => void;
}

/**
 * Handheld Pocket Physical "歌匣" (Canto Song-Box):
 * - Left engraved vertical archival spine (`CANTO // NOW`) + ON-AIR / loading LED
 * - Peeking grooved vinyl disc that slides out & smoothly pauses rotation via `animation-play-state`
 *   (never snaps back to 0deg on pause or buffer!)
 * - Unified `crossOrigin="anonymous"` + graceful poster fallback on image error
 */
export const RemotePocketCase: React.FC<RemotePocketCaseProps> = React.memo(
  ({
    coverUrl,
    title,
    trackKey,
    spineCode,
    isPlaying,
    isLoading = false,
    ecoMode,
    externalKind = null,
    onTap,
  }) => {
    const [imgFailed, setImgFailed] = useState(false);

    useEffect(() => {
      setImgFailed(false);
    }, [coverUrl]);

    const monogram = (title || "歌").trim().slice(0, 1);
    const fallbackBg = derivePosterGradient(trackKey || title || "canto");
    const showImg = Boolean(coverUrl && !imgFailed);

    return (
      <div
        onClick={onTap}
        className="relative inline-flex w-fit shrink-0 cursor-pointer items-center py-1 pr-[46px] select-none transition-transform duration-150 active:scale-[0.97] [@media(max-height:700px)]:py-0.5 [@media(max-height:700px)]:pr-[36px]"
      >
        {/* Peeking Grooved Vinyl Disc */}
        <div
          className="pointer-events-none absolute right-0 top-1/2 h-[126px] w-[126px] transition-[transform,opacity] duration-500 ease-out [@media(max-height:700px)]:h-[104px] [@media(max-height:700px)]:w-[104px]"
          style={{
            transform: `translate3d(${isPlaying || isLoading ? "2px" : "-32px"}, -50%, 0)`,
            opacity: isPlaying ? 0.98 : isLoading ? 0.8 : 0.48,
          }}
        >
          <div
            className={`relative h-full w-full rounded-full border border-white/15 bg-[#0c0e13] shadow-[0_14px_34px_rgba(0,0,0,0.58)] ${
              !ecoMode ? "canto-turntable-spin" : ""
            }`}
            style={{
              animationPlayState: isPlaying && !ecoMode ? "running" : "paused",
              backgroundImage:
                "repeating-radial-gradient(circle at center, rgba(255,255,255,0.065) 0px, rgba(255,255,255,0.065) 1px, transparent 1.6px, transparent 4.4px), conic-gradient(from 40deg, rgba(255,255,255,0.08), transparent 28%, rgba(255,255,255,0.04) 55%, transparent 82%, rgba(255,255,255,0.08))",
            }}
          >
            {/* Center Spinning Record Label */}
            <div className="absolute left-1/2 top-1/2 flex h-[48px] w-[48px] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-[var(--canto-accent)]/75 bg-[#181b22] shadow-inner">
              {showImg ? (
                <img
                  src={coverUrl!}
                  alt=""
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  decoding="async"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover opacity-85"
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
          className="relative z-10 flex h-[138px] w-[154px] shrink-0 overflow-hidden rounded-[8px] border border-white/20 bg-[#12151c] shadow-[0_20px_48px_rgba(0,0,0,0.52),0_0_0_1px_rgba(255,255,255,0.06)] [@media(max-height:700px)]:h-[112px] [@media(max-height:700px)]:w-[128px]"
        >
          {/* Left Printed Archival Spine */}
          <div className="flex w-6 shrink-0 flex-col items-center justify-between border-r border-white/12 bg-black/70 py-2.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isLoading
                  ? "animate-pulse bg-amber-400"
                  : isPlaying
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
            {showImg ? (
              <img
                src={coverUrl!}
                alt={title}
                crossOrigin="anonymous"
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover"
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

            {/* Buffering / Loading overlay badge when track is preparing in background */}
            {isLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/48">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--canto-accent)]" />
                <span className="rounded-full bg-black/60 px-2 py-0.5 text-[9px] font-medium text-white/90">
                  装碟缓冲中…
                </span>
              </div>
            )}

            {/* Subtle Acrylic Specular Foil Reflection */}
            {!ecoMode && (
              <div
                className="pointer-events-none absolute inset-0 opacity-25"
                style={{
                  background:
                    "radial-gradient(circle at 38% 24%, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0.05) 38%, transparent 70%)",
                }}
              />
            )}

            {/* Subtle Sleeve Edge Highlight */}
            <div className="pointer-events-none absolute inset-0 rounded-r-[7px] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_-1px_0_0_rgba(255,255,255,0.08)]" />
          </div>
        </div>
      </div>
    );
  },
);
RemotePocketCase.displayName = "RemotePocketCase";
