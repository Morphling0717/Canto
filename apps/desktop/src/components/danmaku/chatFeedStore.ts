import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_DANMAKU_CONFIG,
  type ActiveSuperChat,
  type ChatFeedEvent,
  type ChatFeedItem,
  type ChatRoomRuntimeState,
  type ChatSessionStats,
  type DanmakuAssistantConfig,
} from "../../types";

export const MAX_CLIENT_CHAT_ITEMS = 300;

export interface ChatFeedState {
  roomGeneration: number;
  lastSeq: number;
  items: ChatFeedItem[];
  activeSuperChats: ActiveSuperChat[];
  latestTicker: ChatFeedItem | null;
  roomState: ChatRoomRuntimeState;
  sessionStats: ChatSessionStats;
  config: DanmakuAssistantConfig;
}

export const EMPTY_SESSION_STATS: ChatSessionStats = {
  danmaku_count: 0,
  paid_gift_count: 0,
  free_gift_count: 0,
  unknown_currency_gift_count: 0,
  super_chat_count: 0,
  guard_count: 0,
  red_pocket_count: 0,
  enter_count: 0,
  like_click_count: 0,
  confirmed_spend_milli_cny: 0,
  estimated_spend_milli_cny: 0,
  blind_box_net_profit_milli_cny: 0,
  free_coin_total: 0,
};

export function createInitialChatFeedState(): ChatFeedState {
  return {
    roomGeneration: 0,
    lastSeq: 0,
    items: [],
    activeSuperChats: [],
    latestTicker: null,
    roomState: {},
    sessionStats: { ...EMPTY_SESSION_STATS },
    config: { ...DEFAULT_DANMAKU_CONFIG },
  };
}

/**
 * Pure `(room_generation, seq)` state machine enforcing V3.1 §3 invariants:
 * - Any frame with `room_generation < state.roomGeneration` is stale and ignored.
 * - Any frame with `room_generation > state.roomGeneration` resets room state cleanly (T10).
 * - Within the same `room_generation`, non-Snapshot frames with `seq <= lastSeq` are ignored
 *   to prevent duplicate replays or state rollback across reconnect/Lagged boundaries (T08).
 * - `delete_sc` removes withdrawn SCs from both `activeSuperChats` and `items` (T07).
 */
