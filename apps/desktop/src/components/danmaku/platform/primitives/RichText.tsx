import React, { useEffect, useRef, useState } from "react";
import {
  hasAccompanyingTextWithSticker,
  type MessageSegment,
  type StickerAsset,
} from "../eventContract";

export { hasAccompanyingTextWithSticker };

export interface RichTextProps {
  segments: readonly MessageSegment[];
  className?: string;
  style?: React.CSSProperties;
  freezeDynamic?: boolean;
}

/**
 * Cleanly humanizes unresolved raw Bilibili `[UPOWER_123456_飞吻]` or `upower_[包名_表情]`
 * tokens inside plain text into readable `[飞吻]` pills without leaking long numeric UIDs.
 */
export function humanizeUnresolvedEmotTokens(text: string): string {
  if (!text) return text;
  let out = text;
  if (out.startsWith("upower_[") && out.endsWith("]")) {
    out = out.slice("upower_".length);
  }
  if (out.includes("[UPOWER_")) {
    out = out.replace(/\[UPOWER_\d+_([^[\]]{1,32})\]/g, "[$1]");
  }
  return out;
}

const InlineEmot: React.FC<{
  token: string;
  url: string;
  fallbackUrl?: string;
  width?: number;
  height?: number;
  isDynamic?: boolean;
  freezeDynamic?: boolean;
}> = React.memo(({ token, url, fallbackUrl, width, height, isDynamic, freezeDynamic }) => {
  const [useFallback, setUseFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frozenReady, setFrozenReady] = useState(false);
  const isLargeInline = (width ?? 28) >= 60 || (height ?? 28) >= 60;

  useEffect(() => {
    setUseFallback(false);
    setFailed(false);
  }, [url, fallbackUrl]);

  const activeUrl = useFallback && fallbackUrl ? fallbackUrl : url;
  const activeDynamic = Boolean(isDynamic && !useFallback);

  useEffect(() => {
    if (!freezeDynamic || !activeDynamic || !activeUrl) {
      setFrozenReady(false);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled || !canvasRef.current) return;
      const w = img.naturalWidth || width || 48;
      const h = img.naturalHeight || height || 48;
      canvasRef.current.width = w;
      canvasRef.current.height = h;
      const ctx = canvasRef.current.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        setFrozenReady(true);
      }
    };
    img.onerror = () => {
      if (cancelled) return;
      if (!useFallback && fallbackUrl && fallbackUrl !== url) {
        setUseFallback(true);
      } else {
        setFailed(true);
      }
    };
    img.src = activeUrl;
    return () => {
      cancelled = true;
    };
  }, [activeUrl, activeDynamic, width, height, freezeDynamic, useFallback, fallbackUrl, url]);

  const cleanLabel = humanizeUnresolvedEmotTokens(token);

  const handleImgError = () => {
    if (!useFallback && fallbackUrl && fallbackUrl !== url) {
      setUseFallback(true);
    } else {
      setFailed(true);
    }
  };

  if (failed || !activeUrl) {
    return (
      <span
        style={{
          display: "inline-block",
          margin: "0 2px",
          padding: "0 4px",
          borderRadius: "4px",
          background: "rgba(232, 121, 249, 0.18)",
          border: "1px solid rgba(232, 121, 249, 0.35)",
          fontSize: "0.86em",
          verticalAlign: "baseline",
        }}
      >
        {cleanLabel}
      </span>
    );
  }

  const inlineStyle: React.CSSProperties = {
    display: "inline-block",
    height: isLargeInline ? "1.82em" : "1.38em",
    width: "auto",
    margin: isLargeInline ? "0 0.12em" : "0 0.08em",
    verticalAlign: isLargeInline ? "-0.42em" : "-0.28em",
    objectFit: "contain",
  };

  if (freezeDynamic && activeDynamic && frozenReady) {
    return (
      <canvas
        ref={canvasRef}
        aria-label={cleanLabel}
        data-emot-size={isLargeInline ? "large" : "normal"}
        className="canto-inline-emot"
        style={inlineStyle}
      />
    );
  }

  return (
    <>
      {freezeDynamic && activeDynamic && <canvas ref={canvasRef} style={{ display: "none" }} />}
      <img
        src={activeUrl}
        alt={cleanLabel}
        title={cleanLabel}
        loading="eager"
        decoding="async"
        onError={handleImgError}
        data-emot-size={isLargeInline ? "large" : "normal"}
        data-dynamic-emot={activeDynamic ? "true" : undefined}
        data-dynamic-frozen={freezeDynamic && activeDynamic ? "true" : undefined}
        className="canto-inline-emot"
        style={inlineStyle}
      />
    </>
  );
});
InlineEmot.displayName = "InlineEmot";

