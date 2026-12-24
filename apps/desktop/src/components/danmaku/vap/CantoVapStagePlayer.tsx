import React, { useEffect, useRef, useState } from "react";
import {
  parseVapAnimConfig,
  type ParsedVapConfig,
  type StageMediaFxItem,
  type VapFrameObj,
} from "./vapTypes";
import { renderVapDynamicSlotCanvas } from "./vapSlotRenderer";

export interface CantoVapStagePlayerProps {
  /** Currently playing media FX item (`null` = completely idle, 0 WebGL contexts, 0 `<video>`) */
  item: StageMediaFxItem | null;
  /** Visual scale multiplier (`0.5..=1.35`, default `0.92`) */
  scale?: number;
  /** Called once playback completes cleanly */
  onComplete: (item: StageMediaFxItem) => void;
  /** Called if network/JSON/video decode fails so caller can fall back or advance queue */
  onError: (item: StageMediaFxItem, reason: string) => void;
}

const VAP_VERTEX_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}
`;

// Pass 1: Bilibili Tencent VAP v2 stores premultiplied RGB in `rgbFrame` and grayscale alpha in `aFrame`.
// Noise-gating tiny H.264 YUV420 quantization floor (< 3/255) guarantees strict 0.0 alpha in transparent corners.
const VAP_BASE_FRAG_SRC = `
precision mediump float;
uniform sampler2D u_video;
uniform vec4 u_rgbRect;
uniform vec4 u_alphaRect;
varying vec2 v_uv;
void main() {
  vec2 rgbUv = mix(u_rgbRect.xy, u_rgbRect.zw, v_uv);
  vec2 alphaUv = mix(u_alphaRect.xy, u_alphaRect.zw, v_uv);
  vec3 rgb = texture2D(u_video, rgbUv).rgb;
  float a = texture2D(u_video, alphaUv).r;
  float cleanA = a < 0.012 ? 0.0 : a;
  vec3 cleanRgb = a < 0.012 ? vec3(0.0) : rgb;
  gl_FragColor = vec4(cleanRgb, cleanA);
}
`;

// Pass 2: Dynamic `srcTag` overlay (e.g. Guard viewer avatar + nickname banner) masked by `mFrame` inside the video.
const VAP_SRC_FRAG_SRC = `
precision mediump float;
uniform sampler2D u_video;
uniform sampler2D u_src;
uniform vec4 u_maskRect;
uniform float u_useMask;
varying vec2 v_uv;
void main() {
  vec4 srcColor = texture2D(u_src, v_uv);
  float maskA = 1.0;
  if (u_useMask > 0.5) {
    vec2 mUv = mix(u_maskRect.xy, u_maskRect.zw, v_uv);
    float rawM = texture2D(u_video, mUv).r;
    maskA = rawM < 0.012 ? 0.0 : rawM;
  }
  gl_FragColor = srcColor * maskA;
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(
  gl: WebGLRenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

/**
 * Convert pixel rectangle `[x, y, w, h]` inside `(videoW, videoH)` to half-texel-inset `[u0, v0, u1, v1]`
 * so linear sampling NEVER bleeds across adjacent RGB / Alpha / mFrame boundaries.
 */
function rectToInsetUv(
  rect: [number, number, number, number],
  videoW: number,
  videoH: number,
): [number, number, number, number] {
  const [x, y, rw, rh] = rect;
  const u0 = (x + 0.5) / videoW;
  const v0 = (y + 0.5) / videoH;
  const u1 = (x + Math.max(1, rw) - 0.5) / videoW;
  const v1 = (y + Math.max(1, rh) - 0.5) / videoH;
  return [u0, v0, u1, v1];
}

function writeQuadVertices(
  out: Float32Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  // Two triangles: (x0,y0)-(x1,y0)-(x0,y1) and (x0,y1)-(x1,y0)-(x1,y1)
  // Top-left UV is (0,0), bottom-right UV is (1,1)
  out[0] = x0; out[1] = y0; out[2] = 0; out[3] = 0;
  out[4] = x1; out[5] = y0; out[6] = 1; out[7] = 0;
  out[8] = x0; out[9] = y1; out[10] = 0; out[11] = 1;
  out[12] = x0; out[13] = y1; out[14] = 0; out[15] = 1;
  out[16] = x1; out[17] = y0; out[18] = 1; out[19] = 0;
  out[20] = x1; out[21] = y1; out[22] = 1; out[23] = 1;
}

/**
 * Demand-driven zero-fringe WebGL2/WebGL1 transparent animation player for:
 * 1) Official Bilibili VAP v2 (`MP4 + JSON` with premultiplied RGB + Alpha + dynamic Guard nameplate layer)
 * 2) Third-party Theme Pack custom VAP (`MP4 + JSON`), transparent VP9 WebM (`webm_alpha`), or animated WebP (`image`).
 *
 * Mounts zero `<video>` and zero WebGL contexts while idle (`item === null`).
 */
export const CantoVapStagePlayer: React.FC<CantoVapStagePlayerProps> = ({
  item,
  scale = 0.92,
  onComplete,
  onError,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const webmVideoRef = useRef<HTMLVideoElement | null>(null);
  const [canvasAspect, setCanvasAspect] = useState<string>("9 / 16");
  const [isReady, setIsReady] = useState(false);

  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  // 1) VAP MP4 + JSON WebGL2 compositor lifecycle
  useEffect(() => {
    if (!item || item.kind !== "vap") {
      setIsReady(false);
      return;
    }
    const videoUrl = item.videoUrl;
    const layoutUrl = item.layoutUrl;
    if (!videoUrl || !layoutUrl) {
      onErrorRef.current(item, "missing vap urls");
      return;
    }

    let cancelled = false;
    let finished = false;
    const abortCtrl = new AbortController();
    let rafId: number | null = null;
    let rvfcId: number | null = null;
    let readyWatchdog: number | null = null;
    let playWatchdog: number | null = null;

    let videoEl: HTMLVideoElement | null = null;
    let gl: WebGLRenderingContext | null = null;
    let baseProg: WebGLProgram | null = null;
    let srcProg: WebGLProgram | null = null;
    let vbo: WebGLBuffer | null = null;
    let videoTex: WebGLTexture | null = null;
    const srcTextures = new Map<string, WebGLTexture>();

    const cleanup = () => {
      cancelled = true;
      abortCtrl.abort();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (readyWatchdog !== null) {
        window.clearTimeout(readyWatchdog);
        readyWatchdog = null;
      }
      if (playWatchdog !== null) {
        window.clearTimeout(playWatchdog);
        playWatchdog = null;
      }
      if (videoEl) {
        if (
          rvfcId !== null &&
          typeof (videoEl as unknown as { cancelVideoFrameCallback?: (id: number) => void })
            .cancelVideoFrameCallback === "function"
        ) {
          (videoEl as unknown as { cancelVideoFrameCallback: (id: number) => void })
            .cancelVideoFrameCallback(rvfcId);
          rvfcId = null;
        }
        try {
          videoEl.pause();
          videoEl.removeAttribute("src");
          videoEl.load();
        } catch {
          // ignore cleanup errors
        }
        videoEl = null;
      }
      if (gl) {
        try {
          if (videoTex) gl.deleteTexture(videoTex);
          for (const tex of srcTextures.values()) gl.deleteTexture(tex);
          srcTextures.clear();
          if (vbo) gl.deleteBuffer(vbo);
          if (baseProg) gl.deleteProgram(baseProg);
          if (srcProg) gl.deleteProgram(srcProg);
          const loseExt = gl.getExtension("WEBGL_lose_context");
          loseExt?.loseContext();
        } catch {
          // ignore
        }
        gl = null;
      }
    };

    const failOnce = (reason: string) => {
      if (finished || cancelled) return;
      finished = true;
      cleanup();
      onErrorRef.current(item, reason);
    };

    const completeOnce = () => {
      if (finished || cancelled) return;
      finished = true;
      cleanup();
      onCompleteRef.current(item);
    };

    const start = async () => {
      setIsReady(false);
      // 1. Fetch & parse VAP layout.json
      let parsed: ParsedVapConfig | null = null;
      try {
        const resp = await fetch(layoutUrl, { signal: abortCtrl.signal });
        if (!resp.ok) {
          failOnce(`layout HTTP ${resp.status}`);
          return;
        }
        const json = await resp.json();
        parsed = parseVapAnimConfig(json);
      } catch (err) {
        if (!cancelled) failOnce(`layout fetch failed: ${String(err)}`);
        return;
      }
      if (cancelled) return;
      if (!parsed) {
        failOnce("invalid vap layout json");
        return;
      }

      const { info, srcById, framesByIndex } = parsed;
      setCanvasAspect(`${info.w} / ${info.h}`);

      // Compute median/peak rendered frame width per srcId so cross-resolution blind boxes
      // (`720x720` #715 vs `720x1280` #6624) normalize to identical on-screen badge sizes!
      const typicalFrameWBySrc = new Map<string, number>();
      for (const objs of framesByIndex.values()) {
        for (const obj of objs) {
          const prev = typicalFrameWBySrc.get(obj.srcId) ?? 0;
          if (obj.frame[2] > prev) typicalFrameWBySrc.set(obj.srcId, obj.frame[2]);
        }
      }

      // Pre-render dynamic `srcTag` canvases in parallel with video load
      const srcCanvasPromises: Array<Promise<[string, HTMLCanvasElement]>> = [];
      for (const [srcId, desc] of srcById.entries()) {
        srcCanvasPromises.push(
          renderVapDynamicSlotCanvas(desc, item, info, typicalFrameWBySrc.get(srcId)).then(
            (c) => [srcId, c] as [string, HTMLCanvasElement],
          ),
        );
      }

      // 2. Setup hidden `<video>` element
      const v = document.createElement("video");
      videoEl = v;
      v.crossOrigin = "anonymous";
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.loop = false;

      const videoReady = new Promise<void>((resolve, reject) => {
        const onCanPlay = () => {
          v.removeEventListener("canplay", onCanPlay);
          v.removeEventListener("error", onErr);
          resolve();
        };
        const onErr = () => {
          v.removeEventListener("canplay", onCanPlay);
          v.removeEventListener("error", onErr);
          reject(new Error("video decode error"));
        };
        v.addEventListener("canplay", onCanPlay);
        v.addEventListener("error", onErr);
      });

      readyWatchdog = window.setTimeout(() => {
        failOnce("video ready timeout");
      }, 6500);

      v.src = videoUrl;
      v.load();

      let renderedSrcs: Array<[string, HTMLCanvasElement]> = [];
      try {
        const [, srcs] = await Promise.all([videoReady, Promise.all(srcCanvasPromises)]);
        renderedSrcs = srcs;
      } catch (err) {
        if (!cancelled) failOnce(String(err));
        return;
      }
      if (cancelled) return;

      if (readyWatchdog !== null) {
        window.clearTimeout(readyWatchdog);
        readyWatchdog = null;
      }

      // 3. Initialize WebGL2 / WebGL1 context with premultipliedAlpha: true
      const canvas = canvasRef.current;
      if (!canvas) {
        failOnce("canvas unmounted");
        return;
      }
      canvas.width = info.w;
      canvas.height = info.h;

      const ctxAttrs: WebGLContextAttributes = {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance",
      };
      gl =
        (canvas.getContext("webgl2", ctxAttrs) as WebGLRenderingContext | null) ??
        (canvas.getContext("webgl", ctxAttrs) as WebGLRenderingContext | null);
      if (!gl) {
        failOnce("webgl unavailable");
        return;
      }

      baseProg = linkProgram(gl, VAP_VERTEX_SRC, VAP_BASE_FRAG_SRC);
      srcProg = linkProgram(gl, VAP_VERTEX_SRC, VAP_SRC_FRAG_SRC);
      if (!baseProg || !srcProg) {
        failOnce("shader link failed");
        return;
      }

      vbo = gl.createBuffer();
      videoTex = gl.createTexture();
      if (!vbo || !videoTex) {
        failOnce("gl resource allocation failed");
        return;
      }

      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      // Upload pre-rendered dynamic slot textures (premultiplied alpha!)
      for (const [srcId, srcCanvas] of renderedSrcs) {
        const tex = gl.createTexture();
        if (!tex) continue;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
        srcTextures.set(srcId, tex);
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);

      // Resolve actual video dimensions (prefer info.videoW/H, guard against decoder rounding)
      const actualVW = v.videoWidth > 0 ? v.videoWidth : info.videoW;
      const actualVH = v.videoHeight > 0 ? v.videoHeight : info.videoH;
      const rgbRectUv = rectToInsetUv(info.rgbFrame, actualVW, actualVH);
      const alphaRectUv = rectToInsetUv(info.aFrame, actualVW, actualVH);

      const basePosLoc = gl.getAttribLocation(baseProg, "a_pos");
      const baseUvLoc = gl.getAttribLocation(baseProg, "a_uv");
      const baseVideoLoc = gl.getUniformLocation(baseProg, "u_video");
      const baseRgbRectLoc = gl.getUniformLocation(baseProg, "u_rgbRect");
      const baseAlphaRectLoc = gl.getUniformLocation(baseProg, "u_alphaRect");

      const srcPosLoc = gl.getAttribLocation(srcProg, "a_pos");
      const srcUvLoc = gl.getAttribLocation(srcProg, "a_uv");
      const srcVideoLoc = gl.getUniformLocation(srcProg, "u_video");
      const srcTexLoc = gl.getUniformLocation(srcProg, "u_src");
      const srcMaskRectLoc = gl.getUniformLocation(srcProg, "u_maskRect");
      const srcUseMaskLoc = gl.getUniformLocation(srcProg, "u_useMask");

      const fullQuad = new Float32Array(24);
      writeQuadVertices(fullQuad, -1, 1, 1, -1);
      const objQuad = new Float32Array(24);

      const drawFrame = (mediaTimeSecs?: number) => {
        if (cancelled || !gl || !videoEl || !baseProg || !srcProg || !vbo || !videoTex) return;
        if (videoEl.readyState < 2) return;

        gl.viewport(0, 0, info.w, info.h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        // Upload current video frame to TEXTURE0
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);

        // Pass 1: Premultiplied RGB + Alpha base animation
        gl.disable(gl.BLEND);
        gl.useProgram(baseProg);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, fullQuad, gl.STREAM_DRAW);
        gl.enableVertexAttribArray(basePosLoc);
        gl.vertexAttribPointer(basePosLoc, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(baseUvLoc);
        gl.vertexAttribPointer(baseUvLoc, 2, gl.FLOAT, false, 16, 8);
        gl.uniform1i(baseVideoLoc, 0);
        gl.uniform4f(baseRgbRectLoc, rgbRectUv[0], rgbRectUv[1], rgbRectUv[2], rgbRectUv[3]);
        gl.uniform4f(baseAlphaRectLoc, alphaRectUv[0], alphaRectUv[1], alphaRectUv[2], alphaRectUv[3]);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // Pass 2: Dynamic `src` overlays (Guard avatar + nickname nameplate!)
        if (srcTextures.size > 0 && framesByIndex.size > 0) {
          const t = typeof mediaTimeSecs === "number" ? mediaTimeSecs : videoEl.currentTime;
          const frameIdx = Math.max(0, Math.min(info.f - 1, Math.round(t * info.fps)));
          const objs: VapFrameObj[] | undefined =
            framesByIndex.get(frameIdx) ??
            framesByIndex.get(frameIdx - 1) ??
            framesByIndex.get(frameIdx + 1);
          if (objs && objs.length > 0) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.useProgram(srcProg);
            gl.uniform1i(srcVideoLoc, 0);
            gl.uniform1i(srcTexLoc, 1);

            for (const obj of objs) {
              const sTex = srcTextures.get(obj.srcId);
              if (!sTex) continue;
              const [fx, fy, fw, fh] = obj.frame;
              const x0 = (fx / info.w) * 2 - 1;
              const x1 = ((fx + fw) / info.w) * 2 - 1;
              const y0 = 1 - (fy / info.h) * 2;
              const y1 = 1 - ((fy + fh) / info.h) * 2;
              writeQuadVertices(objQuad, x0, y0, x1, y1);

              gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
              gl.bufferData(gl.ARRAY_BUFFER, objQuad, gl.STREAM_DRAW);
              gl.enableVertexAttribArray(srcPosLoc);
              gl.vertexAttribPointer(srcPosLoc, 2, gl.FLOAT, false, 16, 0);
              gl.enableVertexAttribArray(srcUvLoc);
              gl.vertexAttribPointer(srcUvLoc, 2, gl.FLOAT, false, 16, 8);

              gl.activeTexture(gl.TEXTURE1);
              gl.bindTexture(gl.TEXTURE_2D, sTex);

              if (obj.mFrame && obj.mFrame[2] > 0 && obj.mFrame[3] > 0) {
                const mUv = rectToInsetUv(obj.mFrame, actualVW, actualVH);
                gl.uniform4f(srcMaskRectLoc, mUv[0], mUv[1], mUv[2], mUv[3]);
                gl.uniform1f(srcUseMaskLoc, 1.0);
              } else {
                gl.uniform4f(srcMaskRectLoc, 0, 0, 1, 1);
                gl.uniform1f(srcUseMaskLoc, 0.0);
              }
              gl.drawArrays(gl.TRIANGLES, 0, 6);
            }
          }
        }
      };

      v.addEventListener("ended", completeOnce, { once: true });
      v.addEventListener("error", () => failOnce("video runtime error"), { once: true });

      const expectedDurationMs = Math.max(
        2500,
        Math.min(
          18_000,
          Math.round(((Number.isFinite(v.duration) && v.duration > 0 ? v.duration : info.f / info.fps) + 2.2) * 1000),
        ),
      );
      playWatchdog = window.setTimeout(completeOnce, expectedDurationMs);

      try {
        await v.play();
      } catch (err) {
        failOnce(`video play rejected: ${String(err)}`);
        return;
      }
      if (cancelled) return;
      setIsReady(true);
      drawFrame(v.currentTime);

      const rvfcFn = (
        v as unknown as {
          requestVideoFrameCallback?: (
            cb: (now: number, meta: { mediaTime?: number }) => void,
          ) => number;
        }
      ).requestVideoFrameCallback;

      if (typeof rvfcFn === "function") {
        const onVideoFrame = (_now: number, meta: { mediaTime?: number }) => {
          if (cancelled || finished) return;
          drawFrame(meta?.mediaTime);
          if (!v.ended) {
            rvfcId = rvfcFn.call(v, onVideoFrame);
          }
        };
        rvfcId = rvfcFn.call(v, onVideoFrame);
      } else {
        const tick = () => {
          if (cancelled || finished) return;
          drawFrame(v.currentTime);
          if (!v.ended) {
            rafId = window.requestAnimationFrame(tick);
          }
        };
        rafId = window.requestAnimationFrame(tick);
      }
    };

    void start();
    return cleanup;
  }, [item]);

  // 2) Third-party transparent WebM (`webm_alpha`) or animated WebP/SVG (`image`) lifecycle
  useEffect(() => {
    if (!item || item.kind === "vap") return;
    if (item.kind === "image") {
      setIsReady(true);
      const dur = Math.max(1800, Math.min(12_000, item.durationMs ?? 4200));
      const timer = window.setTimeout(() => onCompleteRef.current(item), dur);
      return () => window.clearTimeout(timer);
    }
    if (item.kind === "webm_alpha") {
      const v = webmVideoRef.current;
      if (!v) return;
      setIsReady(false);
      let done = false;
      const finishOk = () => {
        if (done) return;
        done = true;
        onCompleteRef.current(item);
      };
      const finishErr = () => {
        if (done) return;
        done = true;
        onErrorRef.current(item, "webm playback error");
      };
      const watchdog = window.setTimeout(
        finishOk,
        Math.max(3000, Math.min(18_000, (item.durationMs ?? 8000) + 2000)),
      );
      const onCanPlay = () => setIsReady(true);
      v.addEventListener("canplay", onCanPlay);
      v.addEventListener("ended", finishOk, { once: true });
      v.addEventListener("error", finishErr, { once: true });
      v.play().catch(finishErr);
      return () => {
        done = true;
        window.clearTimeout(watchdog);
        v.removeEventListener("canplay", onCanPlay);
        v.removeEventListener("ended", finishOk);
        v.removeEventListener("error", finishErr);
        try {
          v.pause();
        } catch {
          // ignore
        }
      };
    }
    return undefined;
  }, [item]);

  if (!item) return null;

  const clampedScale = Math.max(0.5, Math.min(1.35, Number(scale) || 0.92));
  const showGiftAttributionRibbon =
    item.eventKind !== "guard" && item.eventKind !== "entry";
  const isBlindBox = item.eventKind === "blind_box";

  return (
    <div
      data-canto-vap-stage="true"
      data-canto-vap-kind={item.kind}
      data-canto-vap-origin={item.origin}
      className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center overflow-hidden"
      style={{ background: "transparent" }}
    >
      <div
        className="relative flex h-full w-full items-center justify-center"
        style={{
          transform: `scale(${clampedScale})`,
          transformOrigin: "center center",
          opacity: isReady ? 1 : 0,
          transition: "opacity 160ms ease-out",
        }}
      >
        {item.kind === "vap" && (
          <canvas
            ref={canvasRef}
            data-canto-vap-canvas="true"
            style={{
              width: "100%",
              height: "100%",
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              background: "transparent",
            }}
          />
        )}

        {item.kind === "webm_alpha" && item.videoUrl && (
          <video
            ref={webmVideoRef}
            src={item.videoUrl}
            muted
            playsInline
            autoPlay
            crossOrigin="anonymous"
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              background: "transparent",
            }}
          />
        )}

        {item.kind === "image" && item.imageUrl && (
          <img
            src={item.imageUrl}
            alt={item.giftName}
            draggable={false}
            style={{
              maxWidth: "92%",
              maxHeight: "88%",
              objectFit: "contain",
              background: "transparent",
            }}
          />
        )}
      </div>

      {/* Sleek viewer attribution banner (consistent fixed size regardless of video aspect ratio):
          - Blind boxes already display unboxed prize + profit/loss above the box, so bottom strip is a
            slim sender tag pinned at bottom 1.5% well below the box.
          - Regular gifts display sender + gift + amount cleanly at bottom 3% with full line wrapping. */}
      {showGiftAttributionRibbon && isReady && (
        <div
          data-canto-vap-ribbon="true"
          className={`absolute left-1/2 flex max-w-[94%] -translate-x-1/2 flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 rounded-2xl border border-white/25 text-center text-white shadow-[0_6px_22px_rgba(0,0,0,0.52)] ${
            isBlindBox ? "bottom-[1.5%] px-3 py-1" : "bottom-[3%] px-3.5 py-1.5"
          }`}
          style={{
            background:
              "linear-gradient(135deg, rgba(16, 18, 36, 0.86), rgba(40, 26, 74, 0.86))",
          }}
        >
          {item.avatarUrl && (
            <img
              src={item.avatarUrl}
              alt=""
              className={`${isBlindBox ? "h-5 w-5" : "h-6 w-6"} shrink-0 rounded-full border border-white/40 object-cover`}
              draggable={false}
            />
          )}
          <span className="break-words text-[12px] font-extrabold text-amber-200">
            {item.userName}
          </span>
          {isBlindBox ? (
            <>
              <span className="shrink-0 text-[11.5px] text-white/80">开启</span>
              <span className="break-words text-[12px] font-black text-pink-200">
                {item.boxName || "惊喜盲盒"}
              </span>
            </>
          ) : (
            <>
              <span className="shrink-0 text-[12px] text-white/80">
                {item.actionLabel || "投喂"}
              </span>
              <span className="break-words text-[12.5px] font-black text-white">
                {item.giftName}
              </span>
              {item.num > 1 && (
                <span className="shrink-0 text-[12px] font-black text-cyan-200">
                  ×{item.num}
                </span>
              )}
              {item.amountLabel && (
                <span className="shrink-0 rounded-full bg-amber-400/25 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200">
                  {item.amountLabel}
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
