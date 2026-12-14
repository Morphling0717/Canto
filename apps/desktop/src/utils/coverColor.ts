import { useEffect, useState } from "react";
import { isTauriRuntime } from "../api/bridge";
import { resolveLocalAssetUrl } from "./videoFade";

export interface CoverPalette {
  primary: string;
  secondary: string;
}

const PALETTE_CACHE = new Map<string, CoverPalette>();
const IN_FLIGHT_PALETTES = new Map<string, Promise<CoverPalette | null>>();
const MAX_CACHE = 64;

export function buildImageProxyUrl(rawUrl: string, serverPort = 29580): string {
  let normalized = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
  // Use lightweight 500px CDN variant for NetEase/Bilibili covers so OKLab & hero cover share
  // one tiny ~25KB cached `/proxy/image` entry instead of downloading multi-MB 1400px originals.
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith(".music.126.net") && !parsed.searchParams.has("param")) {
      parsed.searchParams.set("param", "500y500");
      normalized = parsed.toString();
    } else if (host === "y.qq.com" && parsed.pathname.startsWith("/music/photo_new/")) {
      parsed.hostname = "y.gtimg.cn";
      normalized = parsed.toString();
    } else if (
      host.endsWith(".hdslb.com") &&
      !parsed.pathname.includes("@") &&
      /\.(jpe?g|png|webp)$/i.test(parsed.pathname)
    ) {
      parsed.pathname = `${parsed.pathname}@500w_500h_1c.webp`;
      normalized = parsed.toString();
    }
  } catch {
    // keep raw normalized URL
  }
  const encoded = encodeURIComponent(normalized);
  if (typeof window !== "undefined" && !isTauriRuntime()) {
    const { protocol, host } = window.location;
    const isLocalDevOrTauri =
      !host ||
      host.endsWith("localhost:1420") ||
      host.endsWith("tauri.localhost") ||
      host === "tauri.localhost";
    if ((protocol === "http:" || protocol === "https:") && !isLocalDevOrTauri) {
      return `${protocol}//${host}/proxy/image?url=${encoded}`;
    }
  }
  return `http://127.0.0.1:${serverPort}/proxy/image?url=${encoded}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function extractPaletteFromDrawable(
  source: CanvasImageSource,
): CoverPalette | null {
  try {
    const size = 28;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    const BINS = 24;
    const binScore = new Float32Array(BINS);
    const binH = new Float32Array(BINS);
    const binS = new Float32Array(BINS);
    const binL = new Float32Array(BINS);
    const binW = new Float32Array(BINS);

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 120) continue;
      const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      // Down-weight near-black, near-white, and dull grays so vibrant cover accents win
      if (l < 0.08 || l > 0.94 || s < 0.14) continue;
      const lumComfort = 1 - Math.abs(l - 0.52) * 1.4;
      const weight = (0.25 + s * 1.6) * Math.max(0.15, lumComfort);
      const idx = Math.floor((h / 360) * BINS) % BINS;
      binScore[idx] += weight;
      binH[idx] += h * weight;
      binS[idx] += s * weight;
      binL[idx] += l * weight;
      binW[idx] += weight;
    }

    let best1 = -1;
    let max1 = 0;
    for (let b = 0; b < BINS; b++) {
      if (binScore[b] > max1) {
        max1 = binScore[b];
        best1 = b;
      }
    }
    if (best1 < 0 || binW[best1] <= 0) return null;

    const h1 = binH[best1] / binW[best1];
    const s1 = Math.max(0.55, Math.min(0.92, binS[best1] / binW[best1] + 0.12));
    const l1 = Math.max(0.52, Math.min(0.7, binL[best1] / binW[best1] + 0.08));

    // Find a distinct secondary hue (>= 3 bins / 45 deg away)
    let best2 = -1;
    let max2 = 0;
    for (let b = 0; b < BINS; b++) {
      const dist = Math.min(Math.abs(b - best1), BINS - Math.abs(b - best1));
      if (dist < 3) continue;
      if (binScore[b] > max2) {
        max2 = binScore[b];
        best2 = b;
      }
    }

    const h2 = best2 >= 0 && binW[best2] > 0 ? binH[best2] / binW[best2] : (h1 + 48) % 360;
    const s2 =
      best2 >= 0 && binW[best2] > 0
        ? Math.max(0.55, Math.min(0.92, binS[best2] / binW[best2] + 0.1))
        : s1;
    const l2 =
      best2 >= 0 && binW[best2] > 0
        ? Math.max(0.54, Math.min(0.72, binL[best2] / binW[best2] + 0.08))
        : Math.min(0.74, l1 + 0.06);

    return {
      primary: hslToHex(h1, s1, l1),
      secondary: hslToHex(h2, s2, l2),
    };
  } catch {
    return null;
  }
}

function loadImageElement(src: string, crossOrigin?: string, timeoutMs = 8000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.referrerPolicy = "no-referrer";
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

async function fetchAndDecodePalette(
  proxiedUrl: string,
  externalSignal?: AbortSignal,
): Promise<CoverPalette | null> {
  // Primary path: `fetch() -> Blob -> createImageBitmap / ObjectURL`.
  // Completely immune to iOS Safari / Android Chrome same-URL `<img>` no-cors MemoryCache poisoning!
  if (typeof fetch === "function") {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 8500);
    const onExternalAbort = () => ctrl.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    try {
      const res = await fetch(proxiedUrl, {
        mode: "cors",
        credentials: "omit",
        signal: ctrl.signal,
      });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0 && !ctrl.signal.aborted) {
          if (typeof createImageBitmap === "function") {
            try {
              const bmp = await createImageBitmap(blob);
              try {
                const pal = extractPaletteFromDrawable(bmp);
                if (pal) return pal;
              } finally {
                bmp.close();
              }
            } catch {
              // Fall through to object URL image decode
            }
          }
          const objUrl = URL.createObjectURL(blob);
          try {
            const img = await loadImageElement(objUrl, undefined, 5000);
            if (img) {
              const pal = extractPaletteFromDrawable(img);
              if (pal) return pal;
            }
          } finally {
            URL.revokeObjectURL(objUrl);
          }
        }
      }
    } catch {
      if (externalSignal?.aborted) {
        return null;
      }
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  if (externalSignal?.aborted) return null;
  // Fallback path for environments where fetch CORS is restricted
  const img = await loadImageElement(proxiedUrl, "anonymous", 7000);
  return img ? extractPaletteFromDrawable(img) : null;
}

/**
 * Extract vibrant primary & secondary ambient colors from a remote album cover URL
 * cleanly via our SSRF-protected CORS `/proxy/image` endpoint (zero canvas CORS taint,
 * immune to browser `no-cors` `<img>` memory-cache collisions, with in-flight deduplication).
 */
export async function extractCoverPalette(
  coverUrl: string,
  serverPort = 29580,
  signal?: AbortSignal,
): Promise<CoverPalette | null> {
  const rawTrimmed = (coverUrl || "").trim();
  if (!rawTrimmed || signal?.aborted) {
    return null;
  }
  const trimmed = rawTrimmed.startsWith("//") ? `https:${rawTrimmed}` : rawTrimmed;
  const isLocalCaptureCover = (() => {
    if (trimmed.startsWith("/api/capture/cover/")) return true;
    try {
      const parsed = new URL(trimmed);
      if (!parsed.pathname.startsWith("/api/capture/cover/")) return false;
      const hostLower = parsed.hostname.toLowerCase();
      return (
        hostLower === "127.0.0.1" ||
        hostLower === "localhost" ||
        (typeof window !== "undefined" &&
          window.location.host &&
          parsed.host === window.location.host)
      );
    } catch {
      return false;
    }
  })();
  if (!isLocalCaptureCover && !trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    return null;
  }
  const cached = PALETTE_CACHE.get(trimmed);
  if (cached) return cached;

  // Local `/api/capture/cover/:key` assets already live on our CORS-enabled local/LAN server;
  // do NOT wrap them in `/proxy/image` (which SSRF-blocks loopback & RFC1918 LAN targets with HTTP 400).
  const proxied = isLocalCaptureCover
    ? trimmed.startsWith("/")
      ? typeof window !== "undefined" &&
        window.location.protocol.startsWith("http") &&
        window.location.host &&
        !window.location.host.endsWith("localhost:1420") &&
        !window.location.host.endsWith("tauri.localhost")
        ? `${window.location.origin}${trimmed}`
        : `http://127.0.0.1:${serverPort}${trimmed}`
      : resolveLocalAssetUrl(trimmed) ?? trimmed
    : buildImageProxyUrl(trimmed, serverPort);

  const existing = IN_FLIGHT_PALETTES.get(trimmed);
  if (existing && !signal) {
    return existing;
  }

  const task = fetchAndDecodePalette(proxied, signal).then((palette) => {
    if (palette) {
      if (PALETTE_CACHE.size >= MAX_CACHE) {
        const firstKey = PALETTE_CACHE.keys().next().value;
        if (firstKey) PALETTE_CACHE.delete(firstKey);
      }
      PALETTE_CACHE.set(trimmed, palette);
    }
    return palette;
  });

  if (!signal) {
    IN_FLIGHT_PALETTES.set(trimmed, task);
    void task.finally(() => {
      if (IN_FLIGHT_PALETTES.get(trimmed) === task) {
        IN_FLIGHT_PALETTES.delete(trimmed);
      }
    });
  }

  return task;
}

export function useCoverColors(
  coverUrl?: string | null,
  enabled = true,
  serverPort = 29580,
): CoverPalette | null {
  const [palette, setPalette] = useState<CoverPalette | null>(() =>
    coverUrl && enabled ? PALETTE_CACHE.get(coverUrl.trim()) ?? null : null,
  );

  useEffect(() => {
    const trimmed = (coverUrl || "").trim();
    if (!enabled || !trimmed) {
      setPalette(null);
      return;
    }
    const cached = PALETTE_CACHE.get(trimmed);
    if (cached) {
      setPalette(cached);
      return;
    }
    let cancelled = false;
    extractCoverPalette(trimmed, serverPort).then((res) => {
      if (!cancelled) setPalette(res);
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl, enabled, serverPort]);

  return palette;
}
