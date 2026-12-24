export interface VapInfo {
  v?: number;
  w: number;
  h: number;
  videoW: number;
  videoH: number;
  rgbFrame: [number, number, number, number];
  aFrame: [number, number, number, number];
  fps: number;
  f: number;
  custom?: number;
  scale?: number;
  align?: number;
}

export interface VapSrcDescriptor {
  srcId: string;
  srcTag: string;
  srcType: "img" | "txt" | string;
  w: number;
  h: number;
  fitType?: string;
  color?: string;
  style?: string;
  isNecessary?: number;
}

export interface VapFrameObj {
  srcId: string;
  frame: [number, number, number, number];
  mFrame?: [number, number, number, number];
  mt?: number;
  z?: number;
}

export interface VapFrameEntry {
  i: number;
  obj: VapFrameObj[];
}

export interface ParsedVapConfig {
  info: VapInfo;
  srcById: Map<string, VapSrcDescriptor>;
  framesByIndex: Map<number, VapFrameObj[]>;
  hasDynamicSrc: boolean;
}

export interface OfficialFxCatalogItem {
  effect_id: number;
  kind: "guard" | "blind_box" | "gift" | "entry" | "special" | string;
  effect_type?: number;
  is_blind_box?: boolean;
  display_name: string;
  guard_level?: number | null;
  gift_id?: number | null;
  price_gold: number;
  icon_url?: string | null;
  file_size: number;
  cached_locally: boolean;
}

export type StageMediaFxKind = "vap" | "webm_alpha" | "image";

export interface StageMediaFxItem {
  key: string;
  coalesceKey: string;
  origin: "official" | "theme_custom";
  kind: StageMediaFxKind;
  eventKind: "guard" | "gift" | "blind_box" | "entry" | "special";
  effectId?: number;
  /** Optional follow-up full-screen effect (e.g. >=¥50 jackpot prize unboxed from a blind box) */
  secondaryEffectId?: number;
  videoUrl?: string;
  layoutUrl?: string;
  imageUrl?: string;
  durationMs?: number;
  userName: string;
  avatarUrl?: string;
  /** Streamer/anchor info for `live.sendgift.receiver.*` dynamic VAP slots */
  receiverName?: string;
  receiverAvatarUrl?: string;
  guardLevel: 0 | 1 | 2 | 3;
  wealthLevel?: number;
  giftName: string;
  boxName?: string;
  /** Real proxied HD prize artwork for `live.gift.blindboxresult.img` unbox reveal */
  prizeIconUrl?: string;
  blindCostLabel?: string;
  blindValueLabel?: string;
  blindProfitLabel?: string;
  blindProfitPositive?: boolean;
  actionLabel: string;
  num: number;
  unit?: string;
  amountLabel: string;
  priority: number;
  fallbackItem?: unknown;
}

export const KNOWN_BLIND_BOX_EFFECT_IDS = new Set<number>([
  633, 715, 1382, 1841, 2347, 6624, 6625,
]);

export const OFFICIAL_GUARD_EFFECT_IDS: Record<1 | 2 | 3, number> = {
  3: 397, // 舰长
  2: 398, // 提督
  1: 399, // 总督
};

export function resolveBackendHttpOrigin(serverPort: number): string {
  if (typeof window === "undefined") {
    return `http://127.0.0.1:${serverPort}`;
  }
  const proto = window.location.protocol;
  const host = window.location.hostname;
  if (
    proto === "tauri:" ||
    proto === "file:" ||
    host === "tauri.localhost" ||
    window.location.port === "1420"
  ) {
    return `http://127.0.0.1:${serverPort}`;
  }
  return window.location.origin;
}

export function buildOfficialFxAssetUrls(
  effectId: number,
  serverPort: number,
): { videoUrl: string; layoutUrl: string } {
  const origin = resolveBackendHttpOrigin(serverPort);
  return {
    videoUrl: `${origin}/api/danmaku/official-fx/${effectId}/video.mp4`,
    layoutUrl: `${origin}/api/danmaku/official-fx/${effectId}/layout.json`,
  };
}