export const RichText: React.FC<RichTextProps> = React.memo(
  ({ segments, className, style, freezeDynamic = false }) => (
    <span className={className} style={style}>
      {segments.map((seg, idx) => {
        if (seg.type === "text") {
          return (
            <React.Fragment key={idx}>
              {humanizeUnresolvedEmotTokens(seg.text)}
            </React.Fragment>
          );
        }
        return (
          <InlineEmot
            key={`${seg.token}-${idx}`}
            token={seg.token}
            url={seg.url}
            fallbackUrl={seg.fallbackUrl}
            width={seg.width}
            height={seg.height}
            isDynamic={seg.isDynamic}
            freezeDynamic={freezeDynamic}
          />
        );
      })}
    </span>
  ),
);
RichText.displayName = "RichText";

export interface StickerPrimitiveProps {
  sticker: StickerAsset;
  freezeDynamic?: boolean;
  maxHeightPx?: number;
  className?: string;
  fallbackText?: string;
}

export const StickerPrimitive: React.FC<StickerPrimitiveProps> = React.memo(
  ({ sticker, freezeDynamic = false, maxHeightPx = 64, className, fallbackText }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [frozenReady, setFrozenReady] = useState(false);
    const [useFallback, setUseFallback] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      setUseFallback(false);
      setFailed(false);
    }, [sticker.url, sticker.fallbackUrl]);

    const activeUrl =
      useFallback && sticker.fallbackUrl ? sticker.fallbackUrl : sticker.url;
    const activeDynamic = Boolean(sticker.isDynamic && !useFallback);

    useEffect(() => {
      if (!freezeDynamic || !activeDynamic || !activeUrl) {
        setFrozenReady(false);
        return;
      }
      let cancelled = false;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled || !canvasRef.current) return;
        const w = img.naturalWidth || sticker.width || 120;
        const h = img.naturalHeight || sticker.height || 120;
        canvasRef.current.width = w;
        canvasRef.current.height = h;
        const ctx = canvasRef.current.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          setFrozenReady(true);
        }
      };
      img.onerror = () => {
        if (cancelled) return;
        if (!useFallback && sticker.fallbackUrl && sticker.fallbackUrl !== sticker.url) {
          setUseFallback(true);
        } else {
          setFailed(true);
        }
      };
      img.src = activeUrl;
      return () => {
        cancelled = true;
      };
    }, [
      activeUrl,
      activeDynamic,
      sticker.width,
      sticker.height,
      sticker.fallbackUrl,
      sticker.url,
      freezeDynamic,
      useFallback,
    ]);

    const rawLabel =
      fallbackText && fallbackText.trim().length > 0
        ? fallbackText.trim()
        : sticker.token;
    const cleanLabel = humanizeUnresolvedEmotTokens(rawLabel).replace(/^\[|\]$/g, "");

    const handleImgError = () => {
      if (!useFallback && sticker.fallbackUrl && sticker.fallbackUrl !== sticker.url) {
        setUseFallback(true);
      } else {
        setFailed(true);
      }
    };

    if (failed || !activeUrl) {
      return (
        <span
          style={{
            display: "inline-block",
            padding: "2px 8px",
            borderRadius: "6px",
            background: "rgba(232, 121, 249, 0.2)",
            border: "1px solid rgba(232, 121, 249, 0.42)",
            fontSize: "0.88em",
            fontWeight: 700,
          }}
        >
          [{cleanLabel}]
        </span>
      );
    }

    // Never force `aspectRatio` from Bilibili's placeholder 20x20 live sticker metadata;
    // allow the decoded animated WebP / GIF / PNG to preserve its genuine intrinsic aspect ratio.
    const boxStyle: React.CSSProperties = {
      maxHeight: `${maxHeightPx}px`,
      maxWidth: `${Math.round(maxHeightPx * 2.4)}px`,
      width: "auto",
      height: "auto",
      objectFit: "contain",
      display: "block",
    };

    if (freezeDynamic && activeDynamic && frozenReady) {
      return (
        <canvas
          ref={canvasRef}
          aria-label={cleanLabel}
          className={className}
          style={boxStyle}
        />
      );
    }

    return (
      <>
        {freezeDynamic && activeDynamic && <canvas ref={canvasRef} style={{ display: "none" }} />}
        <img
          src={activeUrl}
          alt={cleanLabel}
          decoding="async"
          onError={handleImgError}
          data-dynamic-sticker={activeDynamic ? "true" : undefined}
          className={className}
          style={boxStyle}
        />
      </>
    );
  },
);
StickerPrimitive.displayName = "StickerPrimitive";
