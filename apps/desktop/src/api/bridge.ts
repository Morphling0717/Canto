import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppConfig,
  AudioDeviceInfo,
  AutoPlayMode,
  BlacklistEntry,
  BlacklistKind,
  CompositePlane,
  DesktopDanmakuStatus,
  DesktopLyricsStatus,
  DiagnosticsExportResult,
  DouyinCollectorDiagnostics,
  DouyinRoomIdentity,
  EffectModInfo,
  EngineEvent,
  ExternalSpoutSenderInfo,
  FireflyBackupBundle,
  GlobalHotkeyStatusSnapshot,
  HotkeyTriggeredPayload,
  LyricCandidateSummary,
  MediaInfo,
  MpvProbeResult,
  ObsInjectResult,
  ObsProbeStatus,
  ObsSourceParam,
  PitchStateResponse,
  PlaybackMode,
  PlayerCapRuntimeStatus,
  PlaylistRefreshResult,
  PlayOrderMode,
  ProviderAuthStatus,
  QrLoginPollResult,
  QrLoginSession,
  QueueItem,
  RemotePairingInfo,
  RunningAppCandidate,
  SavedPlaylist,
  SavedRoomProfile,
  SpoutConfig,
  SpoutGpuAdapterInfo,
  SpoutStatusSnapshot,
  StageSnapshot,
  ThemePackInfo,
  UpdateCheckResult,
} from "../types";

export { isTauriRuntime } from "../utils/runtimeEnv";
import { isTauriRuntime } from "../utils/runtimeEnv";

function httpBase(): string {
  if (typeof window === "undefined") return "http://127.0.0.1:29580";
  if (window.location.protocol === "http:" || window.location.protocol === "https:") {
    return window.location.origin;
  }
  return "http://127.0.0.1:29580";
}

const DESKTOP_ONLY_SECURITY_MSG =
  "出于安全限制，该本机系统/凭据操作仅支持在 歌匣 · Canto 桌面客户端中执行";

const CONTROL_TOKEN_STORAGE_KEY = "canto_control_token";

function readControlToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    if (window.location.hash.startsWith("#token=")) {
      const tok = decodeURIComponent(window.location.hash.slice("#token=".length)).trim();
      if (tok) {
        window.sessionStorage.setItem(CONTROL_TOKEN_STORAGE_KEY, tok);
      }
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    const stored = window.sessionStorage.getItem(CONTROL_TOKEN_STORAGE_KEY)?.trim();
    return stored || null;
  } catch {
    return null;
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = readControlToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { "X-Canto-Token": token } : {}),
  };
  if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
    Object.assign(headers, init.headers as Record<string, string>);
  }
  const res = await fetch(`${httpBase()}${path}`, {
    ...init,
    headers,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const fireflyApi = {
  async getSnapshot(): Promise<StageSnapshot> {
    if (isTauriRuntime()) return invoke<StageSnapshot>("get_snapshot");
    return apiJson<StageSnapshot>("/api/snapshot");
  },

  async searchMedia(provider: string, keyword: string, page = 1, size = 15): Promise<MediaInfo[]> {
    if (isTauriRuntime()) {
      return invoke<MediaInfo[]>("search_media", { provider, keyword, page, size });
    }
    const qs = new URLSearchParams({ provider, q: keyword, page: String(page), size: String(size) });
    const data = await apiJson<{ items: MediaInfo[] }>(`/api/search?${qs.toString()}`);
    return data.items;
  },

  async enqueueMedia(media: MediaInfo, mode: PlaybackMode, playNow: boolean): Promise<QueueItem> {
    if (isTauriRuntime()) {
      return invoke<QueueItem>("enqueue_media", { media, mode, playNow });
    }
    return apiJson<QueueItem>("/api/queue/enqueue", {
      method: "POST",
      body: JSON.stringify({ media, mode, play_now: playNow }),
    });
  },

  async playNext(): Promise<void> {
    if (isTauriRuntime()) return invoke("play_next");
    await apiJson("/api/player/next", { method: "POST" });
  },

  async togglePause(): Promise<void> {
    if (isTauriRuntime()) return invoke("toggle_pause");
    await apiJson("/api/player/toggle_pause", { method: "POST" });
  },

  async stopPlayback(): Promise<void> {
    if (isTauriRuntime()) return invoke("stop_playback");
    await apiJson("/api/player/stop", { method: "POST" });
  },

  async seekPlayback(secs: number): Promise<void> {
    if (isTauriRuntime()) return invoke("seek_playback", { secs });
    await apiJson("/api/player/seek", {
      method: "POST",
      body: JSON.stringify({ secs }),
    });
  },

  async setVideoPlaybackRate(rate: number): Promise<void> {
    if (isTauriRuntime()) return invoke("set_video_playback_rate", { rate });
    await apiJson("/api/player/video_rate", {
      method: "POST",
      body: JSON.stringify({ rate }),
    });
  },

  async setVideoQuality(quality: string): Promise<void> {
    if (isTauriRuntime()) return invoke("set_video_quality", { quality });
    await apiJson("/api/player/video_quality", {
      method: "POST",
      body: JSON.stringify({ quality }),
    });
  },

  async clearAlbumQueue(): Promise<void> {
    if (isTauriRuntime()) return invoke("clear_album_queue");
    await apiJson("/api/album/clear", { method: "POST" });
  },

  async resetDeveloperPriority(): Promise<void> {
    if (isTauriRuntime()) return invoke("reset_developer_priority");
    await apiJson("/api/developer/reset_priority", { method: "POST" });
  },

  async resyncVideoNow(): Promise<void> {
    if (isTauriRuntime()) return invoke("resync_video_now");
    await apiJson("/api/player/video_resync", { method: "POST" });
  },

  async listSystemFonts(): Promise<string[]> {
    if (isTauriRuntime()) return invoke<string[]>("list_system_fonts");
    return apiJson<string[]>("/api/system/fonts");
  },

  async probeObs(
    host?: string,
    port?: number,
    password?: string,
  ): Promise<ObsProbeStatus> {
    if (isTauriRuntime()) {
      return invoke<ObsProbeStatus>("probe_obs", {
        host: host ?? null,
        port: port ?? null,
        password: password ?? null,
      });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async injectObsSources(
    sceneName: string | null,
    widgets: string[],
    host?: string,
    port?: number,
    password?: string,
    source?: ObsSourceParam | null,
  ): Promise<ObsInjectResult> {
    if (isTauriRuntime()) {
      return invoke<ObsInjectResult>("inject_obs_sources", {
        sceneName,
        widgets,
        host: host ?? null,
        port: port ?? null,
        password: password ?? null,
        source: source ?? null,
      });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async refreshObsSources(
    host?: string,
    port?: number,
    password?: string,
  ): Promise<string[]> {
    if (isTauriRuntime()) {
      return invoke<string[]>("refresh_obs_sources", {
        host: host ?? null,
        port: port ?? null,
        password: password ?? null,
      });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async setVolume(volume: number): Promise<void> {
    if (isTauriRuntime()) return invoke("set_volume", { volume });
    await apiJson("/api/player/volume", {
      method: "POST",
      body: JSON.stringify({ volume }),
    });
  },

  async setVideoVolume(volume: number): Promise<void> {
    if (isTauriRuntime()) return invoke("set_video_volume", { volume });
    await apiJson("/api/player/video_volume", {
      method: "POST",
      body: JSON.stringify({ volume }),
    });
  },

  async setMuted(muted: boolean): Promise<void> {
    if (isTauriRuntime()) return invoke("set_muted", { muted });
    await apiJson("/api/player/volume", {
      method: "POST",
      body: JSON.stringify({ muted }),
    });
  },

  async setGlobalVideoEnabled(enabled: boolean): Promise<void> {
    if (isTauriRuntime()) return invoke("set_global_video_enabled", { enabled });
    await apiJson("/api/player/video_toggle", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  },

  async setManualOnlyMode(enabled: boolean): Promise<void> {
    if (isTauriRuntime()) return invoke("set_manual_only_mode", { enabled });
    await apiJson("/api/player/manual_mode", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  },

  async setAutoPlayMode(mode: AutoPlayMode): Promise<void> {
    if (isTauriRuntime()) return invoke("set_auto_play_mode", { mode });
    await apiJson("/api/player/auto_play_mode", {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  },

  async playQueueItem(itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("play_queue_item", { itemId });
    await apiJson("/api/queue/play_item", {
      method: "POST",
      body: JSON.stringify({ id: itemId }),
    });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("open_external_url", { url });
    }
    window.open(url, "_blank", "noopener,noreferrer");
  },

  async toggleItemMode(itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("toggle_item_mode", { itemId });
    await apiJson("/api/queue/toggle_mode", {
      method: "POST",
      body: JSON.stringify({ id: itemId }),
    });
  },

  async removeQueueItem(itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("remove_queue_item", { itemId });
    await apiJson("/api/queue/remove", {
      method: "POST",
      body: JSON.stringify({ id: itemId }),
    });
  },

  async promoteQueueItem(itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("promote_queue_item", { itemId });
    await apiJson("/api/queue/promote", {
      method: "POST",
      body: JSON.stringify({ id: itemId }),
    });
  },

  async reorderQueue(from: number, to: number): Promise<void> {
    if (isTauriRuntime()) return invoke("reorder_queue", { from, to });
    await apiJson("/api/queue/reorder", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    });
  },

  async clearQueue(): Promise<void> {
    if (isTauriRuntime()) return invoke("clear_queue");
    await apiJson("/api/queue/clear", { method: "POST" });
  },

  async importIdlePlaylist(uri: string): Promise<number> {
    if (isTauriRuntime()) return invoke<number>("import_idle_playlist", { uri });
    const data = await apiJson<{ count: number }>("/api/idle/import", {
      method: "POST",
      body: JSON.stringify({ uri }),
    });
    return data.count;
  },

  async removeIdleItem(itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("remove_idle_item", { itemId });
    await apiJson("/api/idle/remove", {
      method: "POST",
      body: JSON.stringify({ id: itemId }),
    });
  },

  async clearIdlePlaylist(): Promise<void> {
    if (isTauriRuntime()) return invoke("clear_idle_playlist");
    await apiJson("/api/idle/clear", { method: "POST" });
  },

  async addBlacklist(
    kind: BlacklistKind,
    value: string,
    exact: boolean,
    reason: string,
  ): Promise<BlacklistEntry> {
    if (isTauriRuntime()) return invoke<BlacklistEntry>("add_blacklist", { kind, value, exact, reason });
    return apiJson<BlacklistEntry>("/api/blacklist/add", {
      method: "POST",
      body: JSON.stringify({ kind, value, exact, reason }),
    });
  },

  async removeBlacklist(id: string): Promise<void> {
    if (isTauriRuntime()) return invoke("remove_blacklist", { id });
    await apiJson("/api/blacklist/remove", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async updateConfig(config: AppConfig): Promise<void> {
    if (isTauriRuntime()) return invoke("update_config", { config });
    await apiJson("/api/config", {
      method: "POST",
      body: JSON.stringify(config),
    });
  },

  async setLyricOffsetMs(offsetMs: number): Promise<void> {
    if (isTauriRuntime()) return invoke("set_lyric_offset_ms", { offsetMs });
    await apiJson("/api/config/lyric_offset", {
      method: "POST",
      body: JSON.stringify({ offset_ms: offsetMs }),
    });
  },

  async searchLyricCandidates(
    query: string,
    targetDurationSecs?: number | null,
  ): Promise<LyricCandidateSummary[]> {
    if (isTauriRuntime()) {
      return invoke<LyricCandidateSummary[]>("search_lyric_candidates", {
        query,
        targetDurationSecs: targetDurationSecs ?? null,
      });
    }
    const data = await apiJson<{ items: LyricCandidateSummary[] }>("/api/lyrics/search", {
      method: "POST",
      body: JSON.stringify({
        query,
        target_duration_secs: targetDurationSecs ?? null,
      }),
    });
    return data.items ?? [];
  },

  async applyLyricCandidate(
    candidate: LyricCandidateSummary,
    targetSourceId?: string | null,
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("apply_lyric_candidate", {
        candidate,
        targetSourceId: targetSourceId ?? null,
      });
    }
    await apiJson("/api/lyrics/apply", {
      method: "POST",
      body: JSON.stringify({
        candidate,
        target_source_id: targetSourceId ?? null,
      }),
    });
  },

  async resetAutoLyrics(targetSourceId?: string | null): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("reset_auto_lyrics", {
        targetSourceId: targetSourceId ?? null,
      });
    }
    await apiJson("/api/lyrics/reset", {
      method: "POST",
      body: JSON.stringify({
        target_source_id: targetSourceId ?? null,
      }),
    });
  },

  async setTrackLyricOffsetMs(
    offsetMs: number,
    targetSourceId?: string | null,
  ): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>("set_track_lyric_offset_ms", {
        offsetMs,
        targetSourceId: targetSourceId ?? null,
      });
    }
    const data = await apiJson<{ offset_ms: number }>("/api/lyrics/offset", {
      method: "POST",
      body: JSON.stringify({
        offset_ms: offsetMs,
        target_source_id: targetSourceId ?? null,
      }),
    });
    return data.offset_ms;
  },

  async setPitch(
    semitones: number,
    preserveFormants?: boolean,
  ): Promise<PitchStateResponse> {
    if (isTauriRuntime()) {
      return invoke<PitchStateResponse>("set_pitch", {
        semitones,
        preserveFormants: preserveFormants ?? null,
      });
    }
    return apiJson<PitchStateResponse>("/api/player/pitch", {
      method: "POST",
      body: JSON.stringify({
        semitones,
        preserve_formants: preserveFormants,
      }),
    });
  },

  async adjustPitch(delta: number): Promise<PitchStateResponse> {
    if (isTauriRuntime()) {
      return invoke<PitchStateResponse>("adjust_pitch", { delta });
    }
    return apiJson<PitchStateResponse>("/api/player/pitch", {
      method: "POST",
      body: JSON.stringify({ delta }),
    });
  },

  async resetPitch(): Promise<PitchStateResponse> {
    if (isTauriRuntime()) {
      return invoke<PitchStateResponse>("reset_pitch");
    }
    return apiJson<PitchStateResponse>("/api/player/pitch", {
      method: "POST",
      body: JSON.stringify({ reset: true }),
    });
  },

  async toggleStageLyricPlane(
    plane?: CompositePlane | null,
  ): Promise<{ effective_plane: CompositePlane; overridden: boolean }> {
    if (isTauriRuntime()) {
      return invoke<{ effective_plane: CompositePlane; overridden: boolean }>(
        "toggle_stage_lyric_plane",
        { plane: plane ?? null },
      );
    }
    return apiJson<{ effective_plane: CompositePlane; overridden: boolean }>(
      "/api/stage/lyric_plane",
      {
        method: "POST",
        body: JSON.stringify({ plane: plane ?? null }),
      },
    );
  },

  async connectRoom(roomId: number, cookie?: string): Promise<void> {
    if (isTauriRuntime()) return invoke("connect_room", { roomId, cookie: cookie ?? null });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async disconnectRoom(): Promise<void> {
    if (isTauriRuntime()) return invoke("disconnect_room");
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async connectRoomProfile(profile: SavedRoomProfile): Promise<void> {
    if (isTauriRuntime()) return invoke("connect_room_profile", { profile });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async disconnectRoomSlot(slotId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("disconnect_room_slot", { slotId });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async removeRoomProfile(slotId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("remove_room_profile", { slotId });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async resolveDouyinRoomInput(raw: string): Promise<DouyinRoomIdentity> {
    if (isTauriRuntime()) {
      return invoke<DouyinRoomIdentity>("resolve_douyin_room_input", { raw });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async openDouyinCompanionWindow(slotId?: string | null): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("open_douyin_companion_window", { slotId: slotId ?? null });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async hideDouyinCompanionWindow(slotId?: string | null): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("hide_douyin_companion_window", { slotId: slotId ?? null });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async getDouyinDiagnostics(
    slotId?: string | null,
  ): Promise<DouyinCollectorDiagnostics[]> {
    if (isTauriRuntime()) {
      return invoke<DouyinCollectorDiagnostics[]>("get_douyin_diagnostics", {
        slotId: slotId ?? null,
      });
    }
    return [];
  },

  async setDouyinRecordingPath(
    slotId: string | null,
    path: string | null,
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("set_douyin_recording_path", { slotId, path });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async replayDouyinJsonl(path: string, speed = 1.0): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>("replay_douyin_jsonl", { path, speed });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async injectMockDanmaku(
    username: string,
    isAdmin: boolean,
    guardLevel: number,
    text: string,
    scPriceCny?: number | null,
    extra?: {
      uid?: string | null;
      isAnchor?: boolean;
      medalName?: string | null;
      medalLevel?: number | null;
      medalLighted?: boolean;
    },
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("inject_mock_danmaku", {
        username,
        uid: extra?.uid ?? null,
        isAnchor: extra?.isAnchor ?? false,
        isAdmin,
        guardLevel,
        medalName: extra?.medalName ?? null,
        medalLevel: extra?.medalLevel ?? null,
        medalLighted: extra?.medalLighted ?? null,
        text,
        scPriceCny: scPriceCny ?? null,
      });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async getAuthStatuses(): Promise<ProviderAuthStatus[]> {
    if (isTauriRuntime()) return invoke<ProviderAuthStatus[]>("get_auth_statuses");
    return apiJson<ProviderAuthStatus[]>("/api/auth/statuses");
  },

  async qrLoginStart(provider: string, channel?: string): Promise<QrLoginSession> {
    if (isTauriRuntime()) {
      return invoke<QrLoginSession>("qr_login_start", { provider, channel: channel ?? null });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async qrLoginPoll(session: QrLoginSession): Promise<QrLoginPollResult> {
    if (isTauriRuntime()) return invoke<QrLoginPollResult>("qr_login_poll", { session });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async setProviderCookie(provider: string, cookie: string): Promise<ProviderAuthStatus> {
    if (isTauriRuntime()) {
      return invoke<ProviderAuthStatus>("set_provider_cookie", { provider, cookie });
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async logoutProvider(provider: string): Promise<void> {
    if (isTauriRuntime()) return invoke("logout_provider", { provider });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async reportVideoProgress(trackId: string, positionSecs: number, durationSecs: number): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("report_video_progress", { trackId, positionSecs, durationSecs });
    }
    await apiJson("/api/player/video_progress", {
      method: "POST",
      body: JSON.stringify({
        track_id: trackId,
        position_secs: positionSecs,
        duration_secs: durationSecs,
      }),
    }).catch(() => {});
  },

  async reportVideoEnded(trackId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("report_video_ended", { trackId });
    await apiJson("/api/player/video_ended", {
      method: "POST",
      body: JSON.stringify({ track_id: trackId }),
    }).catch(() => {});
  },

  async listAudioDevices(): Promise<AudioDeviceInfo[]> {
    if (isTauriRuntime()) return invoke<AudioDeviceInfo[]>("list_audio_devices");
    return apiJson<AudioDeviceInfo[]>("/api/audio/devices");
  },

  async setAudioOutputDevice(deviceName: string | null): Promise<void> {
    if (isTauriRuntime()) return invoke("set_audio_output_device", { deviceName });
    await apiJson("/api/audio/device", {
      method: "POST",
      body: JSON.stringify({ device_name: deviceName }),
    });
  },

  async rescanLocalLibrary(): Promise<number> {
    if (isTauriRuntime()) return invoke<number>("rescan_local_library");
    const data = await apiJson<{ dirs: number }>("/api/local/rescan", { method: "POST" });
    return data.dirs;
  },

  async setPlayOrderMode(mode: PlayOrderMode): Promise<void> {
    if (isTauriRuntime()) return invoke("set_play_order_mode", { mode });
    await apiJson("/api/player/order_mode", {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  },

  async createPlaylist(name: string, sourcePlaylistIds?: string[]): Promise<SavedPlaylist> {
    const cleanSources =
      sourcePlaylistIds && sourcePlaylistIds.length > 0 ? sourcePlaylistIds : undefined;
    if (isTauriRuntime()) {
      return invoke<SavedPlaylist>("create_playlist", {
        name,
        sourcePlaylistIds: cleanSources,
      });
    }
    return apiJson<SavedPlaylist>("/api/playlists/create", {
      method: "POST",
      body: JSON.stringify({
        name,
        ...(cleanSources ? { source_playlist_ids: cleanSources } : {}),
      }),
    });
  },

  async reorderPlaylists(orderedIds: string[]): Promise<void> {
    if (isTauriRuntime()) return invoke("reorder_playlists", { orderedIds });
    await apiJson("/api/playlists/reorder", {
      method: "POST",
      body: JSON.stringify({ ordered_ids: orderedIds }),
    });
  },

  async duplicatePlaylistAsLocal(playlistId: string): Promise<SavedPlaylist> {
    if (isTauriRuntime()) {
      return invoke<SavedPlaylist>("duplicate_playlist_as_local", { playlistId });
    }
    return apiJson<SavedPlaylist>("/api/playlists/duplicate_local", {
      method: "POST",
      body: JSON.stringify({ id: playlistId }),
    });
  },

  async detachPlaylistSource(playlistId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("detach_playlist_source", { playlistId });
    await apiJson("/api/playlists/detach_source", {
      method: "POST",
      body: JSON.stringify({ id: playlistId }),
    });
  },

  async renamePlaylist(playlistId: string, name: string): Promise<void> {
    if (isTauriRuntime()) return invoke("rename_playlist", { playlistId, name });
    await apiJson("/api/playlists/rename", {
      method: "POST",
      body: JSON.stringify({ id: playlistId, name }),
    });
  },

  async deletePlaylist(playlistId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("delete_playlist", { playlistId });
    await apiJson("/api/playlists/delete", {
      method: "POST",
      body: JSON.stringify({ id: playlistId }),
    });
  },

  async setActivePlaylist(playlistId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("set_active_playlist", { playlistId });
    await apiJson("/api/playlists/activate", {
      method: "POST",
      body: JSON.stringify({ id: playlistId }),
    });
  },

  async importPlaylistTo(playlistId: string | null, uri: string): Promise<number> {
    if (isTauriRuntime()) return invoke<number>("import_playlist_to", { playlistId, uri });
    const data = await apiJson<{ count: number }>("/api/playlists/import", {
      method: "POST",
      body: JSON.stringify({ playlist_id: playlistId, uri }),
    });
    return data.count;
  },

  async addMediaToPlaylist(playlistId: string | null, media: MediaInfo): Promise<void> {
    if (isTauriRuntime()) return invoke("add_media_to_playlist", { playlistId, media });
    await apiJson("/api/playlists/add_media", {
      method: "POST",
      body: JSON.stringify({ playlist_id: playlistId, media }),
    });
  },

  async refreshPlaylist(
    playlistId: string,
    overwrite = false,
  ): Promise<PlaylistRefreshResult> {
    if (isTauriRuntime()) {
      const res = await invoke<PlaylistRefreshResult | number>("refresh_playlist", {
        playlistId,
        overwrite,
      });
      if (typeof res === "number") {
        return {
          total: res,
          synced_count: res,
          added_from_remote: 0,
          preserved_manual_count: 0,
        };
      }
      return res;
    }
    const data = await apiJson<Partial<PlaylistRefreshResult> & { count?: number }>(
      "/api/playlists/refresh",
      {
        method: "POST",
        body: JSON.stringify({ id: playlistId, overwrite }),
      },
    );
    const total = data.total ?? data.count ?? 0;
    return {
      total,
      synced_count: data.synced_count ?? total,
      added_from_remote: data.added_from_remote ?? 0,
      preserved_manual_count: data.preserved_manual_count ?? 0,
    };
  },

  async playPlaylistItem(playlistId: string, itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("play_playlist_item", { playlistId, itemId });
    await apiJson("/api/playlists/play_item", {
      method: "POST",
      body: JSON.stringify({ playlist_id: playlistId, item_id: itemId }),
    });
  },

  async removePlaylistItem(playlistId: string, itemId: string): Promise<void> {
    if (isTauriRuntime()) return invoke("remove_playlist_item", { playlistId, itemId });
    await apiJson("/api/playlists/remove_item", {
      method: "POST",
      body: JSON.stringify({ playlist_id: playlistId, item_id: itemId }),
    });
  },

  async syncNetEaseDaily(): Promise<number> {
    if (isTauriRuntime()) return invoke<number>("sync_netease_daily");
    const data = await apiJson<{ count: number }>("/api/playlists/sync_netease_daily", {
      method: "POST",
    });
    return data.count;
  },

  async probeMpv(path?: string): Promise<MpvProbeResult> {
    if (isTauriRuntime()) return invoke<MpvProbeResult>("probe_mpv", { path: path ?? null });
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async checkForUpdates(): Promise<UpdateCheckResult> {
    if (isTauriRuntime()) return invoke<UpdateCheckResult>("check_for_updates");
    return apiJson<UpdateCheckResult>("/api/system/check_update");
  },

  async downloadUpdate(): Promise<UpdateCheckResult> {
    if (isTauriRuntime()) return invoke<UpdateCheckResult>("download_update");
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async cancelUpdateDownload(): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>("cancel_update_download");
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async installDownloadedUpdate(): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("应用内安装仅支持桌面客户端，请使用浏览器下载安装包");
    }
    await invoke<void>("install_downloaded_update");
  },

  async exportBackup(): Promise<FireflyBackupBundle> {
    if (isTauriRuntime()) return invoke<FireflyBackupBundle>("export_backup");
    return apiJson<FireflyBackupBundle>("/api/system/backup");
  },

  async importBackup(bundle: FireflyBackupBundle): Promise<string> {
    if (isTauriRuntime()) return invoke<string>("import_backup", { bundle });
    const data = await apiJson<{ message: string }>("/api/system/restore", {
      method: "POST",
      body: JSON.stringify(bundle),
    });
    return data.message;
  },

  async openLogsDir(): Promise<void> {
    if (isTauriRuntime()) return invoke("open_logs_dir");
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async openDataDir(): Promise<void> {
    if (isTauriRuntime()) return invoke("open_data_dir");
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async exportDiagnosticsBundle(): Promise<DiagnosticsExportResult> {
    if (isTauriRuntime()) {
      return invoke<DiagnosticsExportResult>("export_diagnostics_bundle");
    }
    throw new Error(DESKTOP_ONLY_SECURITY_MSG);
  },

  async toggleDesktopLyrics(): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) return invoke<DesktopLyricsStatus>("toggle_desktop_lyrics");
    return { visible: false, click_through: false };
  },

  async setDesktopLyricsClickThrough(ignore: boolean): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) {
      return invoke<DesktopLyricsStatus>("set_desktop_lyrics_click_through", { ignore });
    }
    return { visible: false, click_through: false };
  },

  async getDesktopLyricsState(): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) return invoke<DesktopLyricsStatus>("get_desktop_lyrics_state");
    return { visible: false, click_through: false };
  },

  subscribeDesktopLyricsState(onChange: (st: DesktopLyricsStatus) => void): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<DesktopLyricsStatus>("firefly://desktop-lyrics-state", (e) => {
      if (!disposed) onChange(e.payload);
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  },

  async toggleDesktopDanmaku(): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) return invoke<DesktopDanmakuStatus>("toggle_desktop_danmaku");
    return { visible: false, click_through: false };
  },

  async setDesktopDanmakuClickThrough(ignore: boolean): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) {
      return invoke<DesktopDanmakuStatus>("set_desktop_danmaku_click_through", { ignore });
    }
    return { visible: false, click_through: false };
  },

  async getDesktopDanmakuState(): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) return invoke<DesktopDanmakuStatus>("get_desktop_danmaku_state");
    return { visible: false, click_through: false };
  },

  subscribeDesktopDanmakuState(onChange: (st: DesktopDanmakuStatus) => void): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<DesktopDanmakuStatus>("firefly://desktop-danmaku-state", (e) => {
      if (!disposed) onChange(e.payload);
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  },

  async clearChatFeed(): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("clear_chat_feed");
      return;
    }
    await apiJson<void>("/api/chat/clear", { method: "POST" });
  },

  async resetChatStats(): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("reset_chat_stats");
      return;
    }
    await apiJson<void>("/api/chat/reset_stats", { method: "POST" });
  },

  async injectMockChatEvent(kind: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("inject_mock_chat_event", { kind });
      return;
    }
    await apiJson<void>("/api/chat/mock", {
      method: "POST",
      body: JSON.stringify({ kind }),
    });
  },

  async restartAsAdmin(): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("restart_as_admin");
    }
    throw new Error("管理员权限重启仅在桌面客户端中可用");
  },

  async getPlayerCapStatus(): Promise<PlayerCapRuntimeStatus> {
    if (isTauriRuntime()) {
      return invoke<PlayerCapRuntimeStatus>("get_playercap_status");
    }
    return apiJson<PlayerCapRuntimeStatus>("/api/playercap/status");
  },

  async listEffectMods(): Promise<EffectModInfo[]> {
    if (isTauriRuntime()) {
      return invoke<EffectModInfo[]>("list_effect_mods");
    }
    return apiJson<EffectModInfo[]>("/api/effects/mods");
  },

  async importEffectModZip(file: File): Promise<EffectModInfo> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return invoke<EffectModInfo>("import_effect_mod_zip", { zipBase64: btoa(bin) });
  },

  async toggleEffectMod(
    id: string,
    enabled: boolean,
    expectedSha256?: string | null,
  ): Promise<EffectModInfo> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<EffectModInfo>("toggle_effect_mod", {
      id,
      enabled,
      expectedSha256: expectedSha256 ?? null,
    });
  },

  async deleteEffectMod(id: string): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke("delete_effect_mod", { id });
  },

  async listThemePacks(): Promise<ThemePackInfo[]> {
    return isTauriRuntime()
      ? invoke<ThemePackInfo[]>("list_theme_packs")
      : apiJson<ThemePackInfo[]>("/api/theme-packs");
  },

  async openCustomEmotesDir(): Promise<{ dir: string; count: number }> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<{ dir: string; count: number }>("open_custom_emotes_dir");
  },

  async reloadCustomEmotes(): Promise<{ dir: string; count: number }> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<{ dir: string; count: number }>("reload_custom_emotes");
  },

  async getRemotePairingInfo(): Promise<RemotePairingInfo> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<RemotePairingInfo>("get_remote_pairing_info");
  },

  async refreshRemotePairingCode(): Promise<RemotePairingInfo> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<RemotePairingInfo>("refresh_remote_pairing_code");
  },

  async setRemotePreferredIp(ip: string): Promise<RemotePairingInfo> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<RemotePairingInfo>("set_remote_preferred_ip", { ip });
  },

  async revokeRemoteDevice(deviceId: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<boolean>("revoke_remote_device", { deviceId });
  },

  async renameRemoteDevice(deviceId: string, name: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<boolean>("rename_remote_device", { deviceId, name });
  },

  async repairWindowsFirewall(): Promise<string> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<string>("repair_windows_firewall");
  },

  async getSpoutStatus(): Promise<SpoutStatusSnapshot> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<SpoutStatusSnapshot>("get_spout_status");
  },

  async applySpoutConfig(spout: SpoutConfig): Promise<SpoutStatusSnapshot> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<SpoutStatusSnapshot>("apply_spout_config", { spout });
  },

  async listSpoutGpuAdapters(): Promise<SpoutGpuAdapterInfo[]> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<SpoutGpuAdapterInfo[]>("list_spout_gpu_adapters");
  },

  async listActiveSpoutSenders(): Promise<ExternalSpoutSenderInfo[]> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<ExternalSpoutSenderInfo[]>("list_active_spout_senders");
  },

  async applySpoutPreset(preset: string): Promise<SpoutStatusSnapshot> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<SpoutStatusSnapshot>("apply_spout_preset", { preset });
  },

  async notifySpoutLayoutEditing(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>("notify_spout_layout_editing").catch(() => {});
  },

  async openWindowsGraphicsSettings(): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error(DESKTOP_ONLY_SECURITY_MSG);
    }
    return invoke<void>("open_windows_graphics_settings");
  },

  async getGlobalHotkeyStatus(): Promise<GlobalHotkeyStatusSnapshot> {
    if (!isTauriRuntime()) {
      return {
        supported: false,
        global_enabled: false,
        suspended: false,
        manual_locked: false,
        auto_locked_app: null,
        auto_lock_bypassed: false,
        effective_locked: false,
        registered_count: 0,
        conflict_count: 0,
        entries: [],
      };
    }
    return invoke<GlobalHotkeyStatusSnapshot>("get_global_hotkey_status");
  },

  async setGlobalHotkeysSuspended(suspended: boolean): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>("set_global_hotkeys_suspended", { suspended }).catch(() => {});
  },

  async setHotkeyLock(locked: boolean): Promise<GlobalHotkeyStatusSnapshot> {
    if (!isTauriRuntime()) {
      return {
        supported: false,
        global_enabled: false,
        suspended: false,
        manual_locked: locked,
        auto_locked_app: null,
        auto_lock_bypassed: false,
        effective_locked: locked,
        registered_count: 0,
        conflict_count: 0,
        entries: [],
      };
    }
    return invoke<GlobalHotkeyStatusSnapshot>("set_hotkey_lock", { locked });
  },

  async toggleHotkeyLock(): Promise<GlobalHotkeyStatusSnapshot> {
    if (!isTauriRuntime()) {
      return {
        supported: false,
        global_enabled: false,
        suspended: false,
        manual_locked: false,
        auto_locked_app: null,
        auto_lock_bypassed: false,
        effective_locked: false,
        registered_count: 0,
        conflict_count: 0,
        entries: [],
      };
    }
    return invoke<GlobalHotkeyStatusSnapshot>("toggle_hotkey_lock");
  },

  async listRunningWindowApps(): Promise<RunningAppCandidate[]> {
    if (!isTauriRuntime()) return [];
    return invoke<RunningAppCandidate[]>("list_running_window_apps");
  },

  subscribeGlobalHotkeyStatus(
    onStatus: (status: GlobalHotkeyStatusSnapshot) => void,
  ): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<GlobalHotkeyStatusSnapshot>("firefly://hotkeys-status", (e) => {
      if (!disposed) onStatus(e.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  },

  subscribeGlobalHotkeyTriggered(
    onTrigger: (payload: HotkeyTriggeredPayload) => void,
  ): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<HotkeyTriggeredPayload>("firefly://hotkey-triggered", (e) => {
      if (!disposed) onTrigger(e.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  },

  subscribeEvents(onEvent: (ev: EngineEvent) => void): () => void {
    if (isTauriRuntime()) {
      let disposed = false;
      let unlisten: (() => void) | null = null;
      listen<EngineEvent>("firefly://event", (e) => {
        if (!disposed) onEvent(e.payload);
      })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlisten = fn;
          }
        })
        .catch(() => {});
      return () => {
        disposed = true;
        if (unlisten) unlisten();
      };
    }

    // WebSocket subscription with auto-reconnect (used by OBS Overlay & browser mode)
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host || "127.0.0.1:29580";
      const tok = readControlToken();
      const wsPath = tok ? `/ws/control?token=${encodeURIComponent(tok)}` : "/ws";
      try {
        ws = new WebSocket(`${proto}//${host}${wsPath}`);
      } catch {
        retryTimer = window.setTimeout(connect, 2000);
        return;
      }
      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as EngineEvent;
          onEvent(parsed);
        } catch {
          // ignore malformed event
        }
      };
      ws.onclose = () => {
        if (!closed) {
          retryTimer = window.setTimeout(connect, 2000);
        }
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };
    };
    connect();

    return () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  },
};
