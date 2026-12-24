import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Ban,
  Eye,
  EyeOff,
  Headphones,
  Radio,
  RefreshCw,
} from "lucide-react";
import type { AudioDeviceInfo, DanmakuMessage, StageSnapshot } from "../../types";
import { getDouyinVipBadge, getGuardBadge } from "../../types";

interface RemoteStagePatchbaySubViewProps {
  mode: "teletype" | "patchbay";
  snapshot: StageSnapshot;
  ecoMode: boolean;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export const RemoteStagePatchbaySubView: React.FC<RemoteStagePatchbaySubViewProps> = React.memo(({
  mode,
  snapshot,
  ecoMode,
  sendCmd,
  remoteFetch,
  refreshSnapshot,
  onToast,
}) => {
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [switchingDevice, setSwitchingDevice] = useState(false);
  const [activatingPlId, setActivatingPlId] = useState<string | null>(null);
  const [banCandidate, setBanCandidate] = useState<DanmakuMessage | null>(null);
  const [banning, setBanning] = useState(false);

  const danmakuNewest = useMemo(
    () =>
      snapshot.recent_danmaku
        .map((msg, origIdx) => ({ msg, origIdx }))
        .reverse(),
    [snapshot.recent_danmaku],
  );

  const loadAudioDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const list = await remoteFetch<AudioDeviceInfo[]>("/api/audio/devices");
      setDevices(Array.isArray(list) ? list : []);
    } catch (e) {
      onToast("error", "获取音频设备失败", e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingDevices(false);
    }
  }, [remoteFetch, onToast]);

  useEffect(() => {
    if (mode === "patchbay" && devices.length === 0) {
      void loadAudioDevices();
    }
  }, [mode, devices.length, loadAudioDevices]);