export function applyChatFeedEvent(state: ChatFeedState, ev: ChatFeedEvent): ChatFeedState {
  if (ev.room_generation < state.roomGeneration) {
    return state;
  }

  if (ev.type === "snapshot") {
    if (ev.room_generation === state.roomGeneration && ev.seq < state.lastSeq) {
      return state;
    }
    const items =
      ev.items.length > MAX_CLIENT_CHAT_ITEMS
        ? ev.items.slice(ev.items.length - MAX_CLIENT_CHAT_ITEMS)
        : ev.items;
    return {
      roomGeneration: ev.room_generation,
      lastSeq: ev.seq,
      items,
      activeSuperChats: ev.active_super_chats ?? [],
      latestTicker: ev.latest_ticker ?? null,
      roomState: ev.room_state ?? {},
      sessionStats: ev.session_stats ?? { ...EMPTY_SESSION_STATS },
      config: ev.config ?? state.config,
    };
  }

  const sameGen = ev.room_generation === state.roomGeneration;
  if (sameGen && ev.seq <= state.lastSeq) {
    return state;
  }

  const base: ChatFeedState = sameGen
    ? state
    : {
        ...createInitialChatFeedState(),
        roomGeneration: ev.room_generation,
        config: state.config,
      };

  switch (ev.type) {
    case "append": {
      const nextItems = [...base.items, ev.item];
      if (nextItems.length > MAX_CLIENT_CHAT_ITEMS) {
        nextItems.splice(0, nextItems.length - MAX_CLIENT_CHAT_ITEMS);
      }
      let nextScs = base.activeSuperChats;
      if (ev.item.kind === "super_chat" && ev.item.user) {
        const scItem = ev.item;
        const scUser = ev.item.user;
        if (!nextScs.some((s) => s.sc_id === scItem.sc_id && scItem.sc_id > 0)) {
          nextScs = [
            ...nextScs,
            {
              sc_id: scItem.sc_id,
              item_id: scItem.id,
              room_id: scItem.room_id,
              user: scUser,
              message: scItem.message,
              price_cny: scItem.price_cny,
              duration_secs: scItem.duration_secs,
              start_time_ms: scItem.start_time_ms,
              end_time_ms: scItem.end_time_ms,
              bg_color: scItem.bg_color,
              bg_bottom_color: scItem.bg_bottom_color,
              bg_price_color: scItem.bg_price_color,
              money: scItem.money,
            },
          ];
          if (nextScs.length > 64) {
            nextScs = nextScs.slice(nextScs.length - 64);
          }
        }
      }
      return {
        ...base,
        lastSeq: ev.seq,
        items: nextItems,
        activeSuperChats: nextScs,
        sessionStats: ev.session_stats,
      };
    }

    case "upsert": {
      const idx = base.items.findIndex((it) => it.id === ev.item.id);
      let nextItems: ChatFeedItem[];
      if (idx >= 0) {
        nextItems = base.items.slice();
        nextItems[idx] = ev.item;
      } else {
        nextItems = [...base.items, ev.item];
        if (nextItems.length > MAX_CLIENT_CHAT_ITEMS) {
          nextItems.splice(0, nextItems.length - MAX_CLIENT_CHAT_ITEMS);
        }
      }
      return {
        ...base,
        lastSeq: ev.seq,
        items: nextItems,
        sessionStats: ev.session_stats,
      };
    }

    case "ticker":
      return {
        ...base,
        lastSeq: ev.seq,
        latestTicker: ev.item,
      };

    case "delete_sc": {
      const delSet = new Set(ev.sc_ids);
      return {
        ...base,
        lastSeq: ev.seq,
        activeSuperChats: base.activeSuperChats.filter((s) => !delSet.has(s.sc_id)),
        items: base.items.filter((it) => !(it.kind === "super_chat" && delSet.has(it.sc_id))),
      };
    }

    case "stats_updated":
      return {
        ...base,
        lastSeq: ev.seq,
        roomState: ev.room_state,
        sessionStats: ev.session_stats,
      };

    case "config_updated":
      return {
        ...base,
        lastSeq: ev.seq,
        config: ev.config,
      };

    case "cleared":
      return {
        ...base,
        lastSeq: ev.seq,
        items: [],
        latestTicker: null,
      };

    default:
      return base;
  }
}

export type ChatWsStatus = "disconnected" | "connecting" | "connected";

function buildChatWsUrl(serverPort: number): string {
  if (
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    window.location.host &&
    !window.location.host.endsWith("tauri.localhost") &&
    !window.location.host.endsWith("localhost:1420")
  ) {
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${window.location.host}/ws/chat`;
  }
  return `ws://127.0.0.1:${serverPort || 29580}/ws/chat`;
}

/**
 * Isolated WebSocket client hook for `GET /ws/chat`.
 * Automatically disconnects immediately when `enabled === false` (e.g., floating window hidden
 * or BroadcastRackDrawer closed) so zero idle sockets or timers remain active!
 */
export function useChatFeedStream(
  enabled: boolean,
  serverPort: number,
): { state: ChatFeedState; wsStatus: ChatWsStatus } {
  const [state, setState] = useState<ChatFeedState>(createInitialChatFeedState);
  const [wsStatus, setWsStatus] = useState<ChatWsStatus>("disconnected");
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      setWsStatus("disconnected");
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let backoffMs = 800;

    const connect = () => {
      if (disposed) return;
      setWsStatus("connecting");
      try {
        ws = new WebSocket(buildChatWsUrl(serverPort));
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) {
          ws?.close();
          return;
        }
        backoffMs = 800;
        setWsStatus("connected");
      };

      ws.onmessage = (ev) => {
        if (disposed || typeof ev.data !== "string") return;
        try {
          const parsed = JSON.parse(ev.data) as ChatFeedEvent;
          if (parsed && typeof parsed === "object" && "type" in parsed) {
            setState((prev) => applyChatFeedEvent(prev, parsed));
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        ws = null;
        if (!disposed) {
          setWsStatus("disconnected");
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      const delay = backoffMs;
      backoffMs = Math.min(8000, Math.round(backoffMs * 1.6));
      retryTimerRef.current = window.setTimeout(connect, delay);
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      setWsStatus("disconnected");
    };
  }, [enabled, serverPort]);

  return { state, wsStatus };
}
