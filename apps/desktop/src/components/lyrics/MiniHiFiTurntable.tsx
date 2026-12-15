import React from "react";
import { hexToRgba, mixHex } from "./LyricWordTrack";

interface MiniHiFiTurntableProps {
  coverUrl?: string | null;
  accentColor: string;
  secondaryColor: string;
  isPlaying: boolean;
  enableAnimations: boolean;
  discRef?: React.RefObject<HTMLDivElement | null>;
}

const GROOVE_RADII = [
  75, 73.2, 70.6, 68.4, 66.2, 63.2, 61.0, 58.6, 56.4, 53.6, 51.2, 48.8, 46.2, 43.2,
];

const STROBE_DOTS = Array.from({ length: 36 }, (_, i) => {
  const angle = (i / 36) * Math.PI * 2;
  return {
    cx: 80 + Math.cos(angle) * 77.6,
    cy: 80 + Math.sin(angle) * 77.6,
    major: i % 3 === 0,
  };
});

/**
 * Precision 128×114px Hi-Fi Turntable crafted for CH-03 K-10 (`vinyl_marquee`):
 * - CNC-machined chamfered aluminum platter rim with 36 Technics-style strobe dots
 * - 14 concentric SVG micro-grooves + rotating album cover label + 3-tier brass spindle
 * - Stationary dual-cone anisotropic specular sheen (realistic light reflection on grooves)
 * - Articulated dual-stroke metallic S-curved tonearm with gimbal housing, counterweight,
 *   SME headshell + finger-lift, and glowing stylus LED that swings onto the disc on play
 */
