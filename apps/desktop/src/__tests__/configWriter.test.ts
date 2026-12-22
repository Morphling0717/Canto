import test from "node:test";
import assert from "node:assert/strict";
import { fireflyApi } from "../api/bridge";
import { desktopConfigWriter } from "../api/configWriter";
import type { AppConfig } from "../types";

// Ensure browser timer globals exist under Node headless runtime
const g = globalThis as unknown as { window?: unknown };
if (!g.window) {
  g.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

function makeBaseConfig(): AppConfig {
  return {
    volume: 0.7,
    video_volume: 0.5,
    muted: false,
    global_video_enabled: true,
    lyric_offset_ms: 0,
    close_to_tray: true,
    preserve_queue_on_exit: true,
    smtc_enabled: true,
    auto_check_updates: true,
    play_order_mode: "sequential",
    server_port: 29580,
    allow_lan_remote: false,
    diange: { enabled: true },
    overlay: { theme: "cinema" },
  } as unknown as AppConfig;
}

test("configWriter serializes concurrent patches and preserves unrelated authoritative updates", async () => {
  const originalUpdate = fireflyApi.updateConfig;
  const sentPayloads: AppConfig[] = [];
  let inFlightNow = 0;
  let maxConcurrent = 0;
  let releaseFirst!: () => void;

  fireflyApi.updateConfig = async (cfg: AppConfig) => {
    inFlightNow += 1;
    maxConcurrent = Math.max(maxConcurrent, inFlightNow);
    sentPayloads.push(cfg);
    if (sentPayloads.length === 1) {
      await new Promise<void>((r) => {
        releaseFirst = r;
      });
    }
    inFlightNow -= 1;
  };

  try {
    const base = makeBaseConfig();
    desktopConfigWriter.syncAuthoritative(base);

    const p1 = desktopConfigWriter.patch({ muted: true }, { debounceMs: 0 });
    // While p1 is in flight, backend advances unrelated key `volume` AND UI patches `lyric_offset_ms`
    desktopConfigWriter.syncAuthoritative({ ...base, volume: 0.92 });
    const p2 = desktopConfigWriter.patch({ lyric_offset_ms: 200 }, { debounceMs: 0 });

    releaseFirst();
    await Promise.all([p1, p2]);

    assert.equal(maxConcurrent, 1, "must strictly enforce single-flight updateConfig serialization");
    assert.equal(sentPayloads.length, 2);
    assert.equal(sentPayloads[0].muted, true);
    // Second payload must carry the newer authoritative `volume: 0.92` AND the queued `lyric_offset_ms: 200`
    assert.equal(sentPayloads[1].volume, 0.92);
    assert.equal(sentPayloads[1].lyric_offset_ms, 200);
  } finally {
    fireflyApi.updateConfig = originalUpdate;
  }
});

test("configWriter propagates backend errors and continues processing subsequent patches", async () => {
  const originalUpdate = fireflyApi.updateConfig;
  let callCount = 0;
  fireflyApi.updateConfig = async () => {
    callCount += 1;
    if (callCount === 1) {
      throw new Error("simulated disk full");
    }
  };

  try {
    const base = makeBaseConfig();
    desktopConfigWriter.syncAuthoritative(base);

    let capturedErr: unknown = null;
    await assert.rejects(() =>
      desktopConfigWriter.patch(
        { smtc_enabled: false },
        {
          debounceMs: 0,
          onError: (err) => {
            capturedErr = err;
          },
        },
      ),
    );
    assert.match(String(capturedErr), /simulated disk full/);

    // Queue MUST NOT stay jammed after a failure
    await desktopConfigWriter.patch({ close_to_tray: false }, { debounceMs: 0 });
    assert.equal(callCount, 2);
    assert.equal(desktopConfigWriter.getEffectiveConfig()?.close_to_tray, false);
  } finally {
    fireflyApi.updateConfig = originalUpdate;
  }
});