export function buildOfficialFxCatalogUrl(serverPort: number): string {
  return `${resolveBackendHttpOrigin(serverPort)}/api/danmaku/official-fx/catalog`;
}

function isRect4(v: unknown): v is [number, number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function parseVapAnimConfig(raw: unknown): ParsedVapConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const infoRaw = root.info;
  if (!infoRaw || typeof infoRaw !== "object") return null;
  const i = infoRaw as Record<string, unknown>;

  const w = Number(i.w) || 0;
  const h = Number(i.h) || 0;
  const videoW = Number(i.videoW) || 0;
  const videoH = Number(i.videoH) || 0;
  const fps = Math.max(1, Math.min(120, Number(i.fps) || 30));
  const f = Math.max(1, Number(i.f) || 1);
  if (w <= 0 || h <= 0 || videoW <= 0 || videoH <= 0) return null;
  if (!isRect4(i.rgbFrame) || !isRect4(i.aFrame)) return null;

  const info: VapInfo = {
    v: typeof i.v === "number" ? i.v : 2,
    w,
    h,
    videoW,
    videoH,
    rgbFrame: i.rgbFrame,
    aFrame: i.aFrame,
    fps,
    f,
    custom: typeof i.custom === "number" ? i.custom : 0,
    scale: typeof i.scale === "number" ? i.scale : undefined,
    align: typeof i.align === "number" ? i.align : undefined,
  };

  const srcById = new Map<string, VapSrcDescriptor>();
  const rawSrcList = Array.isArray(root.src)
    ? root.src
    : root.src && typeof root.src === "object"
      ? [root.src]
      : [];
  for (const s of rawSrcList) {
    if (!s || typeof s !== "object") continue;
    const sr = s as Record<string, unknown>;
    const srcId = String(sr.srcId ?? "").trim();
    const srcTag = String(sr.srcTag ?? "").trim();
    const sw = Number(sr.w) || 0;
    const sh = Number(sr.h) || 0;
    if (!srcId || !srcTag || sw <= 0 || sh <= 0) continue;
    srcById.set(srcId, {
      srcId,
      srcTag,
      srcType: String(sr.srcType || "img"),
      w: sw,
      h: sh,
      fitType: typeof sr.fitType === "string" ? sr.fitType : undefined,
      color: typeof sr.color === "string" ? sr.color : undefined,
      style: typeof sr.style === "string" ? sr.style : undefined,
      isNecessary: typeof sr.isNecessary === "number" ? sr.isNecessary : 0,
    });
  }

  const framesByIndex = new Map<number, VapFrameObj[]>();
  const rawFrames = Array.isArray(root.frame) ? root.frame : [];
  for (const entry of rawFrames) {
    if (!entry || typeof entry !== "object") continue;
    const er = entry as Record<string, unknown>;
    const frameIdx = Number(er.i);
    if (!Number.isInteger(frameIdx) || frameIdx < 0) continue;
    const rawObjs = Array.isArray(er.obj) ? er.obj : [];
    const objs: VapFrameObj[] = [];
    for (const o of rawObjs) {
      if (!o || typeof o !== "object") continue;
      const or = o as Record<string, unknown>;
      const srcId = String(or.srcId ?? "").trim();
      if (!srcId || !isRect4(or.frame)) continue;
      objs.push({
        srcId,
        frame: or.frame,
        mFrame: isRect4(or.mFrame) ? or.mFrame : undefined,
        mt: typeof or.mt === "number" ? or.mt : undefined,
        z: typeof or.z === "number" ? or.z : 0,
      });
    }
    if (objs.length > 0) {
      objs.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
      framesByIndex.set(frameIdx, objs);
    }
  }

  return {
    info,
    srcById,
    framesByIndex,
    hasDynamicSrc: srcById.size > 0 && framesByIndex.size > 0,
  };
}
