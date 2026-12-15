import React, { useEffect, useState } from "react";
import { buildImageProxyUrl, resolveLocalAssetUrl } from "../utils/videoFade";

interface CoverImageProps {
  src?: string | null;
  alt?: string;
  className?: string;
  serverPort?: number;
  eager?: boolean;
  fallback: React.ReactNode;
}

/**
 * Resilient album-cover image component with automatic:
 * 1. Dual-PC / LAN local asset URL resolution (`127.0.0.1` -> `window.location.origin`)
 * 2. One-shot `/proxy/image` retry for hotlink-protected external CDNs on load failure
 * 3. Async image decoding & lazy loading for silky 120fps scrolling in large playlists
 * 4. Clean fallback placeholder rendering (never shows broken-image icons on live OBS streams!)
 */
export const CoverImage: React.FC<CoverImageProps> = React.memo(
  ({ src, alt = "", className, serverPort = 29580, eager = false, fallback }) => {
    const resolved = resolveLocalAssetUrl(src);
    const [stage, setStage] = useState<"direct" | "proxy" | "failed">("direct");

    useEffect(() => {
      setStage("direct");
    }, [resolved]);

    if (!resolved || stage === "failed") {
      return <>{fallback}</>;
    }

    const isLocalCapture = (() => {
      try {
        const u = new URL(resolved, window.location.origin);
        return u.pathname.startsWith("/api/capture/cover/");
      } catch {
        return resolved.startsWith("/api/capture/cover/");
      }
    })();

    const imgSrc =
      stage === "proxy" && !isLocalCapture
        ? buildImageProxyUrl(resolved, serverPort)
        : resolved;

    return (
      <img
        src={imgSrc}
        alt={alt}
        className={className}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (stage === "direct" && !isLocalCapture && /^https?:\/\//i.test(resolved)) {
            setStage("proxy");
          } else {
            setStage("failed");
          }
        }}
      />
    );
  },
);

CoverImage.displayName = "CoverImage";