export const MiniHiFiTurntable: React.FC<MiniHiFiTurntableProps> = React.memo(
  ({ coverUrl, accentColor, secondaryColor, isPlaying, enableAnimations, discRef }) => {
    const brass = mixHex(accentColor, "#f5d6a7", 0.42);
    const silverHi = mixHex(secondaryColor, "#f5efe6", 0.72);
    const spinning = isPlaying && enableAnimations;

    return (
      <div
        className="relative flex h-[114px] w-[128px] shrink-0 items-center justify-start select-none"
        aria-hidden="true"
      >
        {/* Subtle Platter Grounding Shadow */}
        <div
          className="pointer-events-none absolute left-[2px] top-1/2 h-[106px] w-[106px] -translate-y-1/2 rounded-full"
          style={{
            boxShadow: `0 10px 26px rgba(0, 0, 0, 0.62), 0 0 18px ${hexToRgba(accentColor, isPlaying ? 0.16 : 0.05)}`,
          }}
        />

        {/* CNC Machined Aluminum Platter Bezel (measured by discRef for rim halo lock) */}
        <div
          ref={discRef}
          className="relative left-[2px] h-[106px] w-[106px] rounded-full p-[3.5px]"
          style={{
            background:
              "linear-gradient(142deg, rgba(255,242,226,0.34) 0%, rgba(44,36,30,0.95) 38%, rgba(16,13,11,0.98) 64%, rgba(255,224,188,0.24) 100%)",
            boxShadow:
              "inset 0 1px 1px rgba(255,255,255,0.24), inset 0 -1px 2px rgba(0,0,0,0.75)",
          }}
        >
          {/* Outer Rim Strobe Dots (stationary metallic precision bevel) */}
          <svg
            viewBox="0 0 160 160"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {STROBE_DOTS.map((dot, idx) => (
              <circle
                key={idx}
                cx={dot.cx}
                cy={dot.cy}
                r={dot.major ? 0.95 : 0.55}
                fill={dot.major ? hexToRgba(brass, 0.52) : "rgba(255,244,230,0.22)"}
              />
            ))}
          </svg>

          {/* Spinning Deep-Obsidian 180g Vinyl Record */}
          <div
            className={`relative h-full w-full overflow-hidden rounded-full bg-[#0a0908] ${
              enableAnimations ? "canto-turntable-spin" : ""
            }`}
            style={{
              animationPlayState: spinning ? "running" : "paused",
              boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.06)",
            }}
          >
            {/* 14 Concentric Micro-Grooves with Realistic Track Banding */}
            <svg
              viewBox="0 0 160 160"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              <circle
                cx="80"
                cy="80"
                r="76.5"
                fill="none"
                stroke="rgba(255,240,224,0.14)"
                strokeWidth="0.9"
              />
              {GROOVE_RADII.map((r, idx) => {
                const isBandGap = idx === 4 || idx === 9;
                const isRunOut = idx === GROOVE_RADII.length - 1;
                return (
                  <circle
                    key={r}
                    cx="80"
                    cy="80"
                    r={r}
                    fill="none"
                    stroke={
                      isRunOut
                        ? hexToRgba(brass, 0.24)
                        : isBandGap
                        ? "rgba(255,240,220,0.19)"
                        : "rgba(255,236,214,0.11)"
                    }
                    strokeWidth={isBandGap ? 0.85 : isRunOut ? 0.75 : 0.45}
                  />
                );
              })}
            </svg>

            {/* Rotating Center Album Cover Label */}
            <div
              className="absolute left-1/2 top-1/2 h-[44px] w-[44px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-[#17120f]"
              style={{
                boxShadow: `0 0 0 1.5px ${hexToRgba(brass, 0.55)}, 0 0 0 3px rgba(10,8,7,0.92), inset 0 0 8px rgba(0,0,0,0.45)`,
              }}
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt=""
                  className="h-full w-full object-cover"
                  decoding="async"
                />
              ) : (
                <div
                  className="flex h-full w-full flex-col items-center justify-center"
                  style={{
                    background: `radial-gradient(circle at 35% 30%, ${hexToRgba(accentColor, 0.45)}, #1a1410 80%)`,
                  }}
                >
                  <span
                    className="canto-mono text-[7px] font-bold tracking-[0.18em]"
                    style={{ color: brass }}
                  >
                    CANTO
                  </span>
                </div>
              )}
              {/* Subtle Paper Label Inner Ring */}
              <div
                className="pointer-events-none absolute inset-[3px] rounded-full border"
                style={{ borderColor: "rgba(255,248,236,0.16)" }}
              />
            </div>
          </div>

          {/* Stationary Dual-Cone Anisotropic Specular Sheen (does not rotate -> lifelike vinyl!) */}
          <div
            className="pointer-events-none absolute inset-[3.5px] rounded-full"
            style={{
              background: `conic-gradient(from 34deg, rgba(255,248,238,0.22) 0deg, ${hexToRgba(accentColor, 0.08)} 16deg, transparent 38deg, transparent 176deg, rgba(255,244,230,0.15) 204deg, ${hexToRgba(secondaryColor, 0.07)} 222deg, transparent 250deg)`,
            }}
          />

          {/* 3-Tier Machined Brass Center Spindle Pin */}
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 flex h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#120d0a] shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
            style={{
              background: `linear-gradient(135deg, #fef3c7 0%, ${brass} 55%, #78350f 100%)`,
            }}
          >
            <span className="h-[3px] w-[3px] rounded-full bg-[#1a130e]/80" />
          </div>
        </div>

        {/* Static Recessed Gimbal Base Housing (mounted top-right of platter) */}
        <svg
          viewBox="0 0 60 116"
          className="pointer-events-none absolute -right-[2px] -top-[2px] h-[116px] w-[60px] overflow-visible"
        >
          {/* Base shadow */}
          <circle cx="42" cy="19" r="13.5" fill="rgba(0,0,0,0.52)" />
          {/* Machined Titanium Gimbal Base */}
          <circle
            cx="42"
            cy="18"
            r="12"
            fill="#1b1613"
            stroke="rgba(255,238,218,0.28)"
            strokeWidth="1.2"
          />
          <circle
            cx="42"
            cy="18"
            r="9.2"
            fill="none"
            stroke={hexToRgba(brass, 0.34)}
            strokeWidth="0.7"
            strokeDasharray="2 2.2"
          />
          {/* Tonearm Rest Cradle Post */}
          <circle cx="48" cy="64" r="2.2" fill="#2b231e" stroke="rgba(255,238,218,0.32)" strokeWidth="0.8" />
        </svg>

        {/* Articulated Metallic S-Curved Tonearm (physically pivots onto vinyl when playing) */}
        <svg
          viewBox="0 0 60 116"
          className="pointer-events-none absolute -right-[2px] -top-[2px] h-[116px] w-[60px] overflow-visible"
          style={{
            transformOrigin: "42px 18px",
            transform: isPlaying ? "rotate(21deg)" : "rotate(-5deg)",
            transition: enableAnimations
              ? "transform 680ms cubic-bezier(0.22, 1, 0.36, 1)"
              : "none",
          }}
        >
          {/* Knurled Counterweight Cylinder Behind Pivot */}
          <rect
            x="38.2"
            y="1.5"
            width="7.6"
            height="9.5"
            rx="2"
            fill="#574a3f"
            stroke="rgba(255,244,230,0.35)"
            strokeWidth="0.7"
          />
          <line x1="38.8" y1="4.8" x2="45.2" y2="4.8" stroke={hexToRgba(brass, 0.65)} strokeWidth="0.8" />
          <line x1="38.8" y1="7.6" x2="45.2" y2="7.6" stroke="rgba(0,0,0,0.45)" strokeWidth="0.8" />

          {/* Cast Shadow Beneath S-Tube */}
          <path
            d="M42 20 C 42 50, 38 66, 31 82 C 28 89, 25 94, 22.5 98"
            fill="none"
            stroke="rgba(0,0,0,0.52)"
            strokeWidth="4.6"
            strokeLinecap="round"
            transform="translate(1.2, 2.2)"
          />

          {/* Main Brushed Metallic S-Curved Arm Tube */}
          <path
            d="M42 18 C 42 49, 37.5 66, 30.8 81.5 C 28 88, 25 93, 22.2 97.5"
            fill="none"
            stroke={silverHi}
            strokeWidth="3.0"
            strokeLinecap="round"
          />
          {/* Fine Specular Ridge Along Tube */}
          <path
            d="M41.3 18 C 41.3 49, 36.8 66, 30.1 81.5 C 27.4 88, 24.4 93, 21.7 97.2"
            fill="none"
            stroke="rgba(255,255,255,0.72)"
            strokeWidth="0.85"
            strokeLinecap="round"
          />

          {/* Pivot Bearing Cap & Brass Screw */}
          <circle
            cx="42"
            cy="18"
            r="6.2"
            fill="#28201b"
            stroke={hexToRgba(brass, 0.72)}
            strokeWidth="1.1"
          />
          <circle cx="42" cy="18" r="2.6" fill={brass} />

          {/* SME Locking Collar */}
          <rect
            x="19.6"
            y="92.5"
            width="4.4"
            height="3.4"
            rx="0.8"
            transform="rotate(24 21.8 94.2)"
            fill={brass}
          />

          {/* Angled Headshell + Curved Finger-Lift + Cartridge */}
          <g transform="rotate(24 20 101)">
            {/* Finger-lift hook */}
            <path
              d="M24.2 96.5 C 28.5 96.5, 29.8 98.5, 28.6 101.2"
              fill="none"
              stroke={silverHi}
              strokeWidth="1.1"
              strokeLinecap="round"
            />
            {/* Anodized Headshell Body */}
            <rect
              x="15.2"
              y="94.5"
              width="9.4"
              height="14.5"
              rx="2.1"
              fill="#231c17"
              stroke={hexToRgba(brass, 0.8)}
              strokeWidth="1"
            />
            {/* Headshell Weight Slots */}
            <line x1="17.8" y1="97.8" x2="17.8" y2="103.5" stroke="rgba(255,244,230,0.32)" strokeWidth="0.85" strokeLinecap="round" />
            <line x1="21.8" y1="97.8" x2="21.8" y2="103.5" stroke="rgba(255,244,230,0.32)" strokeWidth="0.85" strokeLinecap="round" />
            {/* Stylus Cue LED */}
            <circle
              cx="19.9"
              cy="106.4"
              r="1.9"
              fill={isPlaying ? accentColor : "#6b625a"}
            />
            {isPlaying && (
              <circle
                cx="19.9"
                cy="106.4"
                r="4.2"
                fill={hexToRgba(accentColor, 0.34)}
              />
            )}
          </g>
        </svg>
      </div>
    );
  },
);

MiniHiFiTurntable.displayName = "MiniHiFiTurntable";
