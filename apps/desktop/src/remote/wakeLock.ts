/**
 * Lightweight screen keep-awake controller for Canto Mobile Remote & Wireless Teleprompter.
 *
 * Strategy (zero embedded base64 blobs):
 * 1. Standard Screen Wake Lock API (`navigator.wakeLock.request("screen")`) when available.
 * 2. Procedural 2x2 Canvas `captureStream(1)` piped into a hidden muted `playsInline` video
 *    element as an HTTP-LAN fallback (no external assets, cleanly releases all tracks on stop).
 * 3. Graceful `"unsupported"` status if blocked by browser policy so UI can display a hint.
 */

export type WakeLockMode = "off" | "native" | "canvas_stream" | "unsupported";

export class ScreenWakeLockController {
  private desired = false;
  private mode: WakeLockMode = "off";
  private sentinel: WakeLockSentinel | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private heartbeatTimer: number | null = null;
  private resumeRetryArmed = false;
  private onChange?: (mode: WakeLockMode) => void;

  constructor(onChange?: (mode: WakeLockMode) => void) {
    this.onChange = onChange;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibility);
    }
  }

  getMode(): WakeLockMode {
    return this.mode;
  }

  isDesired(): boolean {
    return this.desired;
  }

  private setMode(next: WakeLockMode) {
    if (this.mode !== next) {
      this.mode = next;
      this.onChange?.(next);
    }
  }

  private handleVisibility = () => {
    if (!this.desired || typeof document === "undefined") return;
    if (document.visibilityState === "visible") {
      void this.acquire(true);
    }
  };

  private handleResumeGesture = () => {
    this.disarmResumeGesture();
    if (this.desired && document.visibilityState === "visible") {
      void this.acquire(false);
    }
  };

  private armResumeGesture() {
    if (this.resumeRetryArmed || typeof document === "undefined") return;
    this.resumeRetryArmed = true;
    document.addEventListener("pointerdown", this.handleResumeGesture, { once: true, passive: true });
    document.addEventListener("touchstart", this.handleResumeGesture, { once: true, passive: true });
  }

  private disarmResumeGesture() {
    if (!this.resumeRetryArmed || typeof document === "undefined") return;
    this.resumeRetryArmed = false;
    document.removeEventListener("pointerdown", this.handleResumeGesture);
    document.removeEventListener("touchstart", this.handleResumeGesture);
  }

  async enable(): Promise<WakeLockMode> {
    this.desired = true;
    return this.acquire(false);
  }

  async disable(): Promise<void> {
    this.desired = false;
    this.disarmResumeGesture();
    await this.releaseActive();
    this.setMode("off");
  }

  destroy() {
    this.desired = false;
    this.disarmResumeGesture();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibility);
    }
    void this.releaseActive();
    this.mode = "off";
  }

  private async releaseActive() {
    if (this.sentinel) {
      const s = this.sentinel;
      this.sentinel = null;
      try {
        await s.release();
      } catch {
        // ignore already released
      }
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.srcObject = null;
        this.videoEl.remove();
      } catch {
        // ignore
      }
      this.videoEl = null;
    }
  }

  private async acquire(fromVisibilityResume = false): Promise<WakeLockMode> {
    if (!this.desired || typeof window === "undefined") {
      this.setMode("off");
      return "off";
    }

    // 1. Native Screen Wake Lock API (HTTPS / localhost / modern Chromium & Safari)
    const wakeLockApi = "wakeLock" in navigator ? navigator.wakeLock : undefined;
    if (wakeLockApi && typeof wakeLockApi.request === "function") {
      try {
        if (!this.sentinel || this.sentinel.released) {
          const sent = await wakeLockApi.request("screen");
          this.sentinel = sent;
          sent.addEventListener("release", () => {
            if (this.sentinel === sent) {
              this.sentinel = null;
              if (this.desired && document.visibilityState === "visible") {
                void this.acquire(true);
              } else if (!this.desired) {
                this.setMode("off");
              }
            }
          });
        }
        this.disarmResumeGesture();
        this.setMode("native");
        return "native";
      } catch {
        // Fall through to procedural canvas stream fallback on HTTP LAN
      }
    }

    // 2. Procedural 2x2 Canvas captureStream fallback (0 base64 bytes)
    if (typeof document !== "undefined") {
      try {
        await this.releaseActive();
        const canvas = document.createElement("canvas");
        canvas.width = 2;
        canvas.height = 2;
        const ctx = canvas.getContext("2d");
        const captureFn = (canvas as HTMLCanvasElement & {
          captureStream?: (fps?: number) => MediaStream;
        }).captureStream;

        if (ctx && typeof captureFn === "function") {
          let tick = 0;
          const paint = () => {
            tick = (tick + 1) & 1;
            ctx.fillStyle = tick ? "#090b0e" : "#0a0c10";
            ctx.fillRect(0, 0, 2, 2);
          };
          paint();

          const stream = captureFn.call(canvas, 1);
          const video = document.createElement("video");
          video.muted = true;
          video.playsInline = true;
          video.setAttribute("playsinline", "");
          video.setAttribute("muted", "");
          video.style.position = "fixed";
          video.style.width = "1px";
          video.style.height = "1px";
          video.style.opacity = "0.001";
          video.style.pointerEvents = "none";
          video.style.bottom = "0";
          video.style.right = "0";
          video.srcObject = stream;
          document.body.appendChild(video);

          await video.play();

          this.stream = stream;
          this.videoEl = video;
          this.heartbeatTimer = window.setInterval(paint, 15000);
          this.disarmResumeGesture();
          this.setMode("canvas_stream");
          return "canvas_stream";
        }
      } catch {
        await this.releaseActive();
        if (fromVisibilityResume) {
          // On HTTP LAN resume, browsers require a user gesture to restart `<video>.play()`:
          // silently re-arm on next touch instead of permanently showing "unsupported"!
          this.armResumeGesture();
          return this.mode;
        }
      }
    }

    this.setMode("unsupported");
    return "unsupported";
  }
}