  const handleSelectDevice = async (name: string) => {
    setSwitchingDevice(true);
    try {
      await remoteFetch("/api/audio/device", {
        method: "POST",
        body: JSON.stringify({ device_name: name || null }),
      });
      onToast("success", "已切换输出声卡", name || "系统默认输出设备（插拔自动切换）");
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "切换声卡失败", e instanceof Error ? e.message : String(e));
    } finally {
      setSwitchingDevice(false);
    }
  };

  const handleActivatePlaylist = async (id: string, name: string) => {
    if (activatingPlId) return;
    setActivatingPlId(id);
    try {
      await remoteFetch("/api/playlists/activate", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      onToast("success", "已切换闲时垫场槽", name);
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "切换失败", e instanceof Error ? e.message : String(e));
    } finally {
      setActivatingPlId(null);
    }
  };

  const handleBanUser = async (msg: DanmakuMessage) => {
    if (!msg.user.uid || banning) return;
    setBanning(true);
    try {
      await remoteFetch("/api/blacklist/add", {
        method: "POST",
        body: JSON.stringify({
          kind: "user_uid",
          value: msg.user.uid,
          exact: true,
          reason: `手机弹幕电传拉黑（${msg.user.name}）`,
        }),
      });
      onToast("warning", "已屏蔽该观众点歌权限", msg.user.name);
      setBanCandidate(null);
    } catch (e) {
      onToast("error", "屏蔽失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBanning(false);
    }
  };

  if (mode === "teletype") {
    return (
      <div className="flex flex-col gap-2">
        {banCandidate &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              style={{ bottom: "calc(6.5rem + env(safe-area-inset-bottom, 0px))" }}
              className="fixed inset-x-3 z-[80] mx-auto max-w-xl rounded-2xl border border-rose-400/55 bg-[var(--canto-surface-1)]/96 p-3.5 text-[12px] shadow-2xl backdrop-blur-xl"
            >
              <p className="font-semibold text-rose-400">
                屏蔽观众「{banCandidate.user.name}」(UID: {banCandidate.user.uid})？
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  disabled={banning}
                  onClick={() => void handleBanUser(banCandidate)}
                  className="min-h-[40px] rounded-xl bg-rose-500 px-3.5 py-1.5 text-[12px] font-semibold text-white active:scale-95 disabled:opacity-50"
                >
                  {banning ? "处理中..." : "确认拉黑"}
                </button>
                <button
                  type="button"
                  disabled={banning}
                  onClick={() => setBanCandidate(null)}
                  className="min-h-[40px] rounded-xl border border-[var(--canto-hairline)] px-3.5 py-1.5 text-[12px] text-[var(--canto-ink-secondary)]"
                >
                  取消
                </button>
              </div>
            </div>,
            document.body,
          )}

        {danmakuNewest.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
            <Radio className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
            <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">暂无实时弹幕记录</p>
            <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
              直播间连接后，观众弹幕与 SC 将实时同步至此
            </p>
          </div>
        ) : (
          danmakuNewest.map(({ msg, origIdx }) => {
            const isDouyin = msg.user.platform === "douyin";
            const guard = isDouyin ? null : getGuardBadge(msg.user.guard_level);
            const dyVip = getDouyinVipBadge(msg.user.douyin_vip);
            const isSc = Boolean(msg.sc_price_cny && msg.sc_price_cny > 0);
            return (
              <div
                key={`${msg.timestamp_ms}-${msg.user.uid}-${origIdx}`}
                className={`relative overflow-hidden rounded-2xl border px-3 py-2.5 backdrop-blur-md ${
                  isSc
                    ? "border-amber-400/50 bg-amber-500/14 shadow-[0_6px_22px_rgba(245,185,95,0.12)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90"
                }`}
              >
                {isSc && !ecoMode && (
                  <div className="canto-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-transparent via-amber-200/20 to-transparent" />
                )}
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {isDouyin && (
                      <span className="shrink-0 rounded border border-cyan-400/40 bg-cyan-500/20 px-1 py-0 text-[9px] font-semibold text-cyan-200">
                        抖音
                      </span>
                    )}
                    {guard && (
                      <span className={`shrink-0 rounded border px-1 py-0 text-[9px] ${guard.className}`}>
                        {guard.label}
                      </span>
                    )}
                    {dyVip && (
                      <span className={`shrink-0 rounded border px-1 py-0 text-[9px] ${dyVip.className}`}>
                        {dyVip.label}
                      </span>
                    )}
                    {msg.user.is_admin && (
                      <span className="shrink-0 rounded border border-sky-400/40 bg-sky-500/20 px-1 py-0 text-[9px] text-sky-200">
                        房管
                      </span>
                    )}
                    {isSc && (
                      <span className="shrink-0 rounded bg-amber-400 px-1.5 py-0 text-[9px] font-bold text-[#090b0e]">
                        SC ¥{msg.sc_price_cny}
                      </span>
                    )}
                    <span className="truncate text-[12px] font-medium text-[var(--canto-ink-secondary)]">
                      {msg.user.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                      {formatClock(msg.timestamp_ms)}
                    </span>
                    {msg.user.uid && !msg.user.is_anchor && (
                      <button
                        type="button"
                        onClick={() => setBanCandidate(msg)}
                        aria-label="拉黑该观众"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--canto-ink-muted)] active:bg-rose-500/15 active:text-rose-400"
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="break-words text-[13px] leading-snug text-[var(--canto-ink-primary)]">
                  {msg.text}
                </p>
              </div>
            );
          })
        )}
      </div>
    );
  }

  // Patchbay subview
  const cap = snapshot.capture;
  const savedDevice = snapshot.config.audio_output_device ?? "";
  const savedDeviceMissing = Boolean(savedDevice && !devices.some((d) => d.name === savedDevice));
  return (
    <div className="flex flex-col gap-3">
      {/* Audio Output Device Bus */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90 p-3.5 backdrop-blur-xl">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]" />
            <Headphones className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
            <span>主机独立音频输出总线</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAudioDevices()}
            disabled={loadingDevices}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--canto-ink-muted)] active:bg-[var(--canto-surface-2)]"
          >
            <RefreshCw className={`h-3 w-3 ${loadingDevices ? "animate-spin" : ""}`} />
            刷新
          </button>
        </div>
        <select
          value={savedDevice}
          disabled={switchingDevice}
          onChange={(e) => void handleSelectDevice(e.target.value)}
          className="h-11 w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3 text-[16px] text-[var(--canto-ink-primary)] focus:border-[var(--canto-accent)] focus:outline-none"
        >
          <option value="">
            {loadingDevices && devices.length === 0
              ? "正在探测主机声卡..."
              : "系统默认输出设备（插拔自动切换）"}
          </option>
          {savedDeviceMissing && (
            <option value={savedDevice}>{savedDevice}（当前未连接）</option>
          )}
          {devices.map((d) => (
            <option key={d.name} value={d.name}>
              {d.name}
              {d.is_default ? "（默认）" : ""}
            </option>
          ))}
        </select>
      </section>

      {/* OBS 16:9 Video Gate */}
      <section className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div>
          <p className="text-[13px] font-semibold text-[var(--canto-ink-primary)]">
            OBS 16:9 视频银幕总闸
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
            关闭后所有点播 BV 视频强制走纯音频分轨
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            sendCmd({
              cmd: "set_global_video_enabled",
              enabled: !snapshot.config.global_video_enabled,
            })
          }
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-semibold transition active:scale-95 ${
            snapshot.config.global_video_enabled
              ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
              : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)]"
          }`}
        >
          {snapshot.config.global_video_enabled ? (
            <>
              <Eye className="h-4 w-4" />
              <span>银幕开</span>
            </>
          ) : (
            <>
              <EyeOff className="h-4 w-4" />
              <span>纯音频</span>
            </>
          )}
        </button>
      </section>

      {/* External Signal Bus & Loudness */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
            外部信号采集与实时响度
          </span>
          {snapshot.now_playing?.measured_lufs != null && (
            <span className="canto-mono inline-flex items-center gap-1 text-[11px] text-[var(--canto-accent)]">
              <Activity className="h-3 w-3" />
              {snapshot.now_playing.measured_lufs.toFixed(1)} LUFS
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <span className="canto-mono rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-primary)]">
            当前舞台：{(cap?.active_source_label || "歌匣内源").replace(/^萤幕/, "歌匣")}
          </span>
          {(cap?.sources ?? []).map((src) => {
            const live = src.phase === "playing";
            return (
              <span
                key={src.id}
                className="canto-mono inline-flex items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    live ? "bg-emerald-400" : "bg-[var(--canto-ink-muted)]/50"
                  }`}
                />
                {src.label}
              </span>
            );
          })}
          {cap?.wasapi_helper_active && (
            <span className="canto-mono rounded-lg border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/10 px-2.5 py-1 text-[11px] text-[var(--canto-accent)]">
              WASAPI 频谱采集运行中
            </span>
          )}
        </div>
      </section>

      {/* Quick Idle Playlist Slot Switcher */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <p className="mb-2 text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
          快捷切换闲时垫场歌单槽
        </p>
        <div className="flex flex-wrap gap-1.5">
          {snapshot.saved_playlists.map((pl) => {
            const active = pl.id === snapshot.active_playlist_id;
            return (
              <button
                key={pl.id}
                type="button"
                disabled={activatingPlId !== null}
                onClick={() => void handleActivatePlaylist(pl.id, pl.name)}
                className={`rounded-xl border px-3 py-1.5 text-[12px] font-medium transition active:scale-95 disabled:opacity-50 ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {pl.name} ({pl.items.length})
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
});
RemoteStagePatchbaySubView.displayName = "RemoteStagePatchbaySubView";
