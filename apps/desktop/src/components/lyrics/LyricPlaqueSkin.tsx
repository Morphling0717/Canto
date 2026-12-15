import React from "react";
import type { LyricThemeSkin } from "../../types";

export interface LyricPlaqueSkinProps {
  theme: LyricThemeSkin | string;
  accentColor: string;
  secondaryColor: string;
  bgColor?: string;
  /** Completely independent plaque opacity (`0.0..1.0`). Never fades children typography. */
  bgOpacity: number;
  backdropBlur: number;
  cornerRadius: number;
  cardPadding: number;
  enableAnimations: boolean;
  isLiveObs?: boolean;
  align: "left" | "center" | "right";
  children: React.ReactNode;
}

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  } else if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return null;
}

function rgba(hex: string, alpha: number, fallback = "12, 16, 28"): string {
  const rgb = hexToRgbTuple(hex);
  if (!rgb) return `rgba(${fallback}, ${alpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/**
 * 10 handcrafted Canto 2.0 subtitle plaque skins (zero Pixi/Three/Motion deps).
 * Renders the decorative backdrop inside an isolated `absolute inset-0` layer driven
 * exclusively by `bgOpacity` (`0..1`), so typography opacity and flying Canvas 2D stage
 * particles remain 100% independent and never clip against rounded/chamfered corners.
 */
export const LyricPlaqueSkin: React.FC<LyricPlaqueSkinProps> = ({
  theme,
  accentColor,
  secondaryColor,
  bgColor,
  bgOpacity,
  backdropBlur,
  cornerRadius,
  cardPadding,
  enableAnimations,
  isLiveObs = false,
  align,
  children,
}) => {
  const safeBgOpacity = Math.max(0, Math.min(1, Number.isFinite(bgOpacity) ? bgOpacity : 0.78));
  const padY = Math.round(14 * cardPadding);
  const padX = Math.round(26 * cardPadding);
  const effectiveBlur = isLiveObs ? Math.min(backdropBlur, 16) : backdropBlur;
  const blurCss =
    effectiveBlur > 0 && safeBgOpacity > 0.05
      ? `blur(${Math.round(effectiveBlur * Math.min(1, safeBgOpacity * 1.35))}px) saturate(1.22)`
      : undefined;
  const hasCustomBg = Boolean(bgColor && bgColor.trim());

  if (theme === "transparent" || safeBgOpacity <= 0.01) {
    return (
      <div
        className="relative"
        style={{
          padding: `${Math.round(10 * cardPadding)}px ${Math.round(16 * cardPadding)}px`,
        }}
      >
        {children}
      </div>
    );
  }

  let backdropNode: React.ReactNode = null;
  let outerPad = `${padY}px ${padX}px`;

  if (theme === "stage_ribbon") {
    const base = hasCustomBg ? bgColor! : "#090b10";
    outerPad = `${padY + 2}px ${padX + 12}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          backgroundImage: `linear-gradient(90deg, ${rgba(base, 0)} 0%, ${rgba(base, 0.36)} 10%, ${rgba(base, 0.9)} 26%, ${rgba(base, 0.9)} 74%, ${rgba(base, 0.36)} 90%, ${rgba(base, 0)} 100%)`,
          backdropFilter: effectiveBlur > 0 ? `blur(${Math.min(effectiveBlur, 8)}px)` : undefined,
          WebkitBackdropFilter:
            effectiveBlur > 0 ? `blur(${Math.min(effectiveBlur, 8)}px)` : undefined,
        }}
      >
        <div
          className="absolute inset-x-10 top-0 h-[1px]"
          style={{
            backgroundImage: `linear-gradient(90deg, transparent 0%, ${rgba(accentColor, 0.6)} 50%, transparent 100%)`,
          }}
        />
        <div
          className="absolute inset-x-16 bottom-0 h-[1px]"
          style={{
            backgroundImage: `linear-gradient(90deg, transparent 0%, ${rgba(secondaryColor, 0.48)} 50%, transparent 100%)`,
          }}
        />
      </div>
    );
  } else if (theme === "playbill") {
    const base = hasCustomBg ? bgColor! : "#f6f0e3";
    outerPad = `${padY + 3}px ${padX + 4}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(base, 0.95, "246, 240, 227"),
          backgroundImage:
            "radial-gradient(85% 90% at 18% 0%, rgba(255,255,255,0.65), transparent 65%), linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(168,142,102,0.08) 100%)",
          border: "1px solid rgba(36, 29, 21, 0.24)",
          boxShadow:
            "0 14px 36px rgba(18, 14, 10, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <div
          className="absolute inset-[5px]"
          style={{
            borderRadius: `${Math.max(2, cornerRadius - 4)}px`,
            border: `1px solid ${rgba(accentColor, 0.36, "196, 125, 46")}`,
          }}
        />
        <span
          className="absolute left-3 top-2.5 h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: rgba(accentColor, 0.58) }}
        />
        <span
          className="absolute right-3 top-2.5 h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: rgba(accentColor, 0.58) }}
        />
      </div>
    );
  } else if (theme === "glass") {
    const base = hasCustomBg ? bgColor! : "#121827";
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(base, 0.72, "18, 24, 39"),
          backgroundImage: `linear-gradient(135deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 44%, ${rgba(accentColor, 0.12)} 100%)`,
          border: "1px solid rgba(255, 255, 255, 0.24)",
          boxShadow:
            "0 16px 40px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.34), inset 0 -1px 0 rgba(255, 255, 255, 0.08)",
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <div className="absolute -inset-y-8 left-[18%] w-[32%] -skew-x-[24deg] bg-gradient-to-r from-transparent via-white/[0.11] to-transparent" />
      </div>
    );
  } else if (theme === "vinyl") {
    const base = hasCustomBg ? bgColor! : "#17110e";
    outerPad = `${padY}px ${padX + 4}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(base, 0.92, "23, 17, 14"),
          backgroundImage: `radial-gradient(70% 110% at 50% 0%, ${rgba(accentColor, 0.18)}, transparent 70%), repeating-linear-gradient(0deg, rgba(255,240,215,0.025) 0px, rgba(255,240,215,0.025) 1px, transparent 1px, transparent 4px)`,
          border: `1px solid ${rgba(accentColor, 0.36, "245, 185, 95")}`,
          boxShadow:
            "0 16px 42px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 232, 198, 0.14)",
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <svg
          viewBox="0 0 120 120"
          className="absolute -left-10 top-1/2 h-28 w-28 -translate-y-1/2 opacity-20"
        >
          <circle cx="60" cy="60" r="54" fill="none" stroke={accentColor} strokeWidth="0.9" />
          <circle cx="60" cy="60" r="44" fill="none" stroke={accentColor} strokeWidth="0.7" />
          <circle cx="60" cy="60" r="34" fill="none" stroke={accentColor} strokeWidth="0.7" />
        </svg>
        <span
          className="absolute left-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full opacity-60"
          style={{ backgroundColor: accentColor }}
        />
        <span
          className="absolute right-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full opacity-60"
          style={{ backgroundColor: accentColor }}
        />
      </div>
    );
  } else if (theme === "firefly") {
    const base = hasCustomBg ? bgColor! : "#0c1020";
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(base, 0.9, "12, 16, 32"),
          backgroundImage: `radial-gradient(60% 90% at 14% 12%, ${rgba(accentColor, 0.2)}, transparent 64%), radial-gradient(50% 80% at 88% 88%, ${rgba(secondaryColor, 0.15)}, transparent 65%)`,
          border: `1px solid ${rgba(accentColor, 0.3)}`,
          boxShadow: `0 16px 42px rgba(0, 0, 0, 0.44), inset 0 1px 0 ${rgba(accentColor, 0.2)}`,
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <div
          className="absolute inset-x-8 top-0 h-[1px]"
          style={{
            backgroundImage: `linear-gradient(90deg, transparent, ${rgba(accentColor, 0.7)}, transparent)`,
          }}
        />
        {enableAnimations && (
          <>
            <span
              className="animate-firefly absolute right-7 top-3 h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: accentColor, boxShadow: `0 0 8px ${accentColor}` }}
            />
            <span
              className="animate-firefly absolute bottom-3 left-8 h-1 w-1 rounded-full opacity-70"
              style={{ backgroundColor: secondaryColor, animationDelay: "1.6s" }}
            />
          </>
        )}
      </div>
    );
  } else if (theme === "sakura") {
    const base = hasCustomBg ? bgColor! : "#241322";
    outerPad = `${padY}px ${padX + 6}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(base, 0.9, "36, 19, 34"),
          backgroundImage: `linear-gradient(130deg, ${rgba(accentColor, 0.18)} 0%, transparent 55%, ${rgba(secondaryColor, 0.13)} 100%)`,
          border: `1px solid ${rgba(accentColor, 0.36, "244, 114, 182")}`,
          boxShadow:
            "0 14px 38px rgba(18, 6, 18, 0.42), inset 0 1px 0 rgba(255, 224, 240, 0.18)",
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <span
          className={`absolute inset-y-3 w-[2.5px] rounded-full ${
            align === "right" ? "right-3" : "left-3"
          }`}
          style={{
            backgroundImage: `linear-gradient(180deg, transparent, ${accentColor}, transparent)`,
            opacity: 0.78,
          }}
        />
        {enableAnimations && (
          <>
            <span className="animate-petal absolute right-10 top-2 h-2 w-3 rounded-full bg-pink-200/75" />
            <span
              className="animate-petal absolute right-24 top-1 h-1.5 w-2.5 rounded-full bg-rose-300/60"
              style={{ animationDelay: "2.4s" }}
            />
          </>
        )}
      </div>
    );
  } else if (theme === "cyber") {
    const base = hasCustomBg ? bgColor! : "#060b16";
    const cut = Math.min(18, Math.max(8, Math.round(cornerRadius * 0.75)));
    outerPad = `${padY}px ${padX + 4}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          backgroundColor: rgba(base, 0.92, "6, 11, 22"),
          border: `1px solid ${rgba(accentColor, 0.48, "34, 211, 238")}`,
          clipPath: `polygon(${cut}px 0, 100% 0, 100% calc(100% - ${cut}px), calc(100% - ${cut}px) 100%, 0 100%, 0 ${cut}px)`,
          boxShadow: `0 0 28px ${rgba(accentColor, 0.22)}, inset 0 0 18px ${rgba(accentColor, 0.1)}`,
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      >
        <div className="cyber-scanlines absolute inset-0 opacity-65" />
        <span
          className="absolute right-2 top-2 h-2.5 w-2.5 border-r-2 border-t-2"
          style={{ borderColor: accentColor, opacity: 0.75 }}
        />
        <span
          className="absolute bottom-2 left-2 h-2.5 w-2.5 border-b-2 border-l-2"
          style={{ borderColor: secondaryColor, opacity: 0.75 }}
        />
      </div>
    );
  } else if (theme === "pill") {
    const base = hasCustomBg ? bgColor! : "#0c101b";
    outerPad = `${padY}px ${padX + 6}px`;
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${Math.max(cornerRadius, 24)}px`,
          backgroundColor: rgba(base, 0.84, "12, 16, 27"),
          border: "1px solid rgba(255, 255, 255, 0.16)",
          boxShadow:
            "0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.16)",
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      />
    );
  } else {
    const customBase = hasCustomBg ? bgColor! : "#12151f";
    backdropNode = (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          opacity: safeBgOpacity,
          borderRadius: `${cornerRadius}px`,
          backgroundColor: rgba(customBase, 0.94, "18, 21, 31"),
          border: `1px solid ${rgba(accentColor, 0.38)}`,
          boxShadow: `0 14px 36px rgba(0, 0, 0, 0.32), inset 0 1px 0 ${rgba(accentColor, 0.16)}`,
          backdropFilter: blurCss,
          WebkitBackdropFilter: blurCss,
        }}
      />
    );
  }

  return (
    <div className="relative" style={{ padding: outerPad }}>
      {backdropNode}
      <div className="relative z-10">{children}</div>
    </div>
  );
};
